//go:build darwin

package platform

import (
	"context"
	"os"
	"regexp"
	"strings"
	"time"
)

func isElevated() bool { return os.Geteuid() == 0 }

func wirelessInterfaces() map[string]bool {
	res := map[string]bool{}
	out, err := Run(context.Background(), 4*time.Second, "networksetup", "-listallhardwareports")
	if err != nil {
		return res
	}
	lines := strings.Split(out.Stdout, "\n")
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "Hardware Port:") &&
			(strings.Contains(trimmed, "Wi-Fi") || strings.Contains(trimmed, "AirPort")) {
			if i+1 < len(lines) {
				dev := strings.TrimSpace(lines[i+1])
				if strings.HasPrefix(dev, "Device:") {
					name := strings.TrimSpace(strings.TrimPrefix(dev, "Device:"))
					if name != "" {
						res[name] = true
					}
				}
			}
		}
	}
	return res
}

// DefaultRoute parses `netstat -rn -f inet` for the IPv4 default gateway.
func DefaultRoute() Route {
	out, err := Run(context.Background(), 4*time.Second, "netstat", "-rn", "-f", "inet")
	if err != nil {
		return Route{}
	}
	return parseDefaultRoute(out.Stdout)
}

// parseDefaultRoute extracts the gateway and interface from netstat output.
// Example line: "default            192.168.1.254      UGScg                 en0".
// The interface name is the last column (the column before it is the flags).
func parseDefaultRoute(output string) Route {
	for _, line := range strings.Split(output, "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 4 && fields[0] == "default" && isIPv4(fields[1]) {
			return Route{Gateway: fields[1], Interface: fields[len(fields)-1]}
		}
	}
	return Route{}
}

// DNSServers parses `scutil --dns`.
func DNSServers() []string {
	out, err := Run(context.Background(), 4*time.Second, "scutil", "--dns")
	if err != nil {
		return []string{}
	}
	seen := map[string]bool{}
	servers := []string{}
	re := regexp.MustCompile(`nameserver\[\d+\]\s*:\s*(\S+)`)
	for _, m := range re.FindAllStringSubmatch(out.Stdout, -1) {
		if len(m) == 2 && !seen[m[1]] && !strings.Contains(m[1], ":") {
			seen[m[1]] = true
			servers = append(servers, m[1])
		}
	}
	return servers
}

// ConnectedSSID returns the SSID associated with a wireless interface.
func ConnectedSSID(iface string) string {
	out, err := Run(context.Background(), 4*time.Second, "networksetup", "-getairportnetwork", iface)
	if err != nil {
		return ""
	}
	const prefix = "Current Wi-Fi Network:"
	line := strings.TrimSpace(out.Stdout)
	if strings.HasPrefix(line, prefix) {
		return strings.TrimSpace(strings.TrimPrefix(line, prefix))
	}
	return ""
}

func pingArgs(host string, count, timeoutSec int) []string {
	return []string{"-c", itoa(count), "-W", itoa(timeoutSec * 1000), host}
}

func tracerouteArgs(host string, maxHops int) []string {
	return []string{"-w", "1", "-q", "1", "-m", itoa(maxHops), host}
}

func routingTableCmd() (string, []string) {
	return "netstat", []string{"-rn", "-f", "inet"}
}

func arpTableArgs() []string { return []string{"-an"} }

func isIPv4(s string) bool {
	parts := strings.Split(s, ".")
	if len(parts) != 4 {
		return false
	}
	for _, p := range parts {
		if p == "" || len(p) > 3 {
			return false
		}
		for _, r := range p {
			if r < '0' || r > '9' {
				return false
			}
		}
	}
	return true
}

func itoa(v int) string {
	if v == 0 {
		return "0"
	}
	neg := v < 0
	if neg {
		v = -v
	}
	var b [20]byte
	i := len(b)
	for v > 0 {
		i--
		b[i] = byte('0' + v%10)
		v /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}
