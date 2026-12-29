// Package platform isolates operating-system specific networking details
// behind small adapters. Every command is executed directly (never through a
// shell) with explicit timeouts.
package platform

import (
	"context"
	"errors"
	"net"
	"os/exec"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// ExecResult captures the output of an external command.
type ExecResult struct {
	Stdout     string
	Stderr     string
	ExitCode   int
	DurationMs int64
}

// Run executes a command directly with a timeout. A non-zero exit status is
// returned in ExecResult.ExitCode with a nil error, because tools such as ping
// and traceroute use exit codes to report partial results.
func Run(ctx context.Context, timeout time.Duration, name string, args ...string) (ExecResult, error) {
	path, err := exec.LookPath(name)
	if err != nil {
		return ExecResult{ExitCode: -1}, &DependencyError{Name: name}
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	cmd := exec.CommandContext(cctx, path, args...)
	var out, errBuf strings.Builder
	cmd.Stdout = &out
	cmd.Stderr = &errBuf
	start := time.Now()
	err = cmd.Run()
	res := ExecResult{Stdout: out.String(), Stderr: errBuf.String(), DurationMs: time.Since(start).Milliseconds()}
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			res.ExitCode = exitErr.ExitCode()
			return res, nil
		}
		if cctx.Err() == context.DeadlineExceeded {
			res.ExitCode = -1
			return res, context.DeadlineExceeded
		}
		res.ExitCode = -1
		return res, err
	}
	return res, nil
}

// DependencyError reports a missing optional tool.
type DependencyError struct{ Name string }

func (e *DependencyError) Error() string { return e.Name + " is not installed" }

// HasTool reports whether an executable is available on PATH.
func HasTool(name string) bool {
	_, err := exec.LookPath(name)
	return err == nil
}

// InterfaceInfo is the API representation of a network interface.
type InterfaceInfo struct {
	Name           string   `json:"name"`
	HardwareAddr   string   `json:"hardwareAddr"`
	MTU            int      `json:"mtu"`
	Flags          []string `json:"flags"`
	Up             bool     `json:"up"`
	Loopback       bool     `json:"loopback"`
	IPv4           []string `json:"ipv4"`
	IPv6           []string `json:"ipv6"`
	IsWireless     bool     `json:"isWireless"`
	IsDefault      bool     `json:"isDefault"`
	DefaultGateway string   `json:"defaultGateway,omitempty"`
	SSID           string   `json:"ssid,omitempty"`
	Subnet         string   `json:"subnet,omitempty"`
	Mask           string   `json:"mask,omitempty"`
	DNS            []string `json:"dns,omitempty"`
	RxBytes        uint64   `json:"rxBytes"`
	TxBytes        uint64   `json:"txBytes"`
	RxBps          float64  `json:"rxBps"`
	TxBps          float64  `json:"txBps"`
	SpeedMbps      int      `json:"speedMbps,omitempty"`
	IsVPN          bool     `json:"isVPN"`
	Source         string   `json:"source"`
}

// Route describes the IPv4 default route.
type Route struct {
	Gateway   string
	Interface string
}

// DetectInterfaces discovers network interfaces and enriches them with default
// route, DNS, and wireless metadata from the operating system.
func DetectInterfaces() []InterfaceInfo {
	ifaces, err := net.Interfaces()
	if err != nil {
		return []InterfaceInfo{}
	}
	route := DefaultRoute()
	dns := DNSServers()
	wl := wirelessInterfaces()

	out := make([]InterfaceInfo, 0, len(ifaces))
	for _, iface := range ifaces {
		info := InterfaceInfo{
			Name:         iface.Name,
			HardwareAddr: strings.ToUpper(iface.HardwareAddr.String()),
			MTU:          iface.MTU,
			Up:           iface.Flags&net.FlagUp != 0,
			Loopback:     iface.Flags&net.FlagLoopback != 0,
			IPv4:         []string{},
			IPv6:         []string{},
			Flags:        flagNames(iface.Flags),
			IsWireless:   wl[iface.Name],
			DNS:          dns,
			IsVPN:        isVPNInterface(iface.Name),
			Source:       "measured",
		}
		addrs, err := iface.Addrs()
		if err == nil {
			for _, addr := range addrs {
				ipNet, ok := addr.(*net.IPNet)
				if !ok {
					continue
				}
				if v4 := ipNet.IP.To4(); v4 != nil {
					info.IPv4 = append(info.IPv4, v4.String())
					if info.Subnet == "" && !v4.IsLoopback() && !v4.IsLinkLocalUnicast() {
						info.Subnet = NetworkCIDR(ipNet)
						info.Mask = net.IP(ipNet.Mask).String()
					}
				} else if v6 := ipNet.IP.To16(); v6 != nil && !v6.IsLoopback() {
					info.IPv6 = append(info.IPv6, v6.String())
				}
			}
		}
		if route.Interface == iface.Name && route.Gateway != "" {
			info.IsDefault = true
			info.DefaultGateway = route.Gateway
		}
		if info.IsWireless && info.Up {
			info.SSID = ConnectedSSID(iface.Name)
		}
		out = append(out, info)
	}
	return out
}

// NetworkCIDR returns the network address in CIDR notation for an IP network.
func NetworkCIDR(n *net.IPNet) string {
	if n == nil {
		return ""
	}
	ip := n.IP.Mask(n.Mask)
	if ip == nil {
		return ""
	}
	ones, _ := n.Mask.Size()
	if ip4 := ip.To4(); ip4 != nil {
		return ip4.String() + "/" + strconv.Itoa(ones)
	}
	return ip.String() + "/" + strconv.Itoa(ones)
}

// ParseCIDR returns the canonical network CIDR for an address in CIDR form.
func ParseCIDR(cidr string) (string, string, error) {
	_, ipNet, err := net.ParseCIDR(strings.TrimSpace(cidr))
	if err != nil {
		return "", "", err
	}
	return NetworkCIDR(ipNet), net.IP(ipNet.Mask).String(), nil
}

// PrimaryIPv4 returns the first usable IPv4 address of the default interface,
// falling back to any non-loopback interface.
func PrimaryIPv4(ifaces []InterfaceInfo) (ifaceName, ip string) {
	for _, i := range ifaces {
		if i.IsDefault && i.Up && len(i.IPv4) > 0 && !i.IsVPN {
			return i.Name, i.IPv4[0]
		}
	}
	for _, i := range ifaces {
		if i.Loopback || !i.Up || i.IsVPN || len(i.IPv4) == 0 {
			continue
		}
		for _, ip := range i.IPv4 {
			if !strings.HasPrefix(ip, "169.254.") && !strings.HasPrefix(ip, "192.0.0.") {
				return i.Name, ip
			}
		}
	}
	return "", ""
}

func flagNames(f net.Flags) []string {
	names := make([]string, 0, 6)
	if f&net.FlagUp != 0 {
		names = append(names, "up")
	}
	if f&net.FlagBroadcast != 0 {
		names = append(names, "broadcast")
	}
	if f&net.FlagLoopback != 0 {
		names = append(names, "loopback")
	}
	if f&net.FlagPointToPoint != 0 {
		names = append(names, "pointtopoint")
	}
	if f&net.FlagMulticast != 0 {
		names = append(names, "multicast")
	}
	if f&net.FlagRunning != 0 {
		names = append(names, "running")
	}
	return names
}

func isVPNInterface(name string) bool {
	lower := strings.ToLower(name)
	for _, prefix := range []string{"utun", "tun", "tap", "wg", "tailscale", "zt", "ppp", "ipsec", "gif", "stf"} {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	return false
}

// IsLoopbackHost checks whether a host string refers to the local machine.
func IsLoopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	if ip := net.ParseIP(host); ip != nil {
		return ip.IsLoopback()
	}
	return false
}

// IsElevated reports whether the current process has administrator/root privileges.
func IsElevated() bool { return isElevated() }

// PingArgs returns the OS-specific arguments for a ping command.
func PingArgs(host string, count, timeoutSec int) []string { return pingArgs(host, count, timeoutSec) }

// TracerouteArgs returns the OS-specific arguments for a traceroute command.
func TracerouteArgs(host string, maxHops int) []string { return tracerouteArgs(host, maxHops) }

// RoutingTable returns the raw OS routing table output.
func RoutingTable() (ExecResult, error) {
	name, args := routingTableCmd()
	return Run(context.Background(), 6*time.Second, name, args...)
}

// ARPTable returns the raw OS ARP table output.
func ARPTable() (ExecResult, error) {
	return Run(context.Background(), 5*time.Second, "arp", arpTableArgs()...)
}

// OSName returns a human-readable operating system name.
func OSName() string {
	switch runtime.GOOS {
	case "darwin":
		return "macOS"
	case "windows":
		return "Windows"
	case "linux":
		return "Linux"
	default:
		return runtime.GOOS
	}
}

// CurrentOS returns the Go operating system identifier.
func CurrentOS() string { return runtime.GOOS }

// CurrentArch returns the Go processor architecture.
func CurrentArch() string { return runtime.GOARCH }

var rttRe = regexp.MustCompile(`(?i)time[=<]\s*([0-9]+(?:\.[0-9]+)?)\s*ms`)

// ParsePingOutput extracts individual round-trip times and packet loss from
// macOS, Linux, or Windows ping output.
func ParsePingOutput(out string) (timesMs []float64, lossPct float64, ok bool) {
	matches := rttRe.FindAllStringSubmatch(out, -1)
	for _, m := range matches {
		if v, err := strconv.ParseFloat(m[1], 64); err == nil {
			timesMs = append(timesMs, v)
		}
	}
	lossRe := regexp.MustCompile(`(?i)([0-9]+(?:\.[0-9]+)?)%\s*(?:packet\s*)?loss`)
	if m := lossRe.FindStringSubmatch(out); len(m) == 2 {
		if v, err := strconv.ParseFloat(m[1], 64); err == nil {
			lossPct = v
			ok = true
		}
	}
	if !ok && len(timesMs) > 0 {
		ok = true
		lossPct = 0
	}
	return timesMs, lossPct, ok
}
