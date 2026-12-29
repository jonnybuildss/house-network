//go:build linux

package wifi

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
)

var timeNowUTC = func() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

func scanPlatform(ctx context.Context) model.WifiScanResult {
	res := model.WifiScanResult{Source: "os", Networks: []model.WifiNetwork{}}
	ifaces := platform.DetectInterfaces()
	var wirelessIfaces []string
	for _, i := range ifaces {
		if i.IsWireless {
			wirelessIfaces = append(wirelessIfaces, i.Name)
		}
	}
	if len(wirelessIfaces) == 0 {
		res.Status = "unsupported_hardware"
		res.Message = "No wireless interface was detected on this computer."
		return res
	}
	res.Adapter = wirelessIfaces[0]
	for _, i := range ifaces {
		if i.IsWireless && i.SSID != "" {
			res.ConnectedSSID = i.SSID
			break
		}
	}
	if platform.HasTool("iw") {
		for _, iface := range wirelessIfaces {
			out, err := platform.Run(ctx, 15*time.Second, "iw", "dev", iface, "scan")
			if err == nil && out.ExitCode == 0 && strings.Contains(out.Stdout, "BSS ") {
				res.Networks = parseIWScan(out.Stdout, res.ConnectedSSID)
				if len(res.Networks) > 0 {
					res.Status = "ok"
					res.Message = "Scanned with iw."
					return res
				}
			}
		}
	}
	if platform.HasTool("nmcli") {
		out, err := platform.Run(ctx, 20*time.Second, "nmcli", "-t", "-f", "IN-USE,SSID,BSSID,SIGNAL,CHAN,FREQ,SECURITY", "device", "wifi", "list", "--rescan", "yes")
		if err == nil && out.ExitCode == 0 {
			res.Networks = parseNmcli(out.Stdout, res.ConnectedSSID)
			if len(res.Networks) > 0 {
				res.Status = "partial"
				res.Message = "Scanned with nmcli. Signal is reported as a quality percentage; dBm requires iw and scan permissions."
				return res
			}
		}
	}
	res.Status = "permission_required"
	res.Message = "Wi-Fi scanning needs NetworkManager (nmcli) or iw with scan permission (CAP_NET_ADMIN)."
	return res
}

func parseNmcli(output, connectedSSID string) []model.WifiNetwork {
	out := []model.WifiNetwork{}
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		fields := splitNmcliLine(line)
		if len(fields) < 7 {
			continue
		}
		inUse := strings.TrimSpace(fields[0]) == "*"
		ssid := fields[1]
		bssid := oui.NormalizeMAC(fields[2])
		signalPct, _ := strconv.ParseFloat(strings.TrimSpace(fields[3]), 64)
		channel := 0
		band := ""
		if ch := strings.TrimSpace(fields[4]); ch != "" {
			parts := strings.FieldsFunc(ch, func(r rune) bool { return r == ',' || r == '+' })
			if len(parts) > 0 {
				channel, _ = strconv.Atoi(parts[0])
			}
			if len(parts) > 1 {
				band = BandForFrequency(5000 + 5*mustAtoi(parts[1]))
				if channel <= 14 {
					band = "2.4 GHz"
				}
			}
		}
		freq := 0
		if f := strings.TrimSpace(fields[5]); f != "" {
			num := strings.TrimSpace(strings.TrimSuffix(f, "MHz"))
			freq, _ = strconv.Atoi(num)
		}
		if band == "" && freq > 0 {
			band = BandForFrequency(freq)
		}
		security := NormalizeSecurity(fields[6])
		out = append(out, model.WifiNetwork{
			SSID:         ssid,
			BSSID:        bssid,
			Quality:      QualityFromPercent(signalPct),
			Channel:      channel,
			FrequencyMhz: freq,
			Band:         band,
			Security:     security,
			Connected:    inUse || (connectedSSID != "" && ssid == connectedSSID),
			Hidden:       ssid == "",
		})
	}
	return out
}

func splitNmcliLine(line string) []string {
	fields := []string{}
	var cur strings.Builder
	escaped := false
	for _, r := range line {
		if escaped {
			cur.WriteRune(r)
			escaped = false
			continue
		}
		if r == '\\' {
			escaped = true
			continue
		}
		if r == ':' {
			fields = append(fields, cur.String())
			cur.Reset()
			continue
		}
		cur.WriteRune(r)
	}
	fields = append(fields, cur.String())
	return fields
}

func mustAtoi(s string) int {
	v, _ := strconv.Atoi(strings.TrimSpace(s))
	return v
}

func parseIWScan(output, connectedSSID string) []model.WifiNetwork {
	out := []model.WifiNetwork{}
	var cur *model.WifiNetwork
	flush := func() {
		if cur != nil {
			if cur.SSID == "" {
				cur.Hidden = true
			}
			out = append(out, *cur)
		}
	}
	for _, raw := range strings.Split(output, "\n") {
		line := strings.TrimSpace(raw)
		if strings.HasPrefix(line, "BSS ") {
			flush()
			mac := strings.Fields(strings.TrimPrefix(line, "BSS "))[0]
			cur = &model.WifiNetwork{BSSID: oui.NormalizeMAC(mac), WidthMhz: 20}
			continue
		}
		if cur == nil {
			continue
		}
		switch {
		case strings.HasPrefix(line, "freq:"):
			f, _ := strconv.Atoi(strings.TrimSpace(strings.TrimPrefix(line, "freq:")))
			cur.FrequencyMhz = f
			cur.Band = BandForFrequency(f)
			cur.Channel = FrequencyToChannel(f)
		case strings.HasPrefix(line, "signal:"):
			val := strings.Fields(strings.TrimPrefix(line, "signal:"))
			if len(val) > 0 {
				if v, err := strconv.ParseFloat(val[0], 64); err == nil {
					cur.SignalDbm = &v
				}
			}
		case strings.HasPrefix(line, "SSID:"):
			cur.SSID = strings.TrimSpace(strings.TrimPrefix(line, "SSID:"))
			cur.Hidden = cur.SSID == ""
		case strings.Contains(line, "RSN:"):
			cur.Security = "WPA2/WPA3"
		case strings.Contains(line, "WPA:"):
			if cur.Security == "" {
				cur.Security = "WPA-Personal"
			}
		case strings.HasPrefix(line, "* DMG") || strings.HasPrefix(line, "HE Iftypes") || strings.HasPrefix(line, "VHT") || strings.HasPrefix(line, "HT20") || strings.HasPrefix(line, "HT40"):
			if cur.Standard == "" {
				switch {
				case strings.Contains(line, "HE"):
					cur.Standard = "802.11ax"
				case strings.Contains(line, "VHT"):
					cur.Standard = "802.11ac"
				case strings.Contains(line, "HT"):
					cur.Standard = "802.11n"
				}
			}
		case strings.Contains(line, "STA-OP") || strings.Contains(line, "80 MHz") || strings.Contains(line, "160 MHz"):
			if strings.Contains(line, "160") {
				cur.WidthMhz = 160
			} else if strings.Contains(line, "80") && cur.WidthMhz < 80 {
				cur.WidthMhz = 80
			}
		}
	}
	flush()
	for i := range out {
		if out[i].Security == "" {
			out[i].Security = "Open"
		}
		if connectedSSID != "" && out[i].SSID == connectedSSID {
			out[i].Connected = true
		}
	}
	return out
}
