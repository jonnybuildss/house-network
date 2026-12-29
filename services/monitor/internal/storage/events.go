package storage

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

// ---------- Security findings ----------

const findingCols = `f.id, f.rule_id, f.title, f.description, f.severity, f.confidence, f.category, f.device_id, COALESCE(d.display_name, ''), COALESCE(d.hostname, ''), f.network_id, f.evidence, f.detection_method, f.recommendation, f.status, f.confirmed, f.detected_at, f.updated_at`

func scanFinding(sc interface{ Scan(...any) error }) (model.SecurityFinding, error) {
	var f model.SecurityFinding
	var evidence string
	var confirmed int
	var displayName, hostname string
	err := sc.Scan(&f.ID, &f.RuleID, &f.Title, &f.Description, &f.Severity, &f.Confidence, &f.Category, &f.DeviceID,
		&displayName, &hostname, &f.NetworkID, &evidence, &f.DetectionMethod, &f.Recommendation, &f.Status, &confirmed,
		&f.DetectedAt, &f.UpdatedAt)
	if err != nil {
		return f, err
	}
	f.Evidence = map[string]any{}
	_ = json.Unmarshal([]byte(evidence), &f.Evidence)
	f.Confirmed = confirmed != 0
	if displayName != "" {
		f.DeviceName = displayName
	} else if hostname != "" {
		f.DeviceName = hostname
	}
	return f, nil
}

// UpsertFinding inserts or refreshes an open security finding. A finding that
// the user already resolved or dismissed stays in that state to avoid nagging.
func (s *Store) UpsertFinding(f model.SecurityFinding) (model.SecurityFinding, bool, error) {
	now := Now()
	if f.ID == "" {
		f.ID = NewID("find")
	}
	if f.DetectedAt == "" {
		f.DetectedAt = now
	}
	f.UpdatedAt = now
	if f.Evidence == nil {
		f.Evidence = map[string]any{}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var existingID, existingStatus string
	err := s.db.QueryRow("SELECT id, status FROM security_findings WHERE rule_id = ? AND device_id = ? AND network_id = ?",
		f.RuleID, f.DeviceID, f.NetworkID).Scan(&existingID, &existingStatus)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return f, false, err
	}
	if errors.Is(err, sql.ErrNoRows) {
		_, err = s.db.Exec(`INSERT INTO security_findings(id, rule_id, title, description, severity, confidence, category, device_id, network_id, evidence, detection_method, recommendation, status, confirmed, detected_at, updated_at)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			f.ID, f.RuleID, f.Title, f.Description, f.Severity, f.Confidence, f.Category, f.DeviceID, f.NetworkID,
			jsonString(f.Evidence, "{}"), f.DetectionMethod, f.Recommendation, f.Status, b2i(f.Confirmed), f.DetectedAt, f.UpdatedAt)
		if err != nil {
			return f, false, fmt.Errorf("insert finding: %w", err)
		}
		return f, true, nil
	}
	f.ID = existingID
	_, err = s.db.Exec(`UPDATE security_findings SET title=?, description=?, severity=?, confidence=?, category=?, evidence=?,
		detection_method=?, recommendation=?, confirmed=?, updated_at=? WHERE id=?`,
		f.Title, f.Description, f.Severity, f.Confidence, f.Category, jsonString(f.Evidence, "{}"), f.DetectionMethod,
		f.Recommendation, b2i(f.Confirmed), f.UpdatedAt, existingID)
	if err != nil {
		return f, false, fmt.Errorf("update finding: %w", err)
	}
	f.Status = existingStatus
	return f, false, nil
}

// FindingFilter selects findings for listing.
type FindingFilter struct {
	Status   string
	Severity string
	Search   string
	Limit    int
}

// ListFindings returns findings with optional filters.
func (s *Store) ListFindings(flt FindingFilter) ([]model.SecurityFinding, error) {
	if flt.Limit <= 0 || flt.Limit > 1000 {
		flt.Limit = 300
	}
	query := `SELECT ` + findingCols + ` FROM security_findings f LEFT JOIN devices d ON d.id = f.device_id WHERE 1=1`
	args := []any{}
	if flt.Status != "" && flt.Status != "all" {
		query += " AND f.status = ?"
		args = append(args, flt.Status)
	}
	if flt.Severity != "" && flt.Severity != "all" {
		query += " AND f.severity = ?"
		args = append(args, flt.Severity)
	}
	if flt.Search != "" {
		query += ` AND (f.title LIKE ? ESCAPE '\' OR f.description LIKE ? ESCAPE '\' OR f.rule_id LIKE ? ESCAPE '\')`
		like := likePattern(flt.Search)
		args = append(args, like, like, like)
	}
	query += " ORDER BY CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, f.updated_at DESC LIMIT ?"
	args = append(args, flt.Limit)
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list findings: %w", err)
	}
	defer rows.Close()
	out := []model.SecurityFinding{}
	for rows.Next() {
		f, err := scanFinding(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// UpdateFindingStatus changes the status of a finding.
func (s *Store) UpdateFindingStatus(id, status string) (model.SecurityFinding, error) {
	switch status {
	case "open", "resolved", "dismissed":
	default:
		return model.SecurityFinding{}, fmt.Errorf("invalid finding status %q", status)
	}
	res, err := s.db.Exec("UPDATE security_findings SET status = ?, updated_at = ? WHERE id = ?", status, Now(), id)
	if err != nil {
		return model.SecurityFinding{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return model.SecurityFinding{}, ErrNotFound
	}
	rows, err := s.db.Query(`SELECT `+findingCols+` FROM security_findings f LEFT JOIN devices d ON d.id = f.device_id WHERE f.id = ?`, id)
	if err != nil {
		return model.SecurityFinding{}, err
	}
	defer rows.Close()
	if !rows.Next() {
		return model.SecurityFinding{}, ErrNotFound
	}
	return scanFinding(rows)
}

// ResolveFindingByRule auto-resolves an open finding when its condition clears.
func (s *Store) ResolveFindingByRule(ruleID, deviceID, networkID string) (bool, error) {
	now := Now()
	res, err := s.db.Exec("UPDATE security_findings SET status = 'resolved', updated_at = ? WHERE rule_id = ? AND device_id = ? AND network_id = ? AND status = 'open'", now, ruleID, deviceID, networkID)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// FindingCounts returns open counts by severity.
func (s *Store) FindingCounts() map[string]int {
	out := map[string]int{}
	rows, err := s.db.Query("SELECT severity, COUNT(*) FROM security_findings WHERE status = 'open' GROUP BY severity")
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var sev string
		var n int
		if err := rows.Scan(&sev, &n); err == nil {
			out[sev] = n
		}
	}
	return out
}

// ---------- Alerts ----------

const alertCols = `a.id, a.type, a.severity, a.title, a.message, a.device_id, COALESCE(d.display_name, d.hostname, ''), a.network_id, a.status, a.count, a.evidence, a.created_at, a.updated_at, a.acknowledged_at, a.resolved_at`

func scanAlert(sc interface{ Scan(...any) error }) (model.Alert, error) {
	var a model.Alert
	var evidence string
	err := sc.Scan(&a.ID, &a.Type, &a.Severity, &a.Title, &a.Message, &a.DeviceID, &a.DeviceName, &a.NetworkID, &a.Status,
		&a.Count, &evidence, &a.CreatedAt, &a.UpdatedAt, &a.AcknowledgedAt, &a.ResolvedAt)
	if err != nil {
		return a, err
	}
	a.Evidence = map[string]any{}
	_ = json.Unmarshal([]byte(evidence), &a.Evidence)
	return a, nil
}

// CreateOrBumpAlert stores a new alert or bumps a recent duplicate within the cooldown window.
func (s *Store) CreateOrBumpAlert(a model.Alert, cooldownSec int) (model.Alert, bool, error) {
	now := Now()
	if a.ID == "" {
		a.ID = NewID("alt")
	}
	if a.CreatedAt == "" {
		a.CreatedAt = now
	}
	a.UpdatedAt = now
	if a.Status == "" {
		a.Status = "active"
	}
	if a.Count == 0 {
		a.Count = 1
	}
	if a.Evidence == nil {
		a.Evidence = map[string]any{}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if a.DedupeKey != "" && cooldownSec > 0 {
		existing, err := scanAlert(s.db.QueryRow(`SELECT `+alertCols+` FROM alerts a LEFT JOIN devices d ON d.id = a.device_id
			WHERE a.dedupe_key = ? AND a.status IN ('active', 'acknowledged') ORDER BY a.updated_at DESC LIMIT 1`, a.DedupeKey))
		if err == nil {
			prev := ParseTime(existing.UpdatedAt)
			nowT := ParseTime(now)
			if !prev.IsZero() && nowT.Sub(prev).Seconds() < float64(cooldownSec) {
				existing.Count++
				existing.UpdatedAt = now
				existing.Message = a.Message
				existing.Evidence = a.Evidence
				existing.Severity = a.Severity
				if _, err := s.db.Exec("UPDATE alerts SET count=?, updated_at=?, message=?, evidence=?, severity=? WHERE id=?",
					existing.Count, now, existing.Message, jsonString(existing.Evidence, "{}"), existing.Severity, existing.ID); err != nil {
					return a, false, err
				}
				return existing, false, nil
			}
		}
	}
	_, err := s.db.Exec(`INSERT INTO alerts(id, type, severity, title, message, device_id, network_id, status, dedupe_key, evidence, count, created_at, updated_at)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		a.ID, a.Type, a.Severity, a.Title, a.Message, a.DeviceID, a.NetworkID, a.Status, a.DedupeKey,
		jsonString(a.Evidence, "{}"), a.Count, a.CreatedAt, a.UpdatedAt)
	if err != nil {
		return a, false, fmt.Errorf("insert alert: %w", err)
	}
	return a, true, nil
}

// AlertFilter selects alerts for listing.
type AlertFilter struct {
	Status   string
	Severity string
	Type     string
	Search   string
	Limit    int
}

// ListAlerts returns alerts matching the filter, newest first.
func (s *Store) ListAlerts(flt AlertFilter) ([]model.Alert, error) {
	if flt.Limit <= 0 || flt.Limit > 1000 {
		flt.Limit = 300
	}
	query := `SELECT ` + alertCols + ` FROM alerts a LEFT JOIN devices d ON d.id = a.device_id WHERE 1=1`
	args := []any{}
	if flt.Status != "" && flt.Status != "all" {
		query += " AND a.status = ?"
		args = append(args, flt.Status)
	}
	if flt.Severity != "" && flt.Severity != "all" {
		query += " AND a.severity = ?"
		args = append(args, flt.Severity)
	}
	if flt.Type != "" && flt.Type != "all" {
		query += " AND a.type = ?"
		args = append(args, flt.Type)
	}
	if flt.Search != "" {
		query += ` AND (a.title LIKE ? ESCAPE '\' OR a.message LIKE ? ESCAPE '\' OR a.type LIKE ? ESCAPE '\')`
		like := likePattern(flt.Search)
		args = append(args, like, like, like)
	}
	query += " ORDER BY a.updated_at DESC LIMIT ?"
	args = append(args, flt.Limit)
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list alerts: %w", err)
	}
	defer rows.Close()
	out := []model.Alert{}
	for rows.Next() {
		a, err := scanAlert(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// GetAlert returns one alert.
func (s *Store) GetAlert(id string) (model.Alert, error) {
	a, err := scanAlert(s.db.QueryRow(`SELECT `+alertCols+` FROM alerts a LEFT JOIN devices d ON d.id = a.device_id WHERE a.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return a, ErrNotFound
	}
	return a, err
}

// UpdateAlertStatus changes an alert's lifecycle status.
func (s *Store) UpdateAlertStatus(id, status string) (model.Alert, error) {
	now := Now()
	var query string
	switch status {
	case "acknowledged":
		query = "UPDATE alerts SET status = 'acknowledged', acknowledged_at = ?, updated_at = ? WHERE id = ? AND status IN ('active', 'acknowledged')"
	case "resolved":
		query = "UPDATE alerts SET status = 'resolved', resolved_at = ?, updated_at = ? WHERE id = ?"
	case "dismissed":
		query = "UPDATE alerts SET status = 'dismissed', resolved_at = ?, updated_at = ? WHERE id = ?"
	case "active":
		query = "UPDATE alerts SET status = 'active', acknowledged_at = '', resolved_at = '', updated_at = ? WHERE id = ?"
		if _, err := s.db.Exec(query, now, id); err != nil {
			return model.Alert{}, err
		}
		return s.GetAlert(id)
	default:
		return model.Alert{}, fmt.Errorf("invalid alert status %q", status)
	}
	res, err := s.db.Exec(query, now, now, id)
	if err != nil {
		return model.Alert{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return model.Alert{}, ErrNotFound
	}
	return s.GetAlert(id)
}

// AlertCounts returns counts of alerts by status.
func (s *Store) AlertCounts() map[string]int {
	out := map[string]int{}
	rows, err := s.db.Query("SELECT status, COUNT(*) FROM alerts GROUP BY status")
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var st string
		var n int
		if err := rows.Scan(&st, &n); err == nil {
			out[st] = n
		}
	}
	return out
}

// ResolveOpenAlertsByType resolves active alerts of a given type (for recovery events).
func (s *Store) ResolveOpenAlertsByType(alertType string) (int64, error) {
	now := Now()
	res, err := s.db.Exec("UPDATE alerts SET status = 'resolved', resolved_at = ?, updated_at = ? WHERE type = ? AND status IN ('active', 'acknowledged')", now, now, alertType)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// ---------- Activity logs ----------

// AddLog writes an activity log entry.
func (s *Store) AddLog(l model.ActivityLog) (model.ActivityLog, error) {
	if l.TS == "" {
		l.TS = Now()
	}
	if l.Severity == "" {
		l.Severity = "info"
	}
	res, err := s.db.Exec(`INSERT INTO activity_logs(ts, category, severity, source, device_id, network_id, message, details) VALUES(?,?,?,?,?,?,?,?)`,
		l.TS, l.Category, l.Severity, l.Source, l.DeviceID, l.NetworkID, l.Message, l.Details)
	if err != nil {
		return l, fmt.Errorf("write log: %w", err)
	}
	if id, err := res.LastInsertId(); err == nil {
		l.ID = id
	}
	return l, nil
}

// LogFilter selects activity logs.
type LogFilter struct {
	Category string
	Severity string
	Source   string
	Search   string
	From     string
	To       string
	DeviceID string
	Limit    int
	Offset   int
}

func likePattern(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `%`, `\%`)
	s = strings.ReplaceAll(s, `_`, `\_`)
	return "%" + s + "%"
}

// ListLogs returns activity logs matching the filter, newest first.
func (s *Store) ListLogs(flt LogFilter) ([]model.ActivityLog, error) {
	if flt.Limit <= 0 || flt.Limit > 5000 {
		flt.Limit = 400
	}
	query := `SELECT id, ts, category, severity, source, device_id, network_id, message, details FROM activity_logs WHERE 1=1`
	args := []any{}
	if flt.Category != "" && flt.Category != "all" {
		query += " AND category = ?"
		args = append(args, flt.Category)
	}
	if flt.Severity != "" && flt.Severity != "all" {
		query += " AND severity = ?"
		args = append(args, flt.Severity)
	}
	if flt.Source != "" && flt.Source != "all" {
		query += " AND source = ?"
		args = append(args, flt.Source)
	}
	if flt.DeviceID != "" {
		query += " AND device_id = ?"
		args = append(args, flt.DeviceID)
	}
	if flt.From != "" {
		query += " AND ts >= ?"
		args = append(args, flt.From)
	}
	if flt.To != "" {
		query += " AND ts <= ?"
		args = append(args, flt.To)
	}
	if flt.Search != "" {
		query += ` AND (message LIKE ? ESCAPE '\' OR details LIKE ? ESCAPE '\' OR source LIKE ? ESCAPE '\' OR category LIKE ? ESCAPE '\')`
		like := likePattern(flt.Search)
		args = append(args, like, like, like, like)
	}
	query += " ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?"
	args = append(args, flt.Limit, flt.Offset)
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list logs: %w", err)
	}
	defer rows.Close()
	out := []model.ActivityLog{}
	for rows.Next() {
		var l model.ActivityLog
		var details sql.NullString
		if err := rows.Scan(&l.ID, &l.TS, &l.Category, &l.Severity, &l.Source, &l.DeviceID, &l.NetworkID, &l.Message, &details); err != nil {
			return nil, err
		}
		l.Details = nullString(details)
		out = append(out, l)
	}
	return out, rows.Err()
}

// ClearLogs removes all activity logs.
func (s *Store) ClearLogs() error {
	_, err := s.ExecRaw("DELETE FROM activity_logs")
	return err
}

// PruneLogs removes logs older than a cutoff.
func (s *Store) PruneLogs(before string) error {
	_, err := s.ExecRaw("DELETE FROM activity_logs WHERE ts < ?", before)
	return err
}
