package monitor

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/discovery"
	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
	"github.com/jonnybuildss/house-network/services/monitor/internal/routers"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

// RouterSaveRequest is the API payload for creating or updating a router integration.
type RouterSaveRequest struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Type            string `json:"type"`
	Address         string `json:"address"`
	Username        string `json:"username"`
	Password        string `json:"password"`
	PollIntervalSec int    `json:"pollIntervalSec"`
	VerifyTLS       *bool  `json:"verifyTls"`
	Enabled         *bool  `json:"enabled"`
}

// RouterAdapters lists implemented and planned router adapters.
func (s *Service) RouterAdapters() []model.RouterAdapterInfo { return routers.ListAdapters() }

// ListRouters returns saved integrations without secrets.
func (s *Service) ListRouters() ([]model.RouterIntegration, error) {
	list, err := s.store.ListRouterIntegrations()
	if err != nil {
		return nil, err
	}
	if list == nil {
		list = []model.RouterIntegration{}
	}
	for i := range list {
		list[i].HasCredentials = list[i].Username != ""
	}
	return list, nil
}

// TestRouterConfig tests router connectivity without saving anything.
func (s *Service) TestRouterConfig(ctx context.Context, req RouterSaveRequest) model.RouterTestResult {
	adapter, ok := routers.Get(req.Type)
	if !ok || !adapter.Info().Implemented {
		return model.RouterTestResult{OK: false, Message: "This router integration type is not implemented in this release. Only the OpenWrt (ubus) adapter is available.", Info: map[string]any{}}
	}
	verify := true
	if req.VerifyTLS != nil {
		verify = *req.VerifyTLS
	}
	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	res, err := adapter.Test(cctx, req.Address, verify, routers.Credentials{Username: strings.TrimSpace(req.Username), Password: req.Password})
	if err != nil {
		return model.RouterTestResult{OK: false, Message: routers.SanitizeErrorMessage(err.Error()), Info: map[string]any{}}
	}
	if res.Info == nil {
		res.Info = map[string]any{}
	}
	return res
}

// SaveRouter validates and saves a router integration. Credentials are stored
// only in the operating system keychain; the database stores the username only.
func (s *Service) SaveRouter(req RouterSaveRequest) (model.RouterIntegration, error) {
	adapter, ok := routers.Get(req.Type)
	if !ok || !adapter.Info().Implemented {
		return model.RouterIntegration{}, errors.New("router integration type is not implemented in this release")
	}
	addr, err := routers.NormalizeAddress(req.Address)
	if err != nil {
		return model.RouterIntegration{}, err
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = adapter.Info().Name
	}
	if len(name) > 80 {
		name = name[:80]
	}

	var existing model.RouterIntegration
	isNew := true
	id := strings.TrimSpace(req.ID)
	if id != "" {
		if ex, err := s.store.GetRouterIntegration(id); err == nil {
			existing = ex
			isNew = false
		}
	}
	if isNew {
		id = storage.NewID("rtr")
	}

	username := strings.TrimSpace(req.Username)
	password := req.Password
	if username == "" {
		username = existing.Username
	}
	if username == "" {
		return model.RouterIntegration{}, errors.New("router username is required")
	}
	if password == "" {
		stored, err := s.creds.Get(id)
		if err != nil || stored.Password == "" {
			return model.RouterIntegration{}, errors.New("router password is required")
		}
		password = stored.Password
	}
	if err := s.creds.Set(id, routers.Credentials{Username: username, Password: password}); err != nil {
		return model.RouterIntegration{}, fmt.Errorf("could not store router credentials securely: %v", err)
	}

	poll := req.PollIntervalSec
	if poll < 10 {
		poll = 30
	}
	if poll > 3600 {
		poll = 3600
	}
	verifyTLS := true
	if req.VerifyTLS != nil {
		verifyTLS = *req.VerifyTLS
	}
	enabled := true
	if req.Enabled != nil && !isNew {
		enabled = *req.Enabled
	}
	if req.Enabled != nil {
		enabled = *req.Enabled
	}

	rec := existing
	rec.ID = id
	rec.Name = name
	rec.Type = req.Type
	rec.Address = addr
	rec.PollIntervalSec = poll
	rec.VerifyTLS = verifyTLS
	rec.ReadOnly = true
	rec.Enabled = enabled
	rec.Username = username
	if isNew {
		rec.State = "pending"
		rec.Capabilities = adapter.Info().Capabilities
		rec.Info = map[string]any{}
	}
	saved, err := s.store.SaveRouterIntegration(rec)
	if err != nil {
		return saved, err
	}
	saved.HasCredentials = true
	s.AddLog("router", "info", "routers", "Router integration saved: "+saved.Name, fmt.Sprintf("type=%s address=%s pollIntervalSec=%d readOnly=true", saved.Type, saved.Address, saved.PollIntervalSec), "", "")
	s.routerMu.Lock()
	delete(s.routerLastPoll, saved.ID)
	s.routerFailCount[saved.ID] = 0
	s.routerMu.Unlock()
	s.hub.Publish("router", map[string]any{"id": saved.ID, "state": saved.State})
	return saved, nil
}

// DeleteRouter removes an integration and its stored credentials.
func (s *Service) DeleteRouter(id string) error {
	rec, err := s.store.GetRouterIntegration(id)
	if err != nil {
		return err
	}
	_ = s.creds.Delete(id)
	if err := s.store.DeleteRouterIntegration(id); err != nil {
		return err
	}
	s.routerMu.Lock()
	delete(s.routerRunning, id)
	delete(s.routerLastPoll, id)
	delete(s.routerFailCount, id)
	if s.firewall.IntegrationID == id {
		s.firewall = model.FirewallState{Supported: false, Reason: "No router integration is connected.", Rules: []model.FirewallRule{}, BlockedDevices: []model.RouterClient{}, PortForwards: []map[string]any{}, Events: []map[string]any{}, Capabilities: []string{}}
	}
	s.routerMu.Unlock()
	s.AddLog("router", "info", "routers", "Router integration removed: "+rec.Name, fmt.Sprintf("type=%s address=%s", rec.Type, rec.Address), "", "")
	s.hub.Publish("router", map[string]any{"id": id, "state": "removed"})
	return nil
}

// TestSavedRouter tests a saved integration using its stored credentials.
func (s *Service) TestSavedRouter(ctx context.Context, id string) (model.RouterIntegration, model.RouterTestResult, error) {
	rec, err := s.store.GetRouterIntegration(id)
	if err != nil {
		return rec, model.RouterTestResult{}, err
	}
	adapter, ok := routers.Get(rec.Type)
	if !ok || !adapter.Info().Implemented {
		return rec, model.RouterTestResult{OK: false, Message: "This integration type is not implemented."}, nil
	}
	creds, err := s.creds.Get(id)
	if err != nil {
		msg := "Stored credentials are unavailable: " + routers.SanitizeErrorMessage(err.Error())
		_ = s.store.UpdateRouterState(id, "error", rec.LastOkAt, msg, rec.Capabilities, rec.Info)
		rec.State = "error"
		rec.LastError = msg
		return rec, model.RouterTestResult{OK: false, Message: msg}, nil
	}
	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	res, testErr := adapter.Test(cctx, rec.Address, rec.VerifyTLS, creds)
	if testErr != nil {
		msg := routers.SanitizeErrorMessage(testErr.Error())
		_ = s.store.UpdateRouterState(id, "error", rec.LastOkAt, msg, rec.Capabilities, rec.Info)
		rec.State = "error"
		rec.LastError = msg
		s.AddLog("router", "warning", "routers", "Router connection test failed: "+rec.Name, msg, "", "")
		return rec, model.RouterTestResult{OK: false, Message: msg}, nil
	}
	now := storage.Now()
	_ = s.store.UpdateRouterState(id, "connected", now, "", res.Capabilities, res.Info)
	rec.State = "connected"
	rec.LastError = ""
	rec.LastOkAt = now
	rec.Capabilities = res.Capabilities
	rec.Info = res.Info
	s.AddLog("router", "info", "routers", "Router connection test succeeded: "+rec.Name, fmt.Sprintf("latencyMs=%d", res.LatencyMs), "", "")
	s.hub.Publish("router", map[string]any{"id": id, "state": "connected"})
	// Run a full poll so clients and stats refresh right away.
	go func() {
		cctx, cancel := context.WithTimeout(s.ctxOrBackground(), 25*time.Second)
		defer cancel()
		s.pollRouter(cctx, id)
	}()
	return rec, res, nil
}

// PollRouterNow polls one integration synchronously and returns its new state.
func (s *Service) PollRouterNow(ctx context.Context, id string) (model.RouterIntegration, error) {
	if _, err := s.store.GetRouterIntegration(id); err != nil {
		return model.RouterIntegration{}, err
	}
	s.pollRouter(ctx, id)
	rec, err := s.store.GetRouterIntegration(id)
	rec.HasCredentials = rec.Username != ""
	return rec, err
}

func (s *Service) pollDueRouters(ctx context.Context) {
	list, err := s.store.ListRouterIntegrations()
	if err != nil {
		return
	}
	for _, r := range list {
		if !r.Enabled {
			continue
		}
		if _, ok := routers.Get(r.Type); !ok {
			continue
		}
		interval := time.Duration(r.PollIntervalSec) * time.Second
		if interval < 10*time.Second {
			interval = 30 * time.Second
		}
		s.routerMu.Lock()
		running := s.routerRunning[r.ID]
		last := s.routerLastPoll[r.ID]
		due := last.IsZero() || time.Since(last) >= interval
		if due && !running {
			s.routerRunning[r.ID] = true
			s.routerLastPoll[r.ID] = time.Now()
		}
		s.routerMu.Unlock()
		if !due || running {
			continue
		}
		s.wg.Add(1)
		go func(id string) {
			defer s.wg.Done()
			defer func() {
				s.routerMu.Lock()
				s.routerRunning[id] = false
				s.routerMu.Unlock()
			}()
			cctx, cancel := context.WithTimeout(s.ctxOrBackground(), 25*time.Second)
			defer cancel()
			s.pollRouter(cctx, id)
		}(r.ID)
	}
}

func (s *Service) routerFailure(rec model.RouterIntegration, msg string) {
	msg = routers.SanitizeErrorMessage(msg)
	_ = s.store.UpdateRouterState(rec.ID, "error", rec.LastOkAt, msg, rec.Capabilities, rec.Info)
	s.routerMu.Lock()
	s.routerFailCount[rec.ID]++
	fails := s.routerFailCount[rec.ID]
	s.routerPollAt = time.Now()
	s.routerMu.Unlock()
	if fails == 1 {
		s.AddLog("router", "warning", "routers", "Router integration error: "+rec.Name, msg, "", "")
	}
	s.raiseAlert(model.AlertRouterUnreachable, "Router unreachable", fmt.Sprintf("%s (%s): %s", rec.Name, rec.Address, msg), "", "", "router:"+rec.ID, map[string]any{"integrationId": rec.ID, "address": rec.Address})
	s.hub.Publish("router", map[string]any{"id": rec.ID, "state": "error"})
	s.invalidateCounts()
}

func (s *Service) pollRouter(ctx context.Context, id string) {
	rec, err := s.store.GetRouterIntegration(id)
	if err != nil {
		return
	}
	adapter, ok := routers.Get(rec.Type)
	if !ok || !adapter.Info().Implemented {
		s.routerFailure(rec, "integration type is not implemented")
		return
	}
	creds, err := s.creds.Get(id)
	if err != nil {
		s.routerFailure(rec, "stored credentials unavailable: "+err.Error())
		return
	}
	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	res, err := adapter.Poll(cctx, rec.Address, rec.VerifyTLS, creds)
	if err != nil {
		s.routerFailure(rec, err.Error())
		return
	}
	now := storage.Now()
	if err := s.store.UpdateRouterState(id, "connected", now, "", res.Capabilities, res.Info); err != nil {
		return
	}
	s.routerMu.Lock()
	s.routerFailCount[id] = 0
	s.routerPollAt = time.Now()
	s.routerMu.Unlock()

	if fw, ferr := adapter.Firewall(cctx, rec.Address, rec.VerifyTLS, creds); ferr == nil {
		fw.IntegrationID = id
		fw.IntegrationName = rec.Name
		if fw.Vendor == "" {
			fw.Vendor = rec.Type
		}
		if fw.Rules == nil {
			fw.Rules = []model.FirewallRule{}
		}
		if fw.BlockedDevices == nil {
			fw.BlockedDevices = []model.RouterClient{}
		}
		if fw.PortForwards == nil {
			fw.PortForwards = []map[string]any{}
		}
		if fw.Events == nil {
			fw.Events = []map[string]any{}
		}
		if fw.Capabilities == nil {
			fw.Capabilities = []string{}
		}
		s.routerMu.Lock()
		s.firewall = fw
		s.firewallAt = time.Now()
		s.routerMu.Unlock()
	}

	// Merge router clients into the device inventory.
	present := map[string]bool{}
	for _, c := range res.Clients {
		norm := oui.NormalizeMAC(c.MAC)
		if norm == "" {
			continue
		}
		present[norm] = true
		online := c.Online
		obs := storage.ObservedDevice{
			MAC:            norm,
			IPv4:           c.IP,
			Hostname:       c.Hostname,
			Manufacturer:   oui.Lookup(norm),
			Category:       discovery.InferCategory(c.Hostname, oui.Lookup(norm), nil),
			Source:         "router",
			Confidence:     "verified",
			ConnectionType: c.ConnectionType,
			Online:         &online,
			RouterID:       id,
			DownloadBps:    c.DownloadBps,
			UploadBps:      c.UploadBps,
			Signal:         c.Signal,
		}
		s.applyObservation(obs)
	}
	// Router clients that disappeared from the router list go offline.
	if devices, derr := s.store.ListDevices(); derr == nil {
		for _, d := range devices {
			if d.RouterID == id && d.Online && !d.IsLocalHost && d.MAC != "" && !present[d.MAC] {
				offline := false
				s.applyObservation(storage.ObservedDevice{MAC: d.MAC, Online: &offline, Source: "router", RouterID: id})
			}
		}
	}
	if rec.State != "connected" {
		s.AddLog("router", "info", "routers", "Router integration connected: "+rec.Name, fmt.Sprintf("type=%s clients=%d model=%v", rec.Type, len(res.Clients), res.Info["model"]), "", "")
		s.resolveAlertsByType(model.AlertRouterUnreachable)
	}
	s.invalidateCounts()
	s.hub.Publish("router", map[string]any{"id": id, "state": "connected", "clients": len(res.Clients)})
}

// FirewallState returns the firewall payload from the first connected
// integration that implements firewall queries. Unsupported capabilities are
// reported explicitly instead of being simulated.
func (s *Service) FirewallState(ctx context.Context) model.FirewallState {
	empty := model.FirewallState{
		Supported:      false,
		Reason:         "No router integration is configured. Add a supported router in Networks. Firewall management is disabled instead of simulated.",
		Status:         "unavailable",
		ReadOnly:       true,
		Rules:          []model.FirewallRule{},
		BlockedDevices: []model.RouterClient{},
		PortForwards:   []map[string]any{},
		Events:         []map[string]any{},
		Capabilities:   []string{},
	}
	list, err := s.store.ListRouterIntegrations()
	if err != nil || len(list) == 0 {
		return empty
	}
	for _, rec := range list {
		if !rec.Enabled {
			continue
		}
		adapter, ok := routers.Get(rec.Type)
		if !ok || !adapter.Info().Implemented {
			continue
		}
		creds, err := s.creds.Get(rec.ID)
		if err != nil {
			empty.IntegrationID = rec.ID
			empty.IntegrationName = rec.Name
			empty.Vendor = rec.Type
			empty.Reason = "Stored credentials for this integration are unavailable. Re-enter the router credentials in Networks."
			empty.Status = "error"
			return empty
		}
		cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		fw, err := adapter.Firewall(cctx, rec.Address, rec.VerifyTLS, creds)
		cancel()
		if err != nil {
			empty.IntegrationID = rec.ID
			empty.IntegrationName = rec.Name
			empty.Vendor = rec.Type
			empty.Reason = "Could not read firewall state: " + routers.SanitizeErrorMessage(err.Error())
			empty.Status = "error"
			return empty
		}
		fw.IntegrationID = rec.ID
		fw.IntegrationName = rec.Name
		if fw.Vendor == "" {
			fw.Vendor = rec.Type
		}
		if fw.Rules == nil {
			fw.Rules = []model.FirewallRule{}
		}
		if fw.BlockedDevices == nil {
			fw.BlockedDevices = []model.RouterClient{}
		}
		if fw.PortForwards == nil {
			fw.PortForwards = []map[string]any{}
		}
		if fw.Events == nil {
			fw.Events = []map[string]any{}
		}
		if fw.Capabilities == nil {
			fw.Capabilities = []string{}
		}
		return fw
	}
	return empty
}
