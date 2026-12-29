package monitor

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/diagnostics"
	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

// TimeRange is a parsed time range with a storage resolution.
type TimeRange struct {
	Key        string
	From       time.Time
	To         time.Time
	Resolution string
}

// ParseTimeRange validates a range key and optional custom bounds.
func ParseTimeRange(key, fromStr, toStr string, now time.Time) (TimeRange, error) {
	key = strings.ToLower(strings.TrimSpace(key))
	if key == "" {
		key = "15m"
	}
	now = now.UTC()
	tr := TimeRange{Key: key}
	switch key {
	case "1m":
		tr.From = now.Add(-time.Minute)
	case "5m":
		tr.From = now.Add(-5 * time.Minute)
	case "15m":
		tr.From = now.Add(-15 * time.Minute)
	case "1h":
		tr.From = now.Add(-time.Hour)
	case "24h":
		tr.From = now.Add(-24 * time.Hour)
	case "7d":
		tr.From = now.Add(-7 * 24 * time.Hour)
	case "30d":
		tr.From = now.Add(-30 * 24 * time.Hour)
	case "custom":
		f, err := time.Parse(time.RFC3339, fromStr)
		if err != nil {
			return tr, errors.New("custom range needs 'from' in RFC3339 format")
		}
		t, err := time.Parse(time.RFC3339, toStr)
		if err != nil {
			return tr, errors.New("custom range needs 'to' in RFC3339 format")
		}
		if !t.After(f) {
			return tr, errors.New("'to' must be after 'from'")
		}
		if t.Sub(f) > 370*24*time.Hour {
			return tr, errors.New("custom range cannot exceed 370 days")
		}
		tr.From, tr.To = f.UTC(), t.UTC()
		tr.Resolution = storage.ResolutionForSpan(tr.To.Sub(tr.From))
		return tr, nil
	default:
		return tr, fmt.Errorf("unknown range %q", key)
	}
	tr.To = now
	tr.Resolution = storage.ResolutionForSpan(tr.To.Sub(tr.From))
	return tr, nil
}

// topConsumers builds the per-device bandwidth leaderboard from measured values.
func (s *Service) topConsumers() ([]model.TopConsumer, bool) {
	devices, err := s.store.ListDevices()
	if err != nil {
		return []model.TopConsumer{}, false
	}
	var measuredBytes uint64
	perDeviceAvailable := false
	measured := make([]model.Device, 0, len(devices))
	for _, d := range devices {
		has := d.DownloadBps != nil || d.UploadBps != nil || d.TotalRxBytes+d.TotalTxBytes > 0
		if !has {
			continue
		}
		measured = append(measured, d)
		measuredBytes += d.TotalRxBytes + d.TotalTxBytes
		if !d.IsLocalHost && (d.DownloadBps != nil || d.UploadBps != nil) {
			perDeviceAvailable = true
		}
	}
	out := make([]model.TopConsumer, 0, len(measured))
	for _, d := range measured {
		c := model.TopConsumer{
			DeviceID:   d.ID,
			Name:       d.Name,
			IPv4:       d.IPv4,
			Category:   d.Category,
			TotalBytes: d.TotalRxBytes + d.TotalTxBytes,
			Source:     "measured",
			Available:  true,
		}
		if d.DownloadBps != nil {
			c.DownloadBps = *d.DownloadBps
		}
		if d.UploadBps != nil {
			c.UploadBps = *d.UploadBps
		}
		if d.IsLocalHost {
			c.Source = "local_host"
		} else if d.Source == "router" {
			c.Source = "router"
		}
		if measuredBytes > 0 {
			c.SharePct = round1(float64(c.TotalBytes) / float64(measuredBytes) * 100)
		}
		out = append(out, c)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].TotalBytes != out[j].TotalBytes {
			return out[i].TotalBytes > out[j].TotalBytes
		}
		return out[i].DownloadBps+out[i].UploadBps > out[j].DownloadBps+out[j].UploadBps
	})
	if len(out) > 10 {
		out = out[:10]
	}
	return out, perDeviceAvailable
}

func (s *Service) networkSummary(totals model.TrafficPoint) model.NetworkSummary {
	sum := model.NetworkSummary{
		DNS:                 []string{},
		MonitoringSources:   []string{},
		MonitoredInterfaces: []string{},
	}
	net, hasNet := s.ActiveNetwork()
	st := s.Settings()
	sum.MonitoredInterfaces = st.MonitoredInterfaces
	if hasNet {
		sum.NetworkID = net.ID
		sum.Name = net.Name
		sum.SSID = net.SSID
		sum.BSSID = net.BSSID
		sum.Gateway = net.Gateway
		sum.Subnet = net.Subnet
		sum.ConnectionType = net.ConnectionType
		sum.Interface = net.Interface
		sum.DNS = net.DNS
	}
	ifaces := s.Interfaces()
	_, ip := platformPrimaryIPv4(ifaces)
	sum.LocalIP = ip
	if sum.Gateway == "" || sum.Subnet == "" || len(sum.DNS) == 0 {
		for _, i := range ifaces {
			if i.Name != sum.Interface && !i.IsDefault {
				continue
			}
			if sum.Gateway == "" {
				sum.Gateway = i.DefaultGateway
			}
			if sum.Subnet == "" {
				sum.Subnet = i.Subnet
			}
			if len(sum.DNS) == 0 {
				sum.DNS = i.DNS
			}
			if sum.SSID == "" && i.SSID != "" {
				sum.SSID = i.SSID
			}
		}
	}
	s.pubMu.RLock()
	sum.PublicIP = s.publicIP.IP
	if s.publicIP.CheckedAt != "" {
		sum.PublicIPCheckedAt = s.publicIP.CheckedAt
	}
	sum.ISP = s.publicIP.ISP
	s.pubMu.RUnlock()
	if sum.DNS == nil {
		sum.DNS = []string{}
	}

	// Describe monitoring coverage honestly based on actual sources.
	caps := s.Capabilities()
	capByID := map[string]model.Capability{}
	for _, c := range caps {
		capByID[c.ID] = c
	}
	sum.MonitoringSources = append(sum.MonitoringSources, "Interface counters (this computer)")
	if st.MetadataCollection {
		sum.MonitoringSources = append(sum.MonitoringSources, "Connection metadata (this computer)")
	}
	if c, ok := capByID["device_discovery"]; ok && c.Status != model.CapUnavailable {
		sum.MonitoringSources = append(sum.MonitoringSources, "Neighbor discovery and authorized scans")
	}
	routers, _ := s.store.ListRouterIntegrations()
	routerConnected := false
	for _, r := range routers {
		if r.Enabled && r.State == "connected" {
			routerConnected = true
			sum.MonitoringSources = append(sum.MonitoringSources, "Router integration: "+r.Name)
		}
	}
	if routerConnected {
		sum.Coverage = "This computer's traffic is measured directly. Device list and status also come from the connected router. Per-device traffic is measured only if your router integration reports it."
	} else {
		sum.Coverage = "This computer's traffic is measured directly and local devices are discovered on authorized subnets. Traffic of other devices is not visible from this computer alone and needs a supported router integration."
	}
	_ = totals
	return sum
}

func platformPrimaryIPv4(ifaces []platformInterfaceList) (string, string) {
	// type alias trick avoided: implemented below with explicit loop
	for _, i := range ifaces {
		if i.IsDefault && i.Up && len(i.IPv4) > 0 && i.IsVPN == false {
			return i.Name, i.IPv4[0]
		}
	}
	for _, i := range ifaces {
		if i.Loopback || !i.Up || i.IsVPN || len(i.IPv4) == 0 {
			continue
		}
		return i.Name, i.IPv4[0]
	}
	return "", ""
}

// Overview builds the Overview dashboard payload.
func (s *Service) Overview(rangeKey, fromStr, toStr string) (model.Overview, error) {
	tr, err := ParseTimeRange(rangeKey, fromStr, toStr, time.Now())
	if err != nil {
		return model.Overview{}, err
	}
	from, to := storage.FormatTime(tr.From), storage.FormatTime(tr.To)
	res := model.Overview{
		TS:         storage.Now(),
		Range:      tr.Key,
		Counts:     s.Counts(),
		Monitoring: s.MonitoringState(),
		Health:     s.Health(),
	}
	live, totals, _ := s.sampler.Last()
	res.Totals = totals
	summary, err := s.store.QueryTrafficSummary(tr.Resolution, from, to, "")
	if err != nil {
		return res, err
	}
	summary.Range = tr.Key
	summary.CurrentRxBps = totals.RxBps
	summary.CurrentTxBps = totals.TxBps
	summary.ActiveConnections = res.Counts.ActiveConnections
	s.applyAveragePPS(&summary, tr)
	res.Traffic = summary

	points, err := s.store.QueryTrafficSeries(tr.Resolution, from, to, "", 240)
	if err != nil {
		return res, err
	}
	res.Series = model.TrafficSeries{Range: tr.Key, Resolution: tr.Resolution, Points: points, Source: "measured"}
	res.TopConsumers, res.PerDeviceAvailable = s.topConsumers()
	if logs, err := s.store.ListLogs(storage.LogFilter{Limit: 12}); err == nil {
		res.RecentActivity = logs
	} else {
		res.RecentActivity = []model.ActivityLog{}
	}
	res.Summary = s.networkSummary(totals)
	_ = live
	return res, nil
}

func (s *Service) applyAveragePPS(sum *model.TrafficSummary, tr TimeRange) {
	if sum.Samples == 0 {
		return
	}
	intervalSec := float64(s.Settings().TrafficSampleIntervalSec)
	if tr.Resolution != "raw" {
		intervalSec = 60
		if tr.Resolution == "hour" {
			intervalSec = 3600
		} else if tr.Resolution == "day" {
			intervalSec = 86400
		}
	}
	totalPackets := float64(sum.RxPackets + sum.TxPackets)
	// For rollups, packets are real sums; time base is the bucket span.
	if tr.Resolution == "raw" {
		sum.PacketsPerSec = round1(totalPackets / (float64(sum.Samples) * intervalSec))
	} else {
		span := tr.To.Sub(tr.From).Seconds()
		if span > 0 {
			sum.PacketsPerSec = round1(totalPackets / span)
		}
	}
}

// NetworkTraffic is a per-network traffic aggregation entry.
type NetworkTraffic struct {
	NetworkID      string  `json:"networkId"`
	Name           string  `json:"name"`
	ConnectionType string  `json:"connectionType"`
	RxBytes        uint64  `json:"rxBytes"`
	TxBytes        uint64  `json:"txBytes"`
	SharePct       float64 `json:"sharePct"`
	Source         string  `json:"source"`
	Available      bool    `json:"available"`
	Monitored      bool    `json:"monitored"`
	DeviceCount    int     `json:"deviceCount"`
}

// TrafficDashboard is the Traffic Monitor page payload.
type TrafficDashboard struct {
	TS                 string                          `json:"ts"`
	Range              string                          `json:"range"`
	Resolution         string                          `json:"resolution"`
	Series             model.TrafficSeries             `json:"series"`
	Summary            model.TrafficSummary            `json:"summary"`
	Interfaces         []model.InterfaceTrafficSummary `json:"interfaces"`
	Protocols          []model.ProtocolSlice           `json:"protocols"`
	ByNetwork          []NetworkTraffic                `json:"byNetwork"`
	TopConsumers       []model.TopConsumer             `json:"topConsumers"`
	PerDeviceAvailable bool                            `json:"perDeviceAvailable"`
	Paused             bool                            `json:"paused"`
	Interface          string                          `json:"interface"`
}

// Traffic returns the Traffic Monitor payload for a range and optional interface.
func (s *Service) Traffic(rangeKey, fromStr, toStr, iface string) (TrafficDashboard, error) {
	tr, err := ParseTimeRange(rangeKey, fromStr, toStr, time.Now())
	if err != nil {
		return TrafficDashboard{}, err
	}
	from, to := storage.FormatTime(tr.From), storage.FormatTime(tr.To)
	out := TrafficDashboard{TS: storage.Now(), Range: tr.Key, Resolution: tr.Resolution, Interface: iface, Paused: s.Paused()}
	summary, err := s.store.QueryTrafficSummary(tr.Resolution, from, to, iface)
	if err != nil {
		return out, err
	}
	summary.Range = tr.Key
	live, totals, _ := s.sampler.Last()
	if iface == "" {
		summary.CurrentRxBps = totals.RxBps
		summary.CurrentTxBps = totals.TxBps
	} else {
		for _, l := range live {
			if l.Name == iface {
				summary.CurrentRxBps = l.RxBps
				summary.CurrentTxBps = l.TxBps
			}
		}
	}
	summary.ActiveConnections = s.Counts().ActiveConnections
	s.applyAveragePPS(&summary, tr)
	out.Summary = summary
	points, err := s.store.QueryTrafficSeries(tr.Resolution, from, to, iface, 240)
	if err != nil {
		return out, err
	}
	out.Series = model.TrafficSeries{Range: tr.Key, Resolution: tr.Resolution, Points: points, Source: "measured"}
	byIface, err := s.store.QueryTrafficByInterface(tr.Resolution, from, to)
	if err != nil {
		return out, err
	}
	out.Interfaces = byIface
	out.TopConsumers, out.PerDeviceAvailable = s.topConsumers()
	out.Protocols = s.protocolDistribution()
	out.ByNetwork = s.trafficByNetwork(summary)
	return out, nil
}

func (s *Service) protocolDistribution() []model.ProtocolSlice {
	active := true
	conns, err := s.store.ListConnections(storage.ConnectionFilter{Active: &active, Limit: 2000})
	if err != nil {
		return []model.ProtocolSlice{}
	}
	counts := map[string]int{}
	total := 0
	for _, c := range conns {
		name := c.Service
		if name == "" {
			name = c.Protocol
		}
		if name == "" {
			name = "Other"
		}
		counts[name]++
		total++
	}
	out := make([]model.ProtocolSlice, 0, len(counts))
	for name, n := range counts {
		share := 0.0
		if total > 0 {
			share = round1(float64(n) / float64(total) * 100)
		}
		out = append(out, model.ProtocolSlice{Protocol: name, Count: n, SharePct: share, Basis: "active connection metadata"})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Protocol < out[j].Protocol
	})
	if len(out) > 12 {
		top := out[:12]
		otherCount := 0
		for _, o := range out[12:] {
			otherCount += o.Count
		}
		share := 0.0
		if total > 0 {
			share = round1(float64(otherCount) / float64(total) * 100)
		}
		top = append(top, model.ProtocolSlice{Protocol: "Other", Count: otherCount, SharePct: share, Basis: "active connection metadata"})
		out = top
	}
	return out
}

func (s *Service) trafficByNetwork(summary model.TrafficSummary) []NetworkTraffic {
	nets, err := s.store.ListNetworks()
	if err != nil {
		return []NetworkTraffic{}
	}
	counts := s.store.DeviceCountsByNetwork()
	active, hasActive := s.ActiveNetwork()
	out := make([]NetworkTraffic, 0, len(nets))
	total := summary.TotalRxBytes + summary.TotalTxBytes
	for _, n := range nets {
		entry := NetworkTraffic{NetworkID: n.ID, Name: n.Name, ConnectionType: n.ConnectionType, Source: "unavailable", Available: false, Monitored: n.Monitored, DeviceCount: counts[n.ID]}
		if hasActive && n.ID == active.ID {
			entry.RxBytes = summary.TotalRxBytes
			entry.TxBytes = summary.TotalTxBytes
			entry.Source = "local_host"
			entry.Available = summary.Samples > 0
			if total > 0 {
				entry.SharePct = 100
			}
		}
		out = append(out, entry)
	}
	return out
}

// ReportPayload is the Reports page payload.
type ReportPayload struct {
	TS                 string                          `json:"ts"`
	Range              string                          `json:"range"`
	GroupBy            string                          `json:"groupBy"`
	Resolution         string                          `json:"resolution"`
	From               string                          `json:"from"`
	To                 string                          `json:"to"`
	Summary            model.TrafficSummary            `json:"summary"`
	Usage              []storage.UsagePoint            `json:"usage"`
	Series             model.TrafficSeries             `json:"series"`
	Interfaces         []model.InterfaceTrafficSummary `json:"interfaces"`
	TopConsumers       []model.TopConsumer             `json:"topConsumers"`
	PeakPeriods        []storage.UsagePoint            `json:"peakPeriods"`
	SpeedTests         []model.SpeedTestResult         `json:"speedTests"`
	Health             []model.HealthPoint             `json:"health"`
	UptimePct          *float64                        `json:"uptimePct"`
	Outages            int                             `json:"outages"`
	FindingCounts      map[string]int                  `json:"findingCounts"`
	FindingsTotal      int                             `json:"findingsTotal"`
	AlertCounts        map[string]int                  `json:"alertCounts"`
	DeviceCount        int                             `json:"deviceCount"`
	PerDeviceAvailable bool                            `json:"perDeviceAvailable"`
	Note               string                          `json:"note"`
}

// Report builds historical analytics for a range and bucket size (hour or day).
func (s *Service) Report(rangeKey, fromStr, toStr, groupBy string) (ReportPayload, error) {
	tr, err := ParseTimeRange(rangeKey, fromStr, toStr, time.Now())
	if err != nil {
		return ReportPayload{}, err
	}
	groupBy = strings.ToLower(strings.TrimSpace(groupBy))
	if groupBy != "hour" && groupBy != "day" {
		if tr.To.Sub(tr.From) <= 72*time.Hour {
			groupBy = "hour"
		} else {
			groupBy = "day"
		}
	}
	from, to := storage.FormatTime(tr.From), storage.FormatTime(tr.To)
	out := ReportPayload{TS: storage.Now(), Range: tr.Key, GroupBy: groupBy, Resolution: groupBy, From: from, To: to}
	summary, err := s.store.QueryTrafficSummary(groupBy, from, to, "")
	if err != nil {
		return out, err
	}
	summary.Range = tr.Key
	live, totals, _ := s.sampler.Last()
	summary.CurrentRxBps = totals.RxBps
	summary.CurrentTxBps = totals.TxBps
	_ = live
	out.Summary = summary
	usage, err := s.store.QueryUsage(groupBy, from, to)
	if err != nil {
		return out, err
	}
	usage = appendPartialUsage(usage, groupBy, tr, s.store)
	out.Usage = usage
	points, err := s.store.QueryTrafficSeries(groupBy, from, to, "", 240)
	if err != nil {
		return out, err
	}
	out.Series = model.TrafficSeries{Range: tr.Key, Resolution: groupBy, Points: points, Source: "measured"}
	out.Interfaces, _ = s.store.QueryTrafficByInterface(groupBy, from, to)
	out.TopConsumers, out.PerDeviceAvailable = s.topConsumers()
	peaks := append([]storage.UsagePoint{}, usage...)
	sort.Slice(peaks, func(i, j int) bool {
		return peaks[i].RxBytes+peaks[i].TxBytes > peaks[j].RxBytes+peaks[j].TxBytes
	})
	if len(peaks) > 5 {
		peaks = peaks[:5]
	}
	out.PeakPeriods = peaks
	out.SpeedTests, _ = s.store.ListSpeedTests(30)

	health, _ := s.store.HealthPoints(from)
	if health == nil {
		health = []model.HealthPoint{}
	}
	out.Health = health
	if len(health) > 0 {
		up := 0
		prevUp := true
		outages := 0
		for i, p := range health {
			isUp := p.InternetUp != nil && *p.InternetUp
			if isUp {
				up++
			}
			if i > 0 && !isUp && prevUp {
				outages++
			}
			prevUp = isUp
		}
		pct := round1(float64(up) / float64(len(health)) * 100)
		out.UptimePct = &pct
		out.Outages = outages
	}
	out.FindingCounts = s.store.FindingCounts()
	if all, err := s.store.ListFindings(storage.FindingFilter{Limit: 1000}); err == nil {
		out.FindingsTotal = len(all)
	}
	if out.FindingCounts == nil {
		out.FindingCounts = map[string]int{}
	}
	out.AlertCounts = s.store.AlertCounts()
	if out.AlertCounts == nil {
		out.AlertCounts = map[string]int{}
	}
	out.DeviceCount = s.Counts().DevicesTotal
	out.Note = "Bytes come from measured interface counters on this computer. Hourly and daily rollups are written after each bucket completes; the current partial bucket is added from raw samples when available. Per-device traffic is only shown when a router integration provides it."
	return out, nil
}

func appendPartialUsage(usage []storage.UsagePoint, groupBy string, tr TimeRange, store *storage.Store) []storage.UsagePoint {
	now := time.Now().UTC()
	var bucketStart time.Time
	if groupBy == "hour" {
		bucketStart = now.Truncate(time.Hour)
	} else {
		bucketStart = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	}
	bucket := storage.FormatTime(bucketStart)
	if tr.To.Before(bucketStart) || bucketStart.Before(tr.From.Truncate(24*time.Hour)) && groupBy == "day" && bucketStart.Before(tr.From) {
		// Still include if the range touches the bucket.
	}
	rx, tx, err := store.TrafficSince(bucket)
	if err != nil || rx+tx == 0 {
		return usage
	}
	found := false
	for i := range usage {
		if usage[i].Bucket == bucket {
			if usage[i].RxBytes == 0 && usage[i].TxBytes == 0 {
				usage[i].RxBytes = rx
				usage[i].TxBytes = tx
			}
			found = true
			break
		}
	}
	if !found {
		usage = append(usage, storage.UsagePoint{Bucket: bucket, RxBytes: rx, TxBytes: tx})
		sort.Slice(usage, func(i, j int) bool { return usage[i].Bucket < usage[j].Bucket })
	}
	return usage
}

// UpdateSettings merges a validated settings patch, saves it, and logs the changed fields.
func (s *Service) UpdateSettings(patch []byte) (model.Settings, error) {
	merged, fields, err := s.ParseSettingsPatch(patch)
	if err != nil {
		return model.Settings{}, err
	}
	if len(fields) == 0 {
		return s.Settings(), nil
	}
	if _, ok := fields["authorizedSubnets"]; ok {
		norm, err := normalizeAuthorizedSubnets(merged.AuthorizedSubnets)
		if err != nil {
			return model.Settings{}, err
		}
		merged.AuthorizedSubnets = norm
	}
	merged.Normalize()
	saved, err := s.store.SaveSettings(merged)
	if err != nil {
		return model.Settings{}, err
	}
	s.setSettings(saved)
	keys := make([]string, 0, len(fields))
	for k := range fields {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	s.AddLog("settings", "info", "settings", "Settings updated", "fields="+strings.Join(keys, ","), "", "")
	s.hub.Publish("settings", map[string]any{"fields": keys})
	return saved, nil
}

// LookupPublicIP performs an explicit public IP lookup (external request) and caches it in memory.
func (s *Service) LookupPublicIP(ctx context.Context) (diagnostics.PublicIPInfo, error) {
	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	info, err := diagnostics.LookupPublicIP(cctx)
	if err != nil {
		return info, err
	}
	s.pubMu.Lock()
	s.publicIP = info
	s.publicIPAt = time.Now()
	s.pubMu.Unlock()
	s.AddLog("network", "info", "tools", "Public IP address looked up", "Explicit external request to speed.cloudflare.com", "", "")
	return info, nil
}

// SetActiveNetwork switches the active profile and updates settings.
func (s *Service) SetActiveNetwork(id string) ([]model.NetworkProfile, error) {
	if _, err := s.store.GetNetwork(id); err != nil {
		return nil, err
	}
	if err := s.store.SetActiveNetwork(id); err != nil {
		return nil, err
	}
	st := s.Settings()
	st.ActiveNetworkId = id
	if saved, err := s.store.SaveSettings(st); err == nil {
		s.setSettings(saved)
	}
	s.ensureLocalHost()
	net, _ := s.store.GetNetwork(id)
	s.AddLog("network", "info", "networks", "Active network changed to "+net.Name, "id="+id, "", id)
	s.hub.Publish("networks", map[string]any{"active": id})
	return s.DiscoverNetworks(s.ctxOrBackground())
}

// DeleteNetworkProfile removes a profile and re-discovers connected networks.
func (s *Service) DeleteNetworkProfile(id string) ([]model.NetworkProfile, error) {
	net, err := s.store.GetNetwork(id)
	if err != nil {
		return nil, err
	}
	if err := s.store.DeleteNetwork(id); err != nil {
		return nil, err
	}
	st := s.Settings()
	if st.ActiveNetworkId == id {
		st.ActiveNetworkId = ""
		if saved, err := s.store.SaveSettings(st); err == nil {
			s.setSettings(saved)
		}
	}
	s.AddLog("network", "info", "networks", "Network profile deleted: "+net.Name, "id="+id, "", "")
	if _, err := s.DiscoverNetworks(s.ctxOrBackground()); err != nil {
		return nil, err
	}
	nets, _ := s.store.ListNetworks()
	return nets, nil
}

// ExportNetworks returns profiles in a portable structure.
func (s *Service) ExportNetworks() ([]model.NetworkProfile, error) {
	nets, err := s.store.ListNetworks()
	if err != nil {
		return nil, err
	}
	for i := range nets {
		nets[i].Connected = false
	}
	return nets, nil
}

// ImportNetworks validates and saves exported profiles.
func (s *Service) ImportNetworks(items []model.NetworkProfile) ([]model.NetworkProfile, error) {
	if len(items) == 0 {
		return nil, errors.New("no network profiles found in the import")
	}
	if len(items) > 100 {
		return nil, errors.New("too many network profiles in one import (maximum 100)")
	}
	imported := 0
	for _, p := range items {
		p.ID = strings.TrimSpace(p.ID)
		p.Name = strings.TrimSpace(p.Name)
		if p.ID == "" || len(p.ID) > 64 || strings.ContainsAny(p.ID, " \t\r\n/\\'\"$`;&|<>") {
			return nil, errors.New("each network profile needs a safe id (letters, digits, dashes, underscores)")
		}
		if p.Name == "" || len(p.Name) > 80 {
			return nil, fmt.Errorf("network profile %q needs a name of 1-80 characters", p.ID)
		}
		if p.CIDR != "" && p.Subnet == "" {
			p.Subnet = p.CIDR
		}
		if p.Subnet != "" {
			cidr, mask, err := parseCIDRStrict(p.Subnet)
			if err != nil {
				return nil, fmt.Errorf("network %q has an invalid subnet: %v", p.Name, err)
			}
			p.Subnet, p.SubnetMask = cidr, mask
		}
		subs, err := normalizeAuthorizedSubnets(p.AuthorizedSubnets)
		if err != nil {
			return nil, fmt.Errorf("network %q: %v", p.Name, err)
		}
		p.AuthorizedSubnets = subs
		p.IsActive = false
		p.Connected = false
		if p.CreatedAt == "" {
			p.CreatedAt = storage.Now()
		}
		if _, err := s.store.SaveNetwork(p); err != nil {
			return nil, err
		}
		imported++
	}
	s.AddLog("network", "info", "networks", "Network profiles imported", fmt.Sprintf("count=%d", imported), "", "")
	s.hub.Publish("networks", map[string]any{"imported": imported})
	return s.DiscoverNetworks(s.ctxOrBackground())
}
