//go:build windows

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
	out, err := platform.Run(ctx, 15*time.Second, "netsh", "wlan", "show", "networks", "mode=bssid")
	if err != nil || strings.TrimSpace(out.Stdout) == "" {
		res.Status = "unavailable"
		res.Message = "netsh wlan did not return Wi-Fi data. A wireless adapter is required."
		return res
	}
	ifaceOut, _ := platform.Run(ctx, 6*time.Second, "netsh", "wlan", "show", "interfaces")
	connectedSSID := ""
	adapter := ""
	for _, line := range strings.Split(ifaceOut.Stdout, "\n") {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "Name") && strings.Contains(t, ":") && adapter == "" {
			adapter = strings.TrimSpace(strings.SplitN(t, ":", 2)[1])
		}
		if strings.HasPrefix(t, "SSID") && !strings.HasPrefix(t, "BSSID") && strings.Contains(t, ":") {
			connectedSSID = strings.TrimSpace(strings.SplitN(t, ":", 2)[1])
		}
	}
	res.Adapter = adapter
	res.ConnectedSSID = connectedSSID

	var cur *model.WifiNetwork
	curBSSID := ""
	flush := func() {
		if cur != nil {
			if curBSSID != "" {
				cur.BSSID = oui.NormalizeMAC(curBSSID)
			}
			if cur.SSID == "" {
				cur.Hidden = true
			}
			res.Networks = append(res.Networks, *cur)
		}
		cur = nil
		curBSSID = ""
	}
	section := ""
	for _, raw := range strings.Split(out.Stdout, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}
		lower := strings.ToLower(line)
		switch {
		case strings.HasPrefix(lower, "ssid ") && strings.Contains(line, ":"):
			flush()
			ssid := strings.TrimSpace(strings.SplitN(line, ":", 2)[1])
			cur = &model.WifiNetwork{SSID: ssid, WidthMhz: 20, Connected: ssid != "" && ssid == connectedSSID}
			section = "ssid"
		case strings.HasPrefix(lower, "bssid ") && strings.Contains(line, ":"):
			if cur != nil {
				// keep the strongest BSSID for the SSID
				curBSSID = strings.TrimSpace(strings.SplitN(line, ":", 2)[1])
			}
			section = "bssid"
		case cur != nil && strings.Contains(line, ":"):
			parts := strings.SplitN(line, ":", 2)
			key := strings.ToLower(strings.TrimSpace(parts[0]))
			val := strings.TrimSpace(parts[1])
			switch key {
			case "signal":
				pct, _ := strconv.ParseFloat(strings.TrimSuffix(val, "%"), 64)
				cur.Quality = QualityFromPercent(pct)
			case "radio type":
				cur.Standard = val
			case "channel":
				cur.Channel, _ = strconv.Atoi(val)
			case "band":
				cur.Band = strings.ReplaceAll(val, "GHz", " GHz")
			case "authentication":
				cur.Security = NormalizeSecurity(val)
			case "encryption":
				cur.Encryption = val
			}
			_ = section
		}
	}
	flush()
	if len(res.Networks) == 0 {
		res.Status = "partial"
		res.Message = "No networks were returned. Windows requires Location access for Wi-Fi scanning and an enabled wireless adapter."
		return res
	}
	res.Status = "partial"
	res.Message = "Scanned with netsh. Windows reports signal as a quality percentage; dBm is not exposed."
	return res
}
