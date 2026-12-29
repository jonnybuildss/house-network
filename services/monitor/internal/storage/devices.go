package storage

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
)

const deviceCols = `id, display_name, hostname, category, manufacturer, model, os, ip4, ip6, mac, network_id, subnet, vlan, connection_type, access_point, signal, online, trusted, favorite, notes, tags, custom_icon, source, confidence, is_local_host, open_services, download_bps, upload_bps, total_rx_bytes, total_tx_bytes, active_connections, first_seen, last_seen, connected_since, last_ip_change, router_id, updated_at`

func scanDevice(sc interface{ Scan(...any) error }) (model.Device, error) {
	var d model.Device
	var tagsJSON, servicesJSON string
	var signal, dl, ul sql.NullFloat64
	var activeConns sql.NullInt64
	var online, trusted, fav, localHost int
	err := sc.Scan(&d.ID, &d.DisplayName, &d.Hostname, &d.Category, &d.Manufacturer, &d.Model, &d.OS,
		&d.IPv4, &d.IPv6, &d.MAC, &d.NetworkID, &d.Subnet, &d.VLAN, &d.ConnectionType, &d.AccessPoint,
		&signal, &online, &trusted, &fav, &d.Notes, &tagsJSON, &d.CustomIcon, &d.Source, &d.Confidence,
		&localHost, &servicesJSON, &dl, &ul, &d.TotalRxBytes, &d.TotalTxBytes, &activeConns,
		&d.FirstSeen, &d.LastSeen, &d.ConnectedSince, &d.LastIPChange, &d.RouterID, &d.UpdatedAt)
	if err != nil {
		return d, err
	}
	d.Signal = nullFloat(signal)
	d.DownloadBps = nullFloat(dl)
	d.UploadBps = nullFloat(ul)
	d.ActiveConnections = nullInt(activeConns)
	d.Online = online != 0
	d.Trusted = trusted != 0
	d.Favorite = fav != 0
	d.IsLocalHost = localHost != 0
	d.Tags = []string{}
	_ = json.Unmarshal([]byte(tagsJSON), &d.Tags)
	d.OpenServices = []model.ServicePort{}
	_ = json.Unmarshal([]byte(servicesJSON), &d.OpenServices)
	if d.MAC != "" {
		d.RandomizedMAC = oui.IsRandomized(d.MAC)
	}
	d.Name = d.EffectiveName()
	return d, nil
}

// ObservedDevice is an observation of a device from discovery, ARP, or a router.
type ObservedDevice struct {
	MAC               string
	IPv4              string
	IPv6              string
	Hostname          string
	Manufacturer      string
	Model             string
	OS                string
	Category          string
	Source            string
	Confidence        string
	ConnectionType    string
	AccessPoint       string
	RouterID          string
	NetworkID         string
	Subnet            string
	Signal            *float64
	Online            *bool
	OpenServices      []model.ServicePort
	DownloadBps       *float64
	UploadBps         *float64
	AddRxBytes        uint64
	AddTxBytes        uint64
	ActiveConnections *int
	IsLocalHost       bool
}

// DeviceChange describes what happened when a device observation was applied.
type DeviceChange struct {
	Device        model.Device
	Created       bool
	BecameOnline  bool
	BecameOffline bool
	IPChanged     bool
	PreviousIP    string
}

// LocalHostDeviceID is the stable identifier for this computer.
const LocalHostDeviceID = "local-host"

// ListDevices returns every device, sorted by online state then name.
func (s *Store) ListDevices() ([]model.Device, error) {
	rows, err := s.db.Query("SELECT " + deviceCols + " FROM devices")
	if err != nil {
		return nil, fmt.Errorf("list devices: %w", err)
	}
	defer rows.Close()
	out := []model.Device{}
	for rows.Next() {
		d, err := scanDevice(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].IsLocalHost != out[j].IsLocalHost {
			return out[i].IsLocalHost
		}
		if out[i].Online != out[j].Online {
			return out[i].Online
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

// GetDevice returns one device by ID.
func (s *Store) GetDevice(id string) (model.Device, error) {
	d, err := scanDevice(s.db.QueryRow("SELECT "+deviceCols+" FROM devices WHERE id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return d, ErrNotFound
	}
	return d, err
}

func (s *Store) findDeviceByMAC(mac string) (model.Device, error) {
	d, err := scanDevice(s.db.QueryRow("SELECT "+deviceCols+" FROM devices WHERE mac = ? LIMIT 1", mac))
	if errors.Is(err, sql.ErrNoRows) {
		return d, ErrNotFound
	}
	return d, err
}

func (s *Store) findDeviceByIP(ip4 string) (model.Device, error) {
	d, err := scanDevice(s.db.QueryRow("SELECT "+deviceCols+" FROM devices WHERE ip4 = ? ORDER BY last_seen DESC LIMIT 1", ip4))
	if errors.Is(err, sql.ErrNoRows) {
		return d, ErrNotFound
	}
	return d, err
}

// UpsertObserved merges an observation into the device inventory while
// preserving user-controlled fields (name, trust, notes, tags, favorite).
func (s *Store) UpsertObserved(obs ObservedDevice) (DeviceChange, error) {
	now := Now()
	obs.MAC = oui.NormalizeMAC(obs.MAC)
	obs.IPv4 = strings.TrimSpace(obs.IPv4)
	obs.Hostname = strings.TrimSpace(obs.Hostname)
	obs.Manufacturer = strings.TrimSpace(obs.Manufacturer)
	if obs.Manufacturer == "" && obs.MAC != "" {
		obs.Manufacturer = oui.Lookup(obs.MAC)
	}
	if obs.Source == "" {
		obs.Source = "arp"
	}
	if obs.Confidence == "" {
		obs.Confidence = "observed"
	}
	if obs.ConnectionType == "" {
		obs.ConnectionType = "unknown"
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	var existing model.Device
	var err error
	found := false
	switch {
	case obs.IsLocalHost:
		existing, err = s.GetDevice(LocalHostDeviceID)
		found = err == nil
	case obs.MAC != "":
		existing, err = s.findDeviceByMAC(obs.MAC)
		found = err == nil
	case obs.IPv4 != "":
		existing, err = s.findDeviceByIP(obs.IPv4)
		found = err == nil
	}
	if err != nil && !errors.Is(err, ErrNotFound) {
		return DeviceChange{}, err
	}

	change := DeviceChange{}
	d := existing
	if !found {
		change.Created = true
		if obs.IsLocalHost {
			d.ID = LocalHostDeviceID
		} else if obs.MAC != "" {
			d.ID = DeviceIDFor("mac:" + obs.MAC)
		} else if obs.IPv4 != "" {
			d.ID = DeviceIDFor("ip:" + obs.IPv4)
		} else {
			d.ID = NewID("dev")
		}
		d.FirstSeen = now
		d.Trusted = obs.IsLocalHost
		d.Category = "unknown"
		d.Source = obs.Source
		d.Confidence = obs.Confidence
	}

	prevOnline := d.Online
	prevIP := d.IPv4

	if obs.Hostname != "" && obs.Hostname != d.Hostname {
		d.Hostname = obs.Hostname
	}
	if obs.IPv4 != "" {
		if d.IPv4 != "" && d.IPv4 != obs.IPv4 {
			d.LastIPChange = now
			change.IPChanged = true
			change.PreviousIP = d.IPv4
		}
		d.IPv4 = obs.IPv4
	}
	if obs.IPv6 != "" {
		d.IPv6 = obs.IPv6
	}
	if obs.MAC != "" && d.MAC == "" {
		d.MAC = obs.MAC
	}
	if obs.Manufacturer != "" {
		d.Manufacturer = obs.Manufacturer
	}
	if obs.Model != "" {
		d.Model = obs.Model
	}
	if obs.OS != "" {
		d.OS = obs.OS
	}
	if obs.Category != "" && (d.Category == "" || d.Category == "unknown") {
		d.Category = obs.Category
	}
	if obs.ConnectionType != "" && obs.ConnectionType != "unknown" {
		d.ConnectionType = obs.ConnectionType
	} else if d.ConnectionType == "" {
		d.ConnectionType = obs.ConnectionType
	}
	if obs.AccessPoint != "" {
		d.AccessPoint = obs.AccessPoint
	}
	if obs.RouterID != "" {
		d.RouterID = obs.RouterID
	}
	if obs.NetworkID != "" {
		d.NetworkID = obs.NetworkID
	}
	if obs.Subnet != "" {
		d.Subnet = obs.Subnet
	}
	if obs.Signal != nil {
		d.Signal = obs.Signal
	}
	if obs.OpenServices != nil {
		d.OpenServices = obs.OpenServices
	}
	if obs.Source != "" {
		d.Source = obs.Source
	}
	if obs.Confidence != "" {
		d.Confidence = obs.Confidence
	}
	if obs.DownloadBps != nil {
		d.DownloadBps = obs.DownloadBps
	}
	if obs.UploadBps != nil {
		d.UploadBps = obs.UploadBps
	}
	if obs.ActiveConnections != nil {
		d.ActiveConnections = obs.ActiveConnections
	}
	if obs.AddRxBytes > 0 {
		d.TotalRxBytes += obs.AddRxBytes
	}
	if obs.AddTxBytes > 0 {
		d.TotalTxBytes += obs.AddTxBytes
	}
	if obs.IsLocalHost {
		d.IsLocalHost = true
	}

	if obs.Online != nil {
		d.Online = *obs.Online
		if d.Online {
			d.LastSeen = now
			if !prevOnline {
				d.ConnectedSince = now
				change.BecameOnline = true
			}
		} else {
			d.DownloadBps = nil
			d.UploadBps = nil
			if prevOnline {
				change.BecameOffline = true
			}
		}
	} else if d.Online {
		d.LastSeen = now
	}
	if d.ConnectedSince == "" && d.Online {
		d.ConnectedSince = now
	}
	if d.Category == "" {
		d.Category = "unknown"
	}
	d.UpdatedAt = now
	if d.Tags == nil {
		d.Tags = []string{}
	}
	if d.OpenServices == nil {
		d.OpenServices = []model.ServicePort{}
	}
	if found {
		if _, err := s.db.Exec(`UPDATE devices SET
			display_name=?, hostname=?, category=?, manufacturer=?, model=?, os=?, ip4=?, ip6=?, mac=?,
			network_id=?, subnet=?, vlan=?, connection_type=?, access_point=?, signal=?, online=?, trusted=?,
			favorite=?, notes=?, tags=?, custom_icon=?, source=?, confidence=?, is_local_host=?, open_services=?,
			download_bps=?, upload_bps=?, total_rx_bytes=?, total_tx_bytes=?, active_connections=?,
			first_seen=?, last_seen=?, connected_since=?, last_ip_change=?, router_id=?, updated_at=?
			WHERE id=?`,
			d.DisplayName, d.Hostname, d.Category, d.Manufacturer, d.Model, d.OS, d.IPv4, d.IPv6, d.MAC,
			d.NetworkID, d.Subnet, d.VLAN, d.ConnectionType, d.AccessPoint, floatPtrArg(d.Signal), b2i(d.Online),
			b2i(d.Trusted), b2i(d.Favorite), d.Notes, jsonString(d.Tags, "[]"), d.CustomIcon, d.Source,
			d.Confidence, b2i(d.IsLocalHost), jsonString(d.OpenServices, "[]"), floatPtrArg(d.DownloadBps),
			floatPtrArg(d.UploadBps), d.TotalRxBytes, d.TotalTxBytes, intPtrArg(d.ActiveConnections),
			d.FirstSeen, d.LastSeen, d.ConnectedSince, d.LastIPChange, d.RouterID, d.UpdatedAt, d.ID); err != nil {
			return change, fmt.Errorf("update device: %w", err)
		}
	} else {
		if _, err := s.db.Exec(`INSERT INTO devices (`+deviceCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			d.ID, d.DisplayName, d.Hostname, d.Category, d.Manufacturer, d.Model, d.OS, d.IPv4, d.IPv6, d.MAC,
			d.NetworkID, d.Subnet, d.VLAN, d.ConnectionType, d.AccessPoint, floatPtrArg(d.Signal), b2i(d.Online),
			b2i(d.Trusted), b2i(d.Favorite), d.Notes, jsonString(d.Tags, "[]"), d.CustomIcon, d.Source,
			d.Confidence, b2i(d.IsLocalHost), jsonString(d.OpenServices, "[]"), floatPtrArg(d.DownloadBps),
			floatPtrArg(d.UploadBps), d.TotalRxBytes, d.TotalTxBytes, intPtrArg(d.ActiveConnections),
			d.FirstSeen, d.LastSeen, d.ConnectedSince, d.LastIPChange, d.RouterID, d.UpdatedAt); err != nil {
			return change, fmt.Errorf("insert device: %w", err)
		}
	}
	d.Name = d.EffectiveName()
	if d.MAC != "" {
		d.RandomizedMAC = oui.IsRandomized(d.MAC)
	}
	change.Device = d
	_ = prevIP
	return change, nil
}

// UpdateDeviceUser applies user-controlled edits to a device.
func (s *Store) UpdateDeviceUser(id string, patch model.DevicePatch) (model.Device, error) {
	d, err := s.GetDevice(id)
	if err != nil {
		return d, err
	}
	if patch.DisplayName != nil {
		d.DisplayName = strings.TrimSpace(*patch.DisplayName)
		if len(d.DisplayName) > 80 {
			d.DisplayName = d.DisplayName[:80]
		}
	}
	if patch.Category != nil {
		c := strings.TrimSpace(*patch.Category)
		if validCategory(c) {
			d.Category = c
		}
	}
	if patch.Trusted != nil {
		d.Trusted = *patch.Trusted
	}
	if patch.Favorite != nil {
		d.Favorite = *patch.Favorite
	}
	if patch.Notes != nil {
		note := *patch.Notes
		if len(note) > 2000 {
			note = note[:2000]
		}
		d.Notes = note
	}
	if patch.Tags != nil {
		tags := make([]string, 0, len(*patch.Tags))
		seen := map[string]bool{}
		for _, t := range *patch.Tags {
			t = strings.TrimSpace(strings.ToLower(t))
			if t == "" || len(t) > 24 || seen[t] {
				continue
			}
			seen[t] = true
			tags = append(tags, t)
			if len(tags) >= 12 {
				break
			}
		}
		d.Tags = tags
	}
	if patch.CustomIcon != nil {
		icon := strings.TrimSpace(*patch.CustomIcon)
		if len(icon) > 32 {
			icon = icon[:32]
		}
		d.CustomIcon = icon
	}
	now := Now()
	d.UpdatedAt = now
	d.Name = d.EffectiveName()
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err = s.db.Exec(`UPDATE devices SET display_name=?, category=?, trusted=?, favorite=?, notes=?, tags=?, custom_icon=?, updated_at=? WHERE id=?`,
		d.DisplayName, d.Category, b2i(d.Trusted), b2i(d.Favorite), d.Notes, jsonString(d.Tags, "[]"), d.CustomIcon, now, id)
	if err != nil {
		return d, fmt.Errorf("update device: %w", err)
	}
	return d, nil
}

// DeleteDevice removes a device and its history.
func (s *Store) DeleteDevice(id string) error {
	if id == LocalHostDeviceID {
		return errors.New("the local computer entry cannot be deleted")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec("DELETE FROM device_history WHERE device_id = ?", id); err != nil {
		return err
	}
	res, err := s.db.Exec("DELETE FROM devices WHERE id = ?", id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// UpdateLocalHost updates the local computer's measured traffic and connection counts.
func (s *Store) UpdateLocalHost(dlBps, ulBps float64, addRx, addTx uint64, activeConns int) error {
	now := Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`UPDATE devices SET download_bps=?, upload_bps=?, total_rx_bytes=total_rx_bytes+?, total_tx_bytes=total_tx_bytes+?,
		active_connections=?, online=1, last_seen=?, updated_at=? WHERE id=?`,
		dlBps, ulBps, addRx, addTx, activeConns, now, now, LocalHostDeviceID)
	return err
}

// MarkDevicesOfflineExcept marks online devices as offline when they were not
// observed by the given source during a discovery pass.
func (s *Store) MarkStaleDevicesOffline(cutoff string, localHostID string) ([]model.Device, error) {
	rows, err := s.db.Query("SELECT "+deviceCols+" FROM devices WHERE online = 1 AND last_seen < ? AND id <> ?", cutoff, localHostID)
	if err != nil {
		return nil, err
	}
	var stale []model.Device
	for rows.Next() {
		d, err := scanDevice(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		stale = append(stale, d)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	now := Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range stale {
		if _, err := s.db.Exec("UPDATE devices SET online = 0, download_bps = NULL, upload_bps = NULL, updated_at = ? WHERE id = ?", now, stale[i].ID); err != nil {
			return nil, err
		}
	}
	return stale, nil
}

// DeviceHistoryPoint is one historical device observation.
type DeviceHistoryPoint struct {
	TS          string   `json:"ts"`
	Online      bool     `json:"online"`
	DownloadBps *float64 `json:"downloadBps"`
	UploadBps   *float64 `json:"uploadBps"`
	Signal      *float64 `json:"signal"`
}

// AddDeviceHistory stores one device history sample.
func (s *Store) AddDeviceHistory(deviceID string, online bool, dl, ul, signal *float64) error {
	_, err := s.db.Exec("INSERT INTO device_history(device_id, ts, online, download_bps, upload_bps, signal) VALUES(?,?,?,?,?,?)",
		deviceID, Now(), b2i(online), floatPtrArg(dl), floatPtrArg(ul), floatPtrArg(signal))
	return err
}

// DeviceHistory returns device history since the given timestamp.
func (s *Store) DeviceHistory(deviceID, since string, limit int) ([]DeviceHistoryPoint, error) {
	if limit <= 0 || limit > 5000 {
		limit = 600
	}
	rows, err := s.db.Query(`SELECT ts, online, download_bps, upload_bps, signal FROM device_history
		WHERE device_id = ? AND ts >= ? ORDER BY ts ASC LIMIT ?`, deviceID, since, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DeviceHistoryPoint{}
	for rows.Next() {
		var p DeviceHistoryPoint
		var online int
		var dl, ul, sig sql.NullFloat64
		if err := rows.Scan(&p.TS, &online, &dl, &ul, &sig); err != nil {
			return nil, err
		}
		p.Online = online != 0
		p.DownloadBps = nullFloat(dl)
		p.UploadBps = nullFloat(ul)
		p.Signal = nullFloat(sig)
		out = append(out, p)
	}
	return out, rows.Err()
}

// DeviceCountsByNetwork returns device counts per network ID.
func (s *Store) DeviceCountsByNetwork() map[string]int {
	out := map[string]int{}
	rows, err := s.db.Query("SELECT network_id, COUNT(*) FROM devices WHERE network_id <> '' GROUP BY network_id")
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var n int
		if err := rows.Scan(&id, &n); err == nil {
			out[id] = n
		}
	}
	return out
}

func validCategory(c string) bool {
	switch c {
	case "router", "computer", "phone", "tablet", "tv", "console", "iot", "printer", "camera", "server", "nas", "speaker", "wearable", "unknown":
		return true
	}
	return false
}

func randToken() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return Now()
	}
	return hex.EncodeToString(b)
}
