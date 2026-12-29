// Package wifi scans nearby wireless networks with operating-system tools and
// provides estimated channel congestion analysis.
package wifi

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"sync"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
)

// Scanner caches the most recent scan result.
type Scanner struct {
	mu   sync.Mutex
	last model.WifiScanResult
}

// NewScanner creates a Wi-Fi scanner.
func NewScanner() *Scanner { return &Scanner{} }

// Scan runs a platform scan and stores the result.
func (s *Scanner) Scan(ctx context.Context) model.WifiScanResult {
	res := scanPlatform(ctx)
	res = enrich(res)
	s.mu.Lock()
	s.last = res
	s.mu.Unlock()
	return res
}

// Last returns the cached result.
func (s *Scanner) Last() model.WifiScanResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.last
}

// enrich fills derived fields: channel, frequency, band, quality, manufacturer.
func enrich(res model.WifiScanResult) model.WifiScanResult {
	if res.ScannedAt == "" {
		res.ScannedAt = nowTS()
	}
	if res.Source == "" {
		res.Source = "os"
	}
	if res.Networks == nil {
		res.Networks = []model.WifiNetwork{}
	}
	for i := range res.Networks {
		n := &res.Networks[i]
		if n.FrequencyMhz == 0 && n.Channel > 0 {
			n.FrequencyMhz = ChannelToFrequency(n.Channel, n.Band)
		}
		if n.Channel == 0 && n.FrequencyMhz > 0 {
			n.Channel = FrequencyToChannel(n.FrequencyMhz)
		}
		if n.Band == "" {
			n.Band = BandForFrequency(n.FrequencyMhz)
		}
		if n.WidthMhz == 0 {
			n.WidthMhz = 20
		}
		if n.Quality == "" {
			if n.SignalDbm != nil {
				n.Quality = QualityFromDbm(*n.SignalDbm)
			} else {
				n.Quality = "unknown"
			}
		}
		if n.Security == "" {
			n.Security = "Unknown"
		}
		if n.BSSID != "" {
			if norm := oui.NormalizeMAC(n.BSSID); norm != "" {
				n.BSSID = norm
				if n.Manufacturer == "" {
					n.Manufacturer = oui.Lookup(norm)
				}
			}
		}
		if n.SSID == "" || n.SSID == "<redacted>" {
			n.SSID = ""
			n.Hidden = true
		}
	}
	sort.SliceStable(res.Networks, func(i, j int) bool {
		if res.Networks[i].Connected != res.Networks[j].Connected {
			return res.Networks[i].Connected
		}
		si, sj := -999.0, -999.0
		if res.Networks[i].SignalDbm != nil {
			si = *res.Networks[i].SignalDbm
		}
		if res.Networks[j].SignalDbm != nil {
			sj = *res.Networks[j].SignalDbm
		}
		return si > sj
	})
	return res
}

func nowTS() string { return timeNowUTC() }

// FrequencyToChannel maps a center frequency to its Wi-Fi channel number.
func FrequencyToChannel(freq int) int {
	switch {
	case freq == 2484:
		return 14
	case freq >= 2412 && freq < 2484:
		return (freq - 2407) / 5
	case freq >= 5000 && freq < 5925:
		return (freq - 5000) / 5
	case freq >= 5950 && freq <= 7125:
		return (freq - 5950) / 5
	}
	return 0
}

// ChannelToFrequency maps a channel number to a center frequency using its band.
func ChannelToFrequency(channel int, band string) int {
	switch band {
	case "2.4 GHz":
		if channel == 14 {
			return 2484
		}
		return 2407 + channel*5
	case "6 GHz":
		return 5950 + channel*5
	case "5 GHz":
		if channel <= 0 {
			return 0
		}
		return 5000 + channel*5
	}
	switch {
	case channel >= 1 && channel <= 14 && channel != 0:
		return 2407 + channel*5
	case channel >= 32:
		return 5000 + channel*5
	}
	return 0
}

// BandForFrequency returns the human-readable band name.
func BandForFrequency(freq int) string {
	switch {
	case freq >= 2400 && freq < 2500:
		return "2.4 GHz"
	case freq >= 4900 && freq < 5925:
		return "5 GHz"
	case freq >= 5925 && freq <= 7125:
		return "6 GHz"
	}
	return "unknown"
}

// QualityFromDbm classifies received signal strength.
func QualityFromDbm(dbm float64) string {
	switch {
	case dbm >= -50:
		return "excellent"
	case dbm >= -60:
		return "good"
	case dbm >= -70:
		return "fair"
	case dbm >= -80:
		return "weak"
	default:
		return "very weak"
	}
}

// QualityFromPercent maps a 0-100 quality percentage to a label.
func QualityFromPercent(pct float64) string {
	switch {
	case pct >= 80:
		return "excellent"
	case pct >= 60:
		return "good"
	case pct >= 40:
		return "fair"
	case pct >= 20:
		return "weak"
	default:
		return "very weak"
	}
}

// ParseChannelString parses values like "44 (5GHz, 40MHz)" or "149 (5GHz, 80MHz)".
func ParseChannelString(s string) (channel, widthMhz, freqMhz int, band string) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, 0, 0, ""
	}
	widthMhz = 20
	band = ""
	reChannel := func() int {
		end := strings.IndexAny(s, " (")
		if end < 0 {
			end = len(s)
		}
		v, _ := strconv.Atoi(strings.TrimSpace(s[:end]))
		return v
	}
	channel = reChannel()
	lower := strings.ToLower(s)
	switch {
	case strings.Contains(lower, "6ghz") || strings.Contains(lower, "6 ghz"):
		band = "6 GHz"
	case strings.Contains(lower, "5ghz") || strings.Contains(lower, "5 ghz"):
		band = "5 GHz"
	case strings.Contains(lower, "2ghz") || strings.Contains(lower, "2.4ghz") || strings.Contains(lower, "2.4 ghz"):
		band = "2.4 GHz"
	}
	for _, w := range []int{320, 160, 80, 40, 20} {
		if strings.Contains(lower, fmt.Sprintf("%dmhz", w)) || strings.Contains(lower, fmt.Sprintf("%d mhz", w)) {
			widthMhz = w
			break
		}
	}
	if band == "" && channel > 0 {
		if channel <= 14 {
			band = "2.4 GHz"
		} else if channel < 200 {
			band = "5 GHz"
		} else {
			band = "6 GHz"
		}
	}
	if band != "" {
		freqMhz = ChannelToFrequency(channel, band)
	}
	return channel, widthMhz, freqMhz, band
}

// NormalizeSecurity converts OS-specific security identifiers to readable text.
func NormalizeSecurity(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "Unknown"
	}
	lower := strings.ToLower(s)
	switch {
	case strings.Contains(lower, "wpa3") && strings.Contains(lower, "wpa2"):
		return "WPA2/WPA3"
	case strings.Contains(lower, "wpa3") && strings.Contains(lower, "enterprise"):
		return "WPA3-Enterprise"
	case strings.Contains(lower, "wpa3"):
		return "WPA3-Personal"
	case strings.Contains(lower, "wpa2") && strings.Contains(lower, "enterprise"):
		return "WPA2-Enterprise"
	case strings.Contains(lower, "wpa2"):
		return "WPA2-Personal"
	case strings.Contains(lower, "wpa") && strings.Contains(lower, "enterprise"):
		return "WPA-Enterprise"
	case strings.Contains(lower, "wpa"):
		return "WPA-Personal"
	case strings.Contains(lower, "wep"):
		return "WEP"
	case strings.Contains(lower, "open") || strings.Contains(lower, "none") || lower == "ess":
		return "Open"
	}
	return s
}

// IsWeakSecurity reports whether a security mode provides no or broken encryption.
func IsWeakSecurity(security string) bool {
	l := strings.ToLower(security)
	return l == "open" || l == "wep" || strings.Contains(l, "wep") || strings.HasPrefix(l, "open")
}

// AnalyzeChannels estimates channel utilization from beacon signal strength and
// channel width. It is an estimate, not a measured airtime utilization.
func AnalyzeChannels(networks []model.WifiNetwork, band string) model.WifiAnalysis {
	analysis := model.WifiAnalysis{
		Band:            band,
		Channels:        []model.ChannelStat{},
		Recommendations: []model.Recommendation{},
		Method:          "Estimated utilization from nearby beacon signal strength and channel width. It is not a direct airtime measurement.",
	}
	channels := channelsForBand(band)
	if len(channels) == 0 {
		return analysis
	}
	type contrib struct {
		w float64
	}
	covered := map[int][]contrib{}
	for _, n := range networks {
		if n.Band != band {
			continue
		}
		w := 0.2
		if n.SignalDbm != nil {
			w = math.Max(0.05, math.Min(1, (*n.SignalDbm+92)/52))
		}
		for _, ch := range channelsCovered(n.Channel, n.WidthMhz, band, channels) {
			covered[ch] = append(covered[ch], contrib{w: w})
		}
	}
	for _, ch := range channels {
		stat := model.ChannelStat{Band: band, Channel: ch, FrequencyMhz: ChannelToFrequency(ch, band)}
		count := 0
		strongest := 0.0
		hasSignal := false
		notCongested := 1.0
		connected := false
		for _, n := range networks {
			if n.Band != band || n.Channel == 0 {
				continue
			}
			if containsInt(channelsCovered(n.Channel, n.WidthMhz, band, channels), ch) {
				count++
				if n.SignalDbm != nil && (!hasSignal || *n.SignalDbm > strongest) {
					strongest = *n.SignalDbm
					hasSignal = true
				}
				if n.Connected && sameChannel(n.Channel, ch, n.WidthMhz, band) {
					connected = true
				}
			}
		}
		for _, c := range covered[ch] {
			notCongested *= (1 - 0.30*c.w)
		}
		stat.Networks = count
		stat.Connected = connected
		stat.EstimatedUtilizationPct = math.Round(math.Min(100, (1-notCongested)*100)*10) / 10
		if hasSignal {
			v := strongest
			stat.StrongestDbm = &v
		}
		analysis.Channels = append(analysis.Channels, stat)
	}
	analysis.Recommendations = recommendations(networks, analysis.Channels, band)
	return analysis
}

func channelsCovered(primary, widthMhz int, band string, valid []int) []int {
	if primary <= 0 {
		return nil
	}
	validSet := map[int]bool{}
	for _, c := range valid {
		validSet[c] = true
	}
	out := []int{}
	if widthMhz <= 0 {
		widthMhz = 20
	}
	if band == "2.4 GHz" {
		if widthMhz >= 40 {
			for ch := primary; ch <= primary+4; ch++ {
				if validSet[ch] {
					out = append(out, ch)
				}
			}
			// 40 MHz on 2.4 GHz still overlaps adjacent channels.
			for ch := primary - 4; ch < primary; ch++ {
				if validSet[ch] {
					out = append(out, ch)
				}
			}
			return out
		}
		for ch := primary - 4; ch <= primary+4; ch++ {
			if validSet[ch] {
				out = append(out, ch)
			}
		}
		return out
	}
	segments := widthMhz / 20
	if segments < 1 {
		segments = 1
	}
	start := primary - 4*((segments-1)/2)
	for i := 0; i < segments; i++ {
		ch := start + i*4
		for _, v := range valid {
			if v == ch || v == ch+1 || v == ch+2 || v == ch+3 {
				out = append(out, v)
				break
			}
		}
	}
	return out
}

func sameChannel(primary, ch, widthMhz int, band string) bool {
	if primary == 0 {
		return false
	}
	if band == "2.4 GHz" {
		return primary == ch
	}
	return ch >= primary && ch < primary+maxInt(1, widthMhz/20)*4
}

func containsInt(list []int, v int) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func channelsForBand(band string) []int {
	switch band {
	case "2.4 GHz":
		out := make([]int, 13)
		for i := range out {
			out[i] = i + 1
		}
		return out
	case "5 GHz":
		return []int{36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165}
	case "6 GHz":
		out := []int{}
		for ch := 1; ch <= 233; ch += 4 {
			out = append(out, ch)
		}
		return out
	}
	return nil
}

func recommendations(networks []model.WifiNetwork, stats []model.ChannelStat, band string) []model.Recommendation {
	recs := []model.Recommendation{}
	var connected *model.WifiNetwork
	for i := range networks {
		if networks[i].Connected {
			connected = &networks[i]
			break
		}
	}
	countInBand := 0
	for _, n := range networks {
		if n.Band == band {
			countInBand++
		}
	}
	if len(networks) == 0 {
		recs = append(recs, model.Recommendation{Severity: "info", Title: "No wireless networks observed", Detail: "No scan data is available. Refresh the scan or check the adapter and OS permissions."})
		return recs
	}
	if connected != nil {
		if connected.SignalDbm != nil {
			q := QualityFromDbm(*connected.SignalDbm)
			if q == "weak" || q == "very weak" {
				recs = append(recs, model.Recommendation{Severity: "warning", Title: "Weak signal on the connected network", Detail: fmt.Sprintf("The connected signal is %.0f dBm (%s). Move closer to the access point, reduce obstructions, or add a mesh node.", *connected.SignalDbm, q)})
			}
		}
		if IsWeakSecurity(connected.Security) {
			recs = append(recs, model.Recommendation{Severity: "high", Title: "Connected network uses weak security", Detail: fmt.Sprintf("The connected network reports %s. Upgrade the access point to WPA2 or WPA3 and disable WEP/open modes.", connected.Security)})
		}
		if connected.Band == "2.4 GHz" && connected.WidthMhz >= 40 && countInBand >= 4 {
			recs = append(recs, model.Recommendation{Severity: "info", Title: "Use 20 MHz channels on 2.4 GHz", Detail: "The 2.4 GHz band is crowded. A 40 MHz channel overlaps more neighboring networks; 20 MHz is usually more stable."})
		}
		if connected.Band == "2.4 GHz" && countInBand >= 10 {
			recs = append(recs, model.Recommendation{Severity: "info", Title: "Consider the 5 GHz or 6 GHz band", Detail: fmt.Sprintf("%d networks were observed on 2.4 GHz. Dual-band devices will usually get better throughput and less interference on 5 GHz or 6 GHz.", countInBand)})
		}
	}
	if len(stats) > 0 {
		var current, best *model.ChannelStat
		for i := range stats {
			s := &stats[i]
			if s.Connected {
				current = s
				continue
			}
			if s.Networks == 0 && (best == nil || s.EstimatedUtilizationPct < best.EstimatedUtilizationPct) {
				best = s
			}
			if best == nil || s.EstimatedUtilizationPct < best.EstimatedUtilizationPct {
				best = s
			}
		}
		if current != nil && best != nil && current.EstimatedUtilizationPct >= 25 && best.EstimatedUtilizationPct < current.EstimatedUtilizationPct*0.75 {
			recs = append(recs, model.Recommendation{Severity: "info", Title: fmt.Sprintf("Less congested channel available: %d", best.Channel), Detail: fmt.Sprintf("Estimated utilization is %.0f%% on the connected channel %d versus %.0f%% on channel %d. Verify before changing your access point configuration.", current.EstimatedUtilizationPct, current.Channel, best.EstimatedUtilizationPct, best.Channel)})
		}
		if current == nil {
			if best != nil {
				recs = append(recs, model.Recommendation{Severity: "info", Title: fmt.Sprintf("Least congested %s channel: %d", band, best.Channel), Detail: fmt.Sprintf("Channel %d has an estimated utilization of %.0f%%. This is an estimate from nearby beacons, not a measurement of your own access point.", best.Channel, best.EstimatedUtilizationPct)})
			}
		}
	}
	if connected == nil {
		recs = append(recs, model.Recommendation{Severity: "info", Title: "Not associated with a wireless network", Detail: "This computer is not connected to Wi-Fi, so only nearby beacons are shown."})
	}
	if len(recs) == 0 {
		recs = append(recs, model.Recommendation{Severity: "ok", Title: "No immediate wireless issues detected", Detail: "Signal strength, security, and estimated channel congestion look reasonable in the scanned data."})
	}
	return recs
}
