package wifi

import (
	"testing"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

func TestFrequencyChannelMappings(t *testing.T) {
	if got := FrequencyToChannel(2412); got != 1 {
		t.Errorf("2412 MHz = channel %d, want 1", got)
	}
	if got := FrequencyToChannel(2437); got != 6 {
		t.Errorf("2437 MHz = channel %d, want 6", got)
	}
	if got := FrequencyToChannel(5180); got != 36 {
		t.Errorf("5180 MHz = channel %d, want 36", got)
	}
	if got := FrequencyToChannel(2484); got != 14 {
		t.Errorf("2484 MHz = channel %d, want 14", got)
	}
	if got := FrequencyToChannel(100); got != 0 {
		t.Errorf("100 MHz should map to 0, got %d", got)
	}

	if got := ChannelToFrequency(6, "2.4 GHz"); got != 2437 {
		t.Errorf("channel 6 (2.4 GHz) = %d MHz, want 2437", got)
	}
	if got := ChannelToFrequency(36, "5 GHz"); got != 5180 {
		t.Errorf("channel 36 (5 GHz) = %d MHz, want 5180", got)
	}
	if got := ChannelToFrequency(1, "6 GHz"); got != 5955 {
		t.Errorf("channel 1 (6 GHz) = %d MHz, want 5955", got)
	}
	if got := ChannelToFrequency(14, "2.4 GHz"); got != 2484 {
		t.Errorf("channel 14 (2.4 GHz) = %d MHz, want 2484", got)
	}
	if got := ChannelToFrequency(0, "5 GHz"); got != 0 {
		t.Errorf("channel 0 should map to 0, got %d", got)
	}
}

func TestBandForFrequency(t *testing.T) {
	cases := map[int]string{
		2437: "2.4 GHz",
		5180: "5 GHz",
		6135: "6 GHz",
		900:  "unknown",
	}
	for freq, want := range cases {
		if got := BandForFrequency(freq); got != want {
			t.Errorf("BandForFrequency(%d) = %q, want %q", freq, got, want)
		}
	}
}

func TestParseChannelString(t *testing.T) {
	ch, width, freq, band := ParseChannelString("44 (5GHz, 40MHz)")
	if ch != 44 || width != 40 || freq != 5220 || band != "5 GHz" {
		t.Errorf("unexpected parse: ch=%d width=%d freq=%d band=%q", ch, width, freq, band)
	}
	ch, width, freq, band = ParseChannelString("6 (2.4GHz, 20MHz)")
	if ch != 6 || width != 20 || freq != 2437 || band != "2.4 GHz" {
		t.Errorf("unexpected parse: ch=%d width=%d freq=%d band=%q", ch, width, freq, band)
	}
	ch, width, freq, band = ParseChannelString("36")
	if ch != 36 || width != 20 || freq != 5180 || band != "5 GHz" {
		t.Errorf("unexpected parse: ch=%d width=%d freq=%d band=%q", ch, width, freq, band)
	}
	if ch, width, freq, band = ParseChannelString(""); ch != 0 || width != 0 || freq != 0 || band != "" {
		t.Errorf("empty input should return zeros, got %d %d %d %q", ch, width, freq, band)
	}
}

func TestNormalizeSecurity(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"", "Unknown"},
		{"WPA2/WPA3 Personal", "WPA2/WPA3"},
		{"wpa3 personal", "WPA3-Personal"},
		{"WPA3 Enterprise", "WPA3-Enterprise"},
		{"wpa2 enterprise", "WPA2-Enterprise"},
		{"wpa2 psk", "WPA2-Personal"},
		{"wpa psk", "WPA-Personal"},
		{"wep", "WEP"},
		{"open", "Open"},
		{"none", "Open"},
		{"ess", "Open"},
	}
	for _, tc := range cases {
		if got := NormalizeSecurity(tc.in); got != tc.want {
			t.Errorf("NormalizeSecurity(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestIsWeakSecurity(t *testing.T) {
	if !IsWeakSecurity("Open") || !IsWeakSecurity("WEP") || !IsWeakSecurity("wep-104") {
		t.Error("open and WEP networks must be classified as weak")
	}
	if IsWeakSecurity("WPA2-Personal") || IsWeakSecurity("WPA3-Personal") || IsWeakSecurity("WPA2/WPA3") {
		t.Error("WPA2/WPA3 networks must not be classified as weak")
	}
}

func TestAnalyzeChannels(t *testing.T) {
	empty := AnalyzeChannels(nil, "2.4 GHz")
	if len(empty.Channels) == 0 {
		t.Fatal("expected channel list for 2.4 GHz")
	}
	if empty.Method == "" {
		t.Error("analysis must explain its estimation method")
	}
	for _, ch := range empty.Channels {
		if ch.Networks != 0 || ch.EstimatedUtilizationPct != 0 {
			t.Errorf("empty scan must report zero networks and utilization on channel %d", ch.Channel)
		}
	}

	if got := AnalyzeChannels(nil, "900 MHz"); len(got.Channels) != 0 {
		t.Errorf("unknown band should have no channels, got %d", len(got.Channels))
	}

	sig := -50.0
	nets := []model.WifiNetwork{
		{SSID: "Home", Band: "2.4 GHz", Channel: 6, WidthMhz: 20, SignalDbm: &sig},
		{SSID: "Neighbor", Band: "2.4 GHz", Channel: 6, WidthMhz: 20, SignalDbm: ptr(-75)},
	}
	analysis := AnalyzeChannels(nets, "2.4 GHz")
	var ch6 *model.ChannelStat
	for i := range analysis.Channels {
		if analysis.Channels[i].Channel == 6 {
			ch6 = &analysis.Channels[i]
		}
	}
	if ch6 == nil {
		t.Fatal("channel 6 missing from analysis")
	}
	if ch6.Networks != 2 {
		t.Errorf("channel 6 networks = %d, want 2", ch6.Networks)
	}
	if ch6.StrongestDbm == nil || *ch6.StrongestDbm != -50 {
		t.Errorf("channel 6 strongest signal = %v, want -50", ch6.StrongestDbm)
	}
	if ch6.EstimatedUtilizationPct <= 0 || ch6.EstimatedUtilizationPct > 100 {
		t.Errorf("channel 6 estimated utilization out of range: %v", ch6.EstimatedUtilizationPct)
	}
}

func ptr(v float64) *float64 { return &v }
