//go:build windows

package platform

import (
	"context"
	"net"
	"regexp"
	"strings"
	"time"

	"golang.org/x/sys/windows"
)

func isElevated() bool {
	return windows.GetCurrentProcessToken().IsElevated()
}

func wirelessInterfaces() map[string]bool {
	res := map[string]bool{}
	out, err := Run(context.Background(), 4*time.Second, "netsh", "wlan", "show", "interfaces")
	if err == nil {
		for _, line := range strings.Split(out.Stdout, "\n") {
			trimmed := strings.TrimSpace(line)
			if strings.HasPrefix(trimmed, "Name") && strings.Contains(trimmed, ":") {
				parts := strings.SplitN(trimmed, ":", 2)
				if name := strings.TrimSpace(parts[1]); name != "" {
					res[name] = true
				}
			}
		}
	}
	ifaces, _ := net.Interfaces()
	for _, iface := range ifaces {
		lower := strings.ToLower(iface.Name)
		if strings.Contains(lower, "wi-fi") || strings.Contains(lower, "wlan") || strings.Contains(lower, "wireless") {
			res[iface.Name] = true
		}
	}
	return res
}

// DefaultRoute parses `route print -4` for the IPv4 default route.
func DefaultRoute() Route {
	out, err := Run(context.Background(), 4*time.Second, "route", "print", "-4")
	if err != nil {
		return Route{}
	}
	for _, line := range strings.Split(out.Stdout, "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 4 && fields[0] == "0.0.0.0" && fields[1] == "0.0.0.0" && isIPv4(fields[2]) {
			ifaceName := fields[3]
			if idx, err := parseUint(fields[3]); err == nil {
				ifaces, _ := net.Interfaces()
				for _, iface := range ifaces {
					if iface.Index == int(idx) {
						ifaceName = iface.Name
						break
					}
				}
			}
			return Route{Gateway: fields[2], Interface: ifaceName}
		}
	}
	return Route{}
}

// DNSServers parses `ipconfig /all` for DNS servers.
func DNSServers() []string {
	out, err := Run(context.Background(), 5*time.Second, "ipconfig", "/all")
	if err != nil {
		return []string{}
	}
	seen := map[string]bool{}
	servers := []string{}
	lines := strings.Split(out.Stdout, "\n")
	capture := false
	ipRe := regexp.MustCompile(`\b(\d{1,3}(?:\.\d{1,3}){3})\b`)
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.Contains(trimmed, "DNS Servers") {
			capture = true
			if m := ipRe.FindString(trimmed); m != "" && !seen[m] {
				seen[m] = true
				servers = append(servers, m)
			}
			continue
		}
		if capture {
			fields := strings.Fields(trimmed)
			if len(fields) > 0 && strings.Contains(trimmed, ":") && !ipRe.MatchString(fields[len(fields)-1]) {
				capture = false
				continue
			}
			if m := ipRe.FindString(trimmed); m != "" && !strings.HasPrefix(trimmed, " ") && len(servers) > 0 {
				if !seen[m] {
					seen[m] = true
					servers = append(servers, m)
				}
				continue
			}
			if len(fields) > 0 && strings.Contains(trimmed, ":") {
				capture = false
			}
		}
	}
	return servers
}

// ConnectedSSID parses `netsh wlan show interfaces` for the connected SSID.
func ConnectedSSID(iface string) string {
	out, err := Run(context.Background(), 4*time.Second, "netsh", "wlan", "show", "interfaces")
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(out.Stdout, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "SSID") && !strings.HasPrefix(trimmed, "BSSID") && strings.Contains(trimmed, ":") {
			parts := strings.SplitN(trimmed, ":", 2)
			if strings.TrimSpace(parts[0]) == "SSID" {
				return strings.TrimSpace(parts[1])
			}
		}
	}
	return ""
}

func pingArgs(host string, count, timeoutSec int) []string {
	return []string{"-n", itoa(count), "-w", itoa(timeoutSec * 1000), host}
}

func tracerouteArgs(host string, maxHops int) []string {
	return []string{"-d", "-w", "1000", "-h", itoa(maxHops), host}
}

func routingTableCmd() (string, []string) {
	return "route", []string{"print", "-4"}
}

func arpTableArgs() []string { return []string{"-a"} }

func isIPv4(s string) bool {
	ip := net.ParseIP(s)
	return ip != nil && strings.Contains(s, ".")
}

func parseUint(s string) (uint64, error) {
	var v uint64
	for _, r := range s {
		if r < '0' || r > '9' {
			return 0, &net.AddrError{Err: "not a number", Addr: s}
		}
		v = v*10 + uint64(r-'0')
	}
	return v, nil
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
