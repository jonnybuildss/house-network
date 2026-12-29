package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/monitor"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

func (s *Server) routes(mux *http.ServeMux) {
	// Core
	mux.HandleFunc("GET /api/v1/bootstrap", s.handleBootstrap)
	mux.HandleFunc("GET /api/v1/capabilities", s.handleCapabilities)
	mux.HandleFunc("POST /api/v1/onboarding/complete", s.handleOnboardingComplete)
	mux.HandleFunc("GET /api/v1/interfaces", s.handleInterfaces)
	mux.HandleFunc("POST /api/v1/monitoring/pause", s.handleMonitoringPause)
	mux.HandleFunc("POST /api/v1/monitoring/resume", s.handleMonitoringResume)
	mux.HandleFunc("GET /api/v1/overview", s.handleOverview)
	mux.HandleFunc("GET /api/v1/traffic", s.handleTraffic)
	mux.HandleFunc("GET /api/v1/traffic/export", s.handleTrafficExport)
	mux.HandleFunc("GET /api/v1/events", s.handleEvents)
	mux.HandleFunc("GET /api/v1/system", s.handleSystem)

	// Networks
	mux.HandleFunc("GET /api/v1/networks", s.handleNetworksList)
	mux.HandleFunc("POST /api/v1/networks", s.handleNetworkCreate)
	mux.HandleFunc("PATCH /api/v1/networks/{id}", s.handleNetworkUpdate)
	mux.HandleFunc("DELETE /api/v1/networks/{id}", s.handleNetworkDelete)
	mux.HandleFunc("POST /api/v1/networks/discover", s.handleNetworksDiscover)
	mux.HandleFunc("POST /api/v1/networks/{id}/activate", s.handleNetworkActivate)
	mux.HandleFunc("GET /api/v1/networks/export", s.handleNetworksExport)
	mux.HandleFunc("POST /api/v1/networks/import", s.handleNetworksImport)

	// Devices, connections, wireless, security, alerts, firewall, routers
	s.deviceRoutes(mux)
	s.wirelessRoutes(mux)
	s.securityRoutes(mux)
	s.routerRoutes(mux)

	// Diagnostics and tools
	s.toolRoutes(mux)

	// Reports, logs, settings, storage
	mux.HandleFunc("GET /api/v1/reports", s.handleReports)
	mux.HandleFunc("GET /api/v1/reports/export", s.handleReportsExport)
	mux.HandleFunc("GET /api/v1/logs", s.handleLogs)
	mux.HandleFunc("DELETE /api/v1/logs", s.handleLogsClear)
	mux.HandleFunc("GET /api/v1/logs/export", s.handleLogsExport)
	mux.HandleFunc("GET /api/v1/settings", s.handleSettingsGet)
	mux.HandleFunc("PATCH /api/v1/settings", s.handleSettingsPatch)
	mux.HandleFunc("GET /api/v1/storage", s.handleStorage)
	mux.HandleFunc("POST /api/v1/storage/backup", s.handleStorageBackup)
	mux.HandleFunc("GET /api/v1/storage/backups/{name}", s.handleStorageBackupDownload)
	mux.HandleFunc("POST /api/v1/storage/restore", s.handleStorageRestore)
	mux.HandleFunc("POST /api/v1/storage/prune", s.handleStoragePrune)
	mux.HandleFunc("POST /api/v1/storage/clear-history", s.handleStorageClearHistory)
	mux.HandleFunc("POST /api/v1/storage/reset", s.handleStorageReset)
	mux.HandleFunc("GET /api/v1/storage/export", s.handleStorageExport)
	mux.HandleFunc("GET /api/v1/map/layouts", s.handleMapLayouts)
	mux.HandleFunc("POST /api/v1/map/layouts", s.handleMapLayoutSave)
	mux.HandleFunc("DELETE /api/v1/map/layouts/{id}", s.handleMapLayoutDelete)
}

func (s *Server) handleBootstrap(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.svc.Bootstrap())
}

func (s *Server) handleCapabilities(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"capabilities": s.svc.Capabilities()})
}

type onboardingRequest struct {
	MonitoredInterfaces []string                 `json:"monitoredInterfaces"`
	AuthorizedSubnets   []string                 `json:"authorizedSubnets"`
	Retention           *model.RetentionSettings `json:"retention"`
}

func (s *Server) handleOnboardingComplete(w http.ResponseWriter, r *http.Request) {
	var req onboardingRequest
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	boot, err := s.svc.CompleteOnboarding(req.MonitoredInterfaces, req.AuthorizedSubnets, req.Retention)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, boot)
}

func (s *Server) handleInterfaces(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"interfaces": s.svc.Interfaces()})
}

func (s *Server) handleMonitoringPause(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"monitoring": s.svc.SetPaused(true)})
}

func (s *Server) handleMonitoringResume(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"monitoring": s.svc.SetPaused(false)})
}

func (s *Server) handleSystem(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.svc.SystemInfo())
}

func (s *Server) handleOverview(w http.ResponseWriter, r *http.Request) {
	res, err := s.svc.Overview(r.URL.Query().Get("range"), r.URL.Query().Get("from"), r.URL.Query().Get("to"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleTraffic(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	res, err := s.svc.Traffic(q.Get("range"), q.Get("from"), q.Get("to"), q.Get("interface"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleTrafficExport(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	dash, err := s.svc.Traffic(q.Get("range"), q.Get("from"), q.Get("to"), q.Get("interface"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	format := strings.ToLower(q.Get("format"))
	if format == "" {
		format = "csv"
	}
	base := "house-network-traffic-" + time.Now().UTC().Format("20060102-150405")
	if format == "json" {
		payload := map[string]any{"exportedAt": storage.Now(), "range": dash.Range, "summary": dash.Summary, "series": dash.Series, "interfaces": dash.Interfaces, "protocols": dash.Protocols, "topConsumers": dash.TopConsumers}
		writeDownload(w, base+".json", "application/json", mustJSON(payload))
		return
	}
	var b strings.Builder
	b.WriteString("timestamp,rx_bps,tx_bps,rx_bytes,tx_bytes\n")
	for _, p := range dash.Series.Points {
		fmt.Fprintf(&b, "%s,%.2f,%.2f,%d,%d\n", p.TS, p.RxBps, p.TxBps, p.RxBytes, p.TxBytes)
	}
	writeDownload(w, base+".csv", "text/csv; charset=utf-8", []byte(b.String()))
}

// ---------- Networks ----------

func (s *Server) handleNetworksList(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"networks": s.svc.NetworksEnriched()})
}

func (s *Server) handleNetworkCreate(w http.ResponseWriter, r *http.Request) {
	var in model.NetworkProfile
	if err := decodeJSON(r, &in); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	saved, err := s.svc.SaveNetworkProfile(in)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"network": saved, "networks": s.svc.NetworksEnriched()})
}

func (s *Server) handleNetworkUpdate(w http.ResponseWriter, r *http.Request) {
	var patch monitor.NetworkPatch
	if err := decodeJSON(r, &patch); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	saved, err := s.svc.UpdateNetworkProfile(r.PathValue("id"), patch)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, storage.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"network": saved, "networks": s.svc.NetworksEnriched()})
}

func (s *Server) handleNetworkDelete(w http.ResponseWriter, r *http.Request) {
	nets, err := s.svc.DeleteNetworkProfile(r.PathValue("id"))
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, storage.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "networks": nets})
}

func (s *Server) handleNetworksDiscover(w http.ResponseWriter, r *http.Request) {
	if _, err := s.svc.DiscoverNetworks(r.Context()); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.svc.AddLog("network", "info", "networks", "Connected networks refreshed", "", "", "")
	writeJSON(w, http.StatusOK, map[string]any{"networks": s.svc.NetworksEnriched()})
}

func (s *Server) handleNetworkActivate(w http.ResponseWriter, r *http.Request) {
	nets, err := s.svc.SetActiveNetwork(r.PathValue("id"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"networks": nets})
}

func (s *Server) handleNetworksExport(w http.ResponseWriter, r *http.Request) {
	nets, err := s.svc.ExportNetworks()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	payload := map[string]any{"exportedAt": storage.Now(), "kind": "house-network-profiles", "version": 1, "networks": nets}
	writeDownload(w, "house-network-profiles.json", "application/json", mustJSON(payload))
}

func (s *Server) handleNetworksImport(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Networks []model.NetworkProfile `json:"networks"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	nets, err := s.svc.ImportNetworks(body.Networks)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"networks": s.svc.NetworksEnriched(), "imported": len(nets)})
}

// ---------- Reports ----------

func (s *Server) handleReports(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	rep, err := s.svc.Report(q.Get("range"), q.Get("from"), q.Get("to"), q.Get("groupBy"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func (s *Server) handleReportsExport(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	rep, err := s.svc.Report(q.Get("range"), q.Get("from"), q.Get("to"), q.Get("groupBy"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	format := strings.ToLower(q.Get("format"))
	base := "house-network-report-" + time.Now().UTC().Format("20060102-150405")
	if format == "json" {
		writeDownload(w, base+".json", "application/json", mustJSON(rep))
		return
	}
	var b strings.Builder
	b.WriteString("bucket,rx_bytes,tx_bytes,avg_rx_bps,avg_tx_bps,peak_rx_bps,peak_tx_bps\n")
	for _, u := range rep.Usage {
		fmt.Fprintf(&b, "%s,%d,%d,%.2f,%.2f,%.2f,%.2f\n", u.Bucket, u.RxBytes, u.TxBytes, u.AvgRxBps, u.AvgTxBps, u.PeakRxBps, u.PeakTxBps)
	}
	b.WriteString("\n# summary\n")
	fmt.Fprintf(&b, "total_rx_bytes,%d\ntotal_tx_bytes,%d\npeak_rx_bps,%.2f\npeak_tx_bps,%.2f\n", rep.Summary.TotalRxBytes, rep.Summary.TotalTxBytes, rep.Summary.PeakRxBps, rep.Summary.PeakTxBps)
	writeDownload(w, base+".csv", "text/csv; charset=utf-8", []byte(b.String()))
}

// ---------- Logs ----------

func logFilterFromQuery(r *http.Request) storage.LogFilter {
	q := r.URL.Query()
	limit := queryInt(r, "limit", 400)
	if limit > 5000 {
		limit = 5000
	}
	return storage.LogFilter{
		Category: q.Get("category"),
		Severity: q.Get("severity"),
		Source:   q.Get("source"),
		Search:   q.Get("search"),
		From:     q.Get("from"),
		To:       q.Get("to"),
		DeviceID: q.Get("deviceId"),
		Limit:    limit,
		Offset:   queryInt(r, "offset", 0),
	}
}

func (s *Server) handleLogs(w http.ResponseWriter, r *http.Request) {
	flt := logFilterFromQuery(r)
	logs, err := s.svc.Store().ListLogs(flt)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"logs": logs, "limit": flt.Limit, "offset": flt.Offset})
}

func (s *Server) handleLogsClear(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Confirm bool `json:"confirm"`
	}
	_ = decodeJSON(r, &body)
	if !body.Confirm {
		writeErr(w, http.StatusBadRequest, "clearing logs requires explicit confirmation")
		return
	}
	if err := s.svc.Store().ClearLogs(); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.svc.AddLog("system", "warning", "settings", "Activity logs cleared", "All previous activity log entries were removed by the user.", "", "")
	s.svc.Hub().Publish("logs", map[string]any{"cleared": true})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleLogsExport(w http.ResponseWriter, r *http.Request) {
	flt := logFilterFromQuery(r)
	flt.Limit = 5000
	logs, err := s.svc.Store().ListLogs(flt)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	format := strings.ToLower(r.URL.Query().Get("format"))
	base := "house-network-logs-" + time.Now().UTC().Format("20060102-150405")
	if format == "json" {
		writeDownload(w, base+".json", "application/json", mustJSON(map[string]any{"exportedAt": storage.Now(), "logs": logs}))
		return
	}
	var b strings.Builder
	b.WriteString("timestamp,category,severity,source,device_id,network_id,message,details\n")
	for _, l := range logs {
		fmt.Fprintf(&b, "%s,%s,%s,%s,%s,%s,%s,%s\n", l.TS, csvCell(l.Category), csvCell(l.Severity), csvCell(l.Source), csvCell(l.DeviceID), csvCell(l.NetworkID), csvCell(l.Message), csvCell(l.Details))
	}
	writeDownload(w, base+".csv", "text/csv; charset=utf-8", []byte(b.String()))
}

// ---------- Settings ----------

func (s *Server) handleSettingsGet(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"settings": s.svc.Settings()})
}

func (s *Server) handleSettingsPatch(w http.ResponseWriter, r *http.Request) {
	body, err := readLimitedBody(r, 1<<20)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	saved, err := s.svc.UpdateSettings(body)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": saved})
}

// ---------- Storage ----------

func (s *Server) handleStorage(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.svc.StorageInfo())
}

func (s *Server) handleStorageBackup(w http.ResponseWriter, r *http.Request) {
	path, err := s.svc.BackupDatabase()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	fi, _ := os.Stat(path)
	size := int64(0)
	if fi != nil {
		size = fi.Size()
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "name": filepath.Base(path), "sizeBytes": size, "downloadUrl": "/api/v1/storage/backups/" + url.PathEscape(filepath.Base(path))})
}

func (s *Server) handleStorageBackupDownload(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	data, err := s.svc.ReadBackup(name)
	if err != nil {
		writeErr(w, http.StatusNotFound, err.Error())
		return
	}
	writeDownload(w, name, "application/octet-stream", data)
}

func (s *Server) handleStorageRestore(w http.ResponseWriter, r *http.Request) {
	data, err := readLimitedBody(r, 512<<20)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.svc.RestoreBackup(data); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Database restored. Monitoring restarted with the restored settings."})
}

func (s *Server) handleStoragePrune(w http.ResponseWriter, r *http.Request) {
	s.svc.PruneNow()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleStorageClearHistory(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Confirm bool `json:"confirm"`
	}
	_ = decodeJSON(r, &body)
	if !body.Confirm {
		writeErr(w, http.StatusBadRequest, "deleting historical data requires explicit confirmation")
		return
	}
	if err := s.svc.ClearHistoricalData(); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleStorageReset(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Confirm bool `json:"confirm"`
	}
	_ = decodeJSON(r, &body)
	if !body.Confirm {
		writeErr(w, http.StatusBadRequest, "resetting the application requires explicit confirmation")
		return
	}
	if err := s.svc.ResetApplication(); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "bootstrap": s.svc.Bootstrap()})
}

func (s *Server) handleStorageExport(w http.ResponseWriter, r *http.Request) {
	data, err := s.svc.ExportAllData()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeDownload(w, "house-network-export-"+time.Now().UTC().Format("20060102-150405")+".json", "application/json", mustJSON(data))
}

// ---------- Map layouts ----------

func (s *Server) handleMapLayouts(w http.ResponseWriter, r *http.Request) {
	layouts, err := s.svc.Store().ListMapLayouts()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"layouts": layouts})
}

func (s *Server) handleMapLayoutSave(w http.ResponseWriter, r *http.Request) {
	var in model.MapLayout
	if err := decodeJSON(r, &in); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" || len(in.Name) > 60 {
		writeErr(w, http.StatusBadRequest, "layout name must be 1-60 characters")
		return
	}
	raw, err := json.Marshal(in.Data)
	if err != nil || len(raw) > 200_000 {
		writeErr(w, http.StatusBadRequest, "layout data is too large")
		return
	}
	saved, err := s.svc.Store().SaveMapLayout(in)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.svc.AddLog("configuration", "info", "topology", "Topology layout saved: "+saved.Name, "", "", "")
	writeJSON(w, http.StatusOK, map[string]any{"layout": saved})
}

func (s *Server) handleMapLayoutDelete(w http.ResponseWriter, r *http.Request) {
	if err := s.svc.Store().DeleteMapLayout(r.PathValue("id")); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// ---------- Shared helpers ----------

func readLimitedBody(r *http.Request, limit int64) ([]byte, error) {
	data, err := ioReadAllLimit(r, limit)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 {
		return nil, errors.New("request body is empty")
	}
	return data, nil
}

func mustJSON(v any) []byte {
	b, _ := json.MarshalIndent(v, "", "  ")
	return b
}

func writeDownload(w http.ResponseWriter, filename, contentType string, data []byte) {
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

// subnetCalc computes IPv4 subnet details for the Subnet Calculator tool.
func subnetCalc(cidr string) (map[string]any, error) {
	ip, ipNet, err := net.ParseCIDR(strings.TrimSpace(cidr))
	if err != nil {
		return nil, errors.New("enter a valid CIDR, for example 192.168.1.0/24")
	}
	v4 := ip.To4()
	if v4 == nil {
		return nil, errors.New("the subnet calculator supports IPv4 CIDR ranges")
	}
	ones, bits := ipNet.Mask.Size()
	if bits != 32 {
		return nil, errors.New("the subnet calculator supports IPv4 CIDR ranges")
	}
	network := ipNet.IP.To4()
	size := uint64(1) << uint(32-ones)
	first := make(net.IP, 4)
	last := make(net.IP, 4)
	copy(first, network)
	copy(last, network)
	if ones < 31 {
		first[3]++
		for i := 0; i < 4; i++ {
			last[i] = network[i] | ^ipNet.Mask[i]
		}
		last[3]--
	} else if ones == 31 {
		first = network
		for i := 0; i < 4; i++ {
			last[i] = network[i] | ^ipNet.Mask[i]
		}
	}
	usable := uint64(0)
	if size > 2 {
		usable = size - 2
	} else if size == 2 {
		usable = 2
	}
	out := map[string]any{
		"input":          cidr,
		"network":        network.String(),
		"cidr":           network.String() + "/" + strconv.Itoa(ones),
		"prefix":         ones,
		"netmask":        net.IP(ipNet.Mask).String(),
		"wildcard":       net.IP(net.IP{^ipNet.Mask[0], ^ipNet.Mask[1], ^ipNet.Mask[2], ^ipNet.Mask[3]}).String(),
		"broadcast":      nil,
		"firstHost":      first.String(),
		"lastHost":       last.String(),
		"totalAddresses": size,
		"usableHosts":    usable,
		"private":        network.IsPrivate(),
		"ipClass":        ipClass(network[0]),
	}
	if ones <= 30 {
		b := make(net.IP, 4)
		for i := 0; i < 4; i++ {
			b[i] = network[i] | ^ipNet.Mask[i]
		}
		out["broadcast"] = b.String()
	}
	return out, nil
}

func ipClass(first byte) string {
	switch {
	case first < 128:
		return "A"
	case first < 192:
		return "B"
	case first < 224:
		return "C"
	case first < 240:
		return "D (multicast)"
	default:
		return "E (reserved)"
	}
}
