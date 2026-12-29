package diagnostics

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

const (
	speedTestServer  = "speed.cloudflare.com (Cloudflare edge network)"
	speedTestBaseURL = "https://speed.cloudflare.com"

	// Several parallel connections are needed to fill a fast internet link.
	// One HTTP request is limited by TCP slow start and, on fast lines, can
	// under-report the connection speed by an order of magnitude.
	speedTestStreams = 4

	// Sizes are totals for the whole test and are split across the streams.
	// Download sends one request per stream; upload repeats chunk-sized
	// requests for uploadWindow so a single slow stream cannot dominate.
	defaultDownBytes = int64(80_000_000)
	defaultUpBytes   = int64(16_000_000)
	maxDownBytes     = int64(400_000_000)
	maxUpBytes       = int64(200_000_000)
	minStreamBytes   = int64(1_000_000)

	warmUpDownBytes = int64(1_000_000)
	warmUpUpBytes   = int64(256_000)

	latencyProbes       = 8
	latencyWarmUpProbes = 2

	defaultUploadWindow = 5 * time.Second
	latencyBudget       = 20 * time.Second
	transferBudget      = 45 * time.Second
)

// SpeedTester measures internet throughput against Cloudflare's public speed
// test endpoints. It only runs when the user explicitly starts a test and is
// always reported as an external measurement.
type SpeedTester struct {
	client       *http.Client
	baseURL      string
	streams      int
	uploadWindow time.Duration
}

// NewSpeedTester creates a speed tester. HTTP/2 stays off on purpose: it
// multiplexes every stream over one TCP connection, which defeats parallel
// streams on links with a large bandwidth-delay product.
func NewSpeedTester() *SpeedTester {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ForceAttemptHTTP2 = false
	transport.TLSNextProto = map[string]func(string, *tls.Conn) http.RoundTripper{}
	transport.MaxIdleConns = 32
	transport.MaxIdleConnsPerHost = 16
	transport.ResponseHeaderTimeout = 20 * time.Second
	transport.DialContext = preferIPv4DialContext
	return &SpeedTester{client: &http.Client{Transport: transport}, baseURL: speedTestBaseURL, streams: speedTestStreams}
}

// preferIPv4DialContext uses IPv4 when the host has an IPv4 address and falls
// back to the normal dual-stack dialer otherwise. Cloudflare rate-limits the
// speed test per address family, and IPv4 is the path ISPs and most speed
// tests report, so testing IPv4 avoids surprises on dual-stack networks.
func preferIPv4DialContext(ctx context.Context, network, addr string) (net.Conn, error) {
	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return dialer.DialContext(ctx, network, addr)
	}
	if ips, lookupErr := net.DefaultResolver.LookupIPAddr(ctx, host); lookupErr == nil {
		for _, ip := range ips {
			if ip.IP.To4() == nil {
				continue
			}
			if conn, dialErr := dialer.DialContext(ctx, "tcp4", net.JoinHostPort(ip.IP.String(), port)); dialErr == nil {
				return conn, nil
			}
			break
		}
	}
	return dialer.DialContext(ctx, network, addr)
}

func (s *SpeedTester) streamCount() int {
	if s.streams < 1 {
		return speedTestStreams
	}
	return s.streams
}

func (s *SpeedTester) uploadDuration() time.Duration {
	if s.uploadWindow <= 0 {
		return defaultUploadWindow
	}
	return s.uploadWindow
}

func clampTotalBytes(v, def, max int64, streams int) int64 {
	if v <= 0 || v > max {
		return def
	}
	min := int64(streams) * minStreamBytes
	if v < min {
		return min
	}
	return v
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
	if ctx == nil {
		ctx = context.Background()
	}
	streams := s.streamCount()
	downTotal := clampTotalBytes(downBytes, defaultDownBytes, maxDownBytes, streams)
	upTotal := clampTotalBytes(upBytes, defaultUpBytes, maxUpBytes, streams)

	// Latency probes (0-byte responses; the first probes are warm-up).
	latCtx, cancelLat := context.WithTimeout(ctx, latencyBudget)
	latency, jitter, err := s.measureLatency(latCtx)
	cancelLat()
	if err != nil {
		res.Error = "latency probe failed: " + err.Error()
		return res
	}
	res.LatencyMs = round1(latency)
	res.JitterMs = round1(jitter)

	downCtx, cancelDown := context.WithTimeout(ctx, transferBudget)
	nDown, downElapsed, err := s.measureDownload(downCtx, downTotal)
	cancelDown()
	res.BytesDown = uint64(nDown)
	if err != nil {
		res.Error = "download test failed: " + err.Error()
		return res
	}
	if downElapsed > 0 {
		res.DownloadBps = float64(nDown) * 8 / downElapsed.Seconds()
	}

	upCtx, cancelUp := context.WithTimeout(ctx, transferBudget)
	nUp, upElapsed, err := s.measureUpload(upCtx, upTotal)
	cancelUp()
	res.BytesUp = uint64(nUp)
	if err != nil {
		res.Error = "upload test failed: " + err.Error()
		return res
	}
	if upElapsed > 0 {
		res.UploadBps = float64(nUp) * 8 / upElapsed.Seconds()
	}

	res.PacketLossPct = nil
	if res.DownloadBps > 0 && res.UploadBps > 0 {
		res.Status = "ok"
	} else {
		res.Error = "the speed test produced no measurement"
	}
	return res
}

func speedHTTPError(resp *http.Response) error {
	if resp.StatusCode == http.StatusTooManyRequests {
		if secs, err := strconv.Atoi(strings.TrimSpace(resp.Header.Get("Retry-After"))); err == nil && secs > 0 {
			return fmt.Errorf("speed.cloudflare.com rate-limited tests from this network (HTTP 429); try again in %s", retryWait(secs))
		}
		return errors.New("speed.cloudflare.com rate-limited tests from this network (HTTP 429); wait a few minutes and try again")
	}
	return fmt.Errorf("speed.cloudflare.com returned HTTP %d", resp.StatusCode)
}

func retryWait(secs int) string {
	if secs >= 120 {
		minutes := (secs + 59) / 60
		return fmt.Sprintf("about %d minutes", minutes)
	}
	return fmt.Sprintf("%d seconds", secs)
}

func drainAndCheck(resp *http.Response) error {
	_, _ = io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		return nil
	}
	return speedHTTPError(resp)
}

// ---------- Latency ----------

func (s *SpeedTester) latencyProbe(ctx context.Context) (float64, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.baseURL+"/__down?bytes=0", nil)
	if err != nil {
		return 0, err
	}
	start := time.Now()
	resp, err := s.client.Do(req)
	if err != nil {
		return 0, err
	}
	if err := drainAndCheck(resp); err != nil {
		return 0, err
	}
	return float64(time.Since(start).Microseconds()) / 1000, nil
}

func (s *SpeedTester) measureLatency(ctx context.Context) (float64, float64, error) {
	samples := make([]float64, 0, latencyProbes-latencyWarmUpProbes)
	for i := 0; i < latencyProbes; i++ {
		ms, err := s.latencyProbe(ctx)
		if err != nil {
			return 0, 0, err
		}
		if i >= latencyWarmUpProbes {
			samples = append(samples, ms)
		}
	}
	if len(samples) == 0 {
		return 0, 0, errors.New("no latency measurements")
	}
	var sum float64
	for _, v := range samples {
		sum += v
	}
	var jitter float64
	for i := 1; i < len(samples); i++ {
		jitter += math.Abs(samples[i] - samples[i-1])
	}
	if len(samples) > 1 {
		jitter /= float64(len(samples) - 1)
	}
	return sum / float64(len(samples)), jitter, nil
}

// ---------- Download ----------

func (s *SpeedTester) timedDownload(ctx context.Context, n int64) (int64, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("%s/__down?bytes=%d", s.baseURL, n), nil)
	if err != nil {
		return 0, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return 0, err
	}
	if resp.StatusCode != http.StatusOK {
		_, _ = io.CopyN(io.Discard, resp.Body, 4096)
		resp.Body.Close()
		return 0, speedHTTPError(resp)
	}
	written, copyErr := io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	if copyErr != nil {
		if ctx.Err() != nil {
			return written, ctx.Err()
		}
		return written, copyErr
	}
	if written != n {
		return written, fmt.Errorf("received %d of %d bytes", written, n)
	}
	return written, nil
}

func (s *SpeedTester) measureDownload(ctx context.Context, totalBytes int64) (int64, time.Duration, error) {
	streams := s.streamCount()
	perStream := totalBytes / int64(streams)
	if perStream <= 0 {
		return 0, 0, errors.New("download size is too small")
	}

	// Establish every connection first so DNS, TLS, and TCP slow start are
	// not counted in the measured transfer.
	if err := runParallel(streams, func(int) error {
		_, err := s.timedDownload(ctx, warmUpDownBytes)
		return err
	}); err != nil {
		return 0, 0, err
	}

	var (
		mu       sync.Mutex
		total    int64
		firstErr error
		wg       sync.WaitGroup
	)
	start := time.Now()
	for i := 0; i < streams; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			n, err := s.timedDownload(ctx, perStream)
			mu.Lock()
			total += n
			if err != nil && firstErr == nil {
				firstErr = err
			}
			mu.Unlock()
		}()
	}
	wg.Wait()
	elapsed := time.Since(start)
	if firstErr != nil {
		return total, elapsed, firstErr
	}
	if total == 0 {
		return 0, elapsed, errors.New("no data was received")
	}
	return total, elapsed, nil
}

// ---------- Upload ----------

func randomPayload(n int64) []byte {
	payload := make([]byte, n)
	if _, err := rand.Read(payload); err != nil {
		for i := range payload {
			payload[i] = byte(i)
		}
	}
	return payload
}

func (s *SpeedTester) uploadOnce(ctx context.Context, payload []byte) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.baseURL+"/__up", bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	req.ContentLength = int64(len(payload))
	resp, err := s.client.Do(req)
	if err != nil {
		return err
	}
	return drainAndCheck(resp)
}

func (s *SpeedTester) measureUpload(ctx context.Context, totalBytes int64) (int64, time.Duration, error) {
	streams := s.streamCount()
	chunkSize := totalBytes / int64(streams)
	if chunkSize <= 0 {
		return 0, 0, errors.New("upload size is too small")
	}

	warm := randomPayload(warmUpUpBytes)
	if err := runParallel(streams, func(int) error {
		return s.uploadOnce(ctx, warm)
	}); err != nil {
		return 0, 0, err
	}

	payload := randomPayload(chunkSize)
	windowCtx, cancel := context.WithTimeout(ctx, s.uploadDuration())
	defer cancel()

	var (
		mu       sync.Mutex
		sent     int64
		firstErr error
		wg       sync.WaitGroup
	)
	start := time.Now()
	for i := 0; i < streams; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for windowCtx.Err() == nil {
				if err := s.uploadOnce(windowCtx, payload); err != nil {
					// The window closing cancels the request in flight; that
					// partial chunk is simply not counted.
					if windowCtx.Err() != nil {
						return
					}
					mu.Lock()
					if firstErr == nil {
						firstErr = err
					}
					mu.Unlock()
					return
				}
				mu.Lock()
				sent += chunkSize
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	elapsed := time.Since(start)
	if firstErr != nil {
		return sent, elapsed, firstErr
	}
	if sent == 0 {
		if ctx.Err() != nil {
			return 0, elapsed, ctx.Err()
		}
		return 0, elapsed, errors.New("no upload completed within the time window")
	}
	return sent, elapsed, nil
}

// runParallel runs fn exactly once per stream and returns the first error.
func runParallel(streams int, fn func(stream int) error) error {
	errs := make([]error, streams)
	var wg sync.WaitGroup
	for i := 0; i < streams; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			errs[i] = fn(i)
		}(i)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }
