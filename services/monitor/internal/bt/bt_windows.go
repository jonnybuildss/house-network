//go:build windows

package bt

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
)

type pnpDevice struct {
	FriendlyName string `json:"FriendlyName"`
	InstanceID   string `json:"InstanceId"`
	Status       string `json:"Status"`
	Class        string `json:"Class"`
}

func scanPlatform(ctx context.Context, _ int) model.BluetoothScanResult {
	res := model.BluetoothScanResult{Source: "os", Devices: []model.BluetoothDevice{}, Adapters: []model.BluetoothAdapter{}}
	if !platform.HasTool("powershell") {
		res.Status = "dependency_required"
		res.Message = "Windows PowerShell is required to query Bluetooth devices."
		return res
	}
	script := `Get-PnpDevice -Class Bluetooth -PresentOnly | Select-Object FriendlyName,InstanceId,Status,Class | ConvertTo-Json -Compress`
	out, err := platform.Run(ctx, 15*time.Second, "powershell", "-NoProfile", "-NonInteractive", "-Command", script)
	if err != nil || strings.TrimSpace(out.Stdout) == "" {
		res.Status = "unavailable"
		res.Message = "Could not query Bluetooth devices with PowerShell."
		return res
	}
	var devices []pnpDevice
	trimmed := strings.TrimSpace(out.Stdout)
	if strings.HasPrefix(trimmed, "[") {
		if err := json.Unmarshal([]byte(trimmed), &devices); err != nil {
			res.Status = "unavailable"
			res.Message = "Could not parse Bluetooth device data."
			return res
		}
	} else {
		var one pnpDevice
		if err := json.Unmarshal([]byte(trimmed), &one); err != nil {
			res.Status = "unavailable"
			res.Message = "Could not parse Bluetooth device data."
			return res
		}
		devices = append(devices, one)
	}
	adapterCount := 0
	for _, d := range devices {
		lower := strings.ToLower(d.InstanceID)
		name := strings.TrimSpace(d.FriendlyName)
		if name == "" {
			continue
		}
		if strings.HasPrefix(lower, "bth\\") || strings.Contains(lower, "bluetooth") && (strings.Contains(strings.ToLower(name), "adapter") || strings.Contains(strings.ToLower(name), "radio")) {
			if strings.HasPrefix(lower, "bth\\") {
				adapterCount++
				res.Adapters = append(res.Adapters, model.BluetoothAdapter{
					ID:      d.InstanceID,
					Name:    name,
					Address: "",
					Powered: d.Status == "OK",
				})
				continue
			}
		}
		if strings.Contains(lower, "dev_") && strings.Contains(lower, "bthenum") {
			addr := extractWindowsMAC(d.InstanceID)
			id := "bt_" + strings.NewReplacer(":", "").Replace(strings.ToLower(addr))
			if addr == "" {
				id = "bt_" + sanitizeIDWin(name)
			}
			res.Devices = append(res.Devices, model.BluetoothDevice{
				ID:           id,
				Name:         name,
				Address:      addr,
				Type:         "unknown",
				Protocol:     "Bluetooth",
				Connected:    d.Status == "OK",
				Paired:       true,
				Discoverable: false,
				Services:     []string{},
				Source:       "os",
			})
		}
	}
	if len(res.Adapters) == 0 {
		res.Status = "unsupported_hardware"
		res.Message = "No active Bluetooth adapter was found."
		return res
	}
	res.Status = "partial"
	res.Message = "Windows lists paired Bluetooth devices through Plug and Play. Signal strength, battery level, and nearby unpaired devices are not exposed without a native helper."
	return res
}

func extractWindowsMAC(instanceID string) string {
	upper := strings.ToUpper(instanceID)
	idx := strings.Index(upper, "DEV_")
	if idx < 0 || len(upper) < idx+16 {
		return ""
	}
	raw := upper[idx+4 : idx+16]
	return oui.NormalizeMAC(raw)
}

func sanitizeIDWin(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	return b.String()
}
