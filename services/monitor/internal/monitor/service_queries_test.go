package monitor

import (
	"testing"
	"time"
)

func TestParseTimeRangeKeys(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	cases := []struct {
		key  string
		span time.Duration
	}{
		{"", 15 * time.Minute},
		{"15m", 15 * time.Minute},
		{"1m", time.Minute},
		{"5m", 5 * time.Minute},
		{"1h", time.Hour},
		{"24h", 24 * time.Hour},
		{"7d", 7 * 24 * time.Hour},
		{"30d", 30 * 24 * time.Hour},
	}
	for _, tc := range cases {
		tr, err := ParseTimeRange(tc.key, "", "", now)
		if err != nil {
			t.Errorf("ParseTimeRange(%q) unexpected error: %v", tc.key, err)
			continue
		}
		if got := tr.To.Sub(tr.From); got != tc.span {
			t.Errorf("ParseTimeRange(%q) span = %v, want %v", tc.key, got, tc.span)
		}
		if !tr.To.Equal(now) {
			t.Errorf("ParseTimeRange(%q) To = %v, want %v", tc.key, tr.To, now)
		}
		if tr.Resolution == "" {
			t.Errorf("ParseTimeRange(%q) returned an empty resolution", tc.key)
		}
	}
}

func TestParseTimeRangeCustom(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	from := "2026-05-31T00:00:00Z"
	to := "2026-06-01T00:00:00Z"
	tr, err := ParseTimeRange("custom", from, to, now)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if tr.From.Format(time.RFC3339) != from || tr.To.Format(time.RFC3339) != to {
		t.Errorf("unexpected bounds: %v – %v", tr.From, tr.To)
	}

	if _, err := ParseTimeRange("custom", "", to, now); err == nil {
		t.Error("missing from must fail")
	}
	if _, err := ParseTimeRange("custom", from, "", now); err == nil {
		t.Error("missing to must fail")
	}
	if _, err := ParseTimeRange("custom", to, from, now); err == nil {
		t.Error("to before from must fail")
	}
	if _, err := ParseTimeRange("custom", "2024-01-01T00:00:00Z", to, now); err == nil {
		t.Error("ranges longer than 370 days must fail")
	}
}

func TestParseTimeRangeRejectsUnknownKey(t *testing.T) {
	if _, err := ParseTimeRange("forever", "", "", time.Now()); err == nil {
		t.Error("unknown range key must fail")
	}
}
