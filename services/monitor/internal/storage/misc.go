package storage

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

// ---------- Router integrations ----------

const routerCols = `id, name, type, address, poll_interval_sec, verify_tls, read_only, enabled, state, last_ok_at, last_error, capabilities, info, username, created_at, updated_at`

func scanRouter(sc interface{ Scan(...any) error }) (model.RouterIntegration, error) {
	var r model.RouterIntegration
	var verify, readOnly, enabled int
	var caps, info string
	err := sc.Scan(&r.ID, &r.Name, &r.Type, &r.Address, &r.PollIntervalSec, &verify, &readOnly, &enabled, &r.State,
		&r.LastOkAt, &r.LastError, &caps, &info, &r.Username, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		return r, err
	}
	r.VerifyTLS = verify != 0
	r.ReadOnly = readOnly != 0
	r.Enabled = enabled != 0
	r.Capabilities = []string{}
	_ = json.Unmarshal([]byte(caps), &r.Capabilities)
	r.Info = map[string]any{}
	_ = json.Unmarshal([]byte(info), &r.Info)
	return r, nil
}

// ListRouterIntegrations returns saved integrations.
func (s *Store) ListRouterIntegrations() ([]model.RouterIntegration, error) {
	rows, err := s.db.Query("SELECT " + routerCols + " FROM router_integrations ORDER BY name COLLATE NOCASE")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.RouterIntegration{}
	for rows.Next() {
		r, err := scanRouter(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// GetRouterIntegration returns one integration.
func (s *Store) GetRouterIntegration(id string) (model.RouterIntegration, error) {
	r, err := scanRouter(s.db.QueryRow("SELECT "+routerCols+" FROM router_integrations WHERE id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	return r, err
}

// SaveRouterIntegration inserts or updates an integration.
func (s *Store) SaveRouterIntegration(r model.RouterIntegration) (model.RouterIntegration, error) {
	now := Now()
	if r.ID == "" {
		r.ID = NewID("rtr")
	}
	if r.CreatedAt == "" {
		r.CreatedAt = now
	}
	r.UpdatedAt = now
	if r.Capabilities == nil {
		r.Capabilities = []string{}
	}
	if r.Info == nil {
		r.Info = map[string]any{}
	}
	if r.State == "" {
		r.State = "unknown"
	}
	_, err := s.db.Exec(`INSERT INTO router_integrations(`+routerCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET name=excluded.name, type=excluded.type, address=excluded.address, poll_interval_sec=excluded.poll_interval_sec,
			verify_tls=excluded.verify_tls, read_only=excluded.read_only, enabled=excluded.enabled, state=excluded.state, last_ok_at=excluded.last_ok_at,
			last_error=excluded.last_error, capabilities=excluded.capabilities, info=excluded.info, username=excluded.username, updated_at=excluded.updated_at`,
		r.ID, r.Name, r.Type, r.Address, r.PollIntervalSec, b2i(r.VerifyTLS), b2i(r.ReadOnly), b2i(r.Enabled), r.State, r.LastOkAt,
		r.LastError, jsonString(r.Capabilities, "[]"), jsonString(r.Info, "{}"), r.Username, r.CreatedAt, r.UpdatedAt)
	if err != nil {
		return r, fmt.Errorf("save router integration: %w", err)
	}
	return r, nil
}

// UpdateRouterState records the outcome of a polling or test attempt.
func (s *Store) UpdateRouterState(id, state, lastOK, lastErr string, caps []string, info map[string]any) error {
	if caps == nil {
		caps = []string{}
	}
	if info == nil {
		info = map[string]any{}
	}
	_, err := s.ExecRaw("UPDATE router_integrations SET state=?, last_ok_at=?, last_error=?, capabilities=?, info=?, updated_at=? WHERE id=?",
		state, lastOK, lastErr, jsonString(caps, "[]"), jsonString(info, "{}"), Now(), id)
	return err
}

// DeleteRouterIntegration removes an integration.
func (s *Store) DeleteRouterIntegration(id string) error {
	res, err := s.ExecRaw("DELETE FROM router_integrations WHERE id = ?", id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ---------- Diagnostics and speed tests ----------

// SaveDiagnosticResult stores a diagnostic run.
func (s *Store) SaveDiagnosticResult(kind, target, status, summary string, durationMs int64, data any) (model.DiagnosticResult, error) {
	now := Now()
	res := model.DiagnosticResult{ID: NewID("diag"), Kind: kind, Target: target, TS: now, Status: status, Summary: summary, DurationMs: durationMs, Data: data}
	if _, err := s.db.Exec("INSERT INTO diagnostic_results(id, kind, target, ts, status, summary, duration_ms, data) VALUES(?,?,?,?,?,?,?,?)",
		res.ID, kind, target, now, status, summary, durationMs, jsonString(data, "{}")); err != nil {
		return res, err
	}
	return res, nil
}

// ListDiagnosticResults returns recent diagnostic runs, optionally filtered by kind.
func (s *Store) ListDiagnosticResults(kind string, limit int) ([]model.DiagnosticResult, error) {
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	query := "SELECT id, kind, target, ts, status, summary, duration_ms, data FROM diagnostic_results"
	args := []any{}
	if kind != "" && kind != "all" {
		query += " WHERE kind = ?"
		args = append(args, kind)
	}
	query += " ORDER BY ts DESC LIMIT ?"
	args = append(args, limit)
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.DiagnosticResult{}
	for rows.Next() {
		var r model.DiagnosticResult
		var data string
		if err := rows.Scan(&r.ID, &r.Kind, &r.Target, &r.TS, &r.Status, &r.Summary, &r.DurationMs, &data); err != nil {
			return nil, err
		}
		var d any
		if err := json.Unmarshal([]byte(data), &d); err == nil {
			r.Data = d
		} else {
			r.Data = map[string]any{}
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// SaveSpeedTest stores a speed test result.
func (s *Store) SaveSpeedTest(t model.SpeedTestResult) (model.SpeedTestResult, error) {
	if t.ID == "" {
		t.ID = NewID("spd")
	}
	if t.TS == "" {
		t.TS = Now()
	}
	_, err := s.db.Exec(`INSERT INTO speed_tests(id, ts, server, external, download_bps, upload_bps, latency_ms, jitter_ms, packet_loss_pct, status, error, bytes_down, bytes_up)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		t.ID, t.TS, t.Server, b2i(t.External), t.DownloadBps, t.UploadBps, t.LatencyMs, t.JitterMs, floatPtrArg(t.PacketLossPct), t.Status, t.Error, t.BytesDown, t.BytesUp)
	if err != nil {
		return t, fmt.Errorf("save speed test: %w", err)
	}
	return t, nil
}

// ListSpeedTests returns recent speed tests, newest first.
func (s *Store) ListSpeedTests(limit int) ([]model.SpeedTestResult, error) {
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	rows, err := s.db.Query(`SELECT id, ts, server, external, download_bps, upload_bps, latency_ms, jitter_ms, packet_loss_pct, status, error, bytes_down, bytes_up
		FROM speed_tests ORDER BY ts DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.SpeedTestResult{}
	for rows.Next() {
		var t model.SpeedTestResult
		var ext int
		var loss sql.NullFloat64
		if err := rows.Scan(&t.ID, &t.TS, &t.Server, &ext, &t.DownloadBps, &t.UploadBps, &t.LatencyMs, &t.JitterMs, &loss, &t.Status, &t.Error, &t.BytesDown, &t.BytesUp); err != nil {
			return nil, err
		}
		t.External = ext != 0
		t.PacketLossPct = nullFloat(loss)
		out = append(out, t)
	}
	return out, rows.Err()
}

// ---------- Map layouts ----------

// ListMapLayouts returns saved topology layouts.
func (s *Store) ListMapLayouts() ([]model.MapLayout, error) {
	rows, err := s.db.Query("SELECT id, name, data, updated_at FROM map_layouts ORDER BY name COLLATE NOCASE")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.MapLayout{}
	for rows.Next() {
		var l model.MapLayout
		var data string
		if err := rows.Scan(&l.ID, &l.Name, &data, &l.UpdatedAt); err != nil {
			return nil, err
		}
		l.Data = map[string]any{}
		_ = json.Unmarshal([]byte(data), &l.Data)
		out = append(out, l)
	}
	return out, rows.Err()
}

// SaveMapLayout inserts or updates a saved topology layout.
func (s *Store) SaveMapLayout(l model.MapLayout) (model.MapLayout, error) {
	if l.ID == "" {
		l.ID = NewID("map")
	}
	l.UpdatedAt = Now()
	if l.Data == nil {
		l.Data = map[string]any{}
	}
	_, err := s.db.Exec(`INSERT INTO map_layouts(id, name, data, updated_at) VALUES(?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET name=excluded.name, data=excluded.data, updated_at=excluded.updated_at`, l.ID, l.Name, jsonString(l.Data, "{}"), l.UpdatedAt)
	if err != nil {
		return l, err
	}
	return l, nil
}

// DeleteMapLayout removes a saved layout.
func (s *Store) DeleteMapLayout(id string) error {
	_, err := s.ExecRaw("DELETE FROM map_layouts WHERE id = ?", id)
	return err
}

// ---------- Data management ----------

// MarshalJSONValue is a helper for generic values.
func MarshalJSONValue(v any) string { return jsonString(v, "null") }

// PruneDiagnosticData removes diagnostic and speed test records older than cutoffs.
func (s *Store) PruneDiagnosticData(diagBefore, speedBefore string) error {
	if _, err := s.ExecRaw("DELETE FROM diagnostic_results WHERE ts < ?", diagBefore); err != nil {
		return err
	}
	_, err := s.ExecRaw("DELETE FROM speed_tests WHERE ts < ?", speedBefore)
	return err
}

// ClearHistoricalData removes measurement history while keeping devices,
// profiles, settings, alerts, findings, and logs.
func (s *Store) ClearHistoricalData() error {
	tables := []string{"traffic_samples", "traffic_rollups", "connections", "device_history", "wifi_observations",
		"bluetooth_history", "bluetooth_devices", "health_checks", "diagnostic_results", "speed_tests"}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, t := range tables {
		if _, err := s.db.Exec("DELETE FROM " + t); err != nil {
			return err
		}
	}
	return nil
}

// ResetAll removes all application data except the schema version.
func (s *Store) ResetAll() error {
	tables := []string{"settings", "network_profiles", "devices", "device_history", "traffic_samples", "traffic_rollups",
		"connections", "wifi_observations", "bluetooth_devices", "bluetooth_history", "router_integrations",
		"security_findings", "alerts", "activity_logs", "diagnostic_results", "speed_tests", "map_layouts", "health_checks"}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, t := range tables {
		if _, err := s.db.Exec("DELETE FROM " + t); err != nil {
			return err
		}
	}
	return nil
}

// TableCounts returns row counts for the main tables.
func (s *Store) TableCounts() map[string]int {
	out := map[string]int{}
	tables := []string{"network_profiles", "devices", "traffic_samples", "traffic_rollups", "connections", "wifi_observations",
		"bluetooth_devices", "router_integrations", "security_findings", "alerts", "activity_logs", "diagnostic_results", "speed_tests"}
	for _, t := range tables {
		var n int
		if err := s.db.QueryRow("SELECT COUNT(*) FROM " + t).Scan(&n); err == nil {
			out[t] = n
		}
	}
	return out
}

// DBSizeBytes returns the on-disk size of the database including the WAL file.
func (s *Store) DBSizeBytes() int64 {
	var total int64
	for _, p := range []string{s.path, s.path + "-wal", s.path + "-shm"} {
		if fi, err := os.Stat(p); err == nil {
			total += fi.Size()
		}
	}
	return total
}

// ExportDataset returns a JSON-serializable snapshot of the main tables.
func (s *Store) ExportDataset() (map[string]any, error) {
	out := map[string]any{"exportedAt": Now(), "schemaVersion": s.SchemaVersion()}
	st, err := s.GetSettings()
	if err == nil {
		out["settings"] = st
	}
	tables := []string{"network_profiles", "devices", "security_findings", "alerts", "activity_logs", "diagnostic_results",
		"speed_tests", "router_integrations", "map_layouts", "bluetooth_devices"}
	for _, t := range tables {
		rows, err := s.ExportTable(t)
		if err != nil {
			return nil, err
		}
		out[t] = rows
	}
	return out, nil
}

// ExportTable returns all rows of a known table as maps.
func (s *Store) ExportTable(table string) ([]map[string]any, error) {
	allowed := map[string]bool{
		"network_profiles": true, "devices": true, "security_findings": true, "alerts": true, "activity_logs": true,
		"diagnostic_results": true, "speed_tests": true, "router_integrations": true, "map_layouts": true,
		"bluetooth_devices": true, "wifi_observations": true, "connections": true, "traffic_samples": true,
		"traffic_rollups": true, "health_checks": true, "device_history": true, "bluetooth_history": true,
	}
	if !allowed[table] {
		return nil, fmt.Errorf("unknown table %q", table)
	}
	rows, err := s.db.Query("SELECT * FROM " + table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := []map[string]any{}
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, err
		}
		row := make(map[string]any, len(cols))
		for i, c := range cols {
			switch v := vals[i].(type) {
			case []byte:
				row[c] = string(v)
			default:
				row[c] = v
			}
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

// CleanTableName is a helper used by tests and diagnostics.
func CleanTableName(s string) string { return strings.TrimSpace(strings.ToLower(s)) }
