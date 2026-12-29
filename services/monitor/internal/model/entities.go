package model

import "github.com/jonnybuildss/house-network/services/monitor/internal/platform"

// Severity levels shared by alerts and security findings.
const (
	SeverityInfo     = "info"
	SeverityLow      = "low"
	SeverityMedium   = "medium"
	SeverityHigh     = "high"
	SeverityCritical = "critical"
)

// Alert type identifiers.
const (
	AlertNewDevice            = "new_device"
	AlertUnknownDevice        = "unknown_device"
	AlertTrustedDeviceOffline = "trusted_device_offline"
	AlertTrustedDeviceOnline  = "trusted_device_online"
	AlertInternetLost         = "internet_lost"
	AlertInternetRestored     = "internet_restored"
	AlertGatewayUnreachable   = "gateway_unreachable"
	AlertHighLatency          = "high_latency"
	AlertPacketLoss           = "packet_loss"
	AlertBandwidthHigh        = "bandwidth_high"
	AlertDataUsageHigh        = "data_usage_high"
	AlertWeakWifiSignal       = "weak_wifi_signal"
	AlertWifiWeakSecurity     = "wifi_weak_security"
	AlertRouterUnreachable    = "router_unreachable"
	AlertBluetoothDevice      = "bluetooth_device"
	AlertMonitoringError      = "monitoring_error"
)

// NetworkProfile is a saved, authorized network that the user monitors.
type NetworkProfile struct {
	ID                string   `json:"id"`
	Name              string   `json:"name"`
	Kind              string   `json:"kind"`
	SSID              string   `json:"ssid"`
	BSSID             string   `json:"bssid"`
	Gateway           string   `json:"gateway"`
	Subnet            string   `json:"subnet"`
	SubnetMask        string   `json:"subnetMask"`
	CIDR              string   `json:"cidr"`
	DNS               []string `json:"dns"`
	Interface         string   `json:"interface"`
	ConnectionType    string   `json:"connectionType"`
	Security          string   `json:"security"`
	Signal            *float64 `json:"signal"`
	Icon              string   `json:"icon"`
	Color             string   `json:"color"`
	Monitored         bool     `json:"monitored"`
	AuthorizedSubnets []string `json:"authorizedSubnets"`
	RouterID          string   `json:"routerId"`
	IsActive          bool     `json:"isActive"`
	Detected          bool     `json:"detected"`
	Connected         bool     `json:"connected"`
	DeviceCount       int      `json:"deviceCount"`
	LastMonitoredAt   string   `json:"lastMonitoredAt"`
	CreatedAt         string   `json:"createdAt"`
	UpdatedAt         string   `json:"updatedAt"`
}

// ServicePort describes a service observed on a device.
type ServicePort struct {
	Port     int    `json:"port"`
	Protocol string `json:"protocol"`
	Service  string `json:"service"`
}

// Device is a discovered network device.
type Device struct {
	ID                string        `json:"id"`
	Name              string        `json:"name"`
	DisplayName       string        `json:"displayName"`
	Hostname          string        `json:"hostname"`
	Category          string        `json:"category"`
	Manufacturer      string        `json:"manufacturer"`
	Model             string        `json:"model"`
	OS                string        `json:"os"`
	IPv4              string        `json:"ipv4"`
	IPv6              string        `json:"ipv6"`
	MAC               string        `json:"mac"`
	NetworkID         string        `json:"networkId"`
	Subnet            string        `json:"subnet"`
	VLAN              string        `json:"vlan"`
	ConnectionType    string        `json:"connectionType"`
	AccessPoint       string        `json:"accessPoint"`
	Signal            *float64      `json:"signal"`
	Online            bool          `json:"online"`
	Trusted           bool          `json:"trusted"`
	Favorite          bool          `json:"favorite"`
	Notes             string        `json:"notes"`
	Tags              []string      `json:"tags"`
	CustomIcon        string        `json:"customIcon"`
	Source            string        `json:"source"`
	Confidence        string        `json:"confidence"`
	OpenServices      []ServicePort `json:"openServices"`
	DownloadBps       *float64      `json:"downloadBps"`
	UploadBps         *float64      `json:"uploadBps"`
	TotalRxBytes      uint64        `json:"totalRxBytes"`
	TotalTxBytes      uint64        `json:"totalTxBytes"`
	ActiveConnections *int          `json:"activeConnections"`
	FirstSeen         string        `json:"firstSeen"`
	LastSeen          string        `json:"lastSeen"`
	ConnectedSince    string        `json:"connectedSince"`
	LastIPChange      string        `json:"lastIpChange"`
	RandomizedMAC     bool          `json:"randomizedMac"`
	IsLocalHost       bool          `json:"isLocalHost"`
	RouterID          string        `json:"routerId"`
	UpdatedAt         string        `json:"updatedAt"`
}

// EffectiveName returns the best available label for a device.
func (d Device) EffectiveName() string {
	if d.DisplayName != "" {
		return d.DisplayName
	}
	if d.Hostname != "" {
		return d.Hostname
	}
	if d.Manufacturer != "" && d.Model != "" {
		return d.Manufacturer + " " + d.Model
	}
	if d.Manufacturer != "" {
		return d.Manufacturer + " device"
	}
	if d.IPv4 != "" {
		return "Unknown device (" + d.IPv4 + ")"
	}
	return "Unknown device"
}

// DevicePatch holds user-editable device fields.
type DevicePatch struct {
	DisplayName *string   `json:"displayName,omitempty"`
	Category    *string   `json:"category,omitempty"`
	Trusted     *bool     `json:"trusted,omitempty"`
	Favorite    *bool     `json:"favorite,omitempty"`
	Notes       *string   `json:"notes,omitempty"`
	Tags        *[]string `json:"tags,omitempty"`
	CustomIcon  *string   `json:"customIcon,omitempty"`
}

// TrafficPoint is one throughput sample.
type TrafficPoint struct {
	TS      string  `json:"ts"`
	RxBps   float64 `json:"rxBps"`
	TxBps   float64 `json:"txBps"`
	RxBytes uint64  `json:"rxBytes,omitempty"`
	TxBytes uint64  `json:"txBytes,omitempty"`
}

// TrafficSeries is a downsampled series for charts.
type TrafficSeries struct {
	Range      string         `json:"range"`
	Resolution string         `json:"resolution"`
	Points     []TrafficPoint `json:"points"`
	Source     string         `json:"source"`
}

// InterfaceLive is a live per-interface traffic reading.
type InterfaceLive struct {
	Name        string   `json:"name"`
	RxBps       float64  `json:"rxBps"`
	TxBps       float64  `json:"txBps"`
	RxBytes     uint64   `json:"rxBytes"`
	TxBytes     uint64   `json:"txBytes"`
	RxPackets   uint64   `json:"rxPackets"`
	TxPackets   uint64   `json:"txPackets"`
	Up          bool     `json:"up"`
	IsWireless  bool     `json:"isWireless"`
	SSID        string   `json:"ssid"`
	IPv4        []string `json:"ipv4"`
	Subnet      string   `json:"subnet"`
	IsDefault   bool     `json:"isDefault"`
	IsMonitored bool     `json:"isMonitored"`
	Source      string   `json:"source"`
}

// TrafficSummary aggregates traffic over a time range.
type TrafficSummary struct {
	Available         bool    `json:"available"`
	Range             string  `json:"range"`
	Resolution        string  `json:"resolution"`
	CurrentRxBps      float64 `json:"currentRxBps"`
	CurrentTxBps      float64 `json:"currentTxBps"`
	AvgRxBps          float64 `json:"avgRxBps"`
	AvgTxBps          float64 `json:"avgTxBps"`
	PeakRxBps         float64 `json:"peakRxBps"`
	PeakTxBps         float64 `json:"peakTxBps"`
	TotalRxBytes      uint64  `json:"totalRxBytes"`
	TotalTxBytes      uint64  `json:"totalTxBytes"`
	RxPackets         uint64  `json:"rxPackets"`
	TxPackets         uint64  `json:"txPackets"`
	PacketsPerSec     float64 `json:"packetsPerSec"`
	ActiveConnections int     `json:"activeConnections"`
	Samples           int     `json:"samples"`
	Source            string  `json:"source"`
	Interface         string  `json:"interface"`
	LastSampleAt      string  `json:"lastSampleAt"`
}

// ProtocolSlice is one slice of the protocol distribution.
type ProtocolSlice struct {
	Protocol string  `json:"protocol"`
	Count    int     `json:"count"`
	SharePct float64 `json:"sharePct"`
	Basis    string  `json:"basis"`
}

// InterfaceTrafficSummary aggregates traffic per interface over a range.
type InterfaceTrafficSummary struct {
	Interface string  `json:"interface"`
	RxBytes   uint64  `json:"rxBytes"`
	TxBytes   uint64  `json:"txBytes"`
	AvgRxBps  float64 `json:"avgRxBps"`
	AvgTxBps  float64 `json:"avgTxBps"`
	PeakRxBps float64 `json:"peakRxBps"`
	PeakTxBps float64 `json:"peakTxBps"`
	Source    string  `json:"source"`
}

// Connection is an observed network connection (metadata only, never payload).
type Connection struct {
	ID          string  `json:"id"`
	DeviceID    string  `json:"deviceId"`
	DeviceName  string  `json:"deviceName"`
	LocalIP     string  `json:"localIp"`
	LocalPort   int     `json:"localPort"`
	RemoteIP    string  `json:"remoteIp"`
	RemotePort  int     `json:"remotePort"`
	Protocol    string  `json:"protocol"`
	Service     string  `json:"service"`
	State       string  `json:"state"`
	ProcessName string  `json:"processName"`
	PID         int     `json:"pid"`
	Hostname    string  `json:"hostname"`
	Interface   string  `json:"interface"`
	Direction   string  `json:"direction"`
	BytesSent   *uint64 `json:"bytesSent"`
	BytesRecv   *uint64 `json:"bytesRecv"`
	FirstSeen   string  `json:"firstSeen"`
	LastSeen    string  `json:"lastSeen"`
	ClosedAt    string  `json:"closedAt,omitempty"`
	Active      bool    `json:"active"`
}

// WifiNetwork is one observed access point.
type WifiNetwork struct {
	SSID         string   `json:"ssid"`
	BSSID        string   `json:"bssid"`
	SignalDbm    *float64 `json:"signalDbm"`
	Quality      string   `json:"quality"`
	Channel      int      `json:"channel"`
	WidthMhz     int      `json:"widthMhz"`
	FrequencyMhz int      `json:"frequencyMhz"`
	Band         string   `json:"band"`
	Security     string   `json:"security"`
	Encryption   string   `json:"encryption"`
	Standard     string   `json:"standard"`
	Manufacturer string   `json:"manufacturer"`
	Connected    bool     `json:"connected"`
	Hidden       bool     `json:"hidden"`
	LastDetected string   `json:"lastDetected"`
}

// WifiScanResult is the latest Wi-Fi scan.
type WifiScanResult struct {
	ScannedAt     string        `json:"scannedAt"`
	Source        string        `json:"source"`
	Status        string        `json:"status"`
	Message       string        `json:"message"`
	Adapter       string        `json:"adapter"`
	ConnectedSSID string        `json:"connectedSsid"`
	Networks      []WifiNetwork `json:"networks"`
}

// ChannelStat is an estimated channel utilization entry.
type ChannelStat struct {
	Band                    string   `json:"band"`
	Channel                 int      `json:"channel"`
	FrequencyMhz            int      `json:"frequencyMhz"`
	Networks                int      `json:"networks"`
	StrongestDbm            *float64 `json:"strongestDbm"`
	EstimatedUtilizationPct float64  `json:"estimatedUtilizationPct"`
	Connected               bool     `json:"connected"`
}

// Recommendation is an actionable Wi-Fi suggestion derived from scan data.
type Recommendation struct {
	Severity string `json:"severity"`
	Title    string `json:"title"`
	Detail   string `json:"detail"`
}

// WifiAnalysis summarizes channel congestion estimates and advice.
type WifiAnalysis struct {
	Band            string           `json:"band"`
	Channels        []ChannelStat    `json:"channels"`
	Recommendations []Recommendation `json:"recommendations"`
	Method          string           `json:"method"`
}

// BluetoothDevice is one discovered Bluetooth device.
type BluetoothDevice struct {
	ID            string   `json:"id"`
	Name          string   `json:"name"`
	Address       string   `json:"address"`
	Type          string   `json:"type"`
	Manufacturer  string   `json:"manufacturer"`
	Protocol      string   `json:"protocol"`
	RSSI          *float64 `json:"rssi"`
	Connected     bool     `json:"connected"`
	Paired        bool     `json:"paired"`
	Discoverable  bool     `json:"discoverable"`
	Trusted       bool     `json:"trusted"`
	Services      []string `json:"services"`
	Battery       *int     `json:"battery"`
	FirstDetected string   `json:"firstDetected"`
	LastDetected  string   `json:"lastDetected"`
	Source        string   `json:"source"`
}

// BluetoothAdapter describes a local Bluetooth controller.
type BluetoothAdapter struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Address      string `json:"address"`
	Powered      bool   `json:"powered"`
	Discoverable bool   `json:"discoverable"`
}

// BluetoothScanResult is the latest Bluetooth scan state.
type BluetoothScanResult struct {
	ScannedAt string             `json:"scannedAt"`
	Source    string             `json:"source"`
	Status    string             `json:"status"`
	Message   string             `json:"message"`
	Scanning  bool               `json:"scanning"`
	Adapters  []BluetoothAdapter `json:"adapters"`
	Devices   []BluetoothDevice  `json:"devices"`
}

// BluetoothHistoryPoint is one RSSI reading.
type BluetoothHistoryPoint struct {
	TS   string  `json:"ts"`
	RSSI float64 `json:"rssi"`
}

// RouterAdapterInfo describes a router integration adapter.
type RouterAdapterInfo struct {
	Type         string   `json:"type"`
	Name         string   `json:"name"`
	Description  string   `json:"description"`
	Status       string   `json:"status"`
	Implemented  bool     `json:"implemented"`
	Capabilities []string `json:"capabilities"`
	Models       string   `json:"models"`
	Notes        string   `json:"notes"`
}

// RouterIntegration is a saved router connection (credentials live in the OS keychain).
type RouterIntegration struct {
	ID              string         `json:"id"`
	Name            string         `json:"name"`
	Type            string         `json:"type"`
	Address         string         `json:"address"`
	PollIntervalSec int            `json:"pollIntervalSec"`
	VerifyTLS       bool           `json:"verifyTls"`
	ReadOnly        bool           `json:"readOnly"`
	Enabled         bool           `json:"enabled"`
	State           string         `json:"state"`
	LastOkAt        string         `json:"lastOkAt"`
	LastError       string         `json:"lastError"`
	Capabilities    []string       `json:"capabilities"`
	Info            map[string]any `json:"info"`
	HasCredentials  bool           `json:"hasCredentials"`
	Username        string         `json:"username"`
	CreatedAt       string         `json:"createdAt"`
	UpdatedAt       string         `json:"updatedAt"`
}

// RouterTestResult is returned by a router connection test.
type RouterTestResult struct {
	OK           bool           `json:"ok"`
	Message      string         `json:"message"`
	LatencyMs    int64          `json:"latencyMs"`
	Capabilities []string       `json:"capabilities"`
	Info         map[string]any `json:"info"`
}

// RouterClient is a client learned from a router.
type RouterClient struct {
	MAC            string   `json:"mac"`
	IP             string   `json:"ip"`
	Hostname       string   `json:"hostname"`
	Online         bool     `json:"online"`
	Signal         *float64 `json:"signal"`
	RxBytes        *uint64  `json:"rxBytes"`
	TxBytes        *uint64  `json:"txBytes"`
	DownloadBps    *float64 `json:"downloadBps"`
	UploadBps      *float64 `json:"uploadBps"`
	ConnectionType string   `json:"connectionType"`
	Interface      string   `json:"interface"`
}

// FirewallRule is a firewall rule reported by an integration.
type FirewallRule struct {
	Name     string `json:"name"`
	Action   string `json:"action"`
	Protocol string `json:"protocol"`
	Source   string `json:"source"`
	Dest     string `json:"dest"`
	Port     string `json:"port"`
	Enabled  bool   `json:"enabled"`
}

// FirewallState is the firewall page payload.
type FirewallState struct {
	Supported       bool             `json:"supported"`
	IntegrationID   string           `json:"integrationId"`
	IntegrationName string           `json:"integrationName"`
	Vendor          string           `json:"vendor"`
	Reason          string           `json:"reason"`
	Status          string           `json:"status"`
	ReadOnly        bool             `json:"readOnly"`
	Rules           []FirewallRule   `json:"rules"`
	BlockedDevices  []RouterClient   `json:"blockedDevices"`
	PortForwards    []map[string]any `json:"portForwards"`
	Events          []map[string]any `json:"events"`
	Capabilities    []string         `json:"capabilities"`
}

// SecurityFinding is an explainable security observation.
type SecurityFinding struct {
	ID              string         `json:"id"`
	RuleID          string         `json:"ruleId"`
	Title           string         `json:"title"`
	Description     string         `json:"description"`
	Severity        string         `json:"severity"`
	Confidence      string         `json:"confidence"`
	Category        string         `json:"category"`
	DeviceID        string         `json:"deviceId"`
	DeviceName      string         `json:"deviceName"`
	NetworkID       string         `json:"networkId"`
	Affected        string         `json:"affected"`
	Evidence        map[string]any `json:"evidence"`
	DetectionMethod string         `json:"detectionMethod"`
	Recommendation  string         `json:"recommendation"`
	Status          string         `json:"status"`
	Confirmed       bool           `json:"confirmed"`
	DetectedAt      string         `json:"detectedAt"`
	UpdatedAt       string         `json:"updatedAt"`
}

// Alert is a user-facing notification generated from a real event.
type Alert struct {
	ID             string         `json:"id"`
	Type           string         `json:"type"`
	Severity       string         `json:"severity"`
	Title          string         `json:"title"`
	Message        string         `json:"message"`
	DeviceID       string         `json:"deviceId"`
	DeviceName     string         `json:"deviceName,omitempty"`
	NetworkID      string         `json:"networkId"`
	Status         string         `json:"status"`
	DedupeKey      string         `json:"-"`
	Count          int            `json:"count"`
	Evidence       map[string]any `json:"evidence"`
	CreatedAt      string         `json:"createdAt"`
	UpdatedAt      string         `json:"updatedAt"`
	AcknowledgedAt string         `json:"acknowledgedAt,omitempty"`
	ResolvedAt     string         `json:"resolvedAt,omitempty"`
}

// ActivityLog is one entry in the activity log.
type ActivityLog struct {
	ID        int64  `json:"id"`
	TS        string `json:"ts"`
	Category  string `json:"category"`
	Severity  string `json:"severity"`
	Source    string `json:"source"`
	DeviceID  string `json:"deviceId"`
	NetworkID string `json:"networkId"`
	Message   string `json:"message"`
	Details   string `json:"details"`
}

// Capability describes whether a feature is available and why.
type Capability struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Category string `json:"category"`
	Status   string `json:"status"`
	Detail   string `json:"detail"`
	Source   string `json:"source"`
	Setup    string `json:"setup,omitempty"`
}

// Capability status values.
const (
	CapAvailable        = "available"
	CapPartial          = "partial"
	CapPermissionNeeded = "permission_required"
	CapDependencyNeeded = "dependency_required"
	CapRouterRequired   = "router_required"
	CapUnsupportedOS    = "unsupported_os"
	CapUnsupportedHW    = "unsupported_hardware"
	CapUnavailable      = "unavailable"
	CapPlanned          = "planned"
)

// HealthItem is one explainable health check in the health summary.
type HealthItem struct {
	Label  string `json:"label"`
	Status string `json:"status"`
	Detail string `json:"detail"`
}

// HealthSnapshot is the latest network health measurement.
type HealthSnapshot struct {
	TS                string       `json:"ts"`
	Checked           bool         `json:"checked"`
	InternetAvailable *bool        `json:"internetAvailable"`
	GatewayAvailable  *bool        `json:"gatewayAvailable"`
	DNSAvailable      *bool        `json:"dnsAvailable"`
	LatencyMs         *float64     `json:"latencyMs"`
	PacketLossPct     *float64     `json:"packetLossPct"`
	JitterMs          *float64     `json:"jitterMs"`
	WifiSignalDbm     *float64     `json:"wifiSignalDbm"`
	WifiSSID          string       `json:"wifiSsid"`
	UptimeSec         int64        `json:"uptimeSec"`
	Outages           int          `json:"outages"`
	ChecksDisabled    bool         `json:"checksDisabled"`
	Items             []HealthItem `json:"items"`
	Source            string       `json:"source"`
}

// HealthPoint is a historical health sample.
type HealthPoint struct {
	TS         string   `json:"ts"`
	LatencyMs  *float64 `json:"latencyMs"`
	LossPct    *float64 `json:"lossPct"`
	InternetUp *bool    `json:"internetUp"`
	GatewayUp  *bool    `json:"gatewayUp"`
}

// MonitoringState is the live state of the monitoring service.
type MonitoringState struct {
	Paused       bool      `json:"paused"`
	LastTickAt   string    `json:"lastTickAt"`
	LastSampleAt string    `json:"lastSampleAt"`
	StartedAt    string    `json:"startedAt"`
	UptimeSec    int64     `json:"uptimeSec"`
	DiscoveryAt  string    `json:"discoveryAt"`
	WifiAt       string    `json:"wifiAt"`
	BluetoothAt  string    `json:"bluetoothAt"`
	RouterAt     string    `json:"routerAt"`
	Intensity    string    `json:"intensity"`
	Scan         ScanState `json:"scan"`
}

// ScanState reports active discovery status.
type ScanState struct {
	Running    bool   `json:"running"`
	Kind       string `json:"kind"`
	StartedAt  string `json:"startedAt"`
	FinishedAt string `json:"finishedAt"`
	Message    string `json:"message"`
	Scanned    int    `json:"scanned"`
	Found      int    `json:"found"`
	Total      int    `json:"total"`
}

// Counts are summary counters used across the UI.
type Counts struct {
	DevicesTotal      int  `json:"devicesTotal"`
	DevicesOnline     int  `json:"devicesOnline"`
	DevicesOffline    int  `json:"devicesOffline"`
	DevicesUnknown    int  `json:"devicesUnknown"`
	DevicesTrusted    int  `json:"devicesTrusted"`
	ActiveNetworks    int  `json:"activeNetworks"`
	ActiveConnections int  `json:"activeConnections"`
	ActiveAlerts      int  `json:"activeAlerts"`
	OpenFindings      int  `json:"openFindings"`
	CriticalFindings  int  `json:"criticalFindings"`
	BluetoothDevices  int  `json:"bluetoothDevices"`
	WifiNetworks      int  `json:"wifiNetworks"`
	Monitored         bool `json:"monitored"`
}

// LiveTick is pushed every sampling interval over SSE.
type LiveTick struct {
	TS         string          `json:"ts"`
	Totals     TrafficPoint    `json:"totals"`
	Interfaces []InterfaceLive `json:"interfaces"`
	Health     HealthSnapshot  `json:"health"`
	Monitoring MonitoringState `json:"monitoring"`
	Counts     Counts          `json:"counts"`
}

// TopConsumer is one entry in the bandwidth leaderboard.
type TopConsumer struct {
	DeviceID    string  `json:"deviceId"`
	Name        string  `json:"name"`
	IPv4        string  `json:"ipv4"`
	Category    string  `json:"category"`
	DownloadBps float64 `json:"downloadBps"`
	UploadBps   float64 `json:"uploadBps"`
	TotalBytes  uint64  `json:"totalBytes"`
	SharePct    float64 `json:"sharePct"`
	Source      string  `json:"source"`
	Available   bool    `json:"available"`
}

// NetworkSummary describes the active network for the overview page.
type NetworkSummary struct {
	NetworkID           string   `json:"networkId"`
	Name                string   `json:"name"`
	SSID                string   `json:"ssid"`
	BSSID               string   `json:"bssid"`
	Gateway             string   `json:"gateway"`
	LocalIP             string   `json:"localIp"`
	Subnet              string   `json:"subnet"`
	PublicIP            string   `json:"publicIp"`
	PublicIPCheckedAt   string   `json:"publicIpCheckedAt"`
	ISP                 string   `json:"isp"`
	ConnectionType      string   `json:"connectionType"`
	Interface           string   `json:"interface"`
	DNS                 []string `json:"dns"`
	Coverage            string   `json:"coverage"`
	MonitoringSources   []string `json:"monitoringSources"`
	MonitoredInterfaces []string `json:"monitoredInterfaces"`
}

// Overview is the payload for the Overview dashboard.
type Overview struct {
	TS                 string          `json:"ts"`
	Range              string          `json:"range"`
	Counts             Counts          `json:"counts"`
	Totals             TrafficPoint    `json:"totals"`
	Traffic            TrafficSummary  `json:"traffic"`
	Series             TrafficSeries   `json:"series"`
	Health             HealthSnapshot  `json:"health"`
	TopConsumers       []TopConsumer   `json:"topConsumers"`
	RecentActivity     []ActivityLog   `json:"recentActivity"`
	Summary            NetworkSummary  `json:"summary"`
	Monitoring         MonitoringState `json:"monitoring"`
	PerDeviceAvailable bool            `json:"perDeviceAvailable"`
}

// PingStats is the ping test result.
type PingStats struct {
	Target      string    `json:"target"`
	Count       int       `json:"count"`
	Sent        int       `json:"sent"`
	Received    int       `json:"received"`
	LossPct     float64   `json:"lossPct"`
	MinMs       float64   `json:"minMs"`
	AvgMs       float64   `json:"avgMs"`
	MaxMs       float64   `json:"maxMs"`
	StddevMs    float64   `json:"stddevMs"`
	JitterMs    float64   `json:"jitterMs"`
	TimesMs     []float64 `json:"timesMs"`
	Status      string    `json:"status"`
	Explanation string    `json:"explanation"`
	DurationMs  int64     `json:"durationMs"`
	Source      string    `json:"source"`
}

// TracerouteHop is one hop in a traceroute.
type TracerouteHop struct {
	Hop      int       `json:"hop"`
	IP       string    `json:"ip"`
	Hostname string    `json:"hostname"`
	TimesMs  []float64 `json:"timesMs"`
	Timeout  bool      `json:"timeout"`
}

// TracerouteResult is the traceroute tool result.
type TracerouteResult struct {
	Target      string          `json:"target"`
	Hops        []TracerouteHop `json:"hops"`
	Status      string          `json:"status"`
	Explanation string          `json:"explanation"`
	DurationMs  int64           `json:"durationMs"`
	Raw         string          `json:"-"`
}

// DNSRecord is one DNS answer.
type DNSRecord struct {
	Type     string `json:"type"`
	Value    string `json:"value"`
	TTL      uint32 `json:"ttl,omitempty"`
	Priority uint16 `json:"priority,omitempty"`
}

// DNSResult is a DNS lookup result.
type DNSResult struct {
	Name        string      `json:"name"`
	Type        string      `json:"type"`
	Records     []DNSRecord `json:"records"`
	DurationMs  int64       `json:"durationMs"`
	Resolver    string      `json:"resolver"`
	Status      string      `json:"status"`
	Explanation string      `json:"explanation"`
}

// SpeedTestResult is one stored speed test.
type SpeedTestResult struct {
	ID            string   `json:"id"`
	TS            string   `json:"ts"`
	Server        string   `json:"server"`
	External      bool     `json:"external"`
	DownloadBps   float64  `json:"downloadBps"`
	UploadBps     float64  `json:"uploadBps"`
	LatencyMs     float64  `json:"latencyMs"`
	JitterMs      float64  `json:"jitterMs"`
	PacketLossPct *float64 `json:"packetLossPct"`
	Status        string   `json:"status"`
	Error         string   `json:"error,omitempty"`
	BytesDown     uint64   `json:"bytesDown,omitempty"`
	BytesUp       uint64   `json:"bytesUp,omitempty"`
}

// CheckItem is one network check result.
type CheckItem struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Status      string  `json:"status"`
	Detail      string  `json:"detail"`
	Explanation string  `json:"explanation"`
	LatencyMs   float64 `json:"latencyMs"`
	Source      string  `json:"source"`
	Target      string  `json:"target"`
}

// ChecksResult is the full checks payload.
type ChecksResult struct {
	TS    string      `json:"ts"`
	Items []CheckItem `json:"items"`
}

// IperfResult is the local throughput test result.
type IperfResult struct {
	Available   bool    `json:"available"`
	Binary      string  `json:"binary"`
	Message     string  `json:"message"`
	Host        string  `json:"host"`
	DownloadBps float64 `json:"downloadBps"`
	UploadBps   float64 `json:"uploadBps"`
	Status      string  `json:"status"`
}

// DiagnosticResult is a stored diagnostic run.
type DiagnosticResult struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	Target     string `json:"target"`
	TS         string `json:"ts"`
	Status     string `json:"status"`
	Summary    string `json:"summary"`
	DurationMs int64  `json:"durationMs"`
	Data       any    `json:"data"`
}

// MapLayout is a saved topology layout.
type MapLayout struct {
	ID        string         `json:"id"`
	Name      string         `json:"name"`
	Data      map[string]any `json:"data"`
	UpdatedAt string         `json:"updatedAt"`
}

// SystemInfo is the detailed system diagnostic payload.
type SystemInfo struct {
	Version         string                   `json:"version"`
	BackendVersion  string                   `json:"backendVersion"`
	OS              string                   `json:"os"`
	Arch            string                   `json:"arch"`
	Hostname        string                   `json:"hostname"`
	CPUUsagePct     float64                  `json:"cpuUsagePct"`
	CPUCores        int                      `json:"cpuCores"`
	MemUsedBytes    uint64                   `json:"memUsedBytes"`
	MemTotalBytes   uint64                   `json:"memTotalBytes"`
	ProcessMemBytes uint64                   `json:"processMemBytes"`
	UptimeSec       int64                    `json:"uptimeSec"`
	DataDir         string                   `json:"dataDir"`
	DBPath          string                   `json:"dbPath"`
	DBSizeBytes     int64                    `json:"dbSizeBytes"`
	DBStatus        string                   `json:"dbStatus"`
	SchemaVersion   int                      `json:"schemaVersion"`
	Elevated        bool                     `json:"elevated"`
	Dependencies    map[string]bool          `json:"dependencies"`
	Permissions     []PermissionInfo         `json:"permissions"`
	Capabilities    []Capability             `json:"capabilities"`
	Interfaces      []platform.InterfaceInfo `json:"interfaces"`
	KeyringStatus   string                   `json:"keyringStatus"`
}

// PermissionInfo describes one OS permission requirement.
type PermissionInfo struct {
	Name   string `json:"name"`
	Status string `json:"status"`
	Detail string `json:"detail"`
	Setup  string `json:"setup,omitempty"`
}

// Bootstrap is returned by GET /bootstrap.
type Bootstrap struct {
	TS             string                   `json:"ts"`
	Version        string                   `json:"version"`
	OS             string                   `json:"os"`
	Arch           string                   `json:"arch"`
	Hostname       string                   `json:"hostname"`
	OnboardingDone bool                     `json:"onboardingDone"`
	Interfaces     []platform.InterfaceInfo `json:"interfaces"`
	Networks       []NetworkProfile         `json:"networks"`
	Settings       Settings                 `json:"settings"`
	Capabilities   []Capability             `json:"capabilities"`
	Counts         Counts                   `json:"counts"`
	Monitoring     MonitoringState          `json:"monitoring"`
	Health         HealthSnapshot           `json:"health"`
	RouterAdapters []RouterAdapterInfo      `json:"routerAdapters"`
	IsDesktop      bool                     `json:"isDesktop"`
	KeyringStatus  string                   `json:"keyringStatus"`
}
