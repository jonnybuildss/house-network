// Package api exposes the local REST and Server-Sent Events interface. It binds
// to localhost, validates Host and Origin headers, and requires a per-instance
// token for every endpoint except the minimal health probe.
package api

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/config"
	"github.com/jonnybuildss/house-network/services/monitor/internal/monitor"
)

// Server is the HTTP API server.
type Server struct {
	svc    *monitor.Service
	cfg    config.Config
	webDir string
	token  string
	errLog *log.Logger
}

// New creates an API server.
func New(svc *monitor.Service, cfg config.Config, errLog *log.Logger) *Server {
	return &Server{svc: svc, cfg: cfg, webDir: cfg.WebDir, token: cfg.Token, errLog: errLog}
}

// Handler builds the complete HTTP handler tree.
func (s *Server) Handler() http.Handler {
	api := http.NewServeMux()
	s.routes(api)
	root := http.NewServeMux()
	root.HandleFunc("GET /api/v1/health", s.handleHealth)
	root.Handle("/api/v1/", s.requireAuth(api))
	root.HandleFunc("/", s.handleStatic)
	return s.middleware(root)
}

func (s *Server) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// DNS rebinding protection: only accept loopback Host headers unless the
		// operator explicitly enabled remote access.
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		host = strings.Trim(host, "[]")
		if !s.cfg.AllowRemote && !isLoopbackHost(host) {
			writeErr(w, http.StatusForbidden, "requests must use a loopback host name")
			return
		}
		origin := r.Header.Get("Origin")
		if origin != "" {
			if !isAllowedOrigin(origin) {
				writeErr(w, http.StatusForbidden, "origin is not allowed to access the local API")
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-HN-Token")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Max-Age", "600")
		}
		if r.Method == http.MethodOptions {
			if origin == "" {
				writeErr(w, http.StatusForbidden, "origin is required for preflight requests")
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Frame-Options", "DENY")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		provided := r.Header.Get("X-HN-Token")
		if provided == "" || subtle.ConstantTimeCompare([]byte(provided), []byte(s.token)) != 1 {
			writeErr(w, http.StatusUnauthorized, "missing or invalid X-HN-Token header")
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func isLoopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	if ip := net.ParseIP(host); ip != nil {
		return ip.IsLoopback()
	}
	return false
}

func isAllowedOrigin(origin string) bool {
	switch origin {
	case "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost":
		return true
	}
	u, err := url.Parse(origin)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return false
	}
	host := u.Hostname()
	return strings.EqualFold(host, "localhost") || (net.ParseIP(host) != nil && net.ParseIP(host).IsLoopback())
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 4<<20))
	if err := dec.Decode(dst); err != nil {
		if err == io.EOF {
			return fmt.Errorf("request body is empty")
		}
		return fmt.Errorf("invalid JSON body: %w", err)
	}
	return nil
}

func queryInt(r *http.Request, key string, fallback int) int {
	v := strings.TrimSpace(r.URL.Query().Get(key))
	if v == "" {
		return fallback
	}
	var n int
	if _, err := fmt.Sscanf(v, "%d", &n); err != nil {
		return fallback
	}
	return n
}

func queryBool(r *http.Request, key string) (bool, bool) {
	v := strings.TrimSpace(strings.ToLower(r.URL.Query().Get(key)))
	switch v {
	case "1", "true", "yes", "on":
		return true, true
	case "0", "false", "no", "off":
		return false, true
	}
	return false, false
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":  "ok",
		"service": "house-network-monitor",
		"version": config.Version,
		"time":    time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
	})
}

// handleEvents streams real-time updates over Server-Sent Events.
func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeErr(w, http.StatusInternalServerError, "streaming is not supported by this connection")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream; charset=utf-8")
	h.Set("Cache-Control", "no-cache, no-transform")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no")

	ch, cancel := s.svc.Hub().Subscribe()
	defer cancel()

	hello, _ := json.Marshal(map[string]any{
		"ts":          time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		"version":     config.Version,
		"subscribers": s.svc.Hub().SubscriberCount(),
	})
	if _, err := fmt.Fprintf(w, "event: hello\ndata: %s\n\n", hello); err != nil {
		return
	}
	flusher.Flush()

	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case ev, ok := <-ch:
			if !ok {
				return
			}
			if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", ev.Type, ev.Data); err != nil {
				return
			}
			flusher.Flush()
		case <-heartbeat.C:
			if _, err := fmt.Fprintf(w, ": heartbeat %d\n\n", time.Now().Unix()); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func fileExists(p string) bool {
	fi, err := os.Stat(p)
	return err == nil && !fi.IsDir()
}

func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	if s.webDir == "" {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	upath := path.Clean("/" + r.URL.Path)
	rel := strings.TrimPrefix(upath, "/")
	absWeb, err := filepath.Abs(s.webDir)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	base := filepath.Join(absWeb, filepath.FromSlash(rel))
	absBase, _ := filepath.Abs(base)
	if absBase != absWeb && !strings.HasPrefix(absBase, absWeb+string(os.PathSeparator)) {
		http.NotFound(w, r)
		return
	}

	target := ""
	if fi, err := os.Stat(base); err == nil {
		if fi.IsDir() {
			if p := filepath.Join(base, "index.html"); fileExists(p) {
				target = p
			}
		} else if fi.Mode().IsRegular() {
			target = base
		}
	}
	if target == "" {
		for _, cand := range []string{base + ".html", filepath.Join(base, "index.html")} {
			if fileExists(cand) {
				target = cand
				break
			}
		}
	}
	if target == "" {
		if p := filepath.Join(absWeb, "404.html"); fileExists(p) {
			s.serveHTML(w, r, p, http.StatusNotFound)
			return
		}
		http.NotFound(w, r)
		return
	}
	if strings.HasSuffix(target, ".html") {
		s.serveHTML(w, r, target, http.StatusOK)
		return
	}
	if strings.Contains(upath, "/_next/static/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	http.ServeFile(w, r, target)
}

// wantsRuntimeConfig reports whether a request is a top-level browser
// navigation to the local UI, where the runtime API token may be injected.
// Cross-origin fetches, subresource requests, and script tags never qualify.
func wantsRuntimeConfig(r *http.Request) bool {
	if r.Method != http.MethodGet || r.Header.Get("Origin") != "" {
		return false
	}
	mode := r.Header.Get("Sec-Fetch-Mode")
	dest := r.Header.Get("Sec-Fetch-Dest")
	if mode != "" && mode != "navigate" {
		return false
	}
	if dest != "" && dest != "document" {
		return false
	}
	return true
}

func (s *Server) serveHTML(w http.ResponseWriter, r *http.Request, file string, status int) {
	data, err := os.ReadFile(file)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	body := string(data)
	if wantsRuntimeConfig(r) {
		cfgJSON, _ := json.Marshal(map[string]string{"baseUrl": "", "token": s.token})
		script := "<script>window.__HN_CONFIG__=" + string(cfgJSON) + ";</script>"
		if i := strings.Index(strings.ToLower(body), "</head>"); i >= 0 {
			body = body[:i] + script + body[i:]
		} else {
			body = script + body
		}
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = io.WriteString(w, body)
	}
}
