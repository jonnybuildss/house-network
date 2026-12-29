// Package config loads runtime configuration for the House Network monitor.
package config

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// Version is the backend version. It is overridden at build time with -ldflags.
var Version = "0.1.0"

// Config holds runtime configuration. Everything is local to the user's computer.
type Config struct {
	Addr        string
	DataDir     string
	WebDir      string
	Token       string
	AllowRemote bool
}

// DefaultDataDir returns the per-user application data directory for the OS.
func DefaultDataDir() string {
	switch runtime.GOOS {
	case "darwin":
		home, _ := os.UserHomeDir()
		return filepath.Join(home, "Library", "Application Support", "HouseNetwork")
	case "windows":
		if appData := os.Getenv("APPDATA"); appData != "" {
			return filepath.Join(appData, "HouseNetwork")
		}
		home, _ := os.UserHomeDir()
		return filepath.Join(home, "AppData", "Roaming", "HouseNetwork")
	default:
		if xdg := os.Getenv("XDG_DATA_HOME"); xdg != "" {
			return filepath.Join(xdg, "house-network")
		}
		home, _ := os.UserHomeDir()
		return filepath.Join(home, ".local", "share", "house-network")
	}
}

// Load reads configuration from environment variables and prepares the data directory.
//
//	HN_ADDR    listen address (default 127.0.0.1:8787)
//	HN_DATA_DIR data directory (default: OS application data dir)
//	HN_WEB_DIR  optional directory with a static frontend export to serve
//	HN_TOKEN    API token (default: read or create <data-dir>/api-token)
func Load() (Config, error) {
	c := Config{
		Addr:   envOr("HN_ADDR", "127.0.0.1:8787"),
		WebDir: os.Getenv("HN_WEB_DIR"),
	}
	if v := os.Getenv("HN_ALLOW_REMOTE"); v == "1" || strings.EqualFold(v, "true") {
		c.AllowRemote = true
	}

	dataDir := os.Getenv("HN_DATA_DIR")
	if dataDir == "" {
		dataDir = DefaultDataDir()
	}
	abs, err := filepath.Abs(dataDir)
	if err != nil {
		return c, fmt.Errorf("resolve data directory: %w", err)
	}
	c.DataDir = abs
	if err := os.MkdirAll(c.DataDir, 0o700); err != nil {
		return c, fmt.Errorf("create data directory %s: %w", c.DataDir, err)
	}

	host, _, err := net.SplitHostPort(c.Addr)
	if err != nil {
		return c, fmt.Errorf("invalid HN_ADDR %q: %w", c.Addr, err)
	}
	isLoopback := host == "localhost" || host == "::1"
	if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
		isLoopback = true
	}
	if !isLoopback && !c.AllowRemote {
		return c, fmt.Errorf("refusing to bind %s: only loopback addresses are allowed unless HN_ALLOW_REMOTE=1 is set", c.Addr)
	}

	token := os.Getenv("HN_TOKEN")
	if token == "" {
		token, err = loadOrCreateToken(filepath.Join(c.DataDir, "api-token"))
		if err != nil {
			return c, err
		}
	}
	if len(token) < 24 {
		return c, fmt.Errorf("API token must be at least 24 characters")
	}
	c.Token = token
	return c, nil
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func loadOrCreateToken(path string) (string, error) {
	if b, err := os.ReadFile(path); err == nil {
		if t := strings.TrimSpace(string(b)); len(t) >= 24 {
			return t, nil
		}
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("generate API token: %w", err)
	}
	token := hex.EncodeToString(buf)
	if err := os.WriteFile(path, []byte(token+"\n"), 0o600); err != nil {
		return "", fmt.Errorf("write API token: %w", err)
	}
	return token, nil
}
