package diagnostics

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
)

// WakeOnLAN sends a magic packet for the given MAC address on the local network.
func WakeOnLAN(mac, broadcast string) error {
	norm := oui.NormalizeMAC(mac)
	if norm == "" {
		return errors.New("invalid MAC address")
	}
	hw, err := net.ParseMAC(norm)
	if err != nil || len(hw) != 6 {
		return errors.New("invalid MAC address")
	}
	packet := make([]byte, 0, 102)
	for i := 0; i < 6; i++ {
		packet = append(packet, 0xFF)
	}
	for i := 0; i < 16; i++ {
		packet = append(packet, hw...)
	}
	targets := []string{"255.255.255.255:9"}
	if strings.TrimSpace(broadcast) != "" {
		ip := net.ParseIP(strings.TrimSpace(broadcast))
		if ip == nil || ip.To4() == nil {
			return errors.New("broadcast address must be an IPv4 address")
		}
		targets = []string{net.JoinHostPort(ip.String(), "9")}
	} else {
		// Derive the /24 directed broadcast of each active local IPv4 address.
		for _, info := range platform.DetectInterfaces() {
			if info.Loopback || !info.Up || info.Subnet == "" || len(info.IPv4) == 0 {
				continue
			}
			if _, ipNet, err := net.ParseCIDR(info.Subnet); err == nil {
				if v4 := ipNet.IP.To4(); v4 != nil {
					ones, _ := ipNet.Mask.Size()
					if ones >= 24 {
						mask := ipNet.Mask
						b := make(net.IP, 4)
						for i := 0; i < 4; i++ {
							b[i] = v4[i] | ^mask[i]
						}
						addr := net.JoinHostPort(b.String(), "9")
						if addr != targets[0] {
							targets = append(targets, addr)
						}
					}
				}
			}
		}
	}
	var lastErr error
	for _, t := range targets {
		conn, err := net.DialTimeout("udp4", t, 2*time.Second)
		if err != nil {
			lastErr = err
			continue
		}
		_, err = conn.Write(packet)
		conn.Close()
		if err == nil {
			return nil
		}
		lastErr = err
	}
	if lastErr == nil {
		lastErr = errors.New("could not send the magic packet")
	}
	return fmt.Errorf("send wake-on-LAN packet: %w", lastErr)
}

// PortCheckResult is the outcome of a single TCP port availability test.
type PortCheckResult struct {
	Host        string  `json:"host"`
	Port        int     `json:"port"`
	Status      string  `json:"status"`
	LatencyMs   float64 `json:"latencyMs"`
	Error       string  `json:"error,omitempty"`
	Explanation string  `json:"explanation"`
	Source      string  `json:"source"`
}

// PortCheck tests one TCP port on an authorized local host. Only private,
// loopback, or link-local targets are allowed.
func PortCheck(ctx context.Context, host string, port int) (PortCheckResult, error) {
	res := PortCheckResult{Host: strings.TrimSpace(host), Port: port, Source: "measured"}
	if port < 1 || port > 65535 {
		return res, errors.New("port must be between 1 and 65535")
	}
	if err := ValidateTarget(res.Host); err != nil {
		return res, err
	}
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip4", res.Host)
	if err != nil {
		return res, fmt.Errorf("cannot resolve host: %w", err)
	}
	allowed := false
	for _, ip := range ips {
		if ip.IsLoopback() || isPrivateV4(ip) {
			allowed = true
			break
		}
	}
	if !allowed {
		return res, errors.New("port checks are limited to private, loopback, and link-local addresses")
	}
	start := time.Now()
	d := net.Dialer{Timeout: 2 * time.Second}
	conn, err := d.DialContext(ctx, "tcp", net.JoinHostPort(res.Host, strconv.Itoa(port)))
	res.LatencyMs = float64(time.Since(start).Microseconds()) / 1000
	if err != nil {
		if strings.Contains(err.Error(), "refused") {
			res.Status = "closed"
			res.Error = err.Error()
			res.Explanation = fmt.Sprintf("The host actively refused connections to port %d, so the port is closed.", port)
		} else {
			res.Status = "filtered"
			res.Error = err.Error()
			res.Explanation = fmt.Sprintf("No response on port %d within 2 seconds. A firewall may be dropping packets or the host is offline.", port)
		}
		return res, nil
	}
	conn.Close()
	res.Status = "open"
	res.Explanation = fmt.Sprintf("A TCP connection to port %d succeeded in %.1f ms.", port, res.LatencyMs)
	return res, nil
}

func isPrivateV4(ip net.IP) bool {
	v4 := ip.To4()
	if v4 == nil {
		return false
	}
	return v4[0] == 10 || (v4[0] == 172 && v4[1] >= 16 && v4[1] <= 31) || (v4[0] == 192 && v4[1] == 168) || (v4[0] == 169 && v4[1] == 254)
}

// SSDPDevice is a service discovered with SSDP on the local network.
type SSDPDevice struct {
	Address  string `json:"address"`
	Location string `json:"location"`
	Server   string `json:"server"`
	ST       string `json:"st"`
	USN      string `json:"usn"`
}

// SSDPDiscover sends a single SSDP M-SEARCH on the local network and collects responses.
func SSDPDiscover(ctx context.Context, wait time.Duration) ([]SSDPDevice, error) {
	if wait <= 0 || wait > 10*time.Second {
		wait = 3 * time.Second
	}
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4zero, Port: 0})
	if err != nil {
		return nil, fmt.Errorf("open UDP socket: %w", err)
	}
	defer conn.Close()
	msg := "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n"
	dst := &net.UDPAddr{IP: net.IPv4(239, 255, 255, 250), Port: 1900}
	if _, err := conn.WriteToUDP([]byte(msg), dst); err != nil {
		return nil, fmt.Errorf("send SSDP search: %w", err)
	}
	deadline := time.Now().Add(wait)
	_ = conn.SetReadDeadline(deadline)
	out := []SSDPDevice{}
	seen := map[string]bool{}
	buf := make([]byte, 8192)
	for len(out) < 80 {
		if ctx.Err() != nil {
			break
		}
		n, addr, err := conn.ReadFromUDP(buf)
		if err != nil {
			break
		}
		text := string(buf[:n])
		h := parseHeaders(text)
		dev := SSDPDevice{Address: addr.IP.String(), Location: h["location"], Server: h["server"], ST: h["st"], USN: h["usn"]}
		if dev.ST == "" && dev.Location == "" && dev.USN == "" {
			continue
		}
		key := dev.USN + "|" + dev.Location + "|" + dev.ST
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, dev)
	}
	return out, nil
}

func parseHeaders(text string) map[string]string {
	out := map[string]string{}
	sc := bufio.NewScanner(strings.NewReader(text))
	for sc.Scan() {
		line := sc.Text()
		k, v, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		out[strings.ToLower(strings.TrimSpace(k))] = strings.TrimSpace(v)
	}
	return out
}

// PublicIPInfo is the result of an explicit public IP lookup.
type PublicIPInfo struct {
	IP        string `json:"ip"`
	ISP       string `json:"isp"`
	Location  string `json:"location"`
	CheckedAt string `json:"checkedAt"`
	Source    string `json:"source"`
	External  bool   `json:"external"`
}

// LookupPublicIP asks Cloudflare's speed test metadata endpoint for the public
// IP address and network organization. This is an explicit external request.
func LookupPublicIP(ctx context.Context) (PublicIPInfo, error) {
	res := PublicIPInfo{Source: "measured", External: true, CheckedAt: time.Now().UTC().Format("2006-01-02T15:04:05.000Z")}
	client := &http.Client{Timeout: 6 * time.Second}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://speed.cloudflare.com/meta", nil)
	if err != nil {
		return res, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return res, errors.New("public IP lookup failed: could not reach the external service")
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 32<<10))
	if err != nil || resp.StatusCode != http.StatusOK {
		return res, errors.New("public IP lookup failed: the external service returned an error")
	}
	var meta map[string]any
	if json.Unmarshal(body, &meta) == nil {
		res.IP = firstStringKey(meta, "clientIp", "ip")
		res.ISP = firstStringKey(meta, "asOrganization", "asnOrganization", "org")
		city := firstStringKey(meta, "city")
		country := firstStringKey(meta, "country")
		res.Location = strings.Trim(strings.Join([]string{city, country}, ", "), ", ")
	}
	if res.IP == "" {
		// Fallback to the plain-text trace endpoint.
		req2, _ := http.NewRequestWithContext(ctx, http.MethodGet, "https://www.cloudflare.com/cdn-cgi/trace", nil)
		if resp2, err := client.Do(req2); err == nil {
			defer resp2.Body.Close()
			b, _ := io.ReadAll(io.LimitReader(resp2.Body, 8<<10))
			for _, line := range strings.Split(string(b), "\n") {
				if strings.HasPrefix(line, "ip=") {
					res.IP = strings.TrimPrefix(line, "ip=")
				}
			}
		}
	}
	if net.ParseIP(res.IP) == nil {
		return res, errors.New("public IP lookup failed: no IP address was returned")
	}
	return res, nil
}

func firstStringKey(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			if s, ok := v.(string); ok && s != "" {
				return s
			}
		}
	}
	return ""
}

var execLookPath = exec.LookPath

// IperfAvailable reports whether iperf3 is installed and where.
func IperfAvailable() (bool, string) {
	path, err := execLookPath("iperf3")
	if err != nil {
		return false, ""
	}
	return true, path
}

// RunIperf3 runs a short iperf3 throughput test against an explicitly chosen
// authorized host. It requires the optional iperf3 binary on both ends.
func RunIperf3(ctx context.Context, host string, port, durationSec int) model.IperfResult {
	ok, binary := IperfAvailable()
	res := model.IperfResult{Available: ok, Binary: binary, Host: host, Status: "unavailable"}
	if !ok {
		res.Message = "iperf3 is not installed on this computer. Install iperf3 (for example: brew install iperf3, apt install iperf3) and run an iperf3 server on the other device."
		return res
	}
	if err := ValidateTarget(host); err != nil {
		res.Status = "error"
		res.Message = err.Error()
		return res
	}
	if port < 1 || port > 65535 {
		port = 5201
	}
	if durationSec < 1 || durationSec > 30 {
		durationSec = 5
	}
	out, err := platform.Run(ctx, time.Duration(durationSec+12)*time.Second, "iperf3", "-c", host, "-p", strconv.Itoa(port), "-t", strconv.Itoa(durationSec), "-J")
	if err != nil {
		res.Status = "error"
		res.Message = "iperf3 could not be started: " + err.Error()
		return res
	}
	var payload struct {
		End struct {
			SumSent struct {
				BitsPerSecond float64 `json:"bits_per_second"`
			} `json:"sum_sent"`
			SumReceived struct {
				BitsPerSecond float64 `json:"bits_per_second"`
			} `json:"sum_received"`
		} `json:"end"`
		Error string `json:"error"`
	}
	raw := out.Stdout
	if i := strings.Index(raw, "{"); i > 0 {
		raw = raw[i:]
	}
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		res.Status = "error"
		msg := strings.TrimSpace(out.Stderr)
		if msg == "" {
			msg = "iperf3 did not return JSON output"
		}
		res.Message = msg
		return res
	}
	if payload.Error != "" {
		res.Status = "error"
		res.Message = payload.Error
		return res
	}
	res.UploadBps = payload.End.SumSent.BitsPerSecond
	res.DownloadBps = payload.End.SumReceived.BitsPerSecond
	res.Status = "ok"
	res.Message = fmt.Sprintf("Measured %s upload and %s download to %s over %d seconds.", formatBits(res.UploadBps), formatBits(res.DownloadBps), host, durationSec)
	return res
}

func formatBits(bps float64) string {
	switch {
	case bps >= 1e9:
		return fmt.Sprintf("%.2f Gbps", bps/1e9)
	case bps >= 1e6:
		return fmt.Sprintf("%.1f Mbps", bps/1e6)
	case bps >= 1e3:
		return fmt.Sprintf("%.1f Kbps", bps/1e3)
	default:
		return fmt.Sprintf("%.0f bps", bps)
	}
}

var _ = bytes.MinRead
var _ = rand.Reader
var _ = regexp.MustCompile
