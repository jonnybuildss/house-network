package monitor

import (
	"context"
	"fmt"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

// maintain aggregates traffic into rollups, applies retention, and checks the
// daily data usage rule. It is safe to call concurrently.
func (s *Service) maintain(ctx context.Context) {
	if !s.tryStart(&s.maintRunning) {
		return
	}
	defer s.clearRunning(&s.maintRunning)
	s.runMaintenance(time.Now().UTC())
	_ = ctx
}

// runMaintenance performs rollups, pruning, and daily usage checks once.
func (s *Service) runMaintenance(now time.Time) {
	st := s.Settings()
	now = now.UTC()
	ret := st.Retention
	rawStart := now.Add(-time.Duration(ret.RawHours) * time.Hour)
	minuteStart := now.Add(-time.Duration(ret.MinuteDays) * 24 * time.Hour)
	hourStart := now.Add(-time.Duration(ret.HourDays) * 24 * time.Hour)

	if err := s.store.RollupTraffic(now, rawStart, minuteStart, hourStart); err != nil {
		s.AddLog("database", "error", "storage", "Traffic aggregation failed", err.Error(), "", "")
	}

	cut := func(d time.Duration) string { return storage.FormatTime(now.Add(-d)) }
	_ = s.store.PruneTraffic(
		cut(time.Duration(ret.RawHours)*time.Hour),
		cut(time.Duration(ret.MinuteDays)*24*time.Hour),
		cut(time.Duration(ret.HourDays)*24*time.Hour),
		cut(time.Duration(ret.DayDays)*24*time.Hour),
	)
	_ = s.store.PruneLogs(cut(time.Duration(st.LogRetentionDays) * 24 * time.Hour))
	_ = s.store.PruneWifi(cut(time.Duration(ret.WifiHours) * time.Hour))
	_ = s.store.PruneBluetooth(cut(time.Duration(ret.BluetoothDays) * 24 * time.Hour))
	_ = s.store.PruneDiagnosticData(cut(time.Duration(ret.DiagDays)*24*time.Hour), cut(time.Duration(ret.DiagDays)*24*time.Hour))
	_ = s.store.PruneHealthChecks(cut(time.Duration(ret.RawHours) * time.Hour))
	_ = s.store.PruneDeviceHistory(cut(time.Duration(ret.RawHours) * time.Hour))
	_ = s.store.PruneConnections(cut(24 * time.Hour))

	s.checkDataUsageRule(st, now)
}

// PruneNow applies retention immediately (used by Settings > Storage).
func (s *Service) PruneNow() {
	s.runMaintenance(time.Now().UTC())
	s.AddLog("storage", "info", "storage", "Retention policy applied", "Historical data older than the configured retention windows was removed.", "", "")
}

func (s *Service) checkDataUsageRule(st model.Settings, now time.Time) {
	rule, ok := st.AlertRules[model.AlertDataUsageHigh]
	if !ok || !rule.Enabled || rule.Threshold <= 0 {
		return
	}
	dayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	rx, tx, err := s.store.TrafficSince(storage.FormatTime(dayStart))
	if err != nil {
		return
	}
	gb := float64(rx+tx) / 1e9
	if gb >= rule.Threshold {
		s.raiseAlert(model.AlertDataUsageHigh, "Daily data usage threshold exceeded", fmt.Sprintf("Measured usage today is %.1f GB, above the %.0f GB threshold.", gb, rule.Threshold), "", "", "data_usage:"+dayStart.Format("2006-01-02"), map[string]any{"gb": round1(gb), "thresholdGb": rule.Threshold})
	}
}
