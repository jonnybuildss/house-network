package routers

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/oui"
)

func init() {
	Register(&openWrtAdapter{})
}

// openWrtAdapter reads clients and status from OpenWrt through the ubus JSON-RPC
// API (rpcd). It only calls read-only methods and never changes router settings.
type openWrtAdapter struct{}

func (a *openWrtAdapter) Info() model.RouterAdapterInfo {
	return model.RouterAdapterInfo{
		Type:        "openwrt",
		Name:        "OpenWrt / LEDE (ubus)",
		Description: "Read-only integration using the documented ubus JSON-RPC API (rpcd).",
		Status:      "supported",
		Implemented: true,
		Capabilities: []string{
			"clients", "dhcp_leases", "host_table", "interface_stats", "router_system",
		},
		Models: "OpenWrt 22.03+ with rpcd and the luci-rpc ubus plugin (installed by default on LuCI images). LEDE 19.07+ uses the same API.",
		Notes:  "Requires HTTP access to the router's ubus endpoint and a router account allowed to call system, luci-rpc, and network.device methods. Read-only: this adapter does not change firewall rules or block devices.",
	}
}

type ubusClient struct {
	baseURL string
	http    *http.Client
	session string
	nextID  int
}

type ubusResponse struct {
	Result []json.RawMessage `json:"result"`
	Error  *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func newUbusClient(address string, verifyTLS bool) (*ubusClient, error) {
	base, err := NormalizeAddress(address)
	if err != nil {
		return nil, err
	}
	transport := &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: !verifyTLS}, //nolint:gosec // user-configurable for local router certificates
		Proxy:           nil,
	}
	return &ubusClient{
		baseURL: base + "/ubus",
		http:    &http.Client{Timeout: 12 * time.Second, Transport: transport},
	}, nil
}

func (c *ubusClient) call(ctx context.Context, session, service, method string, args any) (json.RawMessage, error) {
	if args == nil {
		args = map[string]any{}
	}
	c.nextID++
	body, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      c.nextID,
		"method":  "call",
		"params":  []any{session, service, method, args},
	})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("cannot reach router at %s: %w", c.baseURL, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, fmt.Errorf("read router response: %w", err)
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return nil, fmt.Errorf("router refused access (HTTP %d)", resp.StatusCode)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("router returned HTTP %d", resp.StatusCode)
	}
	var ur ubusResponse
	if err := json.Unmarshal(raw, &ur); err != nil {
		return nil, errors.New("router did not return a valid ubus JSON-RPC response; check that rpcd is enabled")
	}
	if ur.Error != nil {
		return nil, fmt.Errorf("ubus error %d: %s", ur.Error.Code, ur.Error.Message)
	}
	if len(ur.Result) == 0 {
		return nil, errors.New("empty ubus response")
	}
	var status int
	if err := json.Unmarshal(ur.Result[0], &status); err != nil {
		return nil, errors.New("unexpected ubus status format")
	}
	if status != 0 {
		if len(ur.Result) > 1 {
			var msg string
			if err := json.Unmarshal(ur.Result[1], &msg); err == nil && msg != "" {
				if status == 6 {
					return nil, fmt.Errorf("permission denied by router (%s); the router account lacks access to this read-only method", SanitizeErrorMessage(msg))
				}
				return nil, fmt.Errorf("ubus error %d: %s", status, SanitizeErrorMessage(msg))
			}
		}
		if status == 6 {
			return nil, errors.New("permission denied by router; the router account lacks access to this read-only method")
		}
		return nil, fmt.Errorf("ubus call failed with status %d", status)
	}
	if len(ur.Result) < 2 {
		return json.RawMessage("{}"), nil
	}
	return ur.Result[1], nil
}

func (c *ubusClient) login(ctx context.Context, creds Credentials) error {
	if strings.TrimSpace(creds.Username) == "" || creds.Password == "" {
		return errors.New("router username and password are required")
	}
	data, err := c.call(ctx, "00000000000000000000000000000000", "session", "login", map[string]any{
		"username": creds.Username,
		"password": creds.Password,
	})
	if err != nil {
		return err
	}
	var payload struct {
		Session string `json:"ubus_rpc_session"`
	}
	if err := json.Unmarshal(data, &payload); err != nil || payload.Session == "" {
		return errors.New("authentication failed: the router did not return a session; check the username and password")
	}
	c.session = payload.Session
	return nil
}

func (c *ubusClient) close(ctx context.Context) {
	if c.session != "" {
		_, _ = c.call(ctx, c.session, "session", "destroy", map[string]any{})
	}
}

func (a *openWrtAdapter) Test(ctx context.Context, address string, verifyTLS bool, creds Credentials) (model.RouterTestResult, error) {
	res := model.RouterTestResult{Info: map[string]any{}, Capabilities: a.Info().Capabilities}
	start := time.Now()
	client, err := newUbusClient(address, verifyTLS)
	if err != nil {
		return res, err
	}
	if err := client.login(ctx, creds); err != nil {
		return res, err
	}
	defer client.close(ctx)
	res.LatencyMs = time.Since(start).Milliseconds()
	info := map[string]any{}
	if data, err := client.call(ctx, client.session, "system", "board", nil); err == nil {
		var board map[string]any
		if json.Unmarshal(data, &board) == nil {
			for _, k := range []string{"model", "hostname", "system", "release", "board_name"} {
				if v, ok := board[k]; ok {
					info[k] = v
				}
			}
		}
	}
	if _, ok := info["model"]; !ok {
		return res, errors.New("logged in, but the router did not report board information; confirm that this is an OpenWrt device with rpcd")
	}
	if data, err := client.call(ctx, client.session, "system", "info", nil); err == nil {
		var sys map[string]any
		if json.Unmarshal(data, &sys) == nil {
			for _, k := range []string{"uptime", "memory", "load", "swap"} {
				if v, ok := sys[k]; ok {
					info[k] = v
				}
			}
		}
	}
	res.OK = true
	res.Message = "Connected to OpenWrt. Read-only queries succeeded."
	res.Info = info
	return res, nil
}

func (a *openWrtAdapter) Poll(ctx context.Context, address string, verifyTLS bool, creds Credentials) (PollResult, error) {
	out := PollResult{Capabilities: a.Info().Capabilities, Info: map[string]any{}}
	client, err := newUbusClient(address, verifyTLS)
	if err != nil {
		return out, err
	}
	if err := client.login(ctx, creds); err != nil {
		return out, err
	}
	defer client.close(ctx)

	if data, err := client.call(ctx, client.session, "system", "board", nil); err == nil {
		var board map[string]any
		if json.Unmarshal(data, &board) == nil {
			for _, k := range []string{"model", "hostname", "system", "release"} {
				if v, ok := board[k]; ok {
					out.Info[k] = v
				}
			}
		}
	}
	if data, err := client.call(ctx, client.session, "system", "info", nil); err == nil {
		var sys map[string]any
		if json.Unmarshal(data, &sys) == nil {
			if up, ok := sys["uptime"].(float64); ok {
				out.Info["uptimeSec"] = int64(up)
			}
			if mem, ok := sys["memory"].(map[string]any); ok {
				out.Info["memoryTotal"] = mem["total"]
				out.Info["memoryFree"] = mem["free"]
			}
			if load, ok := sys["load"].([]any); ok && len(load) > 0 {
				out.Info["load1"] = load[0]
			}
		}
	}

	clientsByMAC := map[string]*model.RouterClient{}
	upsert := func(mac, ip, hostname string, online bool) {
		norm := oui.NormalizeMAC(mac)
		if norm == "" {
			return
		}
		c, ok := clientsByMAC[norm]
		if !ok {
			c = &model.RouterClient{MAC: norm, ConnectionType: "unknown"}
			clientsByMAC[norm] = c
		}
		if ip != "" {
			c.IP = ip
		}
		if hostname != "" && hostname != "*" {
			c.Hostname = hostname
		}
		if online {
			c.Online = true
		}
	}

	// DHCP leases: networks the router serves.
	if data, err := client.call(ctx, client.session, "luci-rpc", "getDHCPLeases", nil); err == nil {
		var payload struct {
			DHCPLeases  []map[string]any `json:"dhcp_leases"`
			DHCP6Leases []map[string]any `json:"dhcp6_leases"`
		}
		if json.Unmarshal(data, &payload) == nil {
			for _, l := range append(payload.DHCPLeases, payload.DHCP6Leases...) {
				mac := firstString(l, "macaddr", "mac", "mac-address", "hwaddr")
				ip := firstString(l, "ipaddr", "ip", "address")
				host := firstString(l, "hostname", "name")
				upsert(mac, ip, host, true)
			}
			out.Info["dhcpLeaseCount"] = len(payload.DHCPLeases) + len(payload.DHCP6Leases)
		}
	}

	// Host hints: name and address hints learned by rpcd from the LAN.
	if data, err := client.call(ctx, client.session, "luci-rpc", "getHostHints", nil); err == nil {
		var hints map[string]map[string]any
		if json.Unmarshal(data, &hints) == nil {
			for mac, h := range hints {
				ip := ""
				if arr, ok := h["ipaddrs"].([]any); ok && len(arr) > 0 {
					ip, _ = arr[0].(string)
				}
				if ip == "" {
					if arr, ok := h["ip6addrs"].([]any); ok && len(arr) > 0 {
						ip, _ = arr[0].(string)
					}
				}
				name, _ := h["name"].(string)
				if oui.NormalizeMAC(mac) != "" {
					_, exists := clientsByMAC[oui.NormalizeMAC(mac)]
					upsert(mac, ip, name, exists)
					if !exists {
						// Host table entries indicate a recently active LAN host.
						if c, ok := clientsByMAC[oui.NormalizeMAC(mac)]; ok {
							c.Online = true
						}
					}
				}
			}
			out.Info["hostHintCount"] = len(hints)
		}
	}

	// Network device statistics (WAN/LAN counters).
	if data, err := client.call(ctx, client.session, "network.device", "status", nil); err == nil {
		var devs map[string]map[string]any
		if json.Unmarshal(data, &devs) == nil {
			ifaces := []map[string]any{}
			for name, d := range devs {
				entry := map[string]any{"name": name}
				if up, ok := d["up"].(bool); ok {
					entry["up"] = up
				}
				if stats, ok := d["statistics"].(map[string]any); ok {
					entry["rxBytes"] = stats["rx_bytes"]
					entry["txBytes"] = stats["tx_bytes"]
				}
				if t, ok := d["type"].(string); ok {
					entry["type"] = t
				}
				ifaces = append(ifaces, entry)
			}
			sort.Slice(ifaces, func(i, j int) bool { return fmt.Sprint(ifaces[i]["name"]) < fmt.Sprint(ifaces[j]["name"]) })
			out.Info["interfaces"] = ifaces
		}
	}

	// Optional: wireless summary when the firmware exposes it.
	if data, err := client.call(ctx, client.session, "luci-rpc", "getWirelessDevices", nil); err == nil {
		var radios map[string]any
		if json.Unmarshal(data, &radios) == nil {
			out.Info["wirelessRadios"] = len(radios)
		}
	}

	clients := make([]model.RouterClient, 0, len(clientsByMAC))
	for _, c := range clientsByMAC {
		clients = append(clients, *c)
	}
	sort.Slice(clients, func(i, j int) bool { return clients[i].MAC < clients[j].MAC })
	out.Clients = clients
	if len(clients) == 0 && len(out.Info) <= 2 {
		return out, errors.New("connection succeeded but the router returned no client or system data; check rpcd permissions")
	}
	return out, nil
}

func (a *openWrtAdapter) Firewall(_ context.Context, _ string, _ bool, _ Credentials) (model.FirewallState, error) {
	return model.FirewallState{
		Supported:      false,
		Vendor:         "openwrt",
		Status:         "read-only",
		ReadOnly:       true,
		Reason:         "The OpenWrt adapter is read-only in this release. It does not read or change firewall rules, and it does not block devices. Use the router's own interface for firewall management.",
		Rules:          []model.FirewallRule{},
		BlockedDevices: []model.RouterClient{},
		PortForwards:   []map[string]any{},
		Events:         []map[string]any{},
		Capabilities:   []string{},
	}, nil
}

func firstString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			if s, ok := v.(string); ok && s != "" {
				return s
			}
		}
	}
	return ""
}
