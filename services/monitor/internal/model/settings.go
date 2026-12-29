// Package model defines the shared API data contracts for the House Network
// monitor service. JSON tags are the contract with the Next.js frontend.
package model

import "strings"

// RetentionSettings controls how long historical data is kept.
type RetentionSettings struct {
	RawHours      int `json:"rawHours"`
	MinuteDays    int `json:"minuteDays"`
	HourDays      int `json:"hourDays"`
	DayDays       int `json:"dayDays"`
	LogDays       int `json:"logDays"`
	WifiHours     int `json:"wifiHours"`
	BluetoothDays int `json:"bluetoothDays"`
	DiagDays      int `json:"diagDays"`
}

// AlertRule configures one alert type.
type AlertRule struct {
	Enabled     bool    `json:"enabled"`
	Severity    string  `json:"severity"`
	Threshold   float64 `json:"threshold"`
	CooldownSec int     `json:"cooldownSec"`
	Unit        string  `json:"unit,omitempty"`
}

// Settings is the complete persisted user configuration.
type Settings struct {
	OnboardingComplete  bool     `json:"onboardingComplete"`
	MonitoredInterfaces []string `json:"monitoredInterfaces"`
	AuthorizedSubnets   []string `json:"authorizedSubnets"`
	ActiveNetworkId     string   `json:"activeNetworkId"`

	// General
	AppName     string `json:"appName"`
	Language    string `json:"language"`
	TimeFormat  string `json:"timeFormat"`
	DateFormat  string `json:"dateFormat"`
	Timezone    string `json:"timezone"`
	SpeedUnits  string `json:"speedUnits"`
	StartupPage string `json:"startupPage"`

	// Appearance
	Theme            string `json:"theme"`
	Accent           string `json:"accent"`
	Density          string `json:"density"`
	FontSize         string `json:"fontSize"`
	ReducedMotion    bool   `json:"reducedMotion"`
	SidebarCollapsed bool   `json:"sidebarCollapsed"`
	ChartStyle       string `json:"chartStyle"`

	// Monitoring
	DiscoveryIntervalSec     int    `json:"discoveryIntervalSec"`
	TrafficSampleIntervalSec int    `json:"trafficSampleIntervalSec"`
	WifiIntervalSec          int    `json:"wifiIntervalSec"`
	BluetoothAutoScan        bool   `json:"bluetoothAutoScan"`
	BluetoothIntervalSec     int    `json:"bluetoothIntervalSec"`
	BluetoothScanDurationSec int    `json:"bluetoothScanDurationSec"`
	ActiveScanEnabled        bool   `json:"activeScanEnabled"`
	ActiveScanIntervalSec    int    `json:"activeScanIntervalSec"`
	ConnectionResolveDNS     bool   `json:"connectionResolveDns"`
	BackgroundMonitoring     bool   `json:"backgroundMonitoring"`
	MinimizeToTray           bool   `json:"minimizeToTray"`
	LaunchAtStartup          bool   `json:"launchAtStartup"`
	MonitoringIntensity      string `json:"monitoringIntensity"`

	// Notifications
	DesktopNotifications bool                 `json:"desktopNotifications"`
	InAppNotifications   bool                 `json:"inAppNotifications"`
	AlertRules           map[string]AlertRule `json:"alertRules"`
	QuietHoursEnabled    bool                 `json:"quietHoursEnabled"`
	QuietHoursStart      string               `json:"quietHoursStart"`
	QuietHoursEnd        string               `json:"quietHoursEnd"`

	// Privacy
	InternetChecksEnabled bool `json:"internetChecksEnabled"`
	AllowExternalRequests bool `json:"allowExternalRequests"`
	MetadataCollection    bool `json:"metadataCollection"`
	LogRetentionDays      int  `json:"logRetentionDays"`

	Retention RetentionSettings `json:"retention"`
}

// DefaultAlertRules returns the default alert rule set.
func DefaultAlertRules() map[string]AlertRule {
	return map[string]AlertRule{
		AlertNewDevice:            {Enabled: true, Severity: "info", CooldownSec: 60},
		AlertUnknownDevice:        {Enabled: true, Severity: "medium", CooldownSec: 300},
		AlertTrustedDeviceOffline: {Enabled: true, Severity: "low", CooldownSec: 300},
		AlertTrustedDeviceOnline:  {Enabled: true, Severity: "info", CooldownSec: 300},
		AlertInternetLost:         {Enabled: true, Severity: "high", CooldownSec: 60},
		AlertInternetRestored:     {Enabled: true, Severity: "info", CooldownSec: 60},
		AlertGatewayUnreachable:   {Enabled: true, Severity: "high", CooldownSec: 120},
		AlertHighLatency:          {Enabled: true, Severity: "low", Threshold: 150, Unit: "ms", CooldownSec: 120},
		AlertPacketLoss:           {Enabled: true, Severity: "medium", Threshold: 5, Unit: "%", CooldownSec: 120},
		AlertBandwidthHigh:        {Enabled: false, Severity: "medium", Threshold: 100, Unit: "Mbps", CooldownSec: 300},
		AlertDataUsageHigh:        {Enabled: false, Severity: "medium", Threshold: 50, Unit: "GB", CooldownSec: 3600},
		AlertWeakWifiSignal:       {Enabled: true, Severity: "low", Threshold: -75, Unit: "dBm", CooldownSec: 600},
		AlertWifiWeakSecurity:     {Enabled: true, Severity: "high", CooldownSec: 3600},
		AlertRouterUnreachable:    {Enabled: true, Severity: "high", CooldownSec: 300},
		AlertBluetoothDevice:      {Enabled: false, Severity: "info", CooldownSec: 300},
		AlertMonitoringError:      {Enabled: true, Severity: "medium", CooldownSec: 300},
	}
}

// DefaultSettings returns the default configuration for a fresh install.
func DefaultSettings() Settings {
	return Settings{
		MonitoredInterfaces:      []string{},
		AuthorizedSubnets:        []string{},
		AppName:                  "House Network",
		Language:                 "en",
		TimeFormat:               "24h",
		DateFormat:               "iso",
		Timezone:                 "local",
		SpeedUnits:               "bits",
		StartupPage:              "/",
		Theme:                    "dark",
		Accent:                   "green",
		Density:                  "default",
		FontSize:                 "md",
		ReducedMotion:            false,
		SidebarCollapsed:         false,
		ChartStyle:               "area",
		DiscoveryIntervalSec:     60,
		TrafficSampleIntervalSec: 2,
		WifiIntervalSec:          30,
		BluetoothIntervalSec:     60,
		BluetoothScanDurationSec: 15,
		ActiveScanEnabled:        true,
		ActiveScanIntervalSec:    300,
		ConnectionResolveDNS:     true,
		BackgroundMonitoring:     true,
		MinimizeToTray:           true,
		LaunchAtStartup:          false,
		MonitoringIntensity:      "normal",
		DesktopNotifications:     true,
		InAppNotifications:       true,
		AlertRules:               DefaultAlertRules(),
		QuietHoursEnabled:        false,
		QuietHoursStart:          "22:00",
		QuietHoursEnd:            "07:00",
		InternetChecksEnabled:    true,
		AllowExternalRequests:    false,
		MetadataCollection:       true,
		LogRetentionDays:         30,
		Retention: RetentionSettings{
			RawHours:      24,
			MinuteDays:    7,
			HourDays:      90,
			DayDays:       365,
			LogDays:       30,
			WifiHours:     24,
			BluetoothDays: 7,
			DiagDays:      90,
		},
	}
}

// Normalize fills zero values with defaults and clamps unsafe values.
func (s *Settings) Normalize() {
	d := DefaultSettings()
	if s.AppName == "" {
		s.AppName = d.AppName
	}
	if s.Language == "" {
		s.Language = d.Language
	}
	if s.TimeFormat != "12h" && s.TimeFormat != "24h" {
		s.TimeFormat = "24h"
	}
	if s.DateFormat != "iso" && s.DateFormat != "locale" && s.DateFormat != "us" {
		s.DateFormat = "iso"
	}
	if s.Timezone == "" {
		s.Timezone = "local"
	}
	if s.SpeedUnits != "bytes" {
		s.SpeedUnits = "bits"
	}
	if s.StartupPage == "" {
		s.StartupPage = "/"
	}
	switch s.Theme {
	case "dark", "light":
	default:
		s.Theme = "dark"
	}
	switch s.Accent {
	case "green", "cyan", "amber", "magenta", "violet":
	default:
		s.Accent = "green"
	}
	switch s.Density {
	case "compact", "default", "comfortable":
	default:
		s.Density = "default"
	}
	switch s.FontSize {
	case "sm", "md", "lg":
	default:
		s.FontSize = "md"
	}
	if s.ChartStyle != "line" {
		s.ChartStyle = "area"
	}
	switch s.MonitoringIntensity {
	case "low", "normal", "high":
	default:
		s.MonitoringIntensity = "normal"
	}
	s.DiscoveryIntervalSec = clampInt(s.DiscoveryIntervalSec, 15, 3600, 60)
	s.TrafficSampleIntervalSec = clampInt(s.TrafficSampleIntervalSec, 1, 10, 2)
	s.WifiIntervalSec = clampInt(s.WifiIntervalSec, 10, 900, 30)
	s.BluetoothIntervalSec = clampInt(s.BluetoothIntervalSec, 15, 3600, 60)
	s.BluetoothScanDurationSec = clampInt(s.BluetoothScanDurationSec, 5, 60, 15)
	s.ActiveScanIntervalSec = clampInt(s.ActiveScanIntervalSec, 60, 86400, 300)
	s.LogRetentionDays = clampInt(s.LogRetentionDays, 1, 3650, 30)
	s.Retention.RawHours = clampInt(s.Retention.RawHours, 1, 168, 24)
	s.Retention.MinuteDays = clampInt(s.Retention.MinuteDays, 1, 90, 7)
	s.Retention.HourDays = clampInt(s.Retention.HourDays, 1, 730, 90)
	s.Retention.DayDays = clampInt(s.Retention.DayDays, 1, 3650, 365)
	s.Retention.LogDays = clampInt(s.Retention.LogDays, 1, 3650, 30)
	s.Retention.WifiHours = clampInt(s.Retention.WifiHours, 1, 720, 24)
	s.Retention.BluetoothDays = clampInt(s.Retention.BluetoothDays, 1, 365, 7)
	s.Retention.DiagDays = clampInt(s.Retention.DiagDays, 1, 3650, 90)

	if s.AlertRules == nil {
		s.AlertRules = d.AlertRules
	} else {
		for k, def := range d.AlertRules {
			rule, ok := s.AlertRules[k]
			if !ok {
				s.AlertRules[k] = def
				continue
			}
			if rule.Severity == "" {
				rule.Severity = def.Severity
			}
			if rule.CooldownSec < 0 {
				rule.CooldownSec = 0
			}
			if rule.CooldownSec > 86400 {
				rule.CooldownSec = 86400
			}
			s.AlertRules[k] = rule
		}
	}
	if !validClock(s.QuietHoursStart) {
		s.QuietHoursStart = "22:00"
	}
	if !validClock(s.QuietHoursEnd) {
		s.QuietHoursEnd = "07:00"
	}
	s.MonitoredInterfaces = cleanStrings(s.MonitoredInterfaces)
	s.AuthorizedSubnets = cleanStrings(s.AuthorizedSubnets)
}

func clampInt(v, lo, hi, def int) int {
	if v == 0 {
		return def
	}
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func validClock(s string) bool {
	if len(s) != 5 || s[2] != ':' {
		return false
	}
	for i, r := range s {
		if i == 2 {
			continue
		}
		if r < '0' || r > '9' {
			return false
		}
	}
	return s[0] < '2' || (s[0] == '2' && s[1] <= '3')
}

func cleanStrings(in []string) []string {
	out := make([]string, 0, len(in))
	seen := map[string]bool{}
	for _, v := range in {
		v = strings.TrimSpace(v)
		if v == "" || seen[v] {
			continue
		}
		seen[v] = true
		out = append(out, v)
	}
	return out
}
