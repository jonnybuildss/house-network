//go:build linux

package bt

import (
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
)

func scanPlatform(ctx context.Context, durationSec int) model.BluetoothScanResult {
	res := model.BluetoothScanResult{Source: "os", Devices: []model.BluetoothDevice{}, Adapters: []model.BluetoothAdapter{}}
	if !platform.HasTool("bluetoothctl") {
		res.Status = "dependency_required"
		res.Message = "bluetoothctl (BlueZ) is not installed. Install the bluez package to enable Bluetooth discovery."
		return res
	}
	list, err := platform.Run(ctx, 5*time.Second, "bluetoothctl", "list")
	if err != nil || list.ExitCode != 0 {
		res.Status = "unavailable"
		res.Message = "Could not query Bluetooth controllers with bluetoothctl."
		return res
	}
	for _, line := range strings.Split(list.Stdout, "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 3 && fields[0] == "Controller" {
			res.Adapters = append(res.Adapters, model.BluetoothAdapter{
				ID:      oui.NormalizeMAC(fields[1]),
				Address: oui.NormalizeMAC(fields[1]),
				Name:    strings.Join(fields[2:], " "),
				Powered: true,
			})
		}
	}
	if len(res.Adapters) == 0 {
		res.Status = "unsupported_hardware"
		res.Message = "No Bluetooth controller was found (is the bluetooth service running?)."
		return res
	}
	if durationSec > 0 && durationSec <= 15 {
		// Active scan. bluetoothctl exits after the timeout; failures are non-fatal.
		_, _ = platform.Run(ctx, time.Duration(durationSec+3)*time.Second, "bluetoothctl", "--timeout", strconv.Itoa(durationSec), "scan", "on")
	}
	devOut, err := platform.Run(ctx, 5*time.Second, "bluetoothctl", "devices")
	if err != nil || devOut.ExitCode != 0 {
		res.Status = "unavailable"
		res.Message = "Could not list Bluetooth devices."
		return res
	}
	count := 0
	for _, line := range strings.Split(devOut.Stdout, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 3 || fields[0] != "Device" {
			continue
		}
		if count >= 40 {
			break
		}
		count++
		addr := oui.NormalizeMAC(fields[1])
		name := strings.Join(fields[2:], " ")
		dev := model.BluetoothDevice{
			ID:       "bt_" + strings.NewReplacer(":", "").Replace(strings.ToLower(addr)),
			Address:  addr,
			Name:     name,
			Type:     "unknown",
			Source:   "os",
			Services: []string{},
		}
		if strings.HasPrefix(strings.ToUpper(fields[1]), "AA:BB:CC") || addr == "" {
			dev.Address = fields[1]
			dev.ID = "bt_" + strings.NewReplacer(":", "", "-", "").Replace(strings.ToLower(fields[1]))
		}
		info, err := platform.Run(ctx, 4*time.Second, "bluetoothctl", "info", fields[1])
		if err == nil {
			parseBluetoothctlInfo(info.Stdout, &dev)
		}
		res.Devices = append(res.Devices, dev)
	}
	res.Status = "partial"
	res.Message = "Read devices known to BlueZ. Active discovery requires a running bluetoothd and permissions for the current user."
	return res
}

func parseBluetoothctlInfo(out string, dev *model.BluetoothDevice) {
	for _, raw := range strings.Split(out, "\n") {
		line := strings.TrimSpace(raw)
		if strings.HasPrefix(line, "Name:") || strings.HasPrefix(line, "Alias:") {
			if dev.Name == "" || strings.HasPrefix(line, "Name:") {
				dev.Name = strings.TrimSpace(strings.SplitN(line, ":", 2)[1])
			}
		}
		switch {
		case strings.HasPrefix(line, "Paired:"):
			dev.Paired = strings.TrimSpace(strings.SplitN(line, ":", 2)[1]) == "yes"
		case strings.HasPrefix(line, "Connected:"):
			dev.Connected = strings.TrimSpace(strings.SplitN(line, ":", 2)[1]) == "yes"
		case strings.HasPrefix(line, "Trusted:"):
			// BlueZ trust is separate from House Network trust; ignore.
		case strings.HasPrefix(line, "RSSI:"):
			val := strings.Fields(strings.TrimSpace(strings.SplitN(line, ":", 2)[1]))
			for _, f := range val {
				if strings.HasPrefix(f, "-") || (f[0] >= '0' && f[0] <= '9') {
					if v, err := strconv.ParseFloat(strings.TrimSuffix(f, "dBm"), 64); err == nil {
						dev.RSSI = &v
						break
					}
				}
			}
		case strings.HasPrefix(line, "Battery Percentage:"):
			// Format: 0x64 (100)
			if i := strings.Index(line, "("); i >= 0 {
				if j := strings.Index(line[i:], ")"); j > 0 {
					if n, err := strconv.Atoi(strings.TrimSpace(line[i+1 : i+j])); err == nil {
						dev.Battery = &n
					}
				}
			}
		case strings.HasPrefix(line, "UUID:"):
			// Format: 0000110b-0000-1000-8000-00805f9b34fb (Audio Sink)
			if i := strings.Index(line, "("); i >= 0 && strings.HasSuffix(line, ")") {
				dev.Services = append(dev.Services, strings.TrimSpace(line[i+1:len(line)-1]))
			}
		case strings.HasPrefix(line, "Icon:"):
			icon := strings.TrimSpace(strings.SplitN(line, ":", 2)[1])
			if dev.Type == "unknown" || dev.Type == "" {
				dev.Type = strings.ReplaceAll(icon, "_", " ")
			}
		}
	}
	if dev.Connected {
		dev.Protocol = "Bluetooth Classic / LE"
	} else if dev.Paired {
		dev.Protocol = "Bluetooth Classic / LE"
	}
}
