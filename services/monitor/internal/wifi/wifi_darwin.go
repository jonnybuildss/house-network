//go:build darwin

package wifi

import (
	"context"
	"encoding/json"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
)

var timeNowUTC = func() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

type spAirportPayload struct {
	Data []struct {
		Interfaces []struct {
			Name    string `json:"_name"`
			Status  string `json:"spairport_status_information"`
			Current struct {
				Name         string `json:"_name"`
				Channel      string `json:"spairport_network_channel"`
				PhyMode      string `json:"spairport_network_phymode"`
				SecurityMode string `json:"spairport_security_mode"`
				SignalNoise  string `json:"spairport_signal_noise"`
			} `json:"spairport_current_network_information"`
			Other []struct {
				Name         string `json:"_name"`
				Channel      string `json:"spairport_network_channel"`
				PhyMode      string `json:"spairport_network_phymode"`
				SecurityMode string `json:"spairport_security_mode"`
				SignalNoise  string `json:"spairport_signal_noise"`
			} `json:"spairport_airport_other_local_wireless_networks"`
		} `json:"spairport_airport_interfaces"`
	} `json:"SPAirPortDataType"`
}

var dbmRe = regexp.MustCompile(`(-?\d+)\s*dBm`)

func parseSignalNoise(s string) *float64 {
	m := dbmRe.FindStringSubmatch(s)
	if len(m) != 2 {
		return nil
	}
	if v, err := strconv.ParseFloat(m[1], 64); err == nil {
		return &v
	}
	return nil
}

func scanPlatform(ctx context.Context) model.WifiScanResult {
	res := model.WifiScanResult{Source: "os", Networks: []model.WifiNetwork{}}
	out, err := platform.Run(ctx, 20*time.Second, "system_profiler", "SPAirPortDataType", "-json")
	if err != nil || strings.TrimSpace(out.Stdout) == "" {
		res.Status = "unavailable"
		res.Message = "macOS system_profiler did not return Wi-Fi data."
		return res
	}
	var payload spAirportPayload
	if err := json.Unmarshal([]byte(out.Stdout), &payload); err != nil {
		res.Status = "unavailable"
		res.Message = "Could not parse macOS Wi-Fi data."
		return res
	}

	airport := airportScan(ctx)
	for _, group := range payload.Data {
		for _, iface := range group.Interfaces {
			if iface.Name == "" {
				continue
			}
			if res.Adapter == "" {
				res.Adapter = iface.Name
			}
			connectedSSID := ""
			cur := iface.Current
			if cur.Name != "" || cur.Channel != "" {
				ch, width, freq, band := ParseChannelString(cur.Channel)
				n := model.WifiNetwork{
					SSID:         cur.Name,
					SignalDbm:    parseSignalNoise(cur.SignalNoise),
					Channel:      ch,
					WidthMhz:     width,
					FrequencyMhz: freq,
					Band:         band,
					Security:     NormalizeSecurity(cur.SecurityMode),
					Standard:     strings.TrimSpace(cur.PhyMode),
					Connected:    true,
					Hidden:       cur.Name == "" || cur.Name == "<redacted>",
				}
				if cur.Name != "" && cur.Name != "<redacted>" {
					connectedSSID = cur.Name
				}
				if known, ok := airport[strings.ToLower(cur.Name)+"|"+strconv.Itoa(ch)]; ok {
					mergeAirport(&n, known)
				} else if cur.Name != "" {
					for _, a := range airport {
						if strings.EqualFold(a.SSID, cur.Name) && a.Band == band {
							mergeAirport(&n, a)
							break
						}
					}
				}
				res.Networks = append(res.Networks, n)
			}
			// connected interface first; other interfaces add their visible networks too
			if iface.Name != res.Adapter && cur.Channel == "" {
				continue
			}
			for _, other := range iface.Other {
				ch, width, freq, band := ParseChannelString(other.Channel)
				n := model.WifiNetwork{
					SSID:         other.Name,
					SignalDbm:    parseSignalNoise(other.SignalNoise),
					Channel:      ch,
					WidthMhz:     width,
					FrequencyMhz: freq,
					Band:         band,
					Security:     NormalizeSecurity(other.SecurityMode),
					Standard:     strings.TrimSpace(other.PhyMode),
					Hidden:       other.Name == "" || other.Name == "<redacted>",
				}
				if known, ok := airport[strings.ToLower(other.Name)+"|"+strconv.Itoa(ch)]; ok {
					mergeAirport(&n, known)
				}
				if n.SSID != "" && n.SSID == connectedSSID && n.Band == BandForFrequency(ChannelToFrequency(ch, band)) {
					// Avoid duplicate connected entry if the same AP appears in the nearby list.
					dup := false
					for _, existing := range res.Networks {
						if existing.Connected && existing.SSID == n.SSID && (existing.Channel == n.Channel || n.Channel == 0) {
							dup = true
							break
						}
					}
					if dup {
						continue
					}
				}
				res.Networks = append(res.Networks, n)
			}
		}
	}

	if len(res.Networks) == 0 {
		res.Status = "partial"
		res.Message = "No wireless networks were returned. macOS may require Location access for Wi-Fi names, or the Wi-Fi radio is off."
		return res
	}
	res.Status = "ok"
	for _, n := range res.Networks {
		if n.Connected {
			res.ConnectedSSID = n.SSID
			break
		}
	}
	res.Message = "Scanned with system_profiler."
	if airportUnavailable {
		res.Message += " BSSID and per-AP signal for nearby networks require the legacy airport tool or Location access; macOS may hide nearby network names."
	}
	return res
}

// airportEntry is a row from the legacy `airport -s` utility.
type airportEntry struct {
	SSID     string
	BSSID    string
	RSSI     *float64
	Channel  int
	WidthMhz int
	Band     string
	Security string
}

func mergeAirport(n *model.WifiNetwork, a airportEntry) {
	if a.BSSID != "" {
		n.BSSID = oui.NormalizeMAC(a.BSSID)
		if n.Manufacturer == "" {
			n.Manufacturer = oui.Lookup(n.BSSID)
		}
	}
	if a.RSSI != nil {
		n.SignalDbm = a.RSSI
	}
	if a.Security != "" {
		n.Security = NormalizeSecurity(a.Security)
	}
	if n.WidthMhz == 0 && a.WidthMhz > 0 {
		n.WidthMhz = a.WidthMhz
	}
}

var airportUnavailable = true

var airportRowRe = regexp.MustCompile(`^(.*?)\s+([0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5})\s+(-?\d+)\s+(\d+)(?:,(\d+))?\+?\s+([YN])\s+(\S+)\s+(.+)$`)

func airportScan(ctx context.Context) map[string]airportEntry {
	out := map[string]airportEntry{}
	const airportPath = "/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport"
	if _, err := os.Stat(airportPath); err != nil {
		return out
	}
	res, err := platform.Run(ctx, 10*time.Second, airportPath, "-s")
	if err != nil || res.ExitCode != 0 {
		return out
	}
	airportUnavailable = false
	for _, line := range strings.Split(res.Stdout, "\n") {
		line = strings.TrimRight(line, "\r")
		m := airportRowRe.FindStringSubmatch(line)
		if len(m) != 9 {
			continue
		}
		rssi, _ := strconv.ParseFloat(m[3], 64)
		ch, _ := strconv.Atoi(m[4])
		width := 20
		if m[5] != "" {
			if w, err := strconv.Atoi(m[5]); err == nil && w >= 20 {
				width = w
			}
		}
		freq := ChannelToFrequency(ch, "")
		band := BandForFrequency(freq)
		e := airportEntry{SSID: m[1], BSSID: oui.NormalizeMAC(m[2]), RSSI: &rssi, Channel: ch, WidthMhz: width, Band: band, Security: NormalizeSecurity(m[8])}
		out[strings.ToLower(e.SSID)+"|"+strconv.Itoa(ch)] = e
	}
	return out
}
