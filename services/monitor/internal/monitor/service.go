// Package monitor orchestrates discovery, traffic sampling, wireless
// monitoring, health checks, alerts, and security findings.
package monitor

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/host"
	"github.com/shirou/gopsutil/v4/mem"
	gproc "github.com/shirou/gopsutil/v4/process"

	"github.com/jonnybuildss/house-network/services/monitor/internal/bt"
	"github.com/jonnybuildss/house-network/services/monitor/internal/config"
	"github.com/jonnybuildss/house-network/services/monitor/internal/diagnostics"
	"github.com/jonnybuildss/house-network/services/monitor/internal/discovery"
	"github.com/jonnybuildss/house-network/services/monitor/internal/events"
	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
	"github.com/jonnybuildss/house-network/services/monitor/internal/routers"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
	"github.com/jonnybuildss/house-network/services/monitor/internal/traffic"
	"github.com/jonnybuildss/house-network/services/monitor/internal/wifi"
)

// Service is the long-running monitoring orchestrator.
type Service struct {
	cfg   config.Config
	store *storage.Store
	hub   *events.Hub

	startedAt time.Time
	parentCtx context.Context
	ctx       context.Context
	cancel    context.CancelFunc
	wg        sync.WaitGroup
	runtimeMu sync.Mutex

	settingsMu sync.RWMutex
	settings   model.Settings
	paused     atomic.Bool

	ifaceMu  sync.RWMutex
	ifaces   []platform.InterfaceInfo
	ifacesAt time.Time

	sampler       *traffic.Sampler
	connCollector *traffic.ConnectionCollector
	wifiScanner   *wifi.Scanner
	btScanner     *bt.Scanner
	diag          *diagnostics.Runner
	speed         *diagnostics.SpeedTester
	creds         *routers.CredStore

	liveMu       sync.RWMutex
	live         []model.InterfaceLive
	totals       model.TrafficPoint
	lastSampleAt time.Time
	lastTickAt   time.Time

	healthMu          sync.RWMutex
	health            model.HealthSnapshot
	internetDownSince time.Time
	outageCount       int
	latencyHighStreak int
	lossHighStreak    int

	scanMu     sync.Mutex
	scan       model.ScanState
	scanCancel context.CancelFunc

	wifiMu      sync.RWMutex
	wifiResult  model.WifiScanResult
	wifiScanAt  time.Time
	wifiRunning bool

	btMu          sync.RWMutex
	btResult      model.BluetoothScanResult
	btRunning     bool
	btLastAttempt time.Time

	routerMu        sync.Mutex
	routerRunning   map[string]bool
	routerLastPoll  map[string]time.Time
	routerFailCount map[string]int
	firewall        model.FirewallState
	firewallAt      time.Time
	routerPollAt    time.Time

	pubMu      sync.RWMutex
	publicIP   diagnostics.PublicIPInfo
	publicIPAt time.Time

	connMu        sync.Mutex
	activeConns   int
	lastConnCount int
	lastConnAt    time.Time

	pendingMu      sync.Mutex
	pendingSamples []storage.TrafficSampleRow
	sampleCounter  int

	schedMu        sync.Mutex
	lastHealth     time.Time
	lastConn       time.Time
	lastPassive    time.Time
	lastActiveScan time.Time
	lastWifi       time.Time
	lastMaint      time.Time
	lastRouterChk  time.Time
	lastBTAuto     time.Time

	capMu           sync.RWMutex
	lastSampleErrAt time.Time
	lastConnErrAt   time.Time
	healthRunning   bool
	discoRunning    bool
	connRunning     bool
	maintRunning    bool

	countsMu      sync.Mutex
	countsCache   model.Counts
	countsCacheAt time.Time

	bandwidthAlertAt time.Time
	dataAlertDate    string
}

// New creates a Service, opens cached state, and prepares the local host device.
func New(cfg config.Config, store *storage.Store, hub *events.Hub) (*Service, error) {
	settings, err := store.GetSettings()
	if err != nil {
		return nil, err
	}
	s := &Service{
		cfg:             cfg,
		store:           store,
		hub:             hub,
		settings:        settings,
		startedAt:       time.Now(),
		sampler:         traffic.NewSampler(),
		connCollector:   traffic.NewConnectionCollector(),
		wifiScanner:     wifi.NewScanner(),
		btScanner:       bt.NewScanner(),
		diag:            diagnostics.NewRunner(),
		speed:           diagnostics.NewSpeedTester(),
		creds:           routers.NewCredStore(),
		routerRunning:   map[string]bool{},
		routerLastPoll:  map[string]time.Time{},
		routerFailCount: map[string]int{},
		scan:            model.ScanState{},
		btResult:        model.BluetoothScanResult{Status: "idle", Devices: []model.BluetoothDevice{}, Adapters: []model.BluetoothAdapter{}},
		wifiResult:      model.WifiScanResult{Status: "idle", Networks: []model.WifiNetwork{}},
		health:          model.HealthSnapshot{TS: storage.Now(), Items: []model.HealthItem{}, Source: "unavailable"},
	}
	s.firewall = model.FirewallState{Supported: false, Reason: "No router integration is connected. Add an integration in Networks to check for firewall capabilities.", Rules: []model.FirewallRule{}, BlockedDevices: []model.RouterClient{}, PortForwards: []map[string]any{}, Events: []map[string]any{}, Capabilities: []string{}}

	// Load cached wireless observations so pages have data before the first scan.
	if ts, nets, err := store.LatestWifiObservations(); err == nil && len(nets) > 0 {
		status := "cached"
		s.wifiResult = model.WifiScanResult{ScannedAt: ts, Source: "os", Status: status, Message: "Cached scan from local storage.", Networks: nets}
		for _, n := range nets {
			if n.Connected {
				s.wifiResult.ConnectedSSID = n.SSID
				break
			}
		}
	}
	if devs, err := store.ListBluetoothDevices(); err == nil && len(devs) > 0 {
		s.btResult.Devices = devs
		s.btResult.ScannedAt = storage.Now()
	}
	if n, err := store.CountActiveConnections(); err == nil {
		s.activeConns = n
	}
	s.refreshInterfaces()
	return s, nil
}

// Hub returns the event hub.
func (s *Service) Hub() *events.Hub { return s.hub }

// Store returns the storage layer.
func (s *Service) Store() *storage.Store { return s.store }

// Config returns the runtime configuration.
func (s *Service) Config() config.Config { return s.cfg }

// Start begins background monitoring loops.
func (s *Service) Start(parent context.Context) {
	s.parentCtx = parent
	s.ctx, s.cancel = context.WithCancel(parent)
	s.startedAt = time.Now()
	s.AddLog("system", "info", "monitor", "Monitoring service started", fmt.Sprintf("version=%s os=%s/%s", config.Version, platform.CurrentOS(), platform.CurrentArch()), "", "")

	// Detect connected networks and initialize the local host device.
	if _, err := s.DiscoverNetworks(s.ctx); err != nil {
		s.AddLog("monitor", "warning", "networks", "Could not auto-discover connected networks", err.Error(), "", "")
	}
	s.ensureLocalHost()
	s.sampleOnce()

	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		s.loop()
	}()
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		s.maintain(s.ctx)
	}()
}

// Stop signals loops to finish and flushes pending data.
func (s *Service) Stop() {
	if s.cancel != nil {
		s.cancel()
	}
	s.wg.Wait()
	s.flushSamples(true)
	s.AddLog("system", "info", "monitor", "Monitoring service stopped", "", "", "")
}

// loop is the single scheduler that dispatches periodic work.
func (s *Service) loop() {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-s.ctx.Done():
			return
		case now := <-ticker.C:
			s.schedule(now)
		}
	}
}

func (s *Service) schedule(now time.Time) {
	st := s.Settings()
	due := func(last time.Time, interval time.Duration) bool {
		return last.IsZero() || now.Sub(last) >= interval
	}

	if s.paused.Load() {
		return
	}

	s.schedMu.Lock()
	// traffic sampling is cheap and runs in the scheduler goroutine
	// (interval is read from settings each second).
	// Connections, health, discovery, and wireless scans run in worker goroutines.
	runConn := st.OnboardingComplete && due(s.lastConn, 10*time.Second)
	if runConn {
		s.lastConn = now
	}
	runHealth := st.OnboardingComplete && due(s.lastHealth, 15*time.Second)
	if runHealth {
		s.lastHealth = now
	}
	runPassive := st.OnboardingComplete && due(s.lastPassive, time.Duration(st.DiscoveryIntervalSec)*time.Second)
	if runPassive {
		s.lastPassive = now
	}
	runWifi := st.OnboardingComplete && due(s.lastWifi, time.Duration(st.WifiIntervalSec)*time.Second)
	if runWifi {
		s.lastWifi = now
	}
	runRouter := st.OnboardingComplete && due(s.lastRouterChk, 5*time.Second)
	if runRouter {
		s.lastRouterChk = now
	}
	runMaint := due(s.lastMaint, time.Hour)
	if runMaint {
		s.lastMaint = now
	}
	runActive := st.OnboardingComplete && st.ActiveScanEnabled && len(s.effectiveAuthorizedSubnets(st)) > 0 && due(s.lastActiveScan, time.Duration(st.ActiveScanIntervalSec)*time.Second)
	if runActive {
		s.lastActiveScan = now
	}
	runBTAuto := st.OnboardingComplete && st.BluetoothAutoScan && due(s.lastBTAuto, time.Duration(st.BluetoothIntervalSec)*time.Second)
	if runBTAuto {
		s.lastBTAuto = now
	}
	s.schedMu.Unlock()

	// Sample traffic on its configured interval (default 2s).
	sampleEvery := time.Duration(st.TrafficSampleIntervalSec) * time.Second
	if sampleEvery > time.Second {
		if int(now.Unix())%int(st.TrafficSampleIntervalSec) == 0 {
			s.sampleOnce()
		}
	} else {
		s.sampleOnce()
	}

	if runConn {
		if s.tryStart(&s.connRunning) {
			s.wg.Add(1)
			go func() {
				defer s.wg.Done()
				defer s.clearRunning(&s.connRunning)
				s.collectConnections(s.ctx)
			}()
		}
	}
	if runHealth {
		if s.tryStart(&s.healthRunning) {
			s.wg.Add(1)
			go func() {
				defer s.wg.Done()
				defer s.clearRunning(&s.healthRunning)
				s.runHealthCheck(s.ctx)
			}()
		}
	}
	if runPassive {
		if s.tryStart(&s.discoRunning) {
			s.wg.Add(1)
			go func() {
				defer s.wg.Done()
				defer s.clearRunning(&s.discoRunning)
				s.passiveDiscovery(s.ctx)
			}()
		}
	}
	if runWifi {
		if s.tryStart(&s.wifiRunning) {
			s.wg.Add(1)
			go func() {
				defer s.wg.Done()
				defer s.clearRunning(&s.wifiRunning)
				s.scanWifi(s.ctx)
			}()
		}
	}
	if runActive {
		if _, err := s.StartScan("scheduled"); err != nil {
			// Already running or no authorized subnets; do not log repeatedly.
			_ = err
		}
	}
	if runBTAuto {
		s.StartBluetoothScan()
	}
	if runRouter {
		s.pollDueRouters(s.ctx)
	}
	if runMaint {
		s.wg.Add(1)
		go func() {
			defer s.wg.Done()
			s.maintain(s.ctx)
		}()
	}
}

// ctxOrBackground returns the service context or a background context when
// the service has not been started (for example in unit tests).
func (s *Service) ctxOrBackground() context.Context {
	if s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}

func (s *Service) tryStart(flag *bool) bool {
	s.capMu.Lock()
	defer s.capMu.Unlock()
	if *flag {
		return false
	}
	*flag = true
	return true
}

func (s *Service) clearRunning(flag *bool) {
	s.capMu.Lock()
	*flag = false
	s.capMu.Unlock()
}

// Settings returns a copy of the current settings.
func (s *Service) Settings() model.Settings {
	s.settingsMu.RLock()
	defer s.settingsMu.RUnlock()
	cp := s.settings
	cp.MonitoredInterfaces = append([]string{}, s.settings.MonitoredInterfaces...)
	cp.AuthorizedSubnets = append([]string{}, s.settings.AuthorizedSubnets...)
	if s.settings.AlertRules != nil {
		cp.AlertRules = make(map[string]model.AlertRule, len(s.settings.AlertRules))
		for k, v := range s.settings.AlertRules {
			cp.AlertRules[k] = v
		}
	}
	return cp
}

func (s *Service) setSettings(st model.Settings) {
	st.Normalize()
	s.settingsMu.Lock()
	s.settings = st
	s.settingsMu.Unlock()
}

// Paused reports whether monitoring is paused.
func (s *Service) Paused() bool { return s.paused.Load() }

// SetPaused pauses or resumes monitoring loops.
func (s *Service) SetPaused(paused bool) model.MonitoringState {
	if s.paused.Swap(paused) != paused {
		if paused {
			s.AddLog("monitor", "info", "monitor", "Monitoring paused by user", "", "", "")
		} else {
			s.AddLog("monitor", "info", "monitor", "Monitoring resumed by user", "", "", "")
		}
		s.hub.Publish("monitoring", map[string]any{"paused": paused})
		s.publishTick()
	}
	return s.MonitoringState()
}

// refreshInterfaces refreshes the cached OS interface list.
func (s *Service) refreshInterfaces() []platform.InterfaceInfo {
	ifaces := platform.DetectInterfaces()
	s.ifaceMu.Lock()
	s.ifaces = ifaces
	s.ifacesAt = time.Now()
	s.ifaceMu.Unlock()
	return ifaces
}

// Interfaces returns the interface list enriched with live traffic counters.
func (s *Service) Interfaces() []platform.InterfaceInfo {
	s.ifaceMu.RLock()
	ifaces := s.ifaces
	age := time.Since(s.ifacesAt)
	s.ifaceMu.RUnlock()
	if age > 15*time.Second || len(ifaces) == 0 {
		ifaces = s.refreshInterfaces()
	}
	live, _, _ := s.sampler.Last()
	liveByName := make(map[string]model.InterfaceLive, len(live))
	for _, l := range live {
		liveByName[l.Name] = l
	}
	out := make([]platform.InterfaceInfo, len(ifaces))
	copy(out, ifaces)
	for i := range out {
		if l, ok := liveByName[out[i].Name]; ok {
			out[i].RxBps = l.RxBps
			out[i].TxBps = l.TxBps
			out[i].RxBytes = l.RxBytes
			out[i].TxBytes = l.TxBytes
		}
	}
	return out
}

// ActiveNetwork returns the active network profile, falling back to the first profile.
func (s *Service) ActiveNetwork() (model.NetworkProfile, bool) {
	nets, err := s.store.ListNetworks()
	if err != nil || len(nets) == 0 {
		return model.NetworkProfile{}, false
	}
	st := s.Settings()
	for _, n := range nets {
		if n.IsActive {
			return n, true
		}
	}
	for _, n := range nets {
		if n.ID == st.ActiveNetworkId {
			return n, true
		}
	}
	return nets[0], true
}

// MonitoringState returns the current monitoring status.
func (s *Service) MonitoringState() model.MonitoringState {
	s.liveMu.RLock()
	lastSample := s.lastSampleAt
	lastTick := s.lastTickAt
	s.liveMu.RUnlock()
	s.scanMu.Lock()
	scan := s.scan
	s.scanMu.Unlock()
	s.wifiMu.RLock()
	wifiAt := ""
	if !s.wifiScanAt.IsZero() {
		wifiAt = s.wifiScanAt.UTC().Format(storage.TimeFormat)
	}
	s.wifiMu.RUnlock()
	s.btMu.RLock()
	btLast := s.btLastAttempt
	s.btMu.RUnlock()
	btAt := ""
	if !btLast.IsZero() {
		btAt = btLast.UTC().Format(storage.TimeFormat)
	}
	s.routerMu.Lock()
	routerAt := ""
	if !s.routerPollAt.IsZero() {
		routerAt = s.routerPollAt.UTC().Format(storage.TimeFormat)
	}
	s.routerMu.Unlock()
	ts := func(t time.Time) string {
		if t.IsZero() {
			return ""
		}
		return t.UTC().Format(storage.TimeFormat)
	}
	s.schedMu.Lock()
	discAt := s.lastPassive
	s.schedMu.Unlock()
	return model.MonitoringState{
		Paused:       s.paused.Load(),
		LastTickAt:   ts(lastTick),
		LastSampleAt: ts(lastSample),
		StartedAt:    s.startedAt.UTC().Format(storage.TimeFormat),
		UptimeSec:    int64(time.Since(s.startedAt).Seconds()),
		DiscoveryAt:  ts(discAt),
		WifiAt:       wifiAt,
		BluetoothAt:  btAt,
		RouterAt:     routerAt,
		Intensity:    s.Settings().MonitoringIntensity,
		Scan:         scan,
	}
}

// Health returns the latest health snapshot.
func (s *Service) Health() model.HealthSnapshot {
	s.healthMu.RLock()
	defer s.healthMu.RUnlock()
	h := s.health
	h.Items = append([]model.HealthItem{}, s.health.Items...)
	return h
}

// Counts returns cached summary counters.
func (s *Service) Counts() model.Counts {
	s.countsMu.Lock()
	if time.Since(s.countsCacheAt) < 2*time.Second && s.countsCacheAt != (time.Time{}) {
		c := s.countsCache
		s.countsMu.Unlock()
		return c
	}
	s.countsMu.Unlock()
	c := s.computeCounts()
	s.countsMu.Lock()
	s.countsCache = c
	s.countsCacheAt = time.Now()
	s.countsMu.Unlock()
	return c
}

func (s *Service) invalidateCounts() {
	s.countsMu.Lock()
	s.countsCacheAt = time.Time{}
	s.countsMu.Unlock()
}

func (s *Service) computeCounts() model.Counts {
	c := model.Counts{Monitored: !s.paused.Load()}
	if devices, err := s.store.ListDevices(); err == nil {
		for _, d := range devices {
			c.DevicesTotal++
			if d.Online {
				c.DevicesOnline++
			} else {
				c.DevicesOffline++
			}
			if d.Trusted {
				c.DevicesTrusted++
			}
			if !d.Trusted && !d.IsLocalHost {
				c.DevicesUnknown++
			}
		}
	}
	if nets, err := s.store.ListNetworks(); err == nil {
		for _, n := range nets {
			if n.Monitored {
				c.ActiveNetworks++
			}
		}
	}
	if ac := s.store.AlertCounts(); ac != nil {
		c.ActiveAlerts = ac["active"] + ac["acknowledged"]
	}
	for sev, n := range s.store.FindingCounts() {
		c.OpenFindings += n
		if sev == "high" || sev == "critical" {
			c.CriticalFindings += n
		}
	}
	if n, err := s.store.CountActiveConnections(); err == nil {
		c.ActiveConnections = n
	}
	s.wifiMu.RLock()
	c.WifiNetworks = len(s.wifiResult.Networks)
	s.wifiMu.RUnlock()
	s.btMu.RLock()
	c.BluetoothDevices = len(s.btResult.Devices)
	s.btMu.RUnlock()
	return c
}

// publishSnapshot updates the live snapshot and pushes a tick event.
func (s *Service) publishSnapshot(live []model.InterfaceLive, totals model.TrafficPoint) {
	s.liveMu.Lock()
	s.live = live
	s.totals = totals
	s.lastSampleAt = time.Now().UTC()
	s.liveMu.Unlock()
	s.publishTick()
}

func (s *Service) publishTick() {
	live, totals, lastSample := s.sampler.Last()
	s.liveMu.Lock()
	s.live = live
	s.totals = totals
	if !lastSample.IsZero() {
		s.lastSampleAt = lastSample
	}
	s.lastTickAt = time.Now().UTC()
	s.liveMu.Unlock()
	tick := model.LiveTick{
		TS:         storage.Now(),
		Totals:     totals,
		Interfaces: live,
		Health:     s.Health(),
		Monitoring: s.MonitoringState(),
		Counts:     s.Counts(),
	}
	s.hub.Publish("tick", tick)
}

// AddLog persists an activity log entry and broadcasts it. Never pass secrets.
func (s *Service) AddLog(category, severity, source, message, details, deviceID, networkID string) {
	if len(details) > 4000 {
		details = details[:4000]
	}
	entry, err := s.store.AddLog(model.ActivityLog{
		Category:  category,
		Severity:  severity,
		Source:    source,
		DeviceID:  deviceID,
		NetworkID: networkID,
		Message:   message,
		Details:   details,
	})
	if err == nil {
		s.hub.Publish("activity", entry)
	}
}

// CompleteOnboarding validates first-run choices, saves them, and starts discovery.
func (s *Service) CompleteOnboarding(monitored []string, authorizedSubnets []string, retention *model.RetentionSettings) (model.Bootstrap, error) {
	st := s.Settings()
	validIfaces := map[string]bool{"": true}
	for _, i := range s.Interfaces() {
		validIfaces[i.Name] = true
	}
	mon := []string{}
	for _, name := range monitored {
		if validIfaces[name] {
			mon = append(mon, name)
		}
	}
	subnets, err := normalizeAuthorizedSubnets(authorizedSubnets)
	if err != nil {
		return model.Bootstrap{}, err
	}
	st.MonitoredInterfaces = mon
	st.AuthorizedSubnets = subnets
	if retention != nil {
		st.Retention = *retention
		if st.Retention.LogDays > 0 {
			st.LogRetentionDays = st.Retention.LogDays
		}
	}
	st.OnboardingComplete = true
	st.Normalize()
	st, err = s.store.SaveSettings(st)
	if err != nil {
		return model.Bootstrap{}, err
	}
	s.setSettings(st)
	s.AddLog("system", "info", "onboarding", "Onboarding completed", fmt.Sprintf("interfaces=%d authorizedSubnets=%d", len(mon), len(subnets)), "", "")
	if _, err := s.DiscoverNetworks(s.ctx); err != nil {
		s.AddLog("monitor", "warning", "networks", "Could not auto-discover connected networks", err.Error(), "", "")
	}
	s.ResetSchedule()
	if len(subnets) > 0 && st.ActiveScanEnabled {
		go func() {
			if _, err := s.StartScan("initial"); err != nil {
				s.AddLog("monitor", "warning", "scan", "Initial scan did not start", err.Error(), "", "")
			}
		}()
	}
	return s.Bootstrap(), nil
}

// ResetSchedule makes scheduled tasks due immediately (after onboarding).
func (s *Service) ResetSchedule() {
	s.schedMu.Lock()
	s.lastHealth = time.Time{}
	s.lastConn = time.Time{}
	s.lastPassive = time.Time{}
	s.lastWifi = time.Time{}
	s.lastMaint = time.Time{}
	s.lastActiveScan = time.Time{}
	s.lastBTAuto = time.Time{}
	s.lastRouterChk = time.Time{}
	s.schedMu.Unlock()
}

func normalizeAuthorizedSubnets(in []string) ([]string, error) {
	out := []string{}
	seen := map[string]bool{}
	for _, raw := range in {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		cidr, _, err := platform.ParseCIDR(raw)
		if err != nil {
			return nil, fmt.Errorf("invalid subnet %q: use CIDR notation like 192.168.1.0/24", raw)
		}
		if !discovery.IsPrivateCIDR(cidr) {
			return nil, fmt.Errorf("subnet %s is not a private, loopback, or link-local range", cidr)
		}
		if !seen[cidr] {
			seen[cidr] = true
			out = append(out, cidr)
		}
	}
	return out, nil
}

func (s *Service) effectiveAuthorizedSubnets(st model.Settings) []string {
	out := append([]string{}, st.AuthorizedSubnets...)
	if net, ok := s.ActiveNetwork(); ok {
		for _, sn := range net.AuthorizedSubnets {
			found := false
			for _, ex := range out {
				if ex == sn {
					found = true
				}
			}
			if !found {
				out = append(out, sn)
			}
		}
	}
	return out
}

// DiscoverNetworks detects connected networks and creates or refreshes profiles.
func (s *Service) DiscoverNetworks(ctx context.Context) ([]model.NetworkProfile, error) {
	ifaces := s.Interfaces()
	st := s.Settings()
	authorized := map[string]bool{}
	for _, sn := range st.AuthorizedSubnets {
		authorized[sn] = true
	}
	existing, err := s.store.ListNetworks()
	if err != nil {
		return nil, err
	}
	byID := map[string]model.NetworkProfile{}
	for _, n := range existing {
		byID[n.ID] = n
	}
	s.wifiMu.RLock()
	connectedNet := model.WifiNetwork{}
	hasWifi := false
	for _, n := range s.wifiResult.Networks {
		if n.Connected {
			connectedNet = n
			hasWifi = true
			break
		}
	}
	s.wifiMu.RUnlock()

	changed := false
	seenIDs := map[string]bool{}
	for _, info := range ifaces {
		if info.Loopback || !info.Up || info.IsVPN || info.Subnet == "" || len(info.IPv4) == 0 {
			continue
		}
		if strings.HasPrefix(info.IPv4[0], "169.254.") && !info.IsDefault {
			continue
		}
		key := info.Subnet
		if key == "" {
			key = info.Name
		}
		id := networkIDFor(key)
		connType := "ethernet"
		if info.IsWireless {
			connType = "wifi"
		}
		profile, exists := byID[id]
		if !exists {
			name := "Ethernet (" + info.Name + ")"
			if connType == "wifi" {
				name = "Wi-Fi (" + info.Name + ")"
				if info.SSID != "" {
					name = info.SSID
				}
			}
			profile = model.NetworkProfile{
				ID:                id,
				Name:              name,
				Kind:              connType,
				Monitored:         true,
				Icon:              "wifi",
				Color:             "#00E6A0",
				Detected:          true,
				AuthorizedSubnets: []string{},
				CreatedAt:         storage.Now(),
			}
			if connType == "ethernet" {
				profile.Icon = "cable"
			}
			if authorized[info.Subnet] {
				profile.AuthorizedSubnets = []string{info.Subnet}
			}
		}
		profile.SSID = info.SSID
		profile.Gateway = info.DefaultGateway
		profile.Subnet = info.Subnet
		profile.CIDR = info.Subnet
		profile.SubnetMask = info.Mask
		profile.DNS = info.DNS
		profile.Interface = info.Name
		profile.ConnectionType = connType
		profile.Detected = true
		if connType == "wifi" && hasWifi {
			if connectedNet.BSSID != "" {
				profile.BSSID = connectedNet.BSSID
			}
			if connectedNet.Security != "" {
				profile.Security = connectedNet.Security
			}
			profile.Signal = connectedNet.SignalDbm
			if profile.Name == "" || strings.HasPrefix(profile.Name, "Wi-Fi (") {
				if connectedNet.SSID != "" {
					profile.Name = connectedNet.SSID
				}
			}
		}
		saved, err := s.store.SaveNetwork(profile)
		if err != nil {
			continue
		}
		byID[id] = saved
		seenIDs[id] = true
		if !exists {
			changed = true
			s.AddLog("network", "info", "networks", "Network discovered: "+saved.Name, fmt.Sprintf("interface=%s subnet=%s gateway=%s type=%s", saved.Interface, saved.Subnet, saved.Gateway, saved.ConnectionType), "", saved.ID)
		}
	}

	// Ensure an active network exists.
	active, hasActive := s.ActiveNetwork()
	if !hasActive || !seenIDs[active.ID] {
		for id := range seenIDs {
			if err := s.store.SetActiveNetwork(id); err == nil {
				st.ActiveNetworkId = id
				if saved, err := s.store.SaveSettings(st); err == nil {
					s.setSettings(saved)
				}
				s.AddLog("network", "info", "networks", "Active network set to "+byID[id].Name, "", "", id)
				break
			}
		}
	}
	if changed {
		s.invalidateCounts()
		s.hub.Publish("networks", map[string]any{"changed": true})
	}
	nets, err := s.store.ListNetworks()
	if err != nil {
		return nil, err
	}
	// Mark connected status and device counts.
	counts := s.store.DeviceCountsByNetwork()
	for i := range nets {
		nets[i].Connected = seenIDs[nets[i].ID]
		nets[i].DeviceCount = counts[nets[i].ID]
	}
	return nets, nil
}

func networkIDFor(key string) string {
	h := sha1.Sum([]byte("network:" + key))
	return "net_" + hex.EncodeToString(h[:4])
}

// ensureLocalHost creates or updates the local computer device record.
func (s *Service) ensureLocalHost() {
	ifaces := s.Interfaces()
	ifaceName, ip := platform.PrimaryIPv4(ifaces)
	hostname, _ := os.Hostname()
	online := true
	obs := storage.ObservedDevice{
		Hostname:    hostname,
		Category:    "computer",
		OS:          platform.OSName() + " " + runtime.GOARCH,
		Source:      "local_host",
		Confidence:  "verified",
		IsLocalHost: true,
		Online:      &online,
	}
	if net, ok := s.ActiveNetwork(); ok {
		obs.NetworkID = net.ID
	}
	for _, info := range ifaces {
		if info.Name != ifaceName {
			continue
		}
		obs.MAC = info.HardwareAddr
		obs.IPv4 = ip
		for _, v6 := range info.IPv6 {
			if parsed := parseIP(v6); parsed && !strings.HasPrefix(v6, "fe80") {
				obs.IPv6 = v6
				break
			}
		}
		obs.Subnet = info.Subnet
		obs.AccessPoint = info.SSID
		if info.IsWireless {
			obs.ConnectionType = "wifi"
		} else {
			obs.ConnectionType = "ethernet"
		}
	}
	if _, err := s.store.UpsertObserved(obs); err != nil {
		s.AddLog("monitor", "error", "monitor", "Could not initialize local device", err.Error(), "", "")
	}
}

func parseIP(s string) bool {
	return strings.Count(s, ":") >= 2 || strings.Count(s, ".") == 3
}

// Capabilities reports what this computer and build can actually do.
func (s *Service) Capabilities() []model.Capability {
	st := s.Settings()
	ifaces := s.Interfaces()
	upCount := 0
	wirelessCount := 0
	for _, i := range ifaces {
		if i.Up && !i.Loopback {
			upCount++
		}
		if i.IsWireless {
			wirelessCount++
		}
	}
	caps := []model.Capability{}
	add := func(id, name, category, status, detail, source, setup string) {
		caps = append(caps, model.Capability{ID: id, Name: name, Category: category, Status: status, Detail: detail, Source: source, Setup: setup})
	}

	if upCount > 0 {
		add("interfaces", "Network interfaces", "monitoring", model.CapAvailable, fmt.Sprintf("%d active interface(s) detected. Local addresses, gateway, and DNS are read from the OS.", upCount), "measured", "")
	} else {
		add("interfaces", "Network interfaces", "monitoring", model.CapUnavailable, "No active network interface was detected.", "measured", "Connect to Wi-Fi or Ethernet and refresh interfaces.")
	}
	add("local_traffic", "Local traffic throughput", "traffic", model.CapAvailable, "Per-interface byte and packet counters are sampled by the OS. This measures traffic that passes through this computer.", "measured", "")
	add("connections", "Connection metadata", "traffic", model.CapAvailable, "TCP/UDP connection metadata (addresses, ports, state) is read from the OS. Payloads are never captured. Process names are available for sockets owned by this user; other processes may need elevated permissions.", "measured", "")
	switch {
	case len(st.AuthorizedSubnets) == 0:
		add("device_discovery", "Device discovery", "discovery", model.CapPartial, "Passive discovery (ARP and IPv6 neighbor tables) works. Active probing is disabled until you authorize a local subnet.", "measured", "Add an authorized subnet in Networks or re-run onboarding.")
	default:
		add("device_discovery", "Device discovery", "discovery", model.CapAvailable, fmt.Sprintf("ARP, IPv6 neighbor discovery, authorized TCP probes, and reverse DNS are used on %d authorized subnet(s). Passive refresh runs every %ds.", len(st.AuthorizedSubnets), st.DiscoveryIntervalSec), "measured", "")
	}
	add("packet_capture", "Packet capture (libpcap/Npcap)", "traffic", model.CapUnavailable, "Packet capture is not enabled in this build. House Network uses OS interface counters and connection metadata, which do not need elevated privileges.", "unavailable", "Planned. Live capture needs libpcap/Npcap and a privileged helper; the UI and API will mark results from it separately.")
	add("per_device_traffic", "Per-device traffic", "traffic", model.CapRouterRequired, "Per-device throughput needs a router integration that exposes client byte counters. This computer's own traffic is measured directly; the OpenWrt adapter reports clients but not per-client byte counts.", "measured", "Connect a supported router that exposes per-client counters. Per-device values stay hidden (not zero) until a source exists.")
	add("router_integration", "Router integrations", "discovery", model.CapAvailable, "OpenWrt (ubus, read-only) is implemented. UniFi, MikroTik, pfSense, OPNsense, ASUS, and TP-Link adapters are planned and clearly marked as not implemented.", "measured", "Add an integration in Networks.")
	add("firewall_management", "Firewall management", "security", model.CapUnavailable, "No installed adapter supports reading or changing firewall rules. Firewall management is disabled instead of simulated.", "unavailable", "Requires a router adapter with documented firewall APIs.")
	add("ping", "Ping", "diagnostics", toolCapability("ping"), toolDetail("ping", "ICMP echo tests use the operating system ping tool."), "measured", toolSetup("ping", "Install the iputils-ping package (Linux) or use the built-in ping tool."))
	traceTool := "traceroute"
	if platform.CurrentOS() == "windows" {
		traceTool = "tracert"
	}
	add("traceroute", "Traceroute", "diagnostics", toolCapability(traceTool), toolDetail(traceTool, "Hop discovery uses the operating system traceroute tool."), "measured", toolSetup(traceTool, "Install traceroute (apt install traceroute or brew install traceroute)."))
	add("dns_lookup", "DNS lookup", "diagnostics", model.CapAvailable, "A, AAAA, CNAME, MX, TXT, NS, and PTR queries use the system DNS resolver.", "measured", "")
	add("speed_test", "Internet speed test", "diagnostics", model.CapAvailable, "Download, upload, latency, and jitter are measured against speed.cloudflare.com. This sends test data to an external service and runs only when you start it.", "measured", "")
	iperfOK, _ := diagnostics.IperfAvailable()
	if iperfOK {
		add("iperf3", "Local throughput test (iperf3)", "diagnostics", model.CapAvailable, "iperf3 is installed. A test also needs an iperf3 server running on the other authorized device.", "measured", "")
	} else {
		add("iperf3", "Local throughput test (iperf3)", "diagnostics", model.CapDependencyNeeded, "iperf3 is not installed on this computer.", "unavailable", "Install it with: brew install iperf3 (macOS), sudo apt install iperf3 (Debian/Ubuntu), or download it from iperf.fr.")
	}
	add("wol", "Wake-on-LAN", "tools", model.CapAvailable, "Magic packets are sent from this computer to the local broadcast address. The target device must have Wake-on-LAN enabled.", "measured", "")
	add("ssdp", "Local service discovery (SSDP)", "tools", model.CapAvailable, "Sends an SSDP M-SEARCH on the local network and lists responses. Only local multicast is used.", "measured", "")
	add("wol_public_ip", "Public IP lookup", "tools", model.CapAvailable, "Only runs when you click look up. It asks speed.cloudflare.com for your public IP address and organization.", "measured", "")
	add("wifi_scan", "Wi-Fi scanning", "wireless", wifiCapabilityStatus(s.wifiResult), wifiDetail(s.wifiResult, wirelessCount), "measured", wifiSetup(s.wifiResult))
	btStatus, btDetail := bluetoothCapability(s.btResult)
	add("bluetooth_scan", "Bluetooth discovery", "wireless", btStatus, btDetail, "measured", bluetoothSetup(btStatus))
	if st.InternetChecksEnabled {
		add("health_checks", "Internet health checks", "monitoring", model.CapAvailable, "Every 15 seconds this computer sends a small ICMP probe to the gateway and 1.1.1.1 and resolves one.one.one.one. It is passive monitoring from this computer, not a speed test.", "measured", "")
	} else {
		add("health_checks", "Internet health checks", "monitoring", model.CapUnavailable, "Passive internet checks are disabled in Settings > Privacy. No probe traffic is sent.", "unavailable", "Enable Internet checks in Settings > Privacy.")
	}
	return caps
}

func toolCapability(tool string) string {
	if platform.HasTool(tool) {
		return model.CapAvailable
	}
	return model.CapDependencyNeeded
}

func toolDetail(tool, okDetail string) string {
	if platform.HasTool(tool) {
		return okDetail
	}
	return tool + " was not found on PATH."
}

func toolSetup(tool, setup string) string {
	if platform.HasTool(tool) {
		return ""
	}
	return setup
}

func wifiCapabilityStatus(res model.WifiScanResult) string {
	switch res.Status {
	case "ok":
		return model.CapAvailable
	case "partial", "cached", "":
		return model.CapPartial
	case "permission_required":
		return model.CapPermissionNeeded
	case "unsupported_hardware":
		return model.CapUnsupportedHW
	case "unsupported_os":
		return model.CapUnsupportedOS
	case "dependency_required":
		return model.CapDependencyNeeded
	default:
		return model.CapUnavailable
	}
}

func wifiDetail(res model.WifiScanResult, wirelessCount int) string {
	if res.Message != "" {
		return res.Message
	}
	if res.Status == "idle" || res.Status == "cached" {
		if wirelessCount == 0 {
			return "No wireless interface was detected."
		}
		return "Wi-Fi scanning runs automatically using operating system tools."
	}
	return "Nearby networks are scanned with operating system tools."
}

func wifiSetup(res model.WifiScanResult) string {
	switch res.Status {
	case "permission_required":
		return "On Linux, run the monitor as a user with scan permission or install NetworkManager (nmcli). On macOS, grant Location access to Terminal or the app for Wi-Fi names."
	case "unsupported_hardware":
		return "Connect a Wi-Fi adapter to scan wireless networks."
	}
	return ""
}

func bluetoothCapability(res model.BluetoothScanResult) (string, string) {
	switch res.Status {
	case "ok", "partial":
		if res.Message != "" {
			return model.CapPartial, res.Message
		}
		return model.CapPartial, "Bluetooth devices exposed by the operating system are listed."
	case "dependency_required":
		return model.CapDependencyNeeded, res.Message
	case "unsupported_hardware":
		return model.CapUnsupportedHW, res.Message
	case "unavailable":
		return model.CapUnavailable, res.Message
	case "unsupported_os":
		return model.CapUnsupportedOS, res.Message
	}
	return model.CapPartial, "Bluetooth scanning starts when you press Scan. Operating system permissions may limit which devices are visible."
}

func bluetoothSetup(status string) string {
	if status == model.CapDependencyNeeded {
		return "Install BlueZ (bluetoothctl) and start the bluetooth service."
	}
	return ""
}

// SystemInfo returns detailed runtime, storage, and permission information.
func (s *Service) SystemInfo() model.SystemInfo {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	hostname, _ := os.Hostname()
	info := model.SystemInfo{
		Version:        config.Version,
		BackendVersion: config.Version,
		OS:             platform.OSName(),
		Arch:           platform.CurrentArch(),
		Hostname:       hostname,
		DataDir:        s.cfg.DataDir,
		DBPath:         s.store.Path(),
		DBSizeBytes:    s.store.DBSizeBytes(),
		SchemaVersion:  s.store.SchemaVersion(),
		UptimeSec:      int64(time.Since(s.startedAt).Seconds()),
		Elevated:       platform.IsElevated(),
		KeyringStatus:  "os_keychain",
		Capabilities:   s.Capabilities(),
		Interfaces:     s.Interfaces(),
		Dependencies:   map[string]bool{},
	}
	if err := s.store.Ping(); err == nil {
		info.DBStatus = "ok"
	} else {
		info.DBStatus = "error: " + err.Error()
	}
	if ifo, err := host.InfoWithContext(ctx); err == nil && ifo != nil {
		info.UptimeSec = int64(time.Since(s.startedAt).Seconds())
	}
	if pcts, err := cpu.PercentWithContext(ctx, 120*time.Millisecond, false); err == nil && len(pcts) > 0 {
		info.CPUUsagePct = pcts[0]
	}
	if cores, err := cpu.Counts(true); err == nil {
		info.CPUCores = cores
	}
	if vm, err := mem.VirtualMemoryWithContext(ctx); err == nil && vm != nil {
		info.MemUsedBytes = vm.Used
		info.MemTotalBytes = vm.Total
	}
	if p, err := gproc.NewProcess(int32(os.Getpid())); err == nil {
		if mi, err := p.MemoryInfoWithContext(ctx); err == nil && mi != nil {
			info.ProcessMemBytes = mi.RSS
		}
	}
	for _, tool := range []string{"ping", "traceroute", "tracert", "iperf3", "bluetoothctl", "nmcli", "iw", "iwgetid", "networksetup", "scutil", "system_profiler", "airport", "netsh", "powershell", "route", "ip", "ndp"} {
		if platform.HasTool(tool) {
			info.Dependencies[tool] = true
			continue
		}
		// The legacy airport tool is not on PATH.
		if tool == "airport" {
			if _, err := os.Stat("/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport"); err == nil {
				info.Dependencies[tool] = true
			}
			continue
		}
	}
	info.Permissions = s.permissions()
	return info
}

func (s *Service) permissions() []model.PermissionInfo {
	out := []model.PermissionInfo{}
	elevated := platform.IsElevated()
	if elevated {
		out = append(out, model.PermissionInfo{Name: "Administrator / root privileges", Status: "granted", Detail: "The monitor service is running with elevated privileges."})
	} else {
		out = append(out, model.PermissionInfo{Name: "Administrator / root privileges", Status: "not_granted", Detail: "Not required for the core features. Needed only for optional privileged operations such as future packet capture.", Setup: "Run the privileged helper as administrator only if you enable a feature that asks for it. Do not run the whole app as root."})
	}
	out = append(out, model.PermissionInfo{Name: "Local network access (macOS 15+)", Status: "check_os", Detail: "macOS may ask for Local Network permission the first time House Network probes devices. Allow it in System Settings > Privacy & Security > Local Network for the best discovery results.", Setup: "System Settings > Privacy & Security > Local Network."})
	out = append(out, model.PermissionInfo{Name: "Wi-Fi scanning / Location", Status: "check_os", Detail: "macOS requires Location access for Wi-Fi network names, and Windows requires Location access for Wi-Fi scanning. Without it, SSIDs may be hidden or missing.", Setup: "Grant Location access to House Network in system settings."})
	out = append(out, model.PermissionInfo{Name: "Bluetooth", Status: "check_os", Detail: "Bluetooth discovery lists devices exposed by the operating system. Access may be limited by OS privacy controls.", Setup: "Grant Bluetooth permission if the OS prompts."})
	out = append(out, model.PermissionInfo{Name: "Packet capture (libpcap/Npcap)", Status: "not_available", Detail: "Packet capture is not part of this build, so no capture permission is requested.", Setup: "Install libpcap (macOS/Linux) or Npcap (Windows) when packet capture support is added."})
	return out
}

// Bootstrap returns the initial payload consumed by the web interface.
func (s *Service) Bootstrap() model.Bootstrap {
	hostname, _ := os.Hostname()
	nets, _ := s.store.ListNetworks()
	if nets == nil {
		nets = []model.NetworkProfile{}
	}
	liveNet, hasLive := s.ActiveNetwork()
	connected := map[string]bool{}
	for _, i := range s.Interfaces() {
		if i.Up && !i.Loopback {
			connected[i.Name] = true
		}
	}
	counts := s.store.DeviceCountsByNetwork()
	for i := range nets {
		nets[i].Connected = connected[nets[i].Interface] && hasLive && liveNet.Interface == nets[i].Interface
		nets[i].DeviceCount = counts[nets[i].ID]
	}
	st := s.Settings()
	return model.Bootstrap{
		TS:             storage.Now(),
		Version:        config.Version,
		OS:             platform.OSName(),
		Arch:           platform.CurrentArch(),
		Hostname:       hostname,
		OnboardingDone: st.OnboardingComplete,
		Interfaces:     s.Interfaces(),
		Networks:       nets,
		Settings:       st,
		Capabilities:   s.Capabilities(),
		Counts:         s.Counts(),
		Monitoring:     s.MonitoringState(),
		Health:         s.Health(),
		RouterAdapters: routers.ListAdapters(),
		KeyringStatus:  "os_keychain",
	}
}

// ParseSettingsPatch merges a JSON object patch into the current settings.
func (s *Service) ParseSettingsPatch(patch []byte) (model.Settings, map[string]json.RawMessage, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(patch, &fields); err != nil {
		return model.Settings{}, nil, errors.New("settings patch must be a JSON object")
	}
	current := s.Settings()
	if raw, ok := fields["onboardingComplete"]; ok {
		_ = raw
		delete(fields, "onboardingComplete")
	}
	// Apply only known keys by merging onto the current settings value.
	merged := current
	if err := json.Unmarshal(patch, &merged); err != nil {
		return model.Settings{}, nil, fmt.Errorf("invalid settings values: %w", err)
	}
	merged.OnboardingComplete = current.OnboardingComplete
	return merged, fields, nil
}
