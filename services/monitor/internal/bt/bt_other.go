//go:build !darwin && !linux && !windows

package bt

import (
	"context"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

func scanPlatform(_ context.Context, _ int) model.BluetoothScanResult {
	return model.BluetoothScanResult{Source: "os", Status: "unsupported_os", Message: "Bluetooth discovery is not implemented for this operating system.", Devices: []model.BluetoothDevice{}, Adapters: []model.BluetoothAdapter{}}
}
