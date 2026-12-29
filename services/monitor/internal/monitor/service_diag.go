package monitor

import (
	"context"
	"fmt"

	"github.com/jonnybuildss/house-network/services/monitor/internal/diagnostics"
	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

func diagnosticsZeroPublicIP() diagnostics.PublicIPInfo { return diagnostics.PublicIPInfo{} }

func pingSummary(p model.PingStats) string {
	return fmt.Sprintf("received=%d/%d avgMs=%.1f lossPct=%.1f", p.Received, p.Count, p.AvgMs, p.LossPct)
}

// RunPing runs a ping test, stores the result, and logs it.
func (s *Service) RunPing(ctx context.Context, target string, count int) model.PingStats {
	res := s.diag.Ping(ctx, target, count)
	_, _ = s.store.SaveDiagnosticResult("ping", target, res.Status, pingSummary(res), res.DurationMs, res)
	s.AddLog("diagnostics", "info", "diagnostics", fmt.Sprintf("Ping %s: %s", target, res.Status), pingSummary(res), "", "")
	return res
}

// RunTraceroute runs a traceroute and stores the result.
func (s *Service) RunTraceroute(ctx context.Context, target string, maxHops int) model.TracerouteResult {
	res := s.diag.Traceroute(ctx, target, maxHops)
	summary := fmt.Sprintf("hops=%d status=%s", len(res.Hops), res.Status)
	_, _ = s.store.SaveDiagnosticResult("traceroute", target, res.Status, summary, res.DurationMs, res)
	s.AddLog("diagnostics", "info", "diagnostics", fmt.Sprintf("Traceroute %s: %s", target, res.Status), summary, "", "")
	return res
}

// LookupDNS runs a DNS query, stores the result, and logs it.
func (s *Service) LookupDNS(ctx context.Context, name, recordType string) model.DNSResult {
	res := s.diag.LookupDNS(ctx, name, recordType)
	summary := fmt.Sprintf("type=%s records=%d status=%s", res.Type, len(res.Records), res.Status)
	_, _ = s.store.SaveDiagnosticResult("dns", name, res.Status, summary, res.DurationMs, res)
	s.AddLog("diagnostics", "info", "diagnostics", fmt.Sprintf("DNS lookup %s (%s): %s", name, res.Type, res.Status), summary, "", "")
	return res
}

// RunSpeedTest performs an explicit external speed test, stores it, and logs it.
func (s *Service) RunSpeedTest(ctx context.Context, downBytes, upBytes int64) model.SpeedTestResult {
	res := s.speed.Run(ctx, downBytes, upBytes)
	saved, err := s.store.SaveSpeedTest(res)
	if err != nil {
		s.AddLog("database", "error", "storage", "Could not store speed test result", err.Error(), "", "")
	}
	if res.Status == "ok" {
		s.AddLog("diagnostics", "info", "diagnostics", "Internet speed test completed", fmt.Sprintf("downloadBps=%.0f uploadBps=%.0f latencyMs=%.1f jitterMs=%.1f server=%s", res.DownloadBps, res.UploadBps, res.LatencyMs, res.JitterMs, res.Server), "", "")
	} else {
		s.AddLog("diagnostics", "warning", "diagnostics", "Internet speed test failed", res.Error, "", "")
	}
	if err != nil {
		return res
	}
	if saved.TS == "" {
		saved = res
	}
	return saved
}

// ListSpeedTests returns recent speed tests.
func (s *Service) ListSpeedTests(limit int) ([]model.SpeedTestResult, error) {
	return s.store.ListSpeedTests(limit)
}

// RunChecks runs the availability checks, stores the result, and logs it.
func (s *Service) RunChecks(ctx context.Context) model.ChecksResult {
	res := s.diag.RunChecks(ctx, s.Interfaces())
	fails := 0
	for _, it := range res.Items {
		if it.Status == "fail" {
			fails++
		}
	}
	_, _ = s.store.SaveDiagnosticResult("checks", "local", "ok", fmt.Sprintf("items=%d failures=%d", len(res.Items), fails), 0, res)
	s.AddLog("diagnostics", "info", "diagnostics", "Network checks completed", fmt.Sprintf("items=%d failures=%d", len(res.Items), fails), "", "")
	return res
}

// RunIperf3 runs the optional iperf3 throughput test and logs it.
func (s *Service) RunIperf3(ctx context.Context, host string, port, durationSec int) model.IperfResult {
	res := diagnostics.RunIperf3(ctx, host, port, durationSec)
	_, _ = s.store.SaveDiagnosticResult("iperf3", host, res.Status, res.Message, 0, res)
	s.AddLog("diagnostics", "info", "diagnostics", fmt.Sprintf("Local throughput test (%s): %s", host, res.Status), res.Message, "", "")
	return res
}

// Iperf3Availability reports whether iperf3 is installed.
func (s *Service) Iperf3Availability() (bool, string, string) {
	ok, bin := diagnostics.IperfAvailable()
	if ok {
		return true, bin, "iperf3 is installed. Start an iperf3 server on the other authorized device, then run the test."
	}
	return false, "", "iperf3 is not installed on this computer. Install it with: brew install iperf3 (macOS), sudo apt install iperf3 (Debian/Ubuntu), or see iperf.fr."
}

// DiagnosticHistory returns stored diagnostic results.
func (s *Service) DiagnosticHistory(kind string, limit int) ([]model.DiagnosticResult, error) {
	return s.store.ListDiagnosticResults(kind, limit)
}
