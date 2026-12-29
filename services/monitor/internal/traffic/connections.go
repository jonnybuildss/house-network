package traffic

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"net"
	"strings"
	"sync"
	"time"

	gnet "github.com/shirou/gopsutil/v4/net"
	gproc "github.com/shirou/gopsutil/v4/process"

	"github.com/jonnybuildss/house-network/services/monitor/internal/discovery"
	"github.com/jonnybuildss/house-network/services/monitor/internal/storage"
)

// ConnectionCollector reads local connection metadata (no payloads) from the OS.
type ConnectionCollector struct {
	mu           sync.Mutex
	procCache    map[int32]string
	hostCache    map[string]hostEntry
	lastDeviceIP string
}

type hostEntry struct {
	name    string
	expires time.Time
}

// NewConnectionCollector creates a collector.
func NewConnectionCollector() *ConnectionCollector {
	return &ConnectionCollector{procCache: map[int32]string{}, hostCache: map[string]hostEntry{}}
}

// Collect snapshots active local connections. It never inspects packet payloads.
func (c *ConnectionCollector) Collect(ctx context.Context, resolveDNS bool, localIPToIface map[string]string) ([]storage.ConnectionObs, error) {
	conns, err := gnet.ConnectionsWithContext(ctx, "all")
	if err != nil {
		return nil, fmt.Errorf("read connections: %w", err)
	}
	out := make([]storage.ConnectionObs, 0, len(conns))
	seen := map[string]bool{}
	for _, cn := range conns {
		if ctx.Err() != nil {
			break
		}
		proto := "TCP"
		switch cn.Type {
		case 2:
			proto = "UDP"
		case 1:
			proto = "TCP"
		default:
			continue
		}
		localIP := normalizeIP(cn.Laddr.IP)
		localPort := int(cn.Laddr.Port)
		remoteIP := normalizeIP(cn.Raddr.IP)
		remotePort := int(cn.Raddr.Port)
		if localIP == "" && remoteIP == "" {
			continue
		}
		if localIP == "" {
			localIP = "0.0.0.0"
		}
		state := strings.ToUpper(cn.Status)
		if state == "" || state == "NONE" {
			if proto == "UDP" {
				state = "OPEN"
			} else {
				state = "UNKNOWN"
			}
		}
		if remoteIP == "" {
			if state == "LISTEN" {
				remoteIP = "0.0.0.0"
			} else {
				remoteIP = ""
			}
		}
		service := classifyService(proto, remotePort, localPort)
		direction := "outbound"
		if state == "LISTEN" {
			direction = "listen"
		} else if remoteIP == "" {
			direction = "local"
		} else if ip := net.ParseIP(localIP); ip != nil && ip.IsLoopback() {
			direction = "local"
		}
		procName := ""
		if cn.Pid > 0 {
			procName = c.processName(ctx, cn.Pid)
		}
		hostname := ""
		if resolveDNS && remoteIP != "" {
			if ip := net.ParseIP(remoteIP); ip != nil && !discovery.IsPrivateIP(ip) && !ip.IsUnspecified() {
				hostname = c.reverseHost(ctx, remoteIP)
			}
		}
		id := connectionID(proto, localIP, localPort, remoteIP, remotePort, int(cn.Pid), state)
		if seen[id] {
			continue
		}
		seen[id] = true
		iface := localIPToIface[localIP]
		out = append(out, storage.ConnectionObs{
			ID:          id,
			DeviceID:    storage.LocalHostDeviceID,
			LocalIP:     localIP,
			LocalPort:   localPort,
			RemoteIP:    remoteIP,
			RemotePort:  remotePort,
			Protocol:    proto,
			Service:     service,
			State:       state,
			ProcessName: procName,
			PID:         int(cn.Pid),
			Hostname:    hostname,
			Interface:   iface,
			Direction:   direction,
		})
	}
	return out, nil
}

func normalizeIP(s string) string {
	s = strings.TrimSpace(s)
	s = strings.Trim(s, "[]")
	if s == "" {
		return ""
	}
	ip := net.ParseIP(s)
	if ip == nil {
		return s
	}
	if v4 := ip.To4(); v4 != nil {
		return v4.String()
	}
	return ip.String()
}

func classifyService(proto string, remotePort, localPort int) string {
	port := remotePort
	if port == 0 {
		port = localPort
	}
	if proto == "UDP" && port == 443 {
		return "QUIC"
	}
	if proto == "UDP" && (port == 67 || port == 68) {
		return "DHCP"
	}
	if port == 53 {
		return "DNS"
	}
	if remotePort == 0 {
		if proto == "UDP" {
			return "UDP"
		}
		if proto == "TCP" {
			return "TCP"
		}
	}
	return discovery.ServiceForPort(port, strings.ToLower(proto))
}

func connectionID(proto, lip string, lport int, rip string, rport, pid int, state string) string {
	raw := fmt.Sprintf("%s|%s:%d|%s:%d|%d|%s", proto, lip, lport, rip, rport, pid, state)
	h := sha1.Sum([]byte(raw))
	return "conn_" + hex.EncodeToString(h[:8])
}

func (c *ConnectionCollector) processName(ctx context.Context, pid int32) string {
	c.mu.Lock()
	if name, ok := c.procCache[pid]; ok {
		c.mu.Unlock()
		return name
	}
	c.mu.Unlock()
	name := ""
	if p, err := gproc.NewProcessWithContext(ctx, pid); err == nil {
		if n, err := p.NameWithContext(ctx); err == nil {
			name = n
		}
	}
	c.mu.Lock()
	if len(c.procCache) > 2000 {
		c.procCache = map[int32]string{}
	}
	c.procCache[pid] = name
	c.mu.Unlock()
	return name
}

func (c *ConnectionCollector) reverseHost(ctx context.Context, ip string) string {
	c.mu.Lock()
	if e, ok := c.hostCache[ip]; ok && time.Now().Before(e.expires) {
		c.mu.Unlock()
		return e.name
	}
	c.mu.Unlock()
	name := discovery.ReverseLookup(ctx, ip)
	c.mu.Lock()
	if len(c.hostCache) > 500 {
		c.hostCache = map[string]hostEntry{}
	}
	c.hostCache[ip] = hostEntry{name: name, expires: time.Now().Add(5 * time.Minute)}
	c.mu.Unlock()
	return name
}
