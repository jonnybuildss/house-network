package storage

import (
	"crypto/sha1"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

const networkCols = `id, name, kind, ssid, bssid, gateway, subnet, subnet_mask, dns, interface, connection_type, security, signal, icon, color, monitored, authorized_subnets, router_id, is_active, detected, last_monitored_at, created_at, updated_at`

func scanNetwork(sc interface{ Scan(...any) error }) (model.NetworkProfile, error) {
	var p model.NetworkProfile
	var dnsJSON, subnetsJSON string
	var signal sql.NullFloat64
	var monitored, active, detected int
	err := sc.Scan(&p.ID, &p.Name, &p.Kind, &p.SSID, &p.BSSID, &p.Gateway, &p.Subnet, &p.SubnetMask,
		&dnsJSON, &p.Interface, &p.ConnectionType, &p.Security, &signal, &p.Icon, &p.Color,
		&monitored, &subnetsJSON, &p.RouterID, &active, &detected, &p.LastMonitoredAt, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		return p, err
	}
	p.DNS = []string{}
	_ = json.Unmarshal([]byte(dnsJSON), &p.DNS)
	p.AuthorizedSubnets = []string{}
	_ = json.Unmarshal([]byte(subnetsJSON), &p.AuthorizedSubnets)
	p.Signal = nullFloat(signal)
	p.Monitored = monitored != 0
	p.IsActive = active != 0
	p.Detected = detected != 0
	p.CIDR = p.Subnet
	return p, nil
}

// ListNetworks returns all saved network profiles.
func (s *Store) ListNetworks() ([]model.NetworkProfile, error) {
	rows, err := s.db.Query("SELECT " + networkCols + " FROM network_profiles ORDER BY is_active DESC, monitored DESC, name COLLATE NOCASE")
	if err != nil {
		return nil, fmt.Errorf("list networks: %w", err)
	}
	defer rows.Close()
	out := []model.NetworkProfile{}
	for rows.Next() {
		p, err := scanNetwork(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// GetNetwork returns one profile.
func (s *Store) GetNetwork(id string) (model.NetworkProfile, error) {
	p, err := scanNetwork(s.db.QueryRow("SELECT "+networkCols+" FROM network_profiles WHERE id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	return p, err
}

// ErrNotFound is returned when a record does not exist.
var ErrNotFound = errors.New("not found")

// SaveNetwork inserts or updates a network profile.
func (s *Store) SaveNetwork(p model.NetworkProfile) (model.NetworkProfile, error) {
	now := Now()
	if p.ID == "" {
		p.ID = NewID("net")
	}
	if p.CreatedAt == "" {
		p.CreatedAt = now
	}
	p.UpdatedAt = now
	if p.CIDR != "" && p.Subnet == "" {
		p.Subnet = p.CIDR
	}
	if p.Kind == "" {
		p.Kind = "primary"
	}
	if p.Icon == "" {
		p.Icon = "wifi"
	}
	if p.Color == "" {
		p.Color = "#00E6A0"
	}
	if p.ConnectionType == "" {
		p.ConnectionType = "unknown"
	}
	if p.DNS == nil {
		p.DNS = []string{}
	}
	if p.AuthorizedSubnets == nil {
		p.AuthorizedSubnets = []string{}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if p.IsActive {
		if _, err := s.db.Exec("UPDATE network_profiles SET is_active = 0 WHERE id <> ?", p.ID); err != nil {
			return p, err
		}
	}
	_, err := s.db.Exec(`INSERT INTO network_profiles (`+networkCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET
			name=excluded.name, kind=excluded.kind, ssid=excluded.ssid, bssid=excluded.bssid,
			gateway=excluded.gateway, subnet=excluded.subnet, subnet_mask=excluded.subnet_mask,
			dns=excluded.dns, interface=excluded.interface, connection_type=excluded.connection_type,
			security=excluded.security, signal=excluded.signal, icon=excluded.icon, color=excluded.color,
			monitored=excluded.monitored, authorized_subnets=excluded.authorized_subnets,
			router_id=excluded.router_id, is_active=excluded.is_active, detected=excluded.detected,
			last_monitored_at=excluded.last_monitored_at, updated_at=excluded.updated_at`,
		p.ID, p.Name, p.Kind, p.SSID, p.BSSID, p.Gateway, p.Subnet, p.SubnetMask, jsonString(p.DNS, "[]"),
		p.Interface, p.ConnectionType, p.Security, floatPtrArg(p.Signal), p.Icon, p.Color, b2i(p.Monitored),
		jsonString(p.AuthorizedSubnets, "[]"), p.RouterID, b2i(p.IsActive), b2i(p.Detected), p.LastMonitoredAt,
		p.CreatedAt, p.UpdatedAt)
	if err != nil {
		return p, fmt.Errorf("save network: %w", err)
	}
	return p, nil
}

// DeleteNetwork removes a profile. Devices keep their records but lose the link.
func (s *Store) DeleteNetwork(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec("DELETE FROM network_profiles WHERE id = ?", id); err != nil {
		return err
	}
	_, _ = s.db.Exec("UPDATE devices SET network_id = '' WHERE network_id = ?", id)
	return nil
}

// SetActiveNetwork marks one network as active (empty string clears it).
func (s *Store) SetActiveNetwork(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec("UPDATE network_profiles SET is_active = 0"); err != nil {
		return err
	}
	if id != "" {
		if _, err := s.db.Exec("UPDATE network_profiles SET is_active = 1, updated_at = ? WHERE id = ?", Now(), id); err != nil {
			return err
		}
	}
	return nil
}

// TouchNetworkMonitored updates last_monitored_at for the active profile(s).
func (s *Store) TouchNetworkMonitored(ids []string) {
	for _, id := range ids {
		if id == "" {
			continue
		}
		_, _ = s.db.Exec("UPDATE network_profiles SET last_monitored_at = ? WHERE id = ?", Now(), id)
	}
}

// NewID returns a prefixed random identifier.
func NewID(prefix string) string {
	h := sha1.Sum([]byte(Now() + ":" + randToken()))
	return prefix + "_" + hex.EncodeToString(h[:8])
}

// DeviceIDFor returns a deterministic device identifier from stable inputs.
func DeviceIDFor(parts ...string) string {
	h := sha1.Sum([]byte(strings.Join(parts, "|")))
	return "dev_" + hex.EncodeToString(h[:6])
}
