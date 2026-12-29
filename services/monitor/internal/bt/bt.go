// Package bt discovers Bluetooth adapters and devices through operating-system
// tools. Only information exposed by the OS is reported; nothing is paired or
// connected by this package.
package bt

import (
	"context"
	"sync"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

// Scanner coordinates Bluetooth discovery and tracks scan state.
type Scanner struct {
	mu        sync.Mutex
	scanning  bool
	last      model.BluetoothScanResult
	startedAt time.Time
}

// NewScanner creates a Bluetooth scanner.
func NewScanner() *Scanner {
	return &Scanner{last: model.BluetoothScanResult{Status: "idle", Devices: []model.BluetoothDevice{}, Adapters: []model.BluetoothAdapter{}}}
}

// Refresh performs one platform scan. durationSec is used for active BLE scans
// on platforms that support them (Linux bluetoothctl).
func (s *Scanner) Refresh(ctx context.Context, durationSec int) model.BluetoothScanResult {
	s.mu.Lock()
	s.scanning = true
	s.startedAt = time.Now()
	s.mu.Unlock()

	res := scanPlatform(ctx, durationSec)

	s.mu.Lock()
	s.scanning = false
	if res.Devices == nil {
		res.Devices = []model.BluetoothDevice{}
	}
	if res.Adapters == nil {
		res.Adapters = []model.BluetoothAdapter{}
	}
	if res.ScannedAt == "" {
		res.ScannedAt = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	}
	if res.Source == "" {
		res.Source = "os"
	}
	s.last = res
	s.mu.Unlock()
	return res
}

// Last returns the most recent scan result.
func (s *Scanner) Last() model.BluetoothScanResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.last
}

// Scanning reports whether a scan is in progress.
func (s *Scanner) Scanning() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.scanning
}
