// Package security contains explainable detection rules. Rules only use
// measurements collected by the monitoring service and never label ordinary
// activity as malicious without evidence.
package security

import (
	"fmt"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
)

// Rule identifiers.
const (
	RuleUnknownDevice       = "unknown_device_online"
	RuleNewDevice           = "new_device_discovered"
	RuleRandomizedMAC       = "new_randomized_mac"
	RuleWeakWifiSecurity    = "wifi_weak_security"
	RuleGatewayUnreachable  = "gateway_unreachable"
	RuleInternetUnreachable = "internet_unreachable"
	RuleHighLatency         = "high_latency"
	RulePacketLoss          = "packet_loss"
	RuleBandwidthSpike      = "bandwidth_spike"
)

// UnknownDeviceFinding reports an online device that the user has not trusted.
func UnknownDeviceFinding(d model.Device, networkName string) model.SecurityFinding {
	affected := networkName
	if affected == "" {
		affected = "local network"
	}
	return model.SecurityFinding{
		RuleID:      RuleUnknownDevice,
		Title:       "Unknown device online: " + d.Name,
		Description: fmt.Sprintf("A device that is not marked as trusted is online on %s. Recognition is based on neighbor table, scan, or router data; confirm whether it belongs to your household.", affected),
		Severity:    model.SeverityMedium,
		Confidence:  "high",
		Category:    "devices",
		DeviceID:    d.ID,
		NetworkID:   d.NetworkID,
		Affected:    d.Name + " on " + affected,
		Evidence: map[string]any{
			"ipv4": d.IPv4, "ipv6": d.IPv6, "mac": d.MAC, "hostname": d.Hostname,
			"manufacturer": d.Manufacturer, "connectionType": d.ConnectionType, "source": d.Source,
		},
		DetectionMethod: "Device inventory state (ARP/IPv6 neighbor table, authorized local scan, or authorized router client list)",
		Recommendation:  "If you recognize this device, mark it as trusted in Devices. If you do not recognize it, change your Wi-Fi password and review the client list on your router.",
		Status:          "open",
		Confirmed:       false,
	}
}

// NewDeviceFinding records a newly discovered device as an informational observation.
func NewDeviceFinding(d model.Device) model.SecurityFinding {
	return model.SecurityFinding{
		RuleID:      RuleNewDevice,
		Title:       "New device discovered: " + d.Name,
		Description: "A device was observed for the first time. This is an informational observation, not a threat indicator.",
		Severity:    model.SeverityInfo,
		Confidence:  "high",
		Category:    "devices",
		DeviceID:    d.ID,
		NetworkID:   d.NetworkID,
		Affected:    d.Name,
		Evidence: map[string]any{
			"ipv4": d.IPv4, "mac": d.MAC, "hostname": d.Hostname, "manufacturer": d.Manufacturer, "source": d.Source,
		},
		DetectionMethod: "First observation from device discovery (" + d.Source + ")",
		Recommendation:  "Confirm the device belongs to your home, then mark it as trusted.",
		Status:          "open",
		Confirmed:       true,
	}
}

// RandomizedMACFinding notes privacy-randomized MAC addresses.
func RandomizedMACFinding(d model.Device) model.SecurityFinding {
	return model.SecurityFinding{
		RuleID:          RuleRandomizedMAC,
		Title:           "Randomized MAC address: " + d.Name,
		Description:     "This device uses a locally administered (randomized) MAC address. Modern phones and laptops do this to protect privacy. The same device may appear as a new entry on other networks.",
		Severity:        model.SeverityInfo,
		Confidence:      "medium",
		Category:        "devices",
		DeviceID:        d.ID,
		NetworkID:       d.NetworkID,
		Affected:        d.Name,
		Evidence:        map[string]any{"mac": d.MAC, "ipv4": d.IPv4},
		DetectionMethod: "MAC address locally-administered bit check (IEEE 802)",
		Recommendation:  "No action is required. If you want stable identification on your own network, disable private Wi-Fi address for this network on the device.",
		Status:          "open",
		Confirmed:       true,
	}
}

// WeakWifiSecurityFinding reports an open or WEP-protected connected network.
func WeakWifiSecurityFinding(ssid, security, networkID, bssid string) model.SecurityFinding {
	name := ssid
	if name == "" {
		name = "the connected Wi-Fi network"
	}
	return model.SecurityFinding{
		RuleID:          RuleWeakWifiSecurity,
		Title:           "Weak Wi-Fi security on " + name,
		Description:     fmt.Sprintf("The connected access point reports %s. Open and WEP networks do not protect traffic from other nearby devices.", security),
		Severity:        model.SeverityHigh,
		Confidence:      "high",
		Category:        "wireless",
		NetworkID:       networkID,
		Affected:        name,
		Evidence:        map[string]any{"ssid": ssid, "bssid": bssid, "security": security},
		DetectionMethod: "Operating system Wi-Fi scan of the connected access point",
		Recommendation:  "Change the access point to WPA2-Personal or WPA3-Personal with a strong passphrase, then reconnect this computer.",
		Status:          "open",
		Confirmed:       true,
	}
}

// GatewayUnreachableFinding reports missing ICMP replies from the default gateway.
func GatewayUnreachableFinding(gateway string) model.SecurityFinding {
	return model.SecurityFinding{
		RuleID:          RuleGatewayUnreachable,
		Title:           "Gateway is not answering probes",
		Description:     fmt.Sprintf("The router at %s did not answer ICMP echo requests. Some routers block ping, so this is a potential concern unless internet checks also fail.", gateway),
		Severity:        model.SeverityHigh,
		Confidence:      "medium",
		Category:        "availability",
		Affected:        "Gateway " + gateway,
		Evidence:        map[string]any{"gateway": gateway},
		DetectionMethod: "Measured ICMP echo probes from this computer",
		Recommendation:  "Check the router's power and cables. If the internet works, your router simply blocks ping and no action is needed.",
		Status:          "open",
		Confirmed:       false,
	}
}

// InternetUnreachableFinding reports failing internet probes.
func InternetUnreachableFinding(detail string) model.SecurityFinding {
	return model.SecurityFinding{
		RuleID:          RuleInternetUnreachable,
		Title:           "Internet connectivity probe failed",
		Description:     "No replies were received from the public probe target 1.1.1.1. " + detail,
		Severity:        model.SeverityHigh,
		Confidence:      "medium",
		Category:        "availability",
		Affected:        "Internet connection",
		Evidence:        map[string]any{"target": "1.1.1.1", "detail": detail},
		DetectionMethod: "Measured ICMP echo probes from this computer",
		Recommendation:  "Check the router, modem, and ISP status. If the internet works normally, ICMP to public addresses may be blocked on this network.",
		Status:          "open",
		Confirmed:       false,
	}
}

// HighLatencyFinding reports measured latency above the configured threshold.
func HighLatencyFinding(latencyMs, threshold float64) model.SecurityFinding {
	return model.SecurityFinding{
		RuleID:          RuleHighLatency,
		Title:           "High internet latency",
		Description:     fmt.Sprintf("Average round-trip latency to 1.1.1.1 is %.0f ms, above the configured threshold of %.0f ms.", latencyMs, threshold),
		Severity:        model.SeverityLow,
		Confidence:      "high",
		Category:        "performance",
		Affected:        "Internet connection",
		Evidence:        map[string]any{"latencyMs": latencyMs, "thresholdMs": threshold, "target": "1.1.1.1"},
		DetectionMethod: "Measured ICMP echo probes from this computer",
		Recommendation:  "Check for large downloads or video streams, move closer to the access point, or contact the ISP if latency stays high on a wired connection.",
		Status:          "open",
		Confirmed:       true,
	}
}

// PacketLossFinding reports measured loss above the configured threshold.
func PacketLossFinding(lossPct, threshold float64) model.SecurityFinding {
	return model.SecurityFinding{
		RuleID:          RulePacketLoss,
		Title:           "Packet loss detected",
		Description:     fmt.Sprintf("%.0f%% of internet probes were lost, above the configured threshold of %.0f%%.", lossPct, threshold),
		Severity:        model.SeverityMedium,
		Confidence:      "high",
		Category:        "performance",
		Affected:        "Internet connection",
		Evidence:        map[string]any{"lossPct": lossPct, "thresholdPct": threshold, "target": "1.1.1.1"},
		DetectionMethod: "Measured ICMP echo probes from this computer",
		Recommendation:  "Test with an Ethernet cable to separate Wi-Fi problems from ISP problems. Check cables and router load.",
		Status:          "open",
		Confirmed:       true,
	}
}

// BandwidthSpikeFinding reports a device exceeding the bandwidth threshold rule.
func BandwidthSpikeFinding(d model.Device, bps, thresholdMbps float64) model.SecurityFinding {
	return model.SecurityFinding{
		RuleID:          RuleBandwidthSpike,
		Title:           "High bandwidth use: " + d.Name,
		Description:     fmt.Sprintf("%s is using %.1f Mbps, above the configured alert threshold of %.0f Mbps. High usage is not necessarily malicious.", d.Name, bps/1e6, thresholdMbps),
		Severity:        model.SeverityLow,
		Confidence:      "medium",
		Category:        "traffic",
		DeviceID:        d.ID,
		NetworkID:       d.NetworkID,
		Affected:        d.Name,
		Evidence:        map[string]any{"downloadBps": d.DownloadBps, "uploadBps": d.UploadBps, "thresholdMbps": thresholdMbps},
		DetectionMethod: "Measured per-device throughput compared with the configured bandwidth rule",
		Recommendation:  "Confirm that the activity is expected (backup, streaming, game download).",
		Status:          "open",
		Confirmed:       false,
	}
}
