package api

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/diagnostics"
	"github.com/jonnybuildss/house-network/services/monitor/internal/discovery"
	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

func (s *Server) toolRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/diagnostics/ping", s.handlePing)
	mux.HandleFunc("POST /api/v1/diagnostics/traceroute", s.handleTraceroute)
	mux.HandleFunc("POST /api/v1/diagnostics/dns", s.handleDNS)
	mux.HandleFunc("POST /api/v1/diagnostics/speedtest", s.handleSpeedTest)
	mux.HandleFunc("GET /api/v1/diagnostics/speedtests", s.handleSpeedTests)
	mux.HandleFunc("POST /api/v1/diagnostics/checks", s.handleChecks)
	mux.HandleFunc("GET /api/v1/diagnostics/history", s.handleDiagnosticHistory)
	mux.HandleFunc("GET /api/v1/diagnostics/iperf", s.handleIperfAvailable)
	mux.HandleFunc("POST /api/v1/diagnostics/iperf", s.handleIperf)

	mux.HandleFunc("POST /api/v1/tools/mac", s.handleMACLookup)
	mux.HandleFunc("POST /api/v1/tools/wol", s.handleWOL)
	mux.HandleFunc("POST /api/v1/tools/port-check", s.handlePortCheck)
	mux.HandleFunc("POST /api/v1/tools/ssdp", s.handleSSDP)
	mux.HandleFunc("GET /api/v1/tools/routing-table", s.handleRoutingTable)
	mux.HandleFunc("GET /api/v1/tools/arp-table", s.handleARPTable)
	mux.HandleFunc("POST /api/v1/tools/public-ip", s.handlePublicIP)
	mux.HandleFunc("POST /api/v1/tools/subnet", s.handleSubnet)
}

func (s *Server) handlePing(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Target string `json:"target"`
		Count  int    `json:"count"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := diagnostics.ValidateTarget(body.Target); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, s.svc.RunPing(r.Context(), strings.TrimSpace(body.Target), body.Count))
}

func (s *Server) handleTraceroute(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Target  string `json:"target"`
		MaxHops int    `json:"maxHops"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := diagnostics.ValidateTarget(body.Target); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, s.svc.RunTraceroute(r.Context(), strings.TrimSpace(body.Target), body.MaxHops))
}

func (s *Server) handleDNS(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
		Type string `json:"type"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(body.Name) == "" {
		writeErr(w, http.StatusBadRequest, "name is required")
		return
	}
	writeJSON(w, http.StatusOK, s.svc.LookupDNS(r.Context(), strings.TrimSpace(body.Name), body.Type))
}

func (s *Server) handleSpeedTest(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DownBytes int64 `json:"downBytes"`
		UpBytes   int64 `json:"upBytes"`
		Confirm   bool  `json:"confirm"`
	}
	_ = decodeJSON(r, &body)
	if !body.Confirm {
		writeErr(w, http.StatusBadRequest, "speed tests send data to an external service and require confirm=true")
		return
	}
	res := s.svc.RunSpeedTest(r.Context(), body.DownBytes, body.UpBytes)
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleSpeedTests(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.ListSpeedTests(queryInt(r, "limit", 30))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if list == nil {
		list = []model.SpeedTestResult{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"speedTests": list})
}

func (s *Server) handleChecks(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.svc.RunChecks(r.Context()))
}

func (s *Server) handleDiagnosticHistory(w http.ResponseWriter, r *http.Request) {
	list, err := s.svc.DiagnosticHistory(r.URL.Query().Get("kind"), queryInt(r, "limit", 30))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if list == nil {
		list = []model.DiagnosticResult{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": list})
}

func (s *Server) handleIperfAvailable(w http.ResponseWriter, r *http.Request) {
	ok, bin, msg := s.svc.Iperf3Availability()
	writeJSON(w, http.StatusOK, map[string]any{"available": ok, "binary": bin, "message": msg})
}

func (s *Server) handleIperf(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Host        string `json:"host"`
		Port        int    `json:"port"`
		DurationSec int    `json:"durationSec"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := diagnostics.ValidateTarget(body.Host); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, s.svc.RunIperf3(r.Context(), strings.TrimSpace(body.Host), body.Port, body.DurationSec))
}

// ---------- Tools ----------

func (s *Server) handleMACLookup(w http.ResponseWriter, r *http.Request) {
	var body struct {
		MAC string `json:"mac"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	norm := oui.NormalizeMAC(body.MAC)
	res := map[string]any{"input": body.MAC, "mac": norm, "valid": norm != "", "manufacturer": "", "randomized": false, "multicast": false}
	if norm != "" {
		res["manufacturer"] = oui.Lookup(norm)
		res["randomized"] = oui.IsRandomized(norm)
		res["multicast"] = oui.IsMulticast(norm)
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleWOL(w http.ResponseWriter, r *http.Request) {
	var body struct {
		MAC       string `json:"mac"`
		Broadcast string `json:"broadcast"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := diagnostics.WakeOnLAN(body.MAC, body.Broadcast); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	s.svc.AddLog("network", "info", "tools", "Wake-on-LAN magic packet sent", "mac="+oui.NormalizeMAC(body.MAC), "", "")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "Magic packet sent for " + oui.NormalizeMAC(body.MAC) + "."})
}

func (s *Server) handlePortCheck(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Host string `json:"host"`
		Port int    `json:"port"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := diagnostics.PortCheck(r.Context(), strings.TrimSpace(body.Host), body.Port)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	s.svc.AddLog("network", "info", "tools", "Port availability checked", fmt.Sprintf("host=%s port=%d status=%s", res.Host, res.Port, res.Status), "", "")
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleSSDP(w http.ResponseWriter, r *http.Request) {
	var body struct {
		WaitSec int `json:"waitSec"`
	}
	_ = decodeJSON(r, &body)
	wait := body.WaitSec
	if wait < 1 {
		wait = 3
	}
	if wait > 8 {
		wait = 8
	}
	start := time.Now()
	devices, err := diagnostics.SSDPDiscover(r.Context(), time.Duration(wait)*time.Second)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.svc.AddLog("network", "info", "tools", "SSDP discovery completed", fmt.Sprintf("responses=%d", len(devices)), "", "")
	writeJSON(w, http.StatusOK, map[string]any{"devices": devices, "durationMs": time.Since(start).Milliseconds(), "waitedSec": wait})
}

func (s *Server) handleRoutingTable(w http.ResponseWriter, r *http.Request) {
	res, err := platform.RoutingTable()
	if err != nil {
		writeErr(w, http.StatusServiceUnavailable, "Routing table is not available: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"raw": res.Stdout + res.Stderr, "exitCode": res.ExitCode, "durationMs": res.DurationMs, "source": "measured"})
}

func (s *Server) handleARPTable(w http.ResponseWriter, r *http.Request) {
	entries := discovery.ReadARP(r.Context())
	raw, _ := platform.ARPTable()
	writeJSON(w, http.StatusOK, map[string]any{"entries": entries, "raw": raw.Stdout, "source": "measured"})
}

func (s *Server) handlePublicIP(w http.ResponseWriter, r *http.Request) {
	info, err := s.svc.LookupPublicIP(r.Context())
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleSubnet(w http.ResponseWriter, r *http.Request) {
	var body struct {
		CIDR string `json:"cidr"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := subnetCalc(body.CIDR)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// ---------- Helpers ----------

func csvCell(s string) string {
	if s == "" {
		return ""
	}
	if strings.ContainsAny(s, ",\"\r\n") {
		return "\"" + strings.ReplaceAll(s, "\"", "\"\"") + "\""
	}
	return s
}

func ioReadAllLimit(r *http.Request, limit int64) ([]byte, error) {
	if r.ContentLength > limit {
		return nil, fmt.Errorf("request body exceeds the %d MB limit", limit/(1<<20))
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("request body exceeds the %d MB limit", limit/(1<<20))
	}
	return data, nil
}

var _ = errors.Is
var _ = storage.Now
