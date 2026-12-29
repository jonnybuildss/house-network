package storage

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

// ---------- Connections ----------

// ConnectionObs is one observed active connection (metadata only).
type ConnectionObs struct {
	ID          string
	DeviceID    string
	LocalIP     string
	LocalPort   int
	RemoteIP    string
	RemotePort  int
	Protocol    string
	Service     string
	State       string
	ProcessName string
	PID         int
	Hostname    string
	Interface   string
	Direction   string
}

// ApplyConnectionSnapshot upserts the current active connections and marks
// connections that disappeared as closed.
func (s *Store) ApplyConnectionSnapshot(obs []ConnectionObs) (int, error) {
	now := Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	stmt, err := tx.Prepare(`INSERT INTO connections(id, device_id, local_ip, local_port, remote_ip, remote_port, protocol, service, state, process_name, pid, hostname, interface, direction, first_seen, last_seen, closed_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'')
		ON CONFLICT(id) DO UPDATE SET device_id=excluded.device_id, service=excluded.service, state=excluded.state,
			process_name=excluded.process_name, hostname=excluded.hostname, interface=excluded.interface, direction=excluded.direction,
			last_seen=excluded.last_seen, closed_at=''`)
	if err != nil {
		tx.Rollback()
		return 0, err
	}
	for _, o := range obs {
		if _, err := stmt.Exec(o.ID, o.DeviceID, o.LocalIP, o.LocalPort, o.RemoteIP, o.RemotePort, o.Protocol, o.Service, o.State,
			o.ProcessName, o.PID, o.Hostname, o.Interface, o.Direction, now, now); err != nil {
			stmt.Close()
			tx.Rollback()
			return 0, err
		}
	}
	stmt.Close()
	res, err := tx.Exec("UPDATE connections SET state = 'CLOSED', closed_at = ? WHERE closed_at = '' AND last_seen < ?", now, now)
	if err != nil {
		tx.Rollback()
		return 0, err
	}
	closed, _ := res.RowsAffected()
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return int(closed), nil
}

// ConnectionFilter selects connections.
type ConnectionFilter struct {
	Active   *bool
	DeviceID string
	Protocol string
	State    string
	Search   string
	Since    string
	Limit    int
}

// ListConnections returns active or historical connection metadata.
func (s *Store) ListConnections(flt ConnectionFilter) ([]model.Connection, error) {
	if flt.Limit <= 0 || flt.Limit > 2000 {
		flt.Limit = 500
	}
	query := `SELECT c.id, c.device_id, COALESCE(d.display_name, d.hostname, ''), c.local_ip, c.local_port, c.remote_ip, c.remote_port,
		c.protocol, c.service, c.state, c.process_name, c.pid, c.hostname, c.interface, c.direction, c.bytes_sent, c.bytes_recv,
		c.first_seen, c.last_seen, c.closed_at
		FROM connections c LEFT JOIN devices d ON d.id = c.device_id WHERE 1=1`
	args := []any{}
	if flt.Active != nil {
		if *flt.Active {
			query += " AND c.closed_at = ''"
		} else {
			query += " AND c.closed_at <> ''"
		}
	}
	if flt.DeviceID != "" {
		query += " AND c.device_id = ?"
		args = append(args, flt.DeviceID)
	}
	if flt.Protocol != "" && flt.Protocol != "all" {
		query += " AND c.protocol = ?"
		args = append(args, strings.ToUpper(flt.Protocol))
	}
	if flt.State != "" && flt.State != "all" {
		query += " AND c.state = ?"
		args = append(args, strings.ToUpper(flt.State))
	}
	if flt.Since != "" {
		query += " AND c.last_seen >= ?"
		args = append(args, flt.Since)
	}
	if flt.Search != "" {
		query += ` AND (c.local_ip LIKE ? ESCAPE '\' OR c.remote_ip LIKE ? ESCAPE '\' OR c.hostname LIKE ? ESCAPE '\' OR c.process_name LIKE ? ESCAPE '\' OR c.service LIKE ? ESCAPE '\' OR CAST(c.remote_port AS TEXT) LIKE ? ESCAPE '\')`
		like := likePattern(flt.Search)
		args = append(args, like, like, like, like, like, like)
	}
	query += " ORDER BY (c.closed_at = '') DESC, c.last_seen DESC LIMIT ?"
	args = append(args, flt.Limit)
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list connections: %w", err)
	}
	defer rows.Close()
	out := []model.Connection{}
	for rows.Next() {
		var c model.Connection
		var bytesSent, bytesRecv sql.NullInt64
		if err := rows.Scan(&c.ID, &c.DeviceID, &c.DeviceName, &c.LocalIP, &c.LocalPort, &c.RemoteIP, &c.RemotePort,
			&c.Protocol, &c.Service, &c.State, &c.ProcessName, &c.PID, &c.Hostname, &c.Interface, &c.Direction,
			&bytesSent, &bytesRecv, &c.FirstSeen, &c.LastSeen, &c.ClosedAt); err != nil {
			return nil, err
		}
		if bytesSent.Valid {
			v := uint64(bytesSent.Int64)
			c.BytesSent = &v
		}
		if bytesRecv.Valid {
			v := uint64(bytesRecv.Int64)
			c.BytesRecv = &v
		}
		c.Active = c.ClosedAt == ""
		out = append(out, c)
	}
	return out, rows.Err()
}

// CountActiveConnections returns the number of open connections.
func (s *Store) CountActiveConnections() (int, error) {
	var n int
	err := s.db.QueryRow("SELECT COUNT(*) FROM connections WHERE closed_at = ''").Scan(&n)
	return n, err
}

// PruneConnections removes closed connections older than the cutoff and keeps the table bounded.
func (s *Store) PruneConnections(before string) error {
	if _, err := s.ExecRaw("DELETE FROM connections WHERE closed_at <> '' AND closed_at < ?", before); err != nil {
		return err
	}
	_, err := s.ExecRaw(`DELETE FROM connections WHERE closed_at <> '' AND id NOT IN (
		SELECT id FROM connections WHERE closed_at <> '' ORDER BY closed_at DESC LIMIT 1000)`)
	return err
}

// ---------- Wi-Fi ----------

// SaveWifiScan stores one scan snapshot as individual observations.
func (s *Store) SaveWifiScan(scannedAt string, networks []model.WifiNetwork, source string) error {
	if len(networks) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	stmt, err := tx.Prepare(`INSERT INTO wifi_observations(ts, ssid, bssid, signal_dbm, channel, width_mhz, frequency_mhz, band, security, encryption, standard, connected, hidden, source)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		tx.Rollback()
		return err
	}
	defer stmt.Close()
	for _, n := range networks {
		if _, err := stmt.Exec(scannedAt, n.SSID, n.BSSID, floatPtrArg(n.SignalDbm), n.Channel, n.WidthMhz, n.FrequencyMhz, n.Band,
			n.Security, n.Encryption, n.Standard, b2i(n.Connected), b2i(n.Hidden), source); err != nil {
			tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}

// LatestWifiObservations returns the most recent scan snapshot.
func (s *Store) LatestWifiObservations() (string, []model.WifiNetwork, error) {
	var ts sql.NullString
	if err := s.db.QueryRow("SELECT MAX(ts) FROM wifi_observations").Scan(&ts); err != nil {
		return "", nil, err
	}
	if !ts.Valid || ts.String == "" {
		return "", []model.WifiNetwork{}, nil
	}
	rows, err := s.db.Query(`SELECT ssid, bssid, signal_dbm, channel, width_mhz, frequency_mhz, band, security, encryption, standard, connected, hidden
		FROM wifi_observations WHERE ts = ? ORDER BY connected DESC, signal_dbm DESC`, ts.String)
	if err != nil {
		return "", nil, err
	}
	defer rows.Close()
	out := []model.WifiNetwork{}
	for rows.Next() {
		var n model.WifiNetwork
		var sig sql.NullFloat64
		var connected, hidden int
		if err := rows.Scan(&n.SSID, &n.BSSID, &sig, &n.Channel, &n.WidthMhz, &n.FrequencyMhz, &n.Band, &n.Security, &n.Encryption, &n.Standard, &connected, &hidden); err != nil {
			return "", nil, err
		}
		n.SignalDbm = nullFloat(sig)
		n.Connected = connected != 0
		n.Hidden = hidden != 0
		n.LastDetected = ts.String
		out = append(out, n)
	}
	return ts.String, out, rows.Err()
}

// WifiSignalPoint is one connected-AP signal reading.
type WifiSignalPoint struct {
	TS        string  `json:"ts"`
	SSID      string  `json:"ssid"`
	BSSID     string  `json:"bssid"`
	SignalDbm float64 `json:"signalDbm"`
}

// WifiSignalHistory returns signal readings for a connected SSID.
func (s *Store) WifiSignalHistory(ssid, since string) ([]WifiSignalPoint, error) {
	query := `SELECT ts, ssid, bssid, signal_dbm FROM wifi_observations WHERE connected = 1 AND signal_dbm IS NOT NULL AND ts >= ?`
	args := []any{since}
	if ssid != "" {
		query += " AND ssid = ?"
		args = append(args, ssid)
	}
	query += " ORDER BY ts ASC LIMIT 1000"
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []WifiSignalPoint{}
	for rows.Next() {
		var p WifiSignalPoint
		if err := rows.Scan(&p.TS, &p.SSID, &p.BSSID, &p.SignalDbm); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// PruneWifi removes Wi-Fi observations older than the cutoff.
func (s *Store) PruneWifi(before string) error {
	_, err := s.ExecRaw("DELETE FROM wifi_observations WHERE ts < ?", before)
	return err
}

// ---------- Bluetooth ----------

// UpsertBluetoothDevices stores observed Bluetooth devices and signal history.
func (s *Store) UpsertBluetoothDevices(devices []model.BluetoothDevice) ([]model.BluetoothDevice, error) {
	now := Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	created := []model.BluetoothDevice{}
	for _, d := range devices {
		if d.ID == "" {
			if d.Address != "" {
				d.ID = "bt_" + strings.NewReplacer(":", "", "-", "").Replace(strings.ToLower(d.Address))
			} else {
				d.ID = DeviceIDFor("bt:" + d.Name)
			}
		}
		var first, trusted int
		var firstSeen string
		err := s.db.QueryRow("SELECT first_detected, trusted FROM bluetooth_devices WHERE id = ?", d.ID).Scan(&firstSeen, &trusted)
		isNew := errors.Is(err, sql.ErrNoRows)
		if err != nil && !isNew {
			return created, err
		}
		if isNew {
			firstSeen = now
			trusted = 0
			created = append(created, d)
		}
		d.FirstDetected = firstSeen
		d.Trusted = trusted != 0
		d.LastDetected = now
		if d.Services == nil {
			d.Services = []string{}
		}
		if d.Type == "" {
			d.Type = "unknown"
		}
		if d.Source == "" {
			d.Source = "os"
		}
		_, err = s.db.Exec(`INSERT INTO bluetooth_devices(id, name, address, type, manufacturer, protocol, rssi, connected, paired, discoverable, services, battery, trusted, first_detected, last_detected, source)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
			ON CONFLICT(id) DO UPDATE SET name=excluded.name, address=excluded.address, type=excluded.type, manufacturer=excluded.manufacturer,
				protocol=excluded.protocol, rssi=excluded.rssi, connected=excluded.connected, paired=excluded.paired, discoverable=excluded.discoverable,
				services=excluded.services, battery=excluded.battery, last_detected=excluded.last_detected, source=excluded.source`,
			d.ID, d.Name, d.Address, d.Type, d.Manufacturer, d.Protocol, floatPtrArg(d.RSSI), b2i(d.Connected), b2i(d.Paired),
			b2i(d.Discoverable), jsonString(d.Services, "[]"), intPtrArg(d.Battery), first, firstSeen, now, d.Source)
		if err != nil {
			return created, err
		}
		if d.RSSI != nil {
			if _, err := s.db.Exec("INSERT INTO bluetooth_history(device_id, ts, rssi) VALUES(?,?,?)", d.ID, now, *d.RSSI); err != nil {
				return created, err
			}
		}
	}
	return created, nil
}

// ListBluetoothDevices returns all known Bluetooth devices.
func (s *Store) ListBluetoothDevices() ([]model.BluetoothDevice, error) {
	rows, err := s.db.Query(`SELECT id, name, address, type, manufacturer, protocol, rssi, connected, paired, discoverable, services, battery, trusted, first_detected, last_detected, source
		FROM bluetooth_devices ORDER BY connected DESC, name COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.BluetoothDevice{}
	for rows.Next() {
		var d model.BluetoothDevice
		var rssi, battery sql.NullFloat64
		var services string
		var connected, paired, disc, trusted int
		if err := rows.Scan(&d.ID, &d.Name, &d.Address, &d.Type, &d.Manufacturer, &d.Protocol, &rssi, &connected, &paired, &disc,
			&services, &battery, &trusted, &d.FirstDetected, &d.LastDetected, &d.Source); err != nil {
			return nil, err
		}
		d.RSSI = nullFloat(rssi)
		if battery.Valid {
			v := int(battery.Float64)
			d.Battery = &v
		}
		d.Connected = connected != 0
		d.Paired = paired != 0
		d.Discoverable = disc != 0
		d.Trusted = trusted != 0
		d.Services = []string{}
		_ = json.Unmarshal([]byte(services), &d.Services)
		out = append(out, d)
	}
	return out, rows.Err()
}

// SetBluetoothTrusted updates the trusted flag of a Bluetooth device.
func (s *Store) SetBluetoothTrusted(id string, trusted bool) error {
	res, err := s.ExecRaw("UPDATE bluetooth_devices SET trusted = ? WHERE id = ?", b2i(trusted), id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// BluetoothHistory returns RSSI history for a device.
func (s *Store) BluetoothHistory(id, since string) ([]model.BluetoothHistoryPoint, error) {
	rows, err := s.db.Query("SELECT ts, rssi FROM bluetooth_history WHERE device_id = ? AND ts >= ? ORDER BY ts ASC LIMIT 1000", id, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.BluetoothHistoryPoint{}
	for rows.Next() {
		var p model.BluetoothHistoryPoint
		if err := rows.Scan(&p.TS, &p.RSSI); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// PruneBluetooth removes stale Bluetooth devices and history older than the cutoff.
func (s *Store) PruneBluetooth(before string) error {
	if _, err := s.ExecRaw("DELETE FROM bluetooth_history WHERE ts < ?", before); err != nil {
		return err
	}
	_, err := s.ExecRaw("DELETE FROM bluetooth_devices WHERE last_detected < ?", before)
	return err
}

// HealthCheckRow is used by retention cleanup for health probes.
func (s *Store) PruneHealthChecks(before string) error {
	_, err := s.ExecRaw("DELETE FROM health_checks WHERE ts < ?", before)
	return err
}

// PruneDeviceHistory removes device history samples older than the cutoff.
func (s *Store) PruneDeviceHistory(before string) error {
	_, err := s.ExecRaw("DELETE FROM device_history WHERE ts < ?", before)
	return err
}
