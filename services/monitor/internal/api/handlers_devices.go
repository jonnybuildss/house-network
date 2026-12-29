package api

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/diagnostics"
	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/monitor"
	"github.com/jonnybuildss/house-network/services/monitor/internal/security"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
	"github.com/jonnybuildss/house-network/services/monitor/internal/wifi"
)

func (s *Server) deviceRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/devices", s.handleDevicesList)
	mux.HandleFunc("GET /api/v1/devices/export", s.handleDevicesExport)
	mux.HandleFunc("POST /api/v1/devices/scan", s.handleDevicesScan)
	mux.HandleFunc("POST /api/v1/devices/scan/cancel", s.handleDevicesScanCancel)
	mux.HandleFunc("GET /api/v1/devices/{id}", s.handleDeviceDetail)
	mux.HandleFunc("PATCH /api/v1/devices/{id}", s.handleDeviceUpdate)
	mux.HandleFunc("DELETE /api/v1/devices/{id}", s.handleDeviceDelete)
	mux.HandleFunc("POST /api/v1/devices/{id}/wake", s.handleDeviceWake)
	mux.HandleFunc("POST /api/v1/devices/{id}/block", s.handleDeviceBlock)
	mux.HandleFunc("POST /api/v1/devices/{id}/unblock", s.handleDeviceUnblock)
	mux.HandleFunc("GET /api/v1/connections", s.handleConnections)
	mux.HandleFunc("GET /api/v1/connections/export", s.handleConnectionsExport)
}

func (s *Server) handleDevicesList(w http.ResponseWriter, r *http.Request) {
	devices, err := s.svc.Store().ListDevices()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if devices == nil {
		devices = []model.Device{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"devices": devices, "counts": s.svc.Counts(), "scan": s.svc.ScanState()})
}

func (s *Server) handleDeviceDetail(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	d, err := s.svc.Store().GetDevice(id)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, "device not found")
		return
	}
	st := s.svc.Settings()
	histHours := st.Retention.RawHours
	if histHours < 1 {
		histHours = 24
	}
	since := storage.FormatTime(time.Now().Add(-time.Duration(histHours) * time.Hour))
	history, _ := s.svc.Store().DeviceHistory(id, since, 400)
	if history == nil {
		history = []storage.DeviceHistoryPoint{}
	}
	conns, _ := s.svc.Store().ListConnections(storage.ConnectionFilter{DeviceID: id, Limit: 100})
	if conns == nil {
		conns = []model.Connection{}
	}
	findingsAll, _ := s.svc.Store().ListFindings(storage.FindingFilter{Limit: 1000})
	findings := []model.SecurityFinding{}
	for _, f := range findingsAll {
		if f.DeviceID == id {
			findings = append(findings, f)
		}
	}
	alertsAll, _ := s.svc.Store().ListAlerts(storage.AlertFilter{Limit: 1000})
	alerts := []model.Alert{}
	for _, a := range alertsAll {
		if a.DeviceID == id {
			alerts = append(alerts, a)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"device": d, "history": history, "connections": conns, "findings": findings, "alerts": alerts,
	})
}

func (s *Server) handleDeviceUpdate(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var patch model.DevicePatch
	if err := decodeJSON(r, &patch); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := s.svc.Store().UpdateDeviceUser(id, patch)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, err.Error())
		return
	}
	if patch.Trusted != nil && *patch.Trusted {
		if ok, _ := s.svc.Store().ResolveFindingByRule(security.RuleUnknownDevice, id, updated.NetworkID); ok {
			s.svc.Hub().Publish("security", map[string]any{"resolvedRule": security.RuleUnknownDevice, "deviceId": id})
		}
	}
	detail := ""
	if patch.Trusted != nil {
		detail = fmt.Sprintf("trusted=%v", *patch.Trusted)
	}
	s.svc.AddLog("device", "info", "inventory", "Device updated: "+updated.Name, detail, updated.ID, updated.NetworkID)
	s.svc.Hub().Publish("device", map[string]any{"id": id, "event": "updated"})
	writeJSON(w, http.StatusOK, map[string]any{"device": updated})
}

func (s *Server) handleDeviceDelete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	d, err := s.svc.Store().GetDevice(id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "device not found")
		return
	}
	if err := s.svc.Store().DeleteDevice(id); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	s.svc.AddLog("device", "info", "inventory", "Device removed from inventory: "+d.Name, fmt.Sprintf("ip=%s mac=%s", d.IPv4, d.MAC), "", d.NetworkID)
	s.svc.Hub().Publish("device", map[string]any{"id": id, "event": "removed"})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleDevicesScan(w http.ResponseWriter, r *http.Request) {
	state, err := s.svc.StartScan("manual")
	if err != nil {
		writeErr(w, http.StatusConflict, err.Error())
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"scan": state})
}

func (s *Server) handleDevicesScanCancel(w http.ResponseWriter, r *http.Request) {
	s.svc.CancelScan()
	writeJSON(w, http.StatusOK, map[string]any{"scan": s.svc.ScanState()})
}

func (s *Server) handleDeviceWake(w http.ResponseWriter, r *http.Request) {
	d, err := s.svc.Store().GetDevice(r.PathValue("id"))
	if err != nil {
		writeErr(w, http.StatusNotFound, "device not found")
		return
	}
	if d.MAC == "" {
		writeErr(w, http.StatusBadRequest, "this device has no known MAC address; Wake-on-LAN needs a MAC address")
		return
	}
	if err := diagnostics.WakeOnLAN(d.MAC, ""); err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	s.svc.AddLog("device", "info", "tools", "Wake-on-LAN packet sent to "+d.Name, "mac="+d.MAC, d.ID, d.NetworkID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Wake-on-LAN magic packet sent for " + d.Name + "."})
}

func (s *Server) handleDeviceBlock(w http.ResponseWriter, r *http.Request) {
	writeErr(w, http.StatusConflict, "Device blocking is not available: no connected router integration supports blocking in this release. Blocking is never simulated and is not done with ARP spoofing.")
}

func (s *Server) handleDeviceUnblock(w http.ResponseWriter, r *http.Request) {
	writeErr(w, http.StatusConflict, "Device unblocking is not available: no connected router integration supports it in this release.")
}

func (s *Server) handleDevicesExport(w http.ResponseWriter, r *http.Request) {
	devices, err := s.svc.Store().ListDevices()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	format := strings.ToLower(r.URL.Query().Get("format"))
	base := "house-network-devices-" + time.Now().UTC().Format("20060102-150405")
	if format == "json" {
		writeDownload(w, base+".json", "application/json", mustJSON(map[string]any{"exportedAt": storage.Now(), "devices": devices}))
		return
	}
	var b strings.Builder
	b.WriteString("name,hostname,category,manufacturer,model,os,ipv4,ipv6,mac,network_id,subnet,connection_type,access_point,signal_dbm,online,trusted,favorite,download_bps,upload_bps,total_rx_bytes,total_tx_bytes,active_connections,source,confidence,randomized_mac,first_seen,last_seen,notes,tags\n")
	for _, d := range devices {
		fmt.Fprintf(&b, "%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%t,%t,%t,%s,%s,%d,%d,%s,%s,%s,%t,%s,%s,%s,%s\n",
			csvCell(d.Name), csvCell(d.Hostname), d.Category, csvCell(d.Manufacturer), csvCell(d.Model), csvCell(d.OS),
			d.IPv4, d.IPv6, d.MAC, d.NetworkID, d.Subnet, d.ConnectionType, csvCell(d.AccessPoint), optFloatCell(d.Signal),
			d.Online, d.Trusted, d.Favorite, optFloatCell(d.DownloadBps), optFloatCell(d.UploadBps), d.TotalRxBytes, d.TotalTxBytes,
			optIntCell(d.ActiveConnections), d.Source, d.Confidence, d.RandomizedMAC, d.FirstSeen, d.LastSeen, csvCell(d.Notes), csvCell(strings.Join(d.Tags, "; ")))
	}
	writeDownload(w, base+".csv", "text/csv; charset=utf-8", []byte(b.String()))
}

func optFloatCell(p *float64) string {
	if p == nil {
		return ""
	}
	return fmt.Sprintf("%.2f", *p)
}

func optIntCell(p *int) string {
	if p == nil {
		return ""
	}
	return fmt.Sprintf("%d", *p)
}

// ---------- Connections ----------

func connectionFilterFromQuery(r *http.Request) storage.ConnectionFilter {
	q := r.URL.Query()
	flt := storage.ConnectionFilter{
		DeviceID: q.Get("deviceId"),
		Protocol: q.Get("protocol"),
		State:    q.Get("state"),
		Search:   q.Get("search"),
		Since:    q.Get("since"),
		Limit:    queryInt(r, "limit", 500),
	}
	activeParam := strings.ToLower(strings.TrimSpace(q.Get("active")))
	if activeParam == "" {
		activeParam = "1"
	}
	if activeParam != "all" {
		if b, ok := queryBool(r, "active"); ok {
			flt.Active = &b
		}
	}
	return flt
}

func (s *Server) handleConnections(w http.ResponseWriter, r *http.Request) {
	flt := connectionFilterFromQuery(r)
	conns, err := s.svc.Store().ListConnections(flt)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if conns == nil {
		conns = []model.Connection{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"connections": conns, "activeConnections": s.svc.Counts().ActiveConnections})
}

func (s *Server) handleConnectionsExport(w http.ResponseWriter, r *http.Request) {
	flt := connectionFilterFromQuery(r)
	flt.Limit = 2000
	conns, err := s.svc.Store().ListConnections(flt)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	format := strings.ToLower(r.URL.Query().Get("format"))
	base := "house-network-connections-" + time.Now().UTC().Format("20060102-150405")
	if format == "json" {
		writeDownload(w, base+".json", "application/json", mustJSON(map[string]any{"exportedAt": storage.Now(), "connections": conns}))
		return
	}
	var b strings.Builder
	b.WriteString("active,protocol,service,state,local_ip,local_port,remote_ip,remote_port,hostname,process,pid,device,interface,direction,first_seen,last_seen,closed_at\n")
	for _, c := range conns {
		fmt.Fprintf(&b, "%t,%s,%s,%s,%s,%d,%s,%d,%s,%s,%d,%s,%s,%s,%s,%s,%s\n",
			c.Active, c.Protocol, csvCell(c.Service), c.State, c.LocalIP, c.LocalPort, c.RemoteIP, c.RemotePort,
			csvCell(c.Hostname), csvCell(c.ProcessName), c.PID, csvCell(c.DeviceName), c.Interface, c.Direction, c.FirstSeen, c.LastSeen, c.ClosedAt)
	}
	writeDownload(w, base+".csv", "text/csv; charset=utf-8", []byte(b.String()))
}

// ---------- Wi-Fi and Bluetooth ----------

func (s *Server) wirelessRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/wifi", s.handleWifiGet)
	mux.HandleFunc("POST /api/v1/wifi/scan", s.handleWifiScan)
	mux.HandleFunc("GET /api/v1/wifi/analysis", s.handleWifiAnalysis)
	mux.HandleFunc("GET /api/v1/bluetooth", s.handleBluetoothGet)
	mux.HandleFunc("POST /api/v1/bluetooth/scan", s.handleBluetoothScan)
	mux.HandleFunc("PATCH /api/v1/bluetooth/{id}", s.handleBluetoothUpdate)
	mux.HandleFunc("GET /api/v1/bluetooth/{id}/history", s.handleBluetoothHistory)
}

func (s *Server) handleWifiGet(w http.ResponseWriter, r *http.Request) {
	wirelessIfaces := []map[string]any{}
	for _, i := range s.svc.Interfaces() {
		if i.IsWireless {
			wirelessIfaces = append(wirelessIfaces, map[string]any{"name": i.Name, "ssid": i.SSID, "up": i.Up, "subnet": i.Subnet})
		}
	}
	scan := s.svc.WifiResult()
	writeJSON(w, http.StatusOK, map[string]any{
		"scan":       scan,
		"interfaces": wirelessIfaces,
		"monitoring": s.svc.MonitoringState(),
		"capability": capabilityByID(s.svc.Capabilities(), "wifi_scan"),
	})
}

func (s *Server) handleWifiScan(w http.ResponseWriter, r *http.Request) {
	res := s.svc.ScanWifiNow(r.Context())
	s.svc.AddLog("wifi", "info", "wifi", "Wi-Fi scan requested", fmt.Sprintf("status=%s networks=%d", res.Status, len(res.Networks)), "", "")
	writeJSON(w, http.StatusOK, map[string]any{"scan": res})
}

func (s *Server) handleWifiAnalysis(w http.ResponseWriter, r *http.Request) {
	scan := s.svc.WifiResult()
	band := strings.TrimSpace(r.URL.Query().Get("band"))
	if band == "" {
		for _, n := range scan.Networks {
			if n.Connected && n.Band != "" && n.Band != "unknown" {
				band = n.Band
				break
			}
		}
	}
	if band == "" {
		band = "5 GHz"
	}
	switch band {
	case "2.4 GHz", "5 GHz", "6 GHz":
	default:
		band = "5 GHz"
	}
	analysis := wifi.AnalyzeChannels(scan.Networks, band)
	since := storage.FormatTime(time.Now().Add(-24 * time.Hour))
	history, _ := s.svc.Store().WifiSignalHistory(scan.ConnectedSSID, since)
	if history == nil {
		history = []storage.WifiSignalPoint{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"analysis": analysis,
		"history":  history,
		"bands":    []string{"2.4 GHz", "5 GHz", "6 GHz"},
		"scan":     scan,
	})
}

func (s *Server) handleBluetoothGet(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.svc.BluetoothResult())
}

func (s *Server) handleBluetoothScan(w http.ResponseWriter, r *http.Request) {
	res := s.svc.StartBluetoothScan()
	writeJSON(w, http.StatusAccepted, res)
}

func (s *Server) handleBluetoothHistory(w http.ResponseWriter, r *http.Request) {
	since := storage.FormatTime(time.Now().Add(-24 * time.Hour))
	points, err := s.svc.Store().BluetoothHistory(r.PathValue("id"), since)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if points == nil {
		points = []model.BluetoothHistoryPoint{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"deviceId": r.PathValue("id"), "since": since, "points": points})
}

func (s *Server) handleBluetoothUpdate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Trusted *bool `json:"trusted"`
	}
	if err := decodeJSON(r, &body); err != nil || body.Trusted == nil {
		writeErr(w, http.StatusBadRequest, "body must include a boolean 'trusted' field")
		return
	}
	if err := s.svc.Store().SetBluetoothTrusted(r.PathValue("id"), *body.Trusted); err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, "Bluetooth device not found")
		return
	}
	s.svc.AddLog("bluetooth", "info", "bluetooth", "Bluetooth device trust updated", fmt.Sprintf("id=%s trusted=%v", r.PathValue("id"), *body.Trusted), "", "")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func capabilityByID(caps []model.Capability, id string) model.Capability {
	for _, c := range caps {
		if c.ID == id {
			return c
		}
	}
	return model.Capability{ID: id, Status: "unavailable"}
}

// ---------- Security, alerts, firewall ----------

func (s *Server) securityRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/security/findings", s.handleFindings)
	mux.HandleFunc("PATCH /api/v1/security/findings/{id}", s.handleFindingUpdate)
	mux.HandleFunc("GET /api/v1/alerts", s.handleAlerts)
	mux.HandleFunc("PATCH /api/v1/alerts/{id}", s.handleAlertUpdate)
	mux.HandleFunc("GET /api/v1/alerts/export", s.handleAlertsExport)
	mux.HandleFunc("GET /api/v1/firewall", s.handleFirewall)
}

func (s *Server) handleFindings(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	flt := storage.FindingFilter{Status: q.Get("status"), Severity: q.Get("severity"), Search: q.Get("search"), Limit: 500}
	findings, err := s.svc.Store().ListFindings(flt)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if findings == nil {
		findings = []model.SecurityFinding{}
	}
	all, _ := s.svc.Store().ListFindings(storage.FindingFilter{Limit: 1000})
	byStatus := map[string]int{}
	bySeverity := map[string]int{}
	openBySeverity := map[string]int{}
	for _, f := range all {
		byStatus[f.Status]++
		bySeverity[f.Severity]++
		if f.Status == "open" {
			openBySeverity[f.Severity]++
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"findings":       findings,
		"total":          len(all),
		"byStatus":       byStatus,
		"bySeverity":     bySeverity,
		"openBySeverity": openBySeverity,
		"openTotal":      byStatus["open"],
		"confirmedOpen":  countConfirmedOpen(all),
	})
}

func countConfirmedOpen(all []model.SecurityFinding) int {
	n := 0
	for _, f := range all {
		if f.Status == "open" && f.Confirmed {
			n++
		}
	}
	return n
}

func (s *Server) handleFindingUpdate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Status string `json:"status"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	f, err := s.svc.Store().UpdateFindingStatus(r.PathValue("id"), strings.ToLower(strings.TrimSpace(body.Status)))
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, storage.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, err.Error())
		return
	}
	s.svc.AddLog("security", "info", "security", "Security finding marked "+f.Status+": "+f.Title, "rule="+f.RuleID, f.DeviceID, f.NetworkID)
	s.svc.Hub().Publish("security", f)
	writeJSON(w, http.StatusOK, map[string]any{"finding": f})
}

func alertFilterFromQuery(r *http.Request) storage.AlertFilter {
	q := r.URL.Query()
	return storage.AlertFilter{
		Status:   q.Get("status"),
		Severity: q.Get("severity"),
		Type:     q.Get("type"),
		Search:   q.Get("search"),
		Limit:    queryInt(r, "limit", 300),
	}
}

func (s *Server) handleAlerts(w http.ResponseWriter, r *http.Request) {
	alerts, err := s.svc.Store().ListAlerts(alertFilterFromQuery(r))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if alerts == nil {
		alerts = []model.Alert{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"alerts": alerts, "counts": s.svc.Store().AlertCounts()})
}

func (s *Server) handleAlertUpdate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Status string `json:"status"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	a, err := s.svc.Store().UpdateAlertStatus(r.PathValue("id"), strings.ToLower(strings.TrimSpace(body.Status)))
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, storage.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, err.Error())
		return
	}
	s.svc.AddLog("alert", "info", "alerts", "Alert marked "+a.Status+": "+a.Title, "type="+a.Type, a.DeviceID, a.NetworkID)
	s.svc.Hub().Publish("alerts", map[string]any{"id": a.ID, "status": a.Status})
	writeJSON(w, http.StatusOK, map[string]any{"alert": a})
}

func (s *Server) handleAlertsExport(w http.ResponseWriter, r *http.Request) {
	flt := alertFilterFromQuery(r)
	flt.Limit = 1000
	alerts, err := s.svc.Store().ListAlerts(flt)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	format := strings.ToLower(r.URL.Query().Get("format"))
	base := "house-network-alerts-" + time.Now().UTC().Format("20060102-150405")
	if format == "json" {
		writeDownload(w, base+".json", "application/json", mustJSON(map[string]any{"exportedAt": storage.Now(), "alerts": alerts}))
		return
	}
	var b strings.Builder
	b.WriteString("created_at,updated_at,type,severity,status,count,title,message,device,network_id,acknowledged_at,resolved_at\n")
	for _, a := range alerts {
		fmt.Fprintf(&b, "%s,%s,%s,%s,%s,%d,%s,%s,%s,%s,%s,%s\n", a.CreatedAt, a.UpdatedAt, a.Type, a.Severity, a.Status, a.Count, csvCell(a.Title), csvCell(a.Message), csvCell(a.DeviceName), a.NetworkID, a.AcknowledgedAt, a.ResolvedAt)
	}
	writeDownload(w, base+".csv", "text/csv; charset=utf-8", []byte(b.String()))
}

func (s *Server) handleFirewall(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.svc.FirewallState(r.Context()))
}

// ---------- Router integrations ----------

func (s *Server) routerRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/routers", s.handleRoutersList)
	mux.HandleFunc("POST /api/v1/routers/test", s.handleRouterTestConfig)
	mux.HandleFunc("POST /api/v1/routers", s.handleRouterCreate)
	mux.HandleFunc("PATCH /api/v1/routers/{id}", s.handleRouterUpdate)
	mux.HandleFunc("DELETE /api/v1/routers/{id}", s.handleRouterDelete)
	mux.HandleFunc("POST /api/v1/routers/{id}/test", s.handleRouterTestSaved)
	mux.HandleFunc("POST /api/v1/routers/{id}/poll", s.handleRouterPollNow)
}

func (s *Server) handleRoutersList(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.ListRouters()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"integrations": list, "adapters": s.svc.RouterAdapters()})
}

func (s *Server) handleRouterTestConfig(w http.ResponseWriter, r *http.Request) {
	var req monitor.RouterSaveRequest
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, s.svc.TestRouterConfig(r.Context(), req))
}

func (s *Server) handleRouterCreate(w http.ResponseWriter, r *http.Request) {
	var req monitor.RouterSaveRequest
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	req.ID = ""
	saved, err := s.svc.SaveRouter(req)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"integration": saved})
}

func (s *Server) handleRouterUpdate(w http.ResponseWriter, r *http.Request) {
	var req monitor.RouterSaveRequest
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	req.ID = r.PathValue("id")
	saved, err := s.svc.SaveRouter(req)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"integration": saved})
}

func (s *Server) handleRouterDelete(w http.ResponseWriter, r *http.Request) {
	if err := s.svc.DeleteRouter(r.PathValue("id")); err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleRouterTestSaved(w http.ResponseWriter, r *http.Request) {
	rec, res, err := s.svc.TestSavedRouter(r.Context(), r.PathValue("id"))
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, "router integration not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"integration": rec, "result": res})
}

func (s *Server) handleRouterPollNow(w http.ResponseWriter, r *http.Request) {
	rec, err := s.svc.PollRouterNow(r.Context(), r.PathValue("id"))
	if err != nil {
		writeErr(w, http.StatusNotFound, "router integration not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"integration": rec})
}
