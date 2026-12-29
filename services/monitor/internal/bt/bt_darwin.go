//go:build darwin

package bt

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
)

func scanPlatform(ctx context.Context, _ int) model.BluetoothScanResult {
	res := model.BluetoothScanResult{Source: "os", Devices: []model.BluetoothDevice{}, Adapters: []model.BluetoothAdapter{}}
	out, err := platform.Run(ctx, 20*time.Second, "system_profiler", "SPBluetoothDataType", "-json")
	if err != nil || strings.TrimSpace(out.Stdout) == "" {
		res.Status = "unavailable"
		res.Message = "macOS system_profiler did not return Bluetooth data."
		return res
	}
	var payload struct {
		Data []map[string]any `json:"SPBluetoothDataType"`
	}
	if err := json.Unmarshal([]byte(out.Stdout), &payload); err != nil {
		res.Status = "unavailable"
		res.Message = "Could not parse macOS Bluetooth data."
		return res
	}
	powered := false
	seenDevices := map[string]bool{}
	for _, section := range payload.Data {
		if props, ok := section["controller_properties"].(map[string]any); ok {
			adapter := model.BluetoothAdapter{
				ID:           strAny(props["controller_address"]),
				Name:         strAny(props["controller_chipset"]),
				Address:      cleanAddress(strAny(props["controller_address"])),
				Powered:      strings.Contains(strAny(props["controller_state"]), "on"),
				Discoverable: strings.Contains(strAny(props["controller_discoverable"]), "on"),
			}
			if adapter.ID == "" || adapter.ID == "NULL" {
				adapter.ID = "adapter-0"
				adapter.Address = ""
			}
			if adapter.Name == "" {
				adapter.Name = "Bluetooth controller"
			} else {
				adapter.Name = "Bluetooth (" + adapter.Name + ")"
			}
			powered = adapter.Powered
			res.Adapters = append(res.Adapters, adapter)
		}
		for _, key := range []string{"device_connected", "device_not_connected"} {
			list, ok := section[key].([]any)
			if !ok {
				continue
			}
			for _, item := range list {
				entry, ok := item.(map[string]any)
				if !ok {
					continue
				}
				for name, raw := range entry {
					props, ok := raw.(map[string]any)
					if !ok {
						continue
					}
					addr := cleanAddress(strAny(props["device_address"]))
					id := "bt_" + strings.NewReplacer(":", "", "-", "").Replace(strings.ToLower(addr))
					if addr == "" {
						id = "bt_" + sanitizeID(name)
					}
					if seenDevices[id] {
						continue
					}
					seenDevices[id] = true
					connected := key == "device_connected" || strings.Contains(strAny(props["device_connected"]), "yes")
					paired := strings.Contains(strAny(props["device_paired"]), "yes") || key == "device_connected"
					dev := model.BluetoothDevice{
						ID:           id,
						Name:         name,
						Address:      addr,
						Type:         firstNonEmpty(strAny(props["device_minorType"]), strAny(props["device_majorType"]), "unknown"),
						Manufacturer: firstNonEmpty(strAny(props["device_manufacturer"]), strAny(props["device_vendorID"])),
						Protocol:     "Bluetooth Classic",
						Connected:    connected,
						Paired:       paired,
						Discoverable: false,
						Services:     parseServices(props["device_services"]),
						Source:       "os",
					}
					if rssi, ok := parseRSSI(props["device_rssi"]); ok {
						dev.RSSI = &rssi
					}
					if battery, ok := parseBattery(props); ok {
						dev.Battery = &battery
					}
					if strings.Contains(strings.ToLower(strAny(props["device_supportsBLE"])), "yes") {
						dev.Protocol = "Bluetooth LE"
					}
					res.Devices = append(res.Devices, dev)
				}
			}
		}
	}
	if len(res.Adapters) == 0 {
		res.Status = "unsupported_hardware"
		res.Message = "No Bluetooth controller was found."
		return res
	}
	if !powered {
		res.Status = "unavailable"
		res.Message = "The Bluetooth controller is powered off or unavailable. Turn Bluetooth on in System Settings."
		return res
	}
	res.Status = "partial"
	res.Message = "macOS exposes paired and connected devices. Discovering nearby unpaired Bluetooth LE devices requires a native CoreBluetooth helper, which is not included in this build."
	return res
}

func strAny(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case json.Number:
		return t.String()
	}
	return ""
}

func cleanAddress(s string) string {
	s = strings.TrimSpace(strings.ToUpper(s))
	if s == "" || s == "NULL" {
		return ""
	}
	if n := oui.NormalizeMAC(s); n != "" {
		return n
	}
	return s
}

func sanitizeID(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else if r == ' ' || r == '-' || r == '_' {
			b.WriteByte('_')
		}
	}
	if b.Len() == 0 {
		return "unknown"
	}
	return b.String()
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

func parseRSSI(v any) (float64, bool) {
	s := strAny(v)
	s = strings.TrimSpace(strings.TrimSuffix(s, "dBm"))
	if s == "" {
		return 0, false
	}
	f, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return 0, false
	}
	return f, true
}

func parseBattery(props map[string]any) (int, bool) {
	for k, v := range props {
		if strings.Contains(strings.ToLower(k), "batterylevel") {
			s := strAny(v)
			s = strings.TrimSuffix(strings.TrimSpace(s), "%")
			if n, err := strconv.Atoi(s); err == nil && n >= 0 && n <= 100 {
				return n, true
			}
		}
	}
	return 0, false
}

func parseServices(v any) []string {
	out := []string{}
	switch t := v.(type) {
	case []any:
		for _, x := range t {
			if s := strAny(x); s != "" {
				out = append(out, s)
			}
		}
	case string:
		for _, part := range strings.Split(t, ",") {
			if p := strings.TrimSpace(part); p != "" {
				out = append(out, p)
			}
		}
	}
	if len(out) > 20 {
		out = out[:20]
	}
	return out
}
