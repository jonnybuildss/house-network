//go:build !darwin && !linux && !windows

package wifi

import (
	"context"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

var timeNowUTC = func() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

func scanPlatform(_ context.Context) model.WifiScanResult {
	return model.WifiScanResult{Source: "os", Status: "unsupported_os", Message: "Wi-Fi scanning is not implemented for this operating system.", Networks: []model.WifiNetwork{}}
}
