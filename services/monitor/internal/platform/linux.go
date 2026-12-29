//go:build linux

package platform

import (
	"bufio"
	"context"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func isElevated() bool { return os.Geteuid() == 0 }

func wirelessInterfaces() map[string]bool {
	res := map[string]bool{}
	entries, err := os.ReadDir("/sys/class/net")
	if err != nil {
		return res
	}
	for _, e := range entries {
		if _, err := os.Stat(filepath.Join("/sys/class/net", e.Name(), "wireless")); err == nil {
			res[e.Name()] = true
		}
	}
	return res
}

// DefaultRoute parses `ip route show default` (falling back to `netstat -rn`).
func DefaultRoute() Route {
	if out, err := Run(context.Background(), 3*time.Second, "ip", "route", "show", "default"); err == nil {
		for _, line := range strings.Split(out.Stdout, "\n") {
			fields := strings.Fields(line)
			var gw, dev string
			for i := 0; i < len(fields)-1; i++ {
				switch fields[i] {
				case "via":
					gw = fields[i+1]
				case "dev":
					dev = fields[i+1]
				}
			}
			if gw != "" && dev != "" {
				return Route{Gateway: gw, Interface: dev}
			}
		}
	}
	if out, err := Run(context.Background(), 3*time.Second, "netstat", "-rn"); err == nil {
		for _, line := range strings.Split(out.Stdout, "\n") {
			fields := strings.Fields(line)
			if len(fields) >= 8 && fields[0] == "0.0.0.0" {
				if net.ParseIP(fields[1]) != nil {
					return Route{Gateway: fields[1], Interface: fields[7]}
				}
			}
		}
	}
	return Route{}
}

// DNSServers parses /etc/resolv.conf.
func DNSServers() []string {
	servers := []string{}
	f, err := os.Open("/etc/resolv.conf")
	if err != nil {
		return servers
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) >= 2 && fields[0] == "nameserver" && net.ParseIP(fields[1]) != nil {
			servers = append(servers, fields[1])
		}
	}
	return servers
}

// ConnectedSSID returns the SSID for a wireless interface using common tools.
func ConnectedSSID(iface string) string {
	for _, tool := range [][]string{
		{"iwgetid", "-r", iface},
		{"iw", "dev", iface, "link"},
	} {
		out, err := Run(context.Background(), 3*time.Second, tool[0], tool[1:]...)
		if err != nil {
			continue
		}
		if tool[0] == "iwgetid" {
			if s := strings.TrimSpace(out.Stdout); s != "" {
				return s
			}
			continue
		}
		for _, line := range strings.Split(out.Stdout, "\n") {
			if strings.HasPrefix(strings.TrimSpace(line), "SSID:") {
				return strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line), "SSID:"))
			}
		}
	}
	return ""
}

func pingArgs(host string, count, timeoutSec int) []string {
	args := []string{"-c", itoa(count), "-W", itoa(timeoutSec), "-n"}
	if count > 1 {
		args = append(args, "-i", "0.5")
	}
	return append(args, host)
}

func tracerouteArgs(host string, maxHops int) []string {
	return []string{"-w", "1", "-q", "1", "-m", itoa(maxHops), "-n", host}
}

func routingTableCmd() (string, []string) {
	return "ip", []string{"route", "show"}
}

func arpTableArgs() []string { return []string{"-an"} }

func isIPv4(s string) bool {
	return net.ParseIP(s) != nil && strings.Contains(s, ".")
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
