// Package routers implements authorized router integrations. Adapters use
// documented, read-only management interfaces and never bypass authentication.
package routers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/zalando/go-keyring"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

// ErrUnsupported is returned when an adapter or integration does not support an action.
var ErrUnsupported = errors.New("not supported by this router integration")

// Credentials are passed to router adapters and stored only in the OS keychain.
type Credentials struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// PollResult is the outcome of one router poll.
type PollResult struct {
	Clients      []model.RouterClient
	Capabilities []string
	Info         map[string]any
}

// Adapter is a router integration implementation.
type Adapter interface {
	// Info describes the adapter and its static capabilities.
	Info() model.RouterAdapterInfo
	// Test verifies connectivity and credentials without saving anything.
	Test(ctx context.Context, address string, verifyTLS bool, creds Credentials) (model.RouterTestResult, error)
	// Poll reads clients and status using read-only endpoints.
	Poll(ctx context.Context, address string, verifyTLS bool, creds Credentials) (PollResult, error)
	// Firewall returns read-only firewall state. Supported=false with a reason
	// when the adapter cannot provide or modify firewall data.
	Firewall(ctx context.Context, address string, verifyTLS bool, creds Credentials) (model.FirewallState, error)
}

var registry = map[string]Adapter{}

// Register adds an adapter to the registry.
func Register(a Adapter) { registry[a.Info().Type] = a }

// Get returns an adapter by type.
func Get(adapterType string) (Adapter, bool) {
	a, ok := registry[adapterType]
	return a, ok
}

// ListAdapters returns implemented and planned adapters in a stable order.
func ListAdapters() []model.RouterAdapterInfo {
	out := []model.RouterAdapterInfo{}
	for _, a := range registry {
		out = append(out, a.Info())
	}
	planned := []model.RouterAdapterInfo{
		{Type: "unifi", Name: "UniFi (self-hosted controller)", Status: "planned", Implemented: false, Models: "Dream Machine, UDM Pro, Cloud Key with a local controller", Notes: "Planned adapter using the local UniFi Network API. Not implemented in this release."},
		{Type: "mikrotik", Name: "MikroTik RouterOS", Status: "planned", Implemented: false, Models: "RouterOS v7 devices with the REST API enabled", Notes: "Planned adapter using the RouterOS REST API. Not implemented in this release."},
		{Type: "pfsense", Name: "pfSense", Status: "planned", Implemented: false, Models: "pfSense CE / Plus with the local webConfigurator", Notes: "Planned adapter using the local pfSense API package. Not implemented in this release."},
		{Type: "opnsense", Name: "OPNsense", Status: "planned", Implemented: false, Models: "OPNsense with the local API", Notes: "Planned adapter using the OPNsense API. Not implemented in this release."},
		{Type: "asus", Name: "ASUSWRT", Status: "planned", Implemented: false, Models: "ASUS routers with the local web UI", Notes: "Planned adapter. Not implemented in this release."},
		{Type: "tplink", Name: "TP-Link", Status: "planned", Implemented: false, Models: "Selected TP-Link models with a local API", Notes: "Planned adapter. Not implemented in this release."},
	}
	out = append(out, planned...)
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Implemented != out[j].Implemented {
			return out[i].Implemented
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// CredStore stores router credentials in the operating system keychain.
type CredStore struct {
	service string
}

// NewCredStore creates a credential store backed by the OS keychain.
func NewCredStore() *CredStore { return &CredStore{service: "house-network-router"} }

// Set stores credentials for an integration ID.
func (c *CredStore) Set(id string, creds Credentials) error {
	raw, err := json.Marshal(creds)
	if err != nil {
		return err
	}
	if err := keyring.Set(c.service, id, string(raw)); err != nil {
		return fmt.Errorf("OS credential storage is unavailable: %w", err)
	}
	return nil
}

// Get loads credentials for an integration ID.
func (c *CredStore) Get(id string) (Credentials, error) {
	var creds Credentials
	raw, err := keyring.Get(c.service, id)
	if err != nil {
		if errors.Is(err, keyring.ErrNotFound) {
			return creds, errors.New("no stored credentials for this integration")
		}
		return creds, fmt.Errorf("read OS credential storage: %w", err)
	}
	if err := json.Unmarshal([]byte(raw), &creds); err != nil {
		return creds, errors.New("stored credentials are unreadable; re-enter them")
	}
	return creds, nil
}

// Delete removes credentials for an integration ID.
func (c *CredStore) Delete(id string) error {
	err := keyring.Delete(c.service, id)
	if err != nil && !errors.Is(err, keyring.ErrNotFound) {
		return err
	}
	return nil
}

// NormalizeAddress validates a router address and returns a base URL without a
// trailing slash. Only http and https schemes are accepted.
func NormalizeAddress(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", errors.New("router address is required")
	}
	if !strings.Contains(s, "://") {
		s = "http://" + s
	}
	if !strings.HasPrefix(s, "http://") && !strings.HasPrefix(s, "https://") {
		return "", errors.New("router address must use http:// or https://")
	}
	if strings.ContainsAny(s, " \t\r\n@") {
		return "", errors.New("router address contains unsupported characters")
	}
	return strings.TrimRight(s, "/"), nil
}

// SanitizeErrorMessage removes newlines and bounds an error string for storage.
func SanitizeErrorMessage(msg string) string {
	msg = strings.ReplaceAll(msg, "\n", " ")
	msg = strings.ReplaceAll(msg, "\r", " ")
	msg = strings.TrimSpace(msg)
	if len(msg) > 300 {
		msg = msg[:300] + "…"
	}
	return msg
}
