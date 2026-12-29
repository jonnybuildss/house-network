// Package discovery finds devices on authorized local networks using ARP,
// IPv6 neighbor discovery, authorized TCP probes, and reverse DNS.
package discovery

import (
	"context"
	"errors"
	"fmt"
	"net"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

// Entry is one neighbor table entry.
type Entry struct {
	IP        string `json:"ip"`
	MAC       string `json:"mac"`
	Interface string `json:"interface,omitempty"`
	IPv6      bool   `json:"ipv6,omitempty"`
}

var (
	arpUnixRe = regexp.MustCompile(`\(([0-9a-fA-F:.]+)\) at ([0-9a-fA-F:]{11,17}) on (\S+)`)
	arpWinRe  = regexp.MustCompile(`(?m)^\s*(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-fA-F]{2}(?:-[0-9a-fA-F]{2}){5})\s+(\S+)`)
)

// NormalizeMACLoose accepts single-digit groups (as printed by BSD arp) and
// dash-separated MACs.
func NormalizeMACLoose(s string) string {
	s = strings.TrimSpace(strings.ToLower(s))
	if s == "" || s == "(incomplete)" {
		return ""
	}
	parts := strings.FieldsFunc(s, func(r rune) bool { return r == ':' || r == '-' })
	if len(parts) != 6 {
		return oui.NormalizeMAC(s)
	}
	var out []string
	for _, p := range parts {
		if len(p) == 0 || len(p) > 2 {
			return ""
		}
		for _, r := range p {
			if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f')) {
				return ""
			}
		}
		if len(p) == 1 {
			p = "0" + p
		}
		out = append(out, strings.ToUpper(p))
	}
	return strings.Join(out, ":")
}

// ParseARP parses macOS/Linux `arp -an` and Windows `arp -a` output.
func ParseARP(output string) []Entry {
	seen := map[string]bool{}
	out := []Entry{}
	for _, m := range arpUnixRe.FindAllStringSubmatch(output, -1) {
		ip := net.ParseIP(m[1])
		mac := NormalizeMACLoose(m[2])
		if ip == nil || mac == "" || !usableMAC(mac) {
			continue
		}
		key := mac + "|" + m[1]
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, Entry{IP: ip.String(), MAC: mac, Interface: m[3]})
	}
	for _, m := range arpWinRe.FindAllStringSubmatch(output, -1) {
		ip := net.ParseIP(m[1])
		mac := NormalizeMACLoose(m[2])
		if ip == nil || mac == "" || !usableMAC(mac) || ip.IsMulticast() || ip.IsUnspecified() {
			continue
		}
		key := mac + "|" + m[1]
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, Entry{IP: ip.String(), MAC: mac})
	}
	return out
}

// ParseNDP parses macOS `ndp -an` and Linux `ip -6 neigh show` output.
func ParseNDP(output string) []Entry {
	out := []Entry{}
	seen := map[string]bool{}
	for _, line := range strings.Split(output, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 3 {
			continue
		}
		var ipStr, macStr, iface string
		if strings.Contains(line, "lladdr") && strings.Contains(line, "dev") {
			// Linux: fe80::1 dev eth0 lladdr 00:11:22:33:44:55 router REACHABLE
			if strings.Contains(line, "router") || strings.Contains(line, "FAILED") || strings.Contains(line, "INCOMPLETE") {
				continue
			}
			ipStr = fields[0]
			for i := 0; i < len(fields)-1; i++ {
				if fields[i] == "lladdr" {
					macStr = fields[i+1]
				}
				if fields[i] == "dev" {
					iface = fields[i+1]
				}
			}
		} else if strings.Contains(fields[0], ":") && net.ParseIP(fields[0]) != nil {
			// BSD ndp -an: Neighbor Linklayer Netif Expire St Flgs...
			ipStr, macStr, iface = fields[0], fields[1], fields[2]
			// skip router entries and unresolved entries
			hasRouterFlag := false
			for _, f := range fields[3:] {
				if f == "R" {
					hasRouterFlag = true
				}
			}
			if hasRouterFlag || strings.EqualFold(macStr, "(incomplete)") {
				continue
			}
		} else {
			continue
		}
		ip := net.ParseIP(strings.Split(ipStr, "%")[0])
		mac := NormalizeMACLoose(macStr)
		if ip == nil || ip.To4() != nil || mac == "" || !usableMAC(mac) || isZeroMAC(mac) {
			continue
		}
		key := mac + "|" + ip.String()
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, Entry{IP: ip.String(), MAC: mac, Interface: iface, IPv6: true})
	}
	return out
}

func isZeroMAC(mac string) bool {
	return strings.NewReplacer(":", "", "-", "").Replace(mac) == "000000000000"
}

func usableMAC(mac string) bool {
	norm := oui.NormalizeMAC(mac)
	if norm == "" {
		return false
	}
	if oui.IsMulticast(norm) {
		return false
	}
	if isZeroMAC(norm) || norm == "FF:FF:FF:FF:FF:FF" {
		return false
	}
	return true
}

// ReadARP runs the OS ARP table command and parses the result.
func ReadARP(ctx context.Context) []Entry {
	res, err := platform.ARPTable()
	if err != nil {
		return []Entry{}
	}
	_ = ctx
	return ParseARP(res.Stdout)
}

// ReadNDP reads the IPv6 neighbor table where supported.
func ReadNDP(ctx context.Context) []Entry {
	var res platform.ExecResult
	var err error
	switch runtime.GOOS {
	case "darwin":
		res, err = platform.Run(ctx, 4*time.Second, "ndp", "-an")
	case "linux":
		res, err = platform.Run(ctx, 4*time.Second, "ip", "-6", "neigh", "show")
	default:
		return []Entry{}
	}
	if err != nil {
		return []Entry{}
	}
	return ParseNDP(res.Stdout)
}

// IsPrivateIP reports whether an IP belongs to a private, loopback, link-local, or CGNAT range.
func IsPrivateIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() {
		return true
	}
	if v4 := ip.To4(); v4 != nil && v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127 {
		return true // 100.64.0.0/10 carrier-grade NAT, used by Tailscale and some home routers
	}
	return false
}

// IsPrivateCIDR reports whether a CIDR is within an authorized local range.
func IsPrivateCIDR(cidr string) bool {
	ip, ipNet, err := net.ParseCIDR(strings.TrimSpace(cidr))
	if err != nil {
		return false
	}
	if !ip.Equal(ipNet.IP) {
		// allow host bits; validate the network address too
	}
	return IsPrivateIP(ipNet.IP) || IsPrivateIP(ip)
}

// SubnetHosts expands a CIDR into usable host addresses. It rejects ranges
// larger than 1022 hosts so accidental scans stay bounded.
func SubnetHosts(cidr string) ([]string, error) {
	ip, ipNet, err := net.ParseCIDR(strings.TrimSpace(cidr))
	if err != nil {
		return nil, fmt.Errorf("invalid subnet %q", cidr)
	}
	if !IsPrivateCIDR(cidr) {
		return nil, errors.New("only private, loopback, or link-local subnets can be scanned")
	}
	if ip.To4() == nil {
		return nil, errors.New("IPv4 subnet required for active scanning")
	}
	ones, bits := ipNet.Mask.Size()
	if bits != 32 {
		return nil, errors.New("IPv4 subnet required for active scanning")
	}
	if ones < 22 {
		return nil, errors.New("subnet is too large to scan; authorize a /22 or smaller range")
	}
	base := binaryIP(ipNet.IP.To4())
	size := uint32(1) << uint(32-ones)
	hosts := []string{}
	if size <= 2 {
		hosts = append(hosts, ipNet.IP.String())
		return hosts, nil
	}
	for offset := uint32(1); offset < size-1; offset++ {
		hosts = append(hosts, uint32ToIP(base+offset).String())
	}
	return hosts, nil
}

func binaryIP(ip net.IP) uint32 {
	v := ip.To4()
	if v == nil {
		return 0
	}
	return uint32(v[0])<<24 | uint32(v[1])<<16 | uint32(v[2])<<8 | uint32(v[3])
}

func uint32ToIP(v uint32) net.IP {
	return net.IPv4(byte(v>>24), byte(v>>16), byte(v>>8), byte(v))
}

func ipInSubnet(ipStr, cidr string) bool {
	ip := net.ParseIP(ipStr)
	if ip == nil {
		return false
	}
	_, ipNet, err := net.ParseCIDR(cidr)
	if err != nil {
		return false
	}
	return ipNet.Contains(ip)
}

// SubnetForIP returns the interface subnet that contains ipStr, or "".
func SubnetForIP(ifaces []platform.InterfaceInfo, ipStr string) (string, *platform.InterfaceInfo) {
	ip := net.ParseIP(ipStr)
	if ip == nil {
		return "", nil
	}
	for i := range ifaces {
		if ifaces[i].Subnet != "" {
			_, ipNet, err := net.ParseCIDR(ifaces[i].Subnet)
			if err == nil && ipNet.Contains(ip) {
				return ifaces[i].Subnet, &ifaces[i]
			}
		}
	}
	return "", nil
}

// bsd 2.4GHz channel overlap: each 20 MHz channel overlaps channels within ±4.
func inferCategoryInternal(hostname, manufacturer string, ports []model.ServicePort, isGateway bool) string {
	if isGateway {
		return "router"
	}
	h := strings.ToLower(hostname + " " + manufacturer)
	has := func(words ...string) bool {
		for _, w := range words {
			if strings.Contains(h, w) {
				return true
			}
		}
		return false
	}
	switch {
	case has("playstation", "xbox", "nintendo", "ps5", "ps4"):
		return "console"
	case has("iphone", "android", "pixel", "oneplus", "galaxy s", "galaxy a", "moto g"):
		return "phone"
	case has("ipad", "tablet", "galaxy tab"):
		return "tablet"
	case has("watch", "wearable", "band"):
		return "wearable"
	case has("printer", "laserjet", "officejet", "deskjet", "epson", "brother", "lexmark", "xerox", "canon"):
		return "printer"
	case has("camera", "doorbell", "hikvision", "dahua", "reolink", "wyze cam", "ring-", "nest cam"):
		return "camera"
	case has("nas", "synology", "diskstation", "qnap", "truenas", "unraid"):
		return "nas"
	case has("sonos", "homepod", "echo", "alexa", "speaker"):
		return "speaker"
	case has("apple tv", "appletv", "chromecast", "google tv", "fire tv", "firetv", "roku", "bravia", "webostv", "samsung tv", "smart tv", "shield", "tv"):
		return "tv"
	case has("router", "gateway", "openwrt", "unifi", "ubiquiti", "mikrotik", "fritz", "archer", "nighthawk", "orbi", "eero", "deco"):
		return "router"
	case has("esp", "espressif", "tuya", "shelly", "philips hue", "hue", "smartthings", "raspberry", "arduino", "particle", "wemo", "kasa", "tasmota", "iot", "plug", "bulb"):
		return "iot"
	case has("server", "proxmox", "ubuntu server", "debian", "fedora server"):
		return "server"
	case has("macbook", "imac", "mac mini", "macmini", "mac studio", "windows", "desktop", "laptop", "thinkpad", "linux", "pc-", "pc"):
		return "computer"
	}
	for _, p := range ports {
		switch p.Port {
		case 9100, 515, 631:
			return "printer"
		case 554:
			return "camera"
		case 3389, 445, 548:
			return "computer"
		case 62078:
			return "phone"
		}
	}
	return "unknown"
}

// InferCategory guesses a device category from hostname, vendor, and open ports.
func InferCategory(hostname, manufacturer string, ports []model.ServicePort) string {
	return inferCategoryInternal(hostname, manufacturer, ports, false)
}

// ObservePassive builds device observations from the ARP and IPv6 neighbor tables.
func ObservePassive(ctx context.Context, ifaces []platform.InterfaceInfo, activeNetworkID, gateway string) []storage.ObservedDevice {
	arpEntries := ReadARP(ctx)
	ndpEntries := ReadNDP(ctx)
	online := true
	obs := []storage.ObservedDevice{}
	seen := map[string]bool{}
	add := func(e Entry, online *bool) {
		key := e.MAC + "|" + e.IP
		if seen[key] {
			return
		}
		seen[key] = true
		subnet, iface := SubnetForIP(ifaces, e.IP)
		connType := "unknown"
		if iface != nil {
			if iface.IsWireless {
				connType = "wifi"
			} else {
				connType = "ethernet"
			}
		}
		isGW := gateway != "" && e.IP == gateway
		manufacturer := oui.Lookup(e.MAC)
		o := storage.ObservedDevice{
			MAC:            e.MAC,
			Manufacturer:   manufacturer,
			Source:         "arp",
			ConnectionType: connType,
			NetworkID:      activeNetworkID,
			Subnet:         subnet,
			Category:       inferCategoryInternal("", manufacturer, nil, isGW),
		}
		if e.IPv6 {
			o.IPv6 = e.IP
		} else {
			o.IPv4 = e.IP
		}
		o.Online = online
		obs = append(obs, o)
	}
	for _, e := range arpEntries {
		add(e, &online)
	}
	for _, e := range ndpEntries {
		add(e, &online)
	}
	return obs
}

var commonPorts = []int{21, 22, 23, 53, 80, 139, 443, 445, 515, 548, 554, 631, 1883, 3389, 5000, 5357, 8008, 8080, 8081, 8443, 8883, 9100, 62078}

// ServiceForPort returns a friendly service name for a TCP/UDP port.
func ServiceForPort(port int, proto string) string {
	switch port {
	case 20, 21:
		return "FTP"
	case 22:
		return "SSH"
	case 23:
		return "Telnet"
	case 25:
		return "SMTP"
	case 53:
		return "DNS"
	case 67, 68:
		return "DHCP"
	case 80, 8008, 8080, 8081:
		return "HTTP"
	case 123:
		return "NTP"
	case 139:
		return "NetBIOS"
	case 143, 993:
		return "IMAP"
	case 443, 8443:
		return "HTTPS"
	case 445:
		return "SMB"
	case 515, 9100:
		return "Printer"
	case 548:
		return "AFP"
	case 554:
		return "RTSP"
	case 631:
		return "IPP"
	case 1883, 8883:
		return "MQTT"
	case 1900:
		return "SSDP"
	case 3389:
		return "RDP"
	case 5000:
		return "UPnP/HTTP"
	case 5353:
		return "mDNS"
	case 5228:
		return "Google Play"
	case 62078:
		return "Apple Lockdown"
	}
	if proto == "udp" {
		return "UDP"
	}
	return "TCP"
}

// ActiveScan probes hosts in an explicitly authorized private subnet. It first
// triggers ARP resolution with short TCP connection attempts, then inspects the
// ARP table and checks common ports on hosts that responded.
func ActiveScan(ctx context.Context, subnet string, progress func(done, total, found int)) ([]storage.ObservedDevice, error) {
	hosts, err := SubnetHosts(subnet)
	if err != nil {
		return nil, err
	}
	total := len(hosts)
	var doneCount, foundCount int64
	report := func() {
		if progress != nil {
			progress(int(atomic.LoadInt64(&doneCount)), total, int(atomic.LoadInt64(&foundCount)))
		}
	}

	alive := map[string]string{}
	sem := make(chan struct{}, 64)
	var wg sync.WaitGroup
	for _, host := range hosts {
		if ctx.Err() != nil {
			break
		}
		sem <- struct{}{}
		wg.Add(1)
		go func(ip string) {
			defer wg.Done()
			defer func() { <-sem }()
			d := net.Dialer{Timeout: 300 * time.Millisecond}
			conn, err := d.DialContext(ctx, "tcp", net.JoinHostPort(ip, "80"))
			if err == nil {
				conn.Close()
			}
			atomic.AddInt64(&doneCount, 1)
			if atomic.LoadInt64(&doneCount)%16 == 0 {
				report()
			}
		}(host)
	}
	wg.Wait()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	// Give the neighbor cache a moment to settle.
	time.Sleep(150 * time.Millisecond)

	arp := ReadARP(ctx)
	for _, e := range arp {
		if e.IPv6 {
			continue
		}
		if ipInSubnet(e.IP, subnet) && usableMAC(e.MAC) {
			alive[e.IP] = e.MAC
		}
	}
	atomic.StoreInt64(&foundCount, int64(len(alive)))
	report()

	ips := make([]string, 0, len(alive))
	for ip := range alive {
		ips = append(ips, ip)
	}
	sort.Strings(ips)

	type result struct {
		ip       string
		ports    []model.ServicePort
		hostname string
	}
	results := make([]result, len(ips))
	hostSem := make(chan struct{}, 8)
	var scanWG sync.WaitGroup
	for idx, ip := range ips {
		if ctx.Err() != nil {
			break
		}
		hostSem <- struct{}{}
		scanWG.Add(1)
		go func(i int, ip string) {
			defer scanWG.Done()
			defer func() { <-hostSem }()
			res := result{ip: ip}
			for _, port := range commonPorts {
				if ctx.Err() != nil {
					break
				}
				d := net.Dialer{Timeout: 300 * time.Millisecond}
				conn, err := d.DialContext(ctx, "tcp", net.JoinHostPort(ip, strconv.Itoa(port)))
				if err == nil {
					conn.Close()
					res.ports = append(res.ports, model.ServicePort{Port: port, Protocol: "tcp", Service: ServiceForPort(port, "tcp")})
				}
			}
			res.hostname = ReverseLookup(ctx, ip)
			results[i] = res
		}(idx, ip)
	}
	scanWG.Wait()
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	online := true
	obs := make([]storage.ObservedDevice, 0, len(ips))
	for _, r := range results {
		mac := alive[r.ip]
		manufacturer := oui.Lookup(mac)
		obs = append(obs, storage.ObservedDevice{
			MAC:          mac,
			IPv4:         r.ip,
			Hostname:     r.hostname,
			Manufacturer: manufacturer,
			Category:     inferCategoryInternal(r.hostname, manufacturer, r.ports, false),
			Source:       "scan",
			Confidence:   "observed",
			Online:       &online,
			OpenServices: r.ports,
		})
	}
	return obs, nil
}

var lookupSem = make(chan struct{}, 6)

// ReverseLookup resolves a PTR record with a short timeout. It returns "" on failure.
func ReverseLookup(ctx context.Context, ip string) string {
	lookupSem <- struct{}{}
	defer func() { <-lookupSem }()
	cctx, cancel := context.WithTimeout(ctx, 450*time.Millisecond)
	defer cancel()
	names, err := net.DefaultResolver.LookupAddr(cctx, ip)
	if err != nil || len(names) == 0 {
		return ""
	}
	name := strings.TrimSuffix(names[0], ".")
	if name == "" || net.ParseIP(name) != nil {
		return ""
	}
	return name
}
