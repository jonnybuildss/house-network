package monitor

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/discovery"
	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
	"github.com/jonnybuildss/house-network/services/monitor/internal/security"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
	"github.com/jonnybuildss/house-network/services/monitor/internal/wifi"
)

// sampleOnce takes one traffic sample and publishes a live tick.
func (s *Service) sampleOnce() {
	if s.paused.Load() {
		return
	}
	ifaces := s.Interfaces()
	st := s.Settings()
	monitored := map[string]bool{}
	for _, n := range st.MonitoredInterfaces {
		monitored[n] = true
	}
	live, totals, rows, ok := s.sampler.Sample(ifaces, monitored)
	if !ok {
		s.capMu.Lock()
		recent := time.Since(s.lastSampleErrAt) < 60*time.Second
		if !recent {
			s.lastSampleErrAt = time.Now()
		}
		s.capMu.Unlock()
		if !recent {
			s.AddLog("monitor", "warning", "traffic", "Traffic counters are temporarily unavailable", "The operating system did not return interface counters.", "", "")
			s.raiseAlert(model.AlertMonitoringError, "Traffic sampling failed", "The OS did not return interface counters. Monitoring will retry automatically.", "", "", "sampling_error", nil)
		}
		return
	}
	now := time.Now().UTC()

	s.pendingMu.Lock()
	s.pendingSamples = append(s.pendingSamples, rows...)
	s.sampleCounter++
	flush := s.sampleCounter >= 5
	if flush {
		s.sampleCounter = 0
	}
	s.pendingMu.Unlock()

	if flush {
		s.flushSamples(false)
	}
	s.checkBandwidthRule(totals)
	s.publishSnapshot(live, totals)
	_ = now
}

// flushSamples writes buffered samples and updates the local host device.
func (s *Service) flushSamples(force bool) {
	s.pendingMu.Lock()
	rows := s.pendingSamples
	if len(rows) == 0 {
		s.pendingMu.Unlock()
		return
	}
	if !force && len(rows) == 0 {
		s.pendingMu.Unlock()
		return
	}
	s.pendingSamples = nil
	s.pendingMu.Unlock()

	if err := s.store.InsertTrafficSamples(rows); err != nil {
		s.AddLog("database", "error", "storage", "Could not store traffic samples", err.Error(), "", "")
		return
	}
	live, _, _ := s.sampler.Last()
	var dl, ul float64
	monitoredCount := 0
	for _, l := range live {
		if l.IsMonitored {
			dl += l.RxBps
			ul += l.TxBps
			monitoredCount++
		}
	}
	var addRx, addTx uint64
	for _, r := range rows {
		addRx += r.RxBytes
		addTx += r.TxBytes
	}
	s.connMu.Lock()
	activeConns := s.activeConns
	s.connMu.Unlock()
	if err := s.store.UpdateLocalHost(dl, ul, addRx, addTx, activeConns); err != nil {
		return
	}
	dlp, ulp := dl, ul
	_ = s.store.AddDeviceHistory(storage.LocalHostDeviceID, true, &dlp, &ulp, nil)
	s.invalidateCounts()
}

// collectConnections snapshots local connection metadata.
func (s *Service) collectConnections(ctx context.Context) {
	st := s.Settings()
	if !st.MetadataCollection {
		return
	}
	localIPs := map[string]string{}
	for _, info := range s.Interfaces() {
		for _, ip := range info.IPv4 {
			localIPs[ip] = info.Name
		}
	}
	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	obs, err := s.connCollector.Collect(cctx, st.ConnectionResolveDNS, localIPs)
	if err != nil {
		s.capMu.Lock()
		recent := time.Since(s.lastConnErrAt) < 120*time.Second
		if !recent {
			s.lastConnErrAt = time.Now()
		}
		s.capMu.Unlock()
		if !recent {
			s.AddLog("monitor", "warning", "connections", "Could not read connection metadata", err.Error(), "", "")
		}
		return
	}
	if _, err := s.store.ApplyConnectionSnapshot(obs); err != nil {
		s.AddLog("database", "error", "storage", "Could not store connection metadata", err.Error(), "", "")
		return
	}
	s.connMu.Lock()
	s.activeConns = len(obs)
	changed := s.lastConnCount != len(obs)
	s.lastConnCount = len(obs)
	s.connMu.Unlock()
	if changed {
		s.hub.Publish("connections", map[string]any{"active": len(obs)})
	}
}

// passiveDiscovery refreshes device state from neighbor tables.
func (s *Service) passiveDiscovery(ctx context.Context) {
	ifaces := s.Interfaces()
	st := s.Settings()
	netID := ""
	gateway := ""
	if net, ok := s.ActiveNetwork(); ok {
		netID = net.ID
		gateway = net.Gateway
	}
	obs := discovery.ObservePassive(ctx, ifaces, netID, gateway)
	start := time.Now()
	for _, o := range obs {
		s.applyObservation(o)
	}
	s.refreshLocalHostNetwork()
	cutoffSec := st.DiscoveryIntervalSec * 3
	if cutoffSec < 150 {
		cutoffSec = 150
	}
	cutoff := storage.FormatTime(time.Now().Add(-time.Duration(cutoffSec) * time.Second))
	if stale, err := s.store.MarkStaleDevicesOffline(cutoff, storage.LocalHostDeviceID); err == nil {
		for _, d := range stale {
			s.AddLog("device", "info", "discovery", "Device went offline: "+d.Name, fmt.Sprintf("lastSeen=%s", d.LastSeen), d.ID, d.NetworkID)
			s.hub.Publish("device", map[string]any{"id": d.ID, "event": "offline"})
			if d.Trusted && !d.IsLocalHost {
				s.raiseAlert(model.AlertTrustedDeviceOffline, "Trusted device offline", fmt.Sprintf("%s (%s) is no longer visible on the network.", d.Name, deviceLabel(d)), d.ID, d.NetworkID, "trusted_offline:"+d.ID, map[string]any{"mac": d.MAC, "ipv4": d.IPv4})
			}
		}
	}
	_ = start
	s.invalidateCounts()
	s.hub.Publish("devices", map[string]any{"passive": true, "observed": len(obs)})
}

func (s *Service) refreshLocalHostNetwork() {
	net, ok := s.ActiveNetwork()
	if !ok {
		return
	}
	ifaces := s.Interfaces()
	_, ip := platform.PrimaryIPv4(ifaces)
	if ip == "" {
		return
	}
	online := true
	s.applyObservation(storage.ObservedDevice{
		IsLocalHost: true,
		Online:      &online,
		NetworkID:   net.ID,
		IPv4:        ip,
		Source:      "local_host",
		Confidence:  "verified",
	})
}

func deviceLabel(d model.Device) string {
	if d.IPv4 != "" {
		return d.IPv4
	}
	if d.MAC != "" {
		return d.MAC
	}
	return d.ID
}

// applyObservation merges one observation and emits derived events, alerts, and findings.
func (s *Service) applyObservation(obs storage.ObservedDevice) {
	st := s.Settings()
	netID := ""
	netName := ""
	gateway := ""
	if net, ok := s.ActiveNetwork(); ok {
		netID = net.ID
		netName = net.Name
		gateway = net.Gateway
	}
	if obs.NetworkID == "" {
		obs.NetworkID = netID
	}
	if obs.Subnet == "" && obs.IPv4 != "" {
		if subnet, iface := discovery.SubnetForIP(s.Interfaces(), obs.IPv4); subnet != "" {
			obs.Subnet = subnet
			if obs.ConnectionType == "" || obs.ConnectionType == "unknown" {
				if iface != nil && iface.IsWireless {
					obs.ConnectionType = "wifi"
					obs.AccessPoint = iface.SSID
				} else if iface != nil {
					obs.ConnectionType = "ethernet"
				}
			}
		}
	}
	if !obs.IsLocalHost && gateway != "" && obs.IPv4 == gateway && obs.Category == "" {
		obs.Category = "router"
	}
	if obs.Category == "" && obs.MAC != "" {
		obs.Category = discovery.InferCategory(obs.Hostname, obs.Manufacturer, nil)
	}
	obs.Confidence = confidenceForSource(obs.Source, obs.Confidence)

	change, err := s.store.UpsertObserved(obs)
	if err != nil {
		return
	}
	d := change.Device
	if change.Created {
		s.invalidateCounts()
		s.AddLog("device", "info", obs.Source, "New device discovered: "+d.Name, fmt.Sprintf("ip=%s mac=%s type=%s source=%s", d.IPv4, d.MAC, d.Category, d.Source), d.ID, d.NetworkID)
		s.hub.Publish("device", map[string]any{"id": d.ID, "event": "created"})
		if !d.IsLocalHost {
			s.raiseAlert(model.AlertNewDevice, "New device discovered", fmt.Sprintf("%s (%s) was added to the device inventory.", d.Name, deviceLabel(d)), d.ID, d.NetworkID, "new_device:"+d.ID, map[string]any{"ipv4": d.IPv4, "mac": d.MAC, "source": d.Source})
			s.upsertFinding(security.NewDeviceFinding(d))
			if d.RandomizedMAC {
				s.upsertFinding(security.RandomizedMACFinding(d))
			}
		}
	}
	if change.IPChanged {
		s.AddLog("device", "info", obs.Source, "IP address changed for "+d.Name, fmt.Sprintf("%s -> %s", change.PreviousIP, d.IPv4), d.ID, d.NetworkID)
	}
	if change.BecameOnline {
		s.AddLog("device", "info", obs.Source, "Device connected: "+d.Name, fmt.Sprintf("ip=%s mac=%s", d.IPv4, d.MAC), d.ID, d.NetworkID)
		s.hub.Publish("device", map[string]any{"id": d.ID, "event": "online"})
		if !d.Trusted && !d.IsLocalHost {
			s.raiseAlert(model.AlertUnknownDevice, "Unknown device connected", fmt.Sprintf("%s (%s) is online and is not marked as trusted.", d.Name, deviceLabel(d)), d.ID, d.NetworkID, "unknown_device:"+d.ID, map[string]any{"ipv4": d.IPv4, "mac": d.MAC})
			s.upsertFinding(security.UnknownDeviceFinding(d, netName))
		} else if d.Trusted && !d.IsLocalHost {
			s.raiseAlert(model.AlertTrustedDeviceOnline, "Trusted device online", fmt.Sprintf("%s (%s) returned to the network.", d.Name, deviceLabel(d)), d.ID, d.NetworkID, "trusted_online:"+d.ID, map[string]any{"ipv4": d.IPv4, "mac": d.MAC})
			if !change.Created {
				s.resolveFinding(security.RuleUnknownDevice, d.ID, d.NetworkID)
			}
		}
	}
	_ = st
}

func confidenceForSource(source, given string) string {
	if given != "" {
		return given
	}
	switch source {
	case "router":
		return "verified"
	case "local_host":
		return "verified"
	case "scan":
		return "observed"
	case "arp":
		return "observed"
	}
	return "inferred"
}

// StartScan begins an authorized active discovery scan on configured subnets.
func (s *Service) StartScan(kind string) (model.ScanState, error) {
	st := s.Settings()
	subnets := s.effectiveAuthorizedSubnets(st)
	if len(subnets) == 0 {
		return s.ScanState(), errors.New("no authorized subnets are configured; add a local subnet in onboarding or in a network profile first")
	}
	s.scanMu.Lock()
	if s.scan.Running {
		cur := s.scan
		s.scanMu.Unlock()
		return cur, errors.New("a scan is already running")
	}
	ctx, cancel := context.WithCancel(s.ctx)
	if s.ctx == nil {
		ctx, cancel = context.WithCancel(context.Background())
	}
	s.scanCancel = cancel
	s.scan = model.ScanState{Running: true, Kind: kind, StartedAt: storage.Now(), Message: "Starting scan on " + strings.Join(subnets, ", ")}
	s.scanMu.Unlock()

	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		defer cancel()
		s.runScan(ctx, subnets)
	}()
	return s.ScanState(), nil
}

// CancelScan cancels a running scan.
func (s *Service) CancelScan() {
	s.scanMu.Lock()
	cancel := s.scanCancel
	s.scanMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

// ScanState returns a copy of the scan state.
func (s *Service) ScanState() model.ScanState {
	s.scanMu.Lock()
	defer s.scanMu.Unlock()
	return s.scan
}

func (s *Service) updateScan(fn func(*model.ScanState)) {
	s.scanMu.Lock()
	fn(&s.scan)
	cur := s.scan
	s.scanMu.Unlock()
	s.hub.Publish("scan", cur)
}

func (s *Service) runScan(ctx context.Context, subnets []string) {
	started := time.Now()
	net, _ := s.ActiveNetwork()
	// Refresh the interface cache before scanning.
	s.refreshInterfaces()
	totalObs := 0
	var lastErr error
	for i, subnet := range subnets {
		if ctx.Err() != nil {
			break
		}
		label := fmt.Sprintf("Scanning %s (%d/%d)", subnet, i+1, len(subnets))
		s.updateScan(func(st *model.ScanState) { st.Message = label })
		lastProgress := time.Now()
		obs, err := discovery.ActiveScan(ctx, subnet, func(done, total, found int) {
			if time.Since(lastProgress) < 400*time.Millisecond && done < total {
				return
			}
			lastProgress = time.Now()
			s.updateScan(func(st *model.ScanState) {
				st.Scanned = done
				st.Total = total
				st.Found = found
				st.Message = fmt.Sprintf("%s — %d/%d hosts probed, %d responding", label, done, total, found)
			})
		})
		if err != nil {
			lastErr = err
			continue
		}
		for _, o := range obs {
			o.NetworkID = ""
			if net.ID != "" {
				o.NetworkID = net.ID
			}
			s.applyObservation(o)
		}
		totalObs += len(obs)
	}
	// Mark devices offline if they were not seen recently.
	cutoff := storage.FormatTime(started.Add(-30 * time.Second))
	if stale, err := s.store.MarkStaleDevicesOffline(cutoff, storage.LocalHostDeviceID); err == nil {
		for _, d := range stale {
			s.hub.Publish("device", map[string]any{"id": d.ID, "event": "offline"})
		}
	}
	s.invalidateCounts()
	s.refreshLocalHostNetwork()
	doneAt := storage.Now()
	s.scanMu.Lock()
	s.scan.Running = false
	s.scan.FinishedAt = doneAt
	if ctx.Err() != nil {
		s.scan.Message = "Scan cancelled."
	} else if lastErr != nil && totalObs == 0 {
		s.scan.Message = "Scan failed: " + lastErr.Error()
	} else {
		s.scan.Message = fmt.Sprintf("Scan complete: %d hosts responded on %d subnet(s).", totalObs, len(subnets))
		s.scan.Found = totalObs
	}
	final := s.scan
	s.scanMu.Unlock()
	s.hub.Publish("scan", final)
	if ctx.Err() != nil {
		s.AddLog("discovery", "info", "scan", "Network scan cancelled", strings.Join(subnets, ", "), "", "")
	} else if lastErr != nil && totalObs == 0 {
		s.AddLog("discovery", "warning", "scan", "Network scan failed", lastErr.Error(), "", "")
	} else {
		s.AddLog("discovery", "info", "scan", "Network scan complete", fmt.Sprintf("subnets=%s respondingHosts=%d durationMs=%d", strings.Join(subnets, ","), totalObs, time.Since(started).Milliseconds()), "", "")
	}
	s.hub.Publish("devices", map[string]any{"scan": true})
}

// StartBluetoothScan starts one Bluetooth refresh/scan in the background.
func (s *Service) StartBluetoothScan() model.BluetoothScanResult {
	s.btMu.Lock()
	if s.btRunning {
		s.btMu.Unlock()
		return s.btResult
	}
	s.btRunning = true
	s.btLastAttempt = time.Now()
	s.btResult.Scanning = true
	s.btResult.Status = "scanning"
	s.btResult.Message = "Scanning for Bluetooth devices…"
	cur := s.btResult
	s.btMu.Unlock()
	s.hub.Publish("bluetooth", cur)

	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		ctx, cancel := context.WithTimeout(s.ctxOrBackground(), 30*time.Second)
		defer cancel()
		st := s.Settings()
		res := s.btScanner.Refresh(ctx, st.BluetoothScanDurationSec)
		if len(res.Devices) > 0 {
			created, err := s.store.UpsertBluetoothDevices(res.Devices)
			if err != nil {
				s.AddLog("database", "error", "bluetooth", "Could not store Bluetooth devices", err.Error(), "", "")
			}
			for _, d := range created {
				s.AddLog("bluetooth", "info", "bluetooth", "Bluetooth device discovered: "+btDisplayName(d), fmt.Sprintf("address=%s type=%s connected=%v", d.Address, d.Type, d.Connected), "", "")
				s.raiseAlert(model.AlertBluetoothDevice, "Bluetooth device discovered", fmt.Sprintf("%s was discovered near this computer.", btDisplayName(d)), "", "", "bt_device:"+d.ID, map[string]any{"id": d.ID, "address": d.Address})
			}
		}
		if all, err := s.store.ListBluetoothDevices(); err == nil {
			res.Devices = all
		}
		s.btMu.Lock()
		s.btRunning = false
		res.Scanning = false
		s.btResult = res
		s.btMu.Unlock()
		s.invalidateCounts()
		s.hub.Publish("bluetooth", res)
		if res.Status == "ok" || res.Status == "partial" {
			if len(res.Devices) > 0 || len(res.Adapters) > 0 {
				s.AddLog("bluetooth", "info", "bluetooth", "Bluetooth scan complete", fmt.Sprintf("devices=%d adapters=%d status=%s", len(res.Devices), len(res.Adapters), res.Status), "", "")
			}
		}
	}()
	return cur
}

func btDisplayName(d model.BluetoothDevice) string {
	if d.Name != "" {
		return d.Name
	}
	if d.Address != "" {
		return d.Address
	}
	return d.ID
}

// BluetoothResult returns the cached Bluetooth state with stored devices merged.
func (s *Service) BluetoothResult() model.BluetoothScanResult {
	s.btMu.RLock()
	res := s.btResult
	s.btMu.RUnlock()
	if devs, err := s.store.ListBluetoothDevices(); err == nil {
		res.Devices = devs
	}
	if res.Devices == nil {
		res.Devices = []model.BluetoothDevice{}
	}
	if res.Adapters == nil {
		res.Adapters = []model.BluetoothAdapter{}
	}
	if res.Source == "" {
		res.Source = "os"
	}
	return res
}

// scanWifi triggers one Wi-Fi scan, stores results, and evaluates wireless rules.
func (s *Service) scanWifi(ctx context.Context) {
	cctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	res := s.wifiScanner.Scan(cctx)
	s.wifiMu.Lock()
	s.wifiResult = res
	s.wifiScanAt = time.Now()
	s.wifiMu.Unlock()
	if res.Status == "ok" || res.Status == "partial" {
		if err := s.store.SaveWifiScan(res.ScannedAt, res.Networks, res.Source); err != nil {
			s.AddLog("database", "error", "wifi", "Could not store Wi-Fi observations", err.Error(), "", "")
		}
	}
	s.evaluateWifi(res)
	s.hub.Publish("wifi", map[string]any{"scannedAt": res.ScannedAt, "status": res.Status, "networks": len(res.Networks)})
}

// ScanWifiNow runs a scan synchronously (used by the API when the user refreshes)
// and falls back to the cached result if a scan is already running.
func (s *Service) ScanWifiNow(ctx context.Context) model.WifiScanResult {
	if !s.tryStart(&s.wifiRunning) {
		return s.WifiResult()
	}
	defer s.clearRunning(&s.wifiRunning)
	cctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	s.scanWifi(cctx)
	return s.WifiResult()
}

// WifiResult returns the cached scan result.
func (s *Service) WifiResult() model.WifiScanResult {
	s.wifiMu.RLock()
	defer s.wifiMu.RUnlock()
	res := s.wifiResult
	res.Networks = append([]model.WifiNetwork{}, s.wifiResult.Networks...)
	if res.Networks == nil {
		res.Networks = []model.WifiNetwork{}
	}
	return res
}

func (s *Service) evaluateWifi(res model.WifiScanResult) {
	net, hasNet := s.ActiveNetwork()
	netID := ""
	if hasNet {
		netID = net.ID
	}
	var connected *model.WifiNetwork
	for i := range res.Networks {
		if res.Networks[i].Connected {
			connected = &res.Networks[i]
			break
		}
	}
	if connected == nil {
		return
	}
	st := s.Settings()
	if hasNet {
		net.SSID = connected.SSID
		net.BSSID = connected.BSSID
		net.Security = connected.Security
		net.Signal = connected.SignalDbm
		if net.ConnectionType == "wifi" || net.Interface != "" {
			_, _ = s.store.SaveNetwork(net)
		}
	}
	if wifi.IsWeakSecurity(connected.Security) {
		ssid := connected.SSID
		if ssid == "" {
			ssid = "hidden network"
		}
		s.upsertFinding(security.WeakWifiSecurityFinding(connected.SSID, connected.Security, netID, connected.BSSID))
		s.raiseAlert(model.AlertWifiWeakSecurity, "Weak Wi-Fi security", fmt.Sprintf("Connected network %q uses %s.", ssid, connected.Security), "", netID, "wifi_weak_security:"+netID, map[string]any{"security": connected.Security, "bssid": connected.BSSID})
	} else {
		s.resolveFinding(security.RuleWeakWifiSecurity, "", netID)
	}
	if connected.SignalDbm != nil {
		rule, ok := st.AlertRules[model.AlertWeakWifiSignal]
		if ok && rule.Enabled && *connected.SignalDbm <= rule.Threshold {
			s.raiseAlert(model.AlertWeakWifiSignal, "Weak Wi-Fi signal", fmt.Sprintf("Connected signal is %.0f dBm (threshold %.0f dBm) on %s.", *connected.SignalDbm, rule.Threshold, wifiDisplaySSID(connected.SSID)), "", netID, "weak_wifi_signal:"+netID, map[string]any{"signalDbm": *connected.SignalDbm, "thresholdDbm": rule.Threshold, "ssid": connected.SSID})
		}
	}
}

func wifiDisplaySSID(ssid string) string {
	if ssid == "" {
		return "hidden network"
	}
	return ssid
}
