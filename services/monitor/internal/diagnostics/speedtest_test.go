package diagnostics

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func newTestSpeedTester(url string, streams int) *SpeedTester {
	st := NewSpeedTester()
	st.baseURL = url
	st.streams = streams
	st.uploadWindow = 150 * time.Millisecond
	return st
}

func TestSpeedTesterRunMeasuresParallelStreams(t *testing.T) {
	var active, maxActive atomic.Int64
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/__down":
			n, err := strconv.Atoi(r.URL.Query().Get("bytes"))
			if err != nil {
				http.Error(w, "bad bytes", http.StatusBadRequest)
				return
			}
			if n == 0 {
				// Give latency probes a measurable round trip on loopback.
				time.Sleep(2 * time.Millisecond)
				w.WriteHeader(http.StatusOK)
				return
			}
			cur := active.Add(1)
			for {
				max := maxActive.Load()
				if cur <= max || maxActive.CompareAndSwap(max, cur) {
					break
				}
			}
			// Keep each transfer open briefly so parallel requests overlap.
			time.Sleep(40 * time.Millisecond)
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write(make([]byte, n))
			active.Add(-1)
		case "/__up":
			n, _ := io.Copy(io.Discard, r.Body)
			if n == 0 {
				http.Error(w, "empty upload", http.StatusBadRequest)
				return
			}
			w.WriteHeader(http.StatusOK)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	st := newTestSpeedTester(server.URL, 2)
	res := st.Run(context.Background(), 2_000_000, 2_000_000)

	if res.Status != "ok" {
		t.Fatalf("status = %q, error = %q; want ok", res.Status, res.Error)
	}
	if res.Error != "" {
		t.Errorf("unexpected error: %s", res.Error)
	}
	if !res.External || res.Server == "" {
		t.Errorf("result must be labelled as an external measurement: %+v", res)
	}
	if res.BytesDown != 2_000_000 {
		t.Errorf("BytesDown = %d, want %d (warm-up traffic must not count)", res.BytesDown, 2_000_000)
	}
	if res.BytesUp == 0 || res.BytesUp%1_000_000 != 0 {
		t.Errorf("BytesUp = %d, want a positive multiple of the 1 MB chunk size", res.BytesUp)
	}
	if res.DownloadBps <= 0 || res.UploadBps <= 0 {
		t.Errorf("download/upload rates must be positive: down=%v up=%v", res.DownloadBps, res.UploadBps)
	}
	if res.LatencyMs <= 0 || res.JitterMs < 0 {
		t.Errorf("latency/jitter look wrong: latency=%v jitter=%v", res.LatencyMs, res.JitterMs)
	}
	if res.PacketLossPct != nil {
		t.Errorf("packet loss must stay null for an HTTP test, got %v", *res.PacketLossPct)
	}
	if maxActive.Load() < 2 {
		t.Errorf("downloads ran one at a time (max concurrent = %d); parallel streams are required", maxActive.Load())
	}
}

func TestSpeedTesterReportsRateLimitInsteadOfSpeed(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/__down" {
			http.NotFound(w, r)
			return
		}
		if r.URL.Query().Get("bytes") == "0" {
			w.WriteHeader(http.StatusOK)
			return
		}
		http.Error(w, "0", http.StatusTooManyRequests)
	}))
	defer server.Close()

	st := newTestSpeedTester(server.URL, 2)
	res := st.Run(context.Background(), 2_000_000, 2_000_000)

	if res.Status != "error" {
		t.Fatalf("status = %q; want error for HTTP 429", res.Status)
	}
	if !strings.Contains(res.Error, "rate-limited") || !strings.Contains(res.Error, "429") {
		t.Errorf("error should explain the rate limit, got %q", res.Error)
	}
	if res.DownloadBps != 0 || res.UploadBps != 0 {
		t.Errorf("rate-limited bytes must not be reported as speed: down=%v up=%v", res.DownloadBps, res.UploadBps)
	}
	if res.BytesDown != 0 || res.BytesUp != 0 {
		t.Errorf("rate-limited bytes must not be counted: down=%d up=%d", res.BytesDown, res.BytesUp)
	}
}

func TestSpeedTesterReportsUploadFailure(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/__down":
			n, _ := strconv.Atoi(r.URL.Query().Get("bytes"))
			if n == 0 {
				w.WriteHeader(http.StatusOK)
				return
			}
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write(make([]byte, n))
		case "/__up":
			http.Error(w, "nope", http.StatusInternalServerError)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	st := newTestSpeedTester(server.URL, 2)
	res := st.Run(context.Background(), 2_000_000, 2_000_000)

	if res.Status != "error" {
		t.Fatalf("status = %q; want error when uploads fail", res.Status)
	}
	if !strings.Contains(res.Error, "upload test failed") || !strings.Contains(res.Error, "500") {
		t.Errorf("error should name the upload phase and HTTP status, got %q", res.Error)
	}
	if res.UploadBps != 0 {
		t.Errorf("UploadBps = %v; want 0 when uploads fail", res.UploadBps)
	}
}
