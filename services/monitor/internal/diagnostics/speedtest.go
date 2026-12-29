package diagnostics

import (
	"bytes"
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"math"
	"net/http"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

const (
	speedTestServer  = "speed.cloudflare.com (Cloudflare edge network)"
	defaultDownBytes = int64(10_000_000)
	defaultUpBytes   = int64(5_000_000)
)

// SpeedTester measures internet throughput against Cloudflare's public speed
// test endpoints. It only runs when the user explicitly starts a test and is
// always reported as an external measurement.
type SpeedTester struct {
	client *http.Client
}

// NewSpeedTester creates a speed tester with conservative timeouts.
func NewSpeedTester() *SpeedTester {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = 20 * time.Second
	return &SpeedTester{client: &http.Client{Transport: transport, Timeout: 40 * time.Second}}
}

// Run executes latency, download, and upload measurements. Packet loss is not
// measured by this HTTP-based test and stays null.
func (s *SpeedTester) Run(ctx context.Context, downBytes, upBytes int64) model.SpeedTestResult {
	res := model.SpeedTestResult{
		TS:       time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		Server:   speedTestServer,
		External: true,
		Status:   "error",
	}
	if downBytes <= 0 || downBytes > 100_000_000 {
		downBytes = defaultDownBytes
	}
	if upBytes <= 0 || upBytes > 50_000_000 {
		upBytes = defaultUpBytes
	}

	// Latency probes (small responses, first request excluded as warm-up).
	latencies := []float64{}
	for i := 0; i < 6; i++ {
		start := time.Now()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://speed.cloudflare.com/__down?bytes=0", nil)
		if err != nil {
			res.Error = err.Error()
			return res
		}
		resp, err := s.client.Do(req)
		if err != nil {
			res.Error = "latency probe failed: " + err.Error()
			return res
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
		if i > 0 {
			latencies = append(latencies, float64(time.Since(start).Microseconds())/1000)
		}
	}
	if len(latencies) == 0 {
		res.Error = "latency probes returned no measurements"
		return res
	}
	sum := 0.0
	for _, v := range latencies {
		sum += v
	}
	res.LatencyMs = round1(sum / float64(len(latencies)))
	var jitter float64
	for i := 1; i < len(latencies); i++ {
		jitter += math.Abs(latencies[i] - latencies[i-1])
	}
	if len(latencies) > 1 {
		jitter /= float64(len(latencies) - 1)
	}
	res.JitterMs = round1(jitter)

	// Download
	dStart := time.Now()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("https://speed.cloudflare.com/__down?bytes=%d", downBytes), nil)
	if err != nil {
		res.Error = err.Error()
		return res
	}
	resp, err := s.client.Do(req)
	if err != nil {
		res.Error = "download test failed: " + err.Error()
		return res
	}
	n, copyErr := io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	elapsed := time.Since(dStart).Seconds()
	if copyErr != nil && n == 0 {
		res.Error = "download test failed: " + copyErr.Error()
		return res
	}
	res.BytesDown = uint64(n)
	if elapsed > 0 {
		res.DownloadBps = float64(n) * 8 / elapsed
	}

	// Upload
	payload := make([]byte, upBytes)
	if _, err := rand.Read(payload); err != nil {
		for i := range payload {
			payload[i] = byte(i)
		}
	}
	uStart := time.Now()
	ureq, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://speed.cloudflare.com/__up", bytes.NewReader(payload))
	if err != nil {
		res.Error = err.Error()
		return res
	}
	ureq.Header.Set("Content-Type", "application/octet-stream")
	uresp, err := s.client.Do(ureq)
	if err != nil {
		res.Error = "upload test failed: " + err.Error()
		res.Status = "error"
		return res
	}
	_, _ = io.Copy(io.Discard, uresp.Body)
	uresp.Body.Close()
	uElapsed := time.Since(uStart).Seconds()
	res.BytesUp = uint64(len(payload))
	if uElapsed > 0 {
		res.UploadBps = float64(len(payload)) * 8 / uElapsed
	}
	res.PacketLossPct = nil
	if res.DownloadBps > 0 || res.UploadBps > 0 {
		res.Status = "ok"
	}
	return res
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }
