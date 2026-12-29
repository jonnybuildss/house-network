package monitor

import (
	"context"
	"fmt"
	"math"
	"net"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
	"github.com/jonnybuildss/house-network/services/monitor/internal/security"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
	"github.com/jonnybuildss/house-network/services/monitor/internal/wifi"
)

func fptr(v float64) *float64 { return &v }
func bptr(v bool) *bool       { return &v }

func round1(v float64) float64 { return math.Round(v*10) / 10 }

func optFloat(v float64, ok bool) *float64 {
	if !ok {
		return nil
	}
	return &v
}

// raiseAlert creates or bumps an alert according to the configured rule,
// cooldown, and quiet hours. Alerts are still recorded during quiet hours but
// no real-time notification event is published.
func (s *Service) raiseAlert(alertType, title, message, deviceID, networkID, dedupeKey string, evidence map[string]any) {
	st := s.Settings()
	rule, ok := st.AlertRules[alertType]
	if !ok || !rule.Enabled {
		return
	}
	severity := rule.Severity
	if severity == "" {
		severity = model.SeverityInfo
	}
	a := model.Alert{
		Type:      alertType,
		Severity:  severity,
		Title:     title,
		Message:   message,
		DeviceID:  deviceID,
		NetworkID: networkID,
		Status:    "active",
		DedupeKey: dedupeKey,
		Evidence:  evidence,
	}
	saved, created, err := s.store.CreateOrBumpAlert(a, rule.CooldownSec)
	if err != nil {
		return
	}
	s.invalidateCounts()
	if created {
		s.AddLog("alert", severityToLog(severity), "alerts", title+": "+message, "type="+alertType, deviceID, networkID)
	}
	if created && !s.inQuietHours(st) {
		s.hub.Publish("alert", saved)
	}
}

func (s *Service) inQuietHours(st model.Settings) bool {
	if !st.QuietHoursEnabled {
		return false
	}
	start, ok1 := parseClock(st.QuietHoursStart)
	end, ok2 := parseClock(st.QuietHoursEnd)
	if !ok1 || !ok2 || start == end {
		return false
	}
	now := time.Now()
	mins := now.Hour()*60 + now.Minute()
	if start < end {
		return mins >= start && mins < end
	}
	return mins >= start || mins < end
}

func parseClock(v string) (int, bool) {
	if len(v) != 5 || v[2] != ':' {
		return 0, false
	}
	h := int(v[0]-'0')*10 + int(v[1]-'0')
	m := int(v[3]-'0')*10 + int(v[4]-'0')
	if v[0] < '0' || v[0] > '9' || v[1] < '0' || v[1] > '9' || v[3] < '0' || v[3] > '9' || v[4] < '0' || v[4] > '9' {
		return 0, false
	}
	if h > 23 || m > 59 {
		return 0, false
	}
	return h*60 + m, true
}

func severityToLog(sev string) string {
	switch sev {
	case model.SeverityCritical, model.SeverityHigh:
		return "error"
	case model.SeverityMedium:
		return "warning"
	default:
		return "info"
	}
}

// upsertFinding stores an open finding and emits an event when it is new.
func (s *Service) upsertFinding(f model.SecurityFinding) {
	if f.Severity == "" {
		f.Severity = model.SeverityInfo
	}
	if f.Confidence == "" {
		f.Confidence = "medium"
	}
	if f.Status == "" {
		f.Status = "open"
	}
	saved, created, err := s.store.UpsertFinding(f)
	if err != nil {
		return
	}
	s.invalidateCounts()
	if created {
		s.AddLog("security", severityToLog(f.Severity), "security", "Security finding: "+f.Title, f.DetectionMethod, f.DeviceID, f.NetworkID)
		s.hub.Publish("security", saved)
	}
}

// resolveFinding auto-resolves an open finding when its condition clears.
func (s *Service) resolveFinding(ruleID, deviceID, networkID string) {
	if ok, err := s.store.ResolveFindingByRule(ruleID, deviceID, networkID); err == nil && ok {
		s.invalidateCounts()
		s.hub.Publish("security", map[string]any{"resolvedRule": ruleID})
	}
}

// resolveAlertsByType resolves active alerts of a type after recovery.
func (s *Service) resolveAlertsByType(alertType string) {
	if n, err := s.store.ResolveOpenAlertsByType(alertType); err == nil && n > 0 {
		s.invalidateCounts()
		s.hub.Publish("alerts", map[string]any{"resolvedType": alertType})
	}
}

func (s *Service) storeHealth(h model.HealthSnapshot) {
	s.healthMu.Lock()
	h.Outages = s.outageCount
	h.UptimeSec = int64(time.Since(s.startedAt).Seconds())
	s.health = h
	s.healthMu.Unlock()
	s.invalidateCounts()
}

// runHealthCheck measures gateway, internet, and DNS availability and derives
// explainable health items, alerts, and findings.
func (s *Service) runHealthCheck(ctx context.Context) {
	st := s.Settings()
	now := time.Now().UTC()
	prev := s.Health()
	h := model.HealthSnapshot{
		TS:        storage.FormatTime(now),
		Source:    "measured",
		UptimeSec: int64(time.Since(s.startedAt).Seconds()),
		Items:     []model.HealthItem{},
	}
	s.wifiMu.RLock()
	wifiRes := s.wifiResult
	s.wifiMu.RUnlock()
	var connectedWifi *model.WifiNetwork
	for i := range wifiRes.Networks {
		if wifiRes.Networks[i].Connected {
			cp := wifiRes.Networks[i]
			connectedWifi = &cp
			break
		}
	}
	if connectedWifi != nil {
		h.WifiSSID = connectedWifi.SSID
		h.WifiSignalDbm = connectedWifi.SignalDbm
	}

	// Security warnings are evaluated regardless of internet checks.
	findings, _ := s.store.ListFindings(storage.FindingFilter{Status: "open", Limit: 500})
	weakWifiWarnings := 0
	for _, f := range findings {
		if f.RuleID == security.RuleWeakWifiSecurity {
			weakWifiWarnings++
		}
	}

	if !st.InternetChecksEnabled {
		h.ChecksDisabled = true
		h.Items = append(h.Items, model.HealthItem{Label: "Internet checks", Status: "unknown", Detail: "Passive internet probes are disabled in Settings > Privacy. No probe traffic is sent."})
		if connectedWifi != nil && connectedWifi.SignalDbm != nil {
			h.Items = append(h.Items, signalHealthItem(*connectedWifi.SignalDbm, connectedWifi.SSID))
		} else {
			h.Items = append(h.Items, model.HealthItem{Label: "Wireless signal", Status: "unknown", Detail: "Not connected to Wi-Fi or signal strength is unavailable."})
		}
		if weakWifiWarnings > 0 {
			h.Items = append(h.Items, model.HealthItem{Label: "Security configuration", Status: "warn", Detail: fmt.Sprintf("%d open wireless security warning(s) need review.", weakWifiWarnings)})
		} else {
			h.Items = append(h.Items, model.HealthItem{Label: "Security configuration", Status: "ok", Detail: "No weak Wi-Fi security was detected on the connected network."})
		}
		s.storeHealth(h)
		return
	}

	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	route := platform.DefaultRoute()

	// Gateway availability
	gatewayOK := false
	if route.Gateway != "" {
		gp := s.diag.Ping(cctx, route.Gateway, 2)
		gatewayOK = gp.Received > 0
		h.GatewayAvailable = bptr(gatewayOK)
		if gatewayOK {
			item := model.HealthItem{Label: "Gateway availability", Status: "ok", Detail: fmt.Sprintf("Gateway %s replies to ICMP (avg %.1f ms).", route.Gateway, gp.AvgMs)}
			if gp.Received < gp.Count {
				item.Status = "warn"
				item.Detail = fmt.Sprintf("Gateway %s answered %d of %d probes (avg %.1f ms). The local link may be unstable.", route.Gateway, gp.Received, gp.Count, gp.AvgMs)
			}
			h.Items = append(h.Items, item)
		} else {
			h.Items = append(h.Items, model.HealthItem{Label: "Gateway availability", Status: "warn", Detail: fmt.Sprintf("Gateway %s did not answer ping. Many routers block ICMP; this is only a concern if internet checks also fail.", route.Gateway)})
		}
		_ = s.store.AddHealthCheck("gateway", route.Gateway, gatewayOK, optFloat(gp.AvgMs, gatewayOK), optFloat(gp.LossPct, gatewayOK))
		if gatewayOK {
			s.resolveFinding(security.RuleGatewayUnreachable, "", "")
			s.resolveAlertsByType(model.AlertGatewayUnreachable)
		} else {
			s.upsertFinding(security.GatewayUnreachableFinding(route.Gateway))
			s.raiseAlert(model.AlertGatewayUnreachable, "Gateway is not answering probes", fmt.Sprintf("The router at %s did not answer ICMP echo requests. Some routers block ping.", route.Gateway), "", "", "gateway_unreachable", map[string]any{"gateway": route.Gateway})
		}
	} else {
		h.Items = append(h.Items, model.HealthItem{Label: "Gateway availability", Status: "unknown", Detail: "No IPv4 default gateway was found."})
	}

	// Internet availability
	ip := s.diag.Ping(cctx, "1.1.1.1", 3)
	internetUp := ip.Received > 0
	h.InternetAvailable = bptr(internetUp)
	if internetUp {
		h.LatencyMs = fptr(round1(ip.AvgMs))
		h.PacketLossPct = fptr(round1(ip.LossPct))
		h.JitterMs = fptr(round1(ip.JitterMs))
	} else {
		h.PacketLossPct = fptr(100)
	}
	_ = s.store.AddHealthCheck("internet", "1.1.1.1", internetUp, optFloat(ip.AvgMs, internetUp), fptr(ip.LossPct))

	if internetUp {
		item := model.HealthItem{Label: "Internet availability", Status: "ok", Detail: fmt.Sprintf("Replies from 1.1.1.1: avg %.0f ms, loss %.0f%%, jitter %.1f ms.", ip.AvgMs, ip.LossPct, ip.JitterMs)}
		if ip.Received < ip.Count {
			item.Status = "warn"
			item.Detail = fmt.Sprintf("Only %d of %d probes to 1.1.1.1 were answered (loss %.0f%%).", ip.Received, ip.Count, ip.LossPct)
		}
		h.Items = append(h.Items, item)

		latStatus := "ok"
		latDetail := fmt.Sprintf("Average round trip to 1.1.1.1 is %.0f ms.", ip.AvgMs)
		if ip.AvgMs >= 150 {
			latStatus = "fail"
			latDetail = fmt.Sprintf("Average round trip is %.0f ms, which is high for a home connection.", ip.AvgMs)
		} else if ip.AvgMs >= 80 {
			latStatus = "warn"
			latDetail = fmt.Sprintf("Average round trip is %.0f ms (elevated).", ip.AvgMs)
		}
		h.Items = append(h.Items, model.HealthItem{Label: "Latency", Status: latStatus, Detail: latDetail})

		lossStatus := "ok"
		lossDetail := "No packet loss in the latest internet probe."
		if ip.LossPct >= 5 {
			lossStatus = "fail"
			lossDetail = fmt.Sprintf("%.0f%% packet loss in the latest probes. This causes stalls in calls and downloads.", ip.LossPct)
		} else if ip.LossPct > 0 {
			lossStatus = "warn"
			lossDetail = fmt.Sprintf("%.0f%% packet loss in the latest probes.", ip.LossPct)
		}
		h.Items = append(h.Items, model.HealthItem{Label: "Packet loss", Status: lossStatus, Detail: lossDetail})
	} else {
		h.Items = append(h.Items, model.HealthItem{Label: "Internet availability", Status: "fail", Detail: "No replies from 1.1.1.1 within the timeout. The internet may be down."})
		h.Items = append(h.Items, model.HealthItem{Label: "Latency", Status: "unknown", Detail: "Latency cannot be measured while the internet probe fails."})
		h.Items = append(h.Items, model.HealthItem{Label: "Packet loss", Status: "unknown", Detail: "Loss is reported as 100% for this probe window because no replies arrived."})
	}

	// Outage bookkeeping and internet alerts/findings
	s.healthMu.Lock()
	if !internetUp {
		if s.internetDownSince.IsZero() {
			s.internetDownSince = now
		}
		if prev.InternetAvailable == nil || *prev.InternetAvailable {
			s.outageCount++
		}
	} else {
		s.internetDownSince = time.Time{}
	}
	s.healthMu.Unlock()

	if !internetUp {
		s.upsertFinding(security.InternetUnreachableFinding(fmt.Sprintf("Last probe at %s.", storage.FormatTime(now))))
		s.raiseAlert(model.AlertInternetLost, "Internet connection lost", "No replies from 1.1.1.1. The internet connection may be down.", "", "", "internet_lost", map[string]any{"target": "1.1.1.1"})
		if prev.InternetAvailable != nil && *prev.InternetAvailable {
			s.AddLog("network", "error", "health", "Internet connection lost", "Probe to 1.1.1.1 stopped receiving replies.", "", "")
		}
	} else {
		s.resolveFinding(security.RuleInternetUnreachable, "", "")
		if prev.InternetAvailable != nil && !*prev.InternetAvailable {
			s.raiseAlert(model.AlertInternetRestored, "Internet connection restored", "Replies from 1.1.1.1 are arriving again.", "", "", "internet_restored", map[string]any{"target": "1.1.1.1"})
			s.resolveAlertsByType(model.AlertInternetLost)
			s.AddLog("network", "info", "health", "Internet connection restored", "Probe to 1.1.1.1 is receiving replies again.", "", "")
		}
		if prev.InternetAvailable == nil {
			s.resolveAlertsByType(model.AlertInternetLost)
		}

		// Latency rule
		latRule := st.AlertRules[model.AlertHighLatency]
		if latRule.Enabled && ip.AvgMs >= latRule.Threshold {
			s.raiseAlert(model.AlertHighLatency, "High latency", fmt.Sprintf("Average latency to 1.1.1.1 is %.0f ms, above the %.0f ms threshold.", ip.AvgMs, latRule.Threshold), "", "", "high_latency", map[string]any{"latencyMs": round1(ip.AvgMs), "thresholdMs": latRule.Threshold})
			s.upsertFinding(security.HighLatencyFinding(ip.AvgMs, latRule.Threshold))
		} else {
			s.resolveFinding(security.RuleHighLatency, "", "")
			s.resolveAlertsByType(model.AlertHighLatency)
		}
		// Packet loss rule
		lossRule := st.AlertRules[model.AlertPacketLoss]
		if lossRule.Enabled && ip.LossPct >= lossRule.Threshold {
			s.raiseAlert(model.AlertPacketLoss, "Packet loss detected", fmt.Sprintf("%.0f%% of probes to 1.1.1.1 were lost, above the %.0f%% threshold.", ip.LossPct, lossRule.Threshold), "", "", "packet_loss", map[string]any{"lossPct": round1(ip.LossPct), "thresholdPct": lossRule.Threshold})
			s.upsertFinding(security.PacketLossFinding(ip.LossPct, lossRule.Threshold))
		} else {
			s.resolveFinding(security.RulePacketLoss, "", "")
			s.resolveAlertsByType(model.AlertPacketLoss)
		}
	}

	// DNS availability
	dStart := time.Now()
	_, dnsErr := net.DefaultResolver.LookupHost(cctx, "one.one.one.one")
	dnsMs := float64(time.Since(dStart).Milliseconds())
	dnsOK := dnsErr == nil
	h.DNSAvailable = bptr(dnsOK)
	_ = s.store.AddHealthCheck("dns", "one.one.one.one", dnsOK, optFloat(dnsMs, dnsOK), nil)
	if dnsOK {
		h.Items = append(h.Items, model.HealthItem{Label: "DNS availability", Status: "ok", Detail: fmt.Sprintf("one.one.one.one resolved in %.0f ms.", dnsMs)})
	} else {
		h.Items = append(h.Items, model.HealthItem{Label: "DNS availability", Status: "fail", Detail: "The system resolver could not resolve one.one.one.one. Browsing by name will fail."})
	}

	// Wireless signal
	if connectedWifi != nil && connectedWifi.SignalDbm != nil {
		h.Items = append(h.Items, signalHealthItem(*connectedWifi.SignalDbm, connectedWifi.SSID))
	} else {
		h.Items = append(h.Items, model.HealthItem{Label: "Wireless signal", Status: "unknown", Detail: "Not connected to Wi-Fi, or the OS does not expose signal strength for the connected network."})
	}

	// Security configuration warnings
	if weakWifiWarnings > 0 {
		h.Items = append(h.Items, model.HealthItem{Label: "Security configuration", Status: "warn", Detail: fmt.Sprintf("%d open wireless security warning(s) need review.", weakWifiWarnings)})
	} else {
		h.Items = append(h.Items, model.HealthItem{Label: "Security configuration", Status: "ok", Detail: "No weak Wi-Fi security was detected on the connected network."})
	}
	_ = route
	s.storeHealth(h)
}

func signalHealthItem(dbm float64, ssid string) model.HealthItem {
	q := wifi.QualityFromDbm(dbm)
	name := ssid
	if name == "" {
		name = "the connected network"
	}
	status := "ok"
	switch q {
	case "weak":
		status = "warn"
	case "very weak":
		status = "fail"
	}
	return model.HealthItem{Label: "Wireless signal", Status: status, Detail: fmt.Sprintf("%.0f dBm (%s) on %s.", dbm, q, name)}
}

// checkBandwidthRule raises an alert when total measured throughput crosses the
// configured bandwidth threshold.
func (s *Service) checkBandwidthRule(totals model.TrafficPoint) {
	s.schedMu.Lock()
	if time.Since(s.bandwidthAlertAt) < 30*time.Second {
		s.schedMu.Unlock()
		return
	}
	s.schedMu.Unlock()
	rule, ok := s.Settings().AlertRules[model.AlertBandwidthHigh]
	if !ok || !rule.Enabled || rule.Threshold <= 0 {
		return
	}
	peak := totals.RxBps + totals.TxBps
	if peak < rule.Threshold*1e6 {
		return
	}
	s.schedMu.Lock()
	s.bandwidthAlertAt = time.Now()
	s.schedMu.Unlock()
	s.raiseAlert(model.AlertBandwidthHigh, "Bandwidth threshold exceeded", fmt.Sprintf("Measured throughput reached %s, above the %.0f Mbps threshold.", formatMbps(peak), rule.Threshold), "", "", "bandwidth_high", map[string]any{"rxBps": totals.RxBps, "txBps": totals.TxBps, "thresholdMbps": rule.Threshold})
}

func formatMbps(bps float64) string {
	return fmt.Sprintf("%.1f Mbps", bps/1e6)
}
