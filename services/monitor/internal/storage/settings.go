package storage

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

const settingsKey = "app.settings"

// GetSettings returns the persisted settings, or defaults on a fresh install.
func (s *Store) GetSettings() (model.Settings, error) {
	var raw string
	err := s.db.QueryRow("SELECT value FROM settings WHERE key = ?", settingsKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		st := model.DefaultSettings()
		st.Normalize()
		return st, nil
	}
	if err != nil {
		return model.DefaultSettings(), fmt.Errorf("read settings: %w", err)
	}
	st := model.DefaultSettings()
	if err := json.Unmarshal([]byte(raw), &st); err != nil {
		return model.DefaultSettings(), fmt.Errorf("decode settings: %w", err)
	}
	st.Normalize()
	return st, nil
}

// SaveSettings validates and persists settings.
func (s *Store) SaveSettings(st model.Settings) (model.Settings, error) {
	st.Normalize()
	raw, err := json.Marshal(st)
	if err != nil {
		return st, fmt.Errorf("encode settings: %w", err)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err = s.db.Exec(`INSERT INTO settings(key, value, updated_at) VALUES(?,?,?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		settingsKey, string(raw), Now())
	if err != nil {
		return st, fmt.Errorf("save settings: %w", err)
	}
	return st, nil
}

// GetKV reads an arbitrary key/value pair.
func (s *Store) GetKV(key string) (string, bool, error) {
	var raw string
	err := s.db.QueryRow("SELECT value FROM settings WHERE key = ?", key).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return raw, true, nil
}

// SetKV writes an arbitrary key/value pair.
func (s *Store) SetKV(key, value string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`INSERT INTO settings(key, value, updated_at) VALUES(?,?,?)
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, key, value, Now())
	return err
}
