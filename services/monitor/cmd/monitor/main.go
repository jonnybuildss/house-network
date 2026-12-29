// Command monitor is the House Network local monitoring service. It binds to
// loopback, serves the REST/SSE API, optionally serves the static web export,
// and runs the background monitoring loops until interrupted.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/api"
	"github.com/jonnybuildss/house-network/services/monitor/internal/config"
	"github.com/jonnybuildss/house-network/services/monitor/internal/events"
	"github.com/jonnybuildss/house-network/services/monitor/internal/monitor"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

// version is overridden at build time with -ldflags "-X main.version=...".
var version = ""

func main() {
	if version != "" {
		config.Version = version
	}
	log.SetFlags(log.LstdFlags | log.LUTC)
	logger := log.New(os.Stderr, "house-network ", log.LstdFlags|log.LUTC)

	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "version", "--version":
			fmt.Println(config.Version)
			return
		default:
			fmt.Fprintln(os.Stderr, "usage: house-network-monitor [version]")
			os.Exit(2)
		}
	}

	cfg, err := config.Load()
	if err != nil {
		logger.Fatalf("configuration error: %v", err)
	}
	if cfg.AllowRemote {
		logger.Println("WARNING: HN_ALLOW_REMOTE is enabled. The API token is now reachable from non-loopback interfaces; put it behind TLS and trusted access controls.")
	}

	store, err := storage.Open(filepath.Join(cfg.DataDir, "house-network.db"))
	if err != nil {
		logger.Fatalf("could not open the local database in %s: %v", cfg.DataDir, err)
	}
	defer func() { _ = store.Close() }()

	hub := events.NewHub()
	svc, err := monitor.New(cfg, store, hub)
	if err != nil {
		logger.Fatalf("could not initialize the monitoring service: %v", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	svc.Start(ctx)

	apiServer := api.New(svc, cfg, logger)
	httpSrv := &http.Server{
		Handler:           apiServer.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	ln, err := net.Listen("tcp", cfg.Addr)
	if err != nil {
		svc.Stop()
		logger.Fatalf("could not listen on %s: %v (is another copy of House Network already running?)", cfg.Addr, err)
	}

	webState := "API only"
	if cfg.WebDir != "" {
		webState = "serving web UI from " + cfg.WebDir
	}
	fmt.Printf("House Network monitor %s listening on http://%s (%s)\n", config.Version, cfg.Addr, webState)
	logger.Printf("data directory: %s", cfg.DataDir)

	serveErr := make(chan error, 1)
	go func() {
		serveErr <- httpSrv.Serve(ln)
	}()

	select {
	case <-ctx.Done():
		logger.Println("shutdown signal received")
	case err := <-serveErr:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Printf("HTTP server error: %v", err)
		}
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutdownCtx)
	svc.Stop()
}
