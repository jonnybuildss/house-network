// Package diagnostics implements active network tests (ping, traceroute, DNS,
// speed test, availability checks) and bounded network utilities. All tests are
// started by explicit user action.
package diagnostics

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jonnybuildss/house-network/services/monitor/internal/model"
	"github.com/jonnybuildss/house-network/services/monitor/internal/platform"
)

var targetRe = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9._:-]{0,251}[A-Za-z0-9.])?$`)

// ValidateTarget checks that a hostname or IP is safe to pass to OS tools as a
// single argument (no spaces, no leading dash, no shell characters).
func ValidateTarget(target string) error {
	t := strings.TrimSpace(target)
	if t == "" {
		return errors.New("target is required")
	}
	if strings.ContainsAny(t, " \t\r\n/\\'\"$`;&|<>") {
		return errors.New("target contains unsupported characters")
	}
	if strings.HasPrefix(t, "-") {
		return errors.New("target must not start with a dash")
	}
	if net.ParseIP(t) == nil && !targetRe.MatchString(t) {
		return errors.New("target must be a valid IP address or hostname")
	}
	if len(t) > 253 {
		return errors.New("target is too long")
	}
	return nil
}

// Runner executes diagnostics.
type Runner struct{}

// NewRunner creates a diagnostics runner.
func NewRunner() *Runner { return &Runner{} }

// Ping sends ICMP echo requests with the OS ping tool and summarizes the replies.
func (r *Runner) Ping(ctx context.Context, target string, count int) model.PingStats {
	res := model.PingStats{Target: target, Count: count, TimesMs: []float64{}, Source: "measured"}
	if err := ValidateTarget(target); err != nil {
		res.Status = "error"
		res.Explanation = "Invalid target: " + err.Error()
		return res
	}
	if count < 1 {
		count = 4
	}
	if count > 10 {
		count = 10
	}
	res.Count = count
	res.Sent = count
	timeout := time.Duration(count+8) * time.Second
	out, err := platform.Run(ctx, timeout, "ping", platform.PingArgs(target, count, 1)...)
	res.DurationMs = out.DurationMs
	if err != nil {
		res.Status = "unavailable"
		if errors.Is(err, context.DeadlineExceeded) {
			res.Status = "timeout"
			res.Explanation = "The ping command did not finish in time."
		} else {
			res.Explanation = "Ping is not available: " + err.Error()
		}
		return res
	}
	times, loss, _ := platform.ParsePingOutput(out.Stdout + "\n" + out.Stderr)
	res.TimesMs = times
	res.Received = len(times)
	res.LossPct = loss
	if res.Received > 0 {
		res.LossPct = math.Round((1-float64(res.Received)/float64(count))*1000) / 10
	}
	if len(times) > 0 {
		minV, maxV, sum := times[0], times[0], 0.0
		for _, v := range times {
			if v < minV {
				minV = v
			}
			if v > maxV {
				maxV = v
			}
			sum += v
		}
		res.MinMs = minV
		res.MaxMs = maxV
		res.AvgMs = sum / float64(len(times))
		var variance float64
		for _, v := range times {
			variance += (v - res.AvgMs) * (v - res.AvgMs)
		}
		res.StddevMs = math.Sqrt(variance / float64(len(times)))
		if len(times) > 1 {
			var jitter float64
			for i := 1; i < len(times); i++ {
				jitter += math.Abs(times[i] - times[i-1])
			}
			res.JitterMs = jitter / float64(len(times)-1)
		}
	}
	switch {
	case res.Received == 0:
		res.Status = "failed"
		res.Explanation = fmt.Sprintf("No replies from %s. The host may be offline, block ICMP, or not exist.", target)
	case res.Received < count:
		res.Status = "partial"
		res.Explanation = fmt.Sprintf("%d of %d replies arrived (%.1f%% loss). Average round trip is %.1f ms.", res.Received, count, res.LossPct, res.AvgMs)
	case res.AvgMs > 150:
		res.Status = "ok"
		res.Explanation = fmt.Sprintf("All replies arrived, but average latency is high (%.1f ms). Local Wi-Fi should usually be under 10 ms and internet targets under 100 ms.", res.AvgMs)
	default:
		res.Status = "ok"
		res.Explanation = fmt.Sprintf("All %d replies arrived with an average round trip of %.1f ms and jitter of %.1f ms.", count, res.AvgMs, res.JitterMs)
	}
	return res
}

var (
	hopLineRe   = regexp.MustCompile(`^\s*(\d+)\s+(.*)$`)
	msRe        = regexp.MustCompile(`(?:<)?\s*([0-9]+(?:\.[0-9]+)?)\s*ms`)
	ipv4Re      = regexp.MustCompile(`\b\d{1,3}(?:\.\d{1,3}){3}\b`)
	hostParenRe = regexp.MustCompile(`([A-Za-z0-9][A-Za-z0-9._-]+)\s+\((\d{1,3}(?:\.\d{1,3}){3})\)`)
)

// Traceroute runs the OS traceroute tool (tracert on Windows) and parses hops.
func (r *Runner) Traceroute(ctx context.Context, target string, maxHops int) model.TracerouteResult {
	res := model.TracerouteResult{Target: target, Hops: []model.TracerouteHop{}}
	if err := ValidateTarget(target); err != nil {
		res.Status = "error"
		res.Explanation = "Invalid target: " + err.Error()
		return res
	}
	if maxHops < 1 || maxHops > 30 {
		maxHops = 20
	}
	tool := "traceroute"
	if platform.CurrentOS() == "windows" {
		tool = "tracert"
	}
	out, err := platform.Run(ctx, 50*time.Second, tool, platform.TracerouteArgs(target, maxHops)...)
	res.DurationMs = out.DurationMs
	res.Raw = out.Stdout
	if err != nil {
		res.Status = "unavailable"
		if errors.Is(err, context.DeadlineExceeded) {
			res.Explanation = "Traceroute timed out after 50 seconds."
			res.Status = "timeout"
		} else {
			res.Explanation = "Traceroute is not available: " + err.Error()
		}
		return res
	}
	for _, line := range strings.Split(out.Stdout, "\n") {
		m := hopLineRe.FindStringSubmatch(line)
		if len(m) != 3 {
			continue
		}
		hopNum, err := strconv.Atoi(m[1])
		if err != nil {
			continue
		}
		rest := strings.TrimSpace(m[2])
		hop := model.TracerouteHop{Hop: hopNum}
		for _, tm := range msRe.FindAllStringSubmatch(rest, -1) {
			if v, err := strconv.ParseFloat(tm[1], 64); err == nil {
				hop.TimesMs = append(hop.TimesMs, v)
			}
		}
		if hm := hostParenRe.FindStringSubmatch(rest); len(hm) == 3 {
			hop.Hostname = hm[1]
			hop.IP = hm[2]
		} else if ip := ipv4Re.FindString(rest); ip != "" {
			hop.IP = ip
		} else {
			fields := strings.Fields(rest)
			if len(fields) > 0 && !strings.Contains(fields[0], "*") && net.ParseIP(fields[0]) == nil {
				hop.Hostname = fields[0]
			}
		}
		if len(hop.TimesMs) == 0 && (strings.Contains(rest, "*") || hop.IP == "" && hop.Hostname == "") {
			hop.Timeout = true
		}
		if hop.IP == "" && hop.Hostname == "" && len(hop.TimesMs) == 0 {
			hop.Timeout = true
		}
		res.Hops = append(res.Hops, hop)
	}
	if len(res.Hops) == 0 {
		res.Status = "failed"
		res.Explanation = "No hops were parsed. The destination may be unreachable, or the traceroute command was not permitted."
		return res
	}
	res.Status = "ok"
	timeouts := 0
	for _, h := range res.Hops {
		if h.Timeout {
			timeouts++
		}
	}
	res.Explanation = fmt.Sprintf("%d hops discovered; %d hops did not respond (shown as timeouts, which is common for routers that do not answer probes).", len(res.Hops), timeouts)
	return res
}

// LookupDNS performs a DNS query for a specific record type using the system resolver.
func (r *Runner) LookupDNS(ctx context.Context, name, recordType string) model.DNSResult {
	rt := strings.ToUpper(strings.TrimSpace(recordType))
	res := model.DNSResult{Name: strings.TrimSpace(name), Type: rt, Records: []model.DNSRecord{}, Resolver: "System resolver"}
	if servers := platform.DNSServers(); len(servers) > 0 {
		res.Resolver = "System resolver (" + strings.Join(servers, ", ") + ")"
	}
	if res.Name == "" {
		res.Status = "error"
		res.Explanation = "A domain name or IP address is required."
		return res
	}
	if err := ValidateTarget(res.Name); err != nil {
		res.Status = "error"
		res.Explanation = "Invalid name: " + err.Error()
		return res
	}
	cctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	start := time.Now()
	switch rt {
	case "A", "AAAA":
		network := "ip4"
		if rt == "AAAA" {
			network = "ip6"
		}
		ips, err := net.DefaultResolver.LookupIP(cctx, network, res.Name)
		if err != nil {
			return dnsError(res, start, err)
		}
		for _, ip := range ips {
			res.Records = append(res.Records, model.DNSRecord{Type: rt, Value: ip.String()})
		}
	case "CNAME":
		cname, err := net.DefaultResolver.LookupCNAME(cctx, res.Name)
		if err != nil {
			return dnsError(res, start, err)
		}
		res.Records = append(res.Records, model.DNSRecord{Type: "CNAME", Value: cname})
	case "MX":
		mxs, err := net.DefaultResolver.LookupMX(cctx, res.Name)
		if err != nil {
			return dnsError(res, start, err)
		}
		for _, mx := range mxs {
			res.Records = append(res.Records, model.DNSRecord{Type: "MX", Value: strings.TrimSuffix(mx.Host, "."), Priority: mx.Pref})
		}
	case "TXT":
		txts, err := net.DefaultResolver.LookupTXT(cctx, res.Name)
		if err != nil {
			return dnsError(res, start, err)
		}
		for _, t := range txts {
			res.Records = append(res.Records, model.DNSRecord{Type: "TXT", Value: t})
		}
	case "NS":
		nss, err := net.DefaultResolver.LookupNS(cctx, res.Name)
		if err != nil {
			return dnsError(res, start, err)
		}
		for _, ns := range nss {
			res.Records = append(res.Records, model.DNSRecord{Type: "NS", Value: ns.Host})
		}
	case "PTR":
		if net.ParseIP(res.Name) == nil {
			res.Status = "error"
			res.DurationMs = time.Since(start).Milliseconds()
			res.Explanation = "PTR lookups require an IP address, for example 1.1.1.1."
			return res
		}
		names, err := net.DefaultResolver.LookupAddr(cctx, res.Name)
		if err != nil {
			return dnsError(res, start, err)
		}
		for _, n := range names {
			res.Records = append(res.Records, model.DNSRecord{Type: "PTR", Value: n})
		}
	default:
		res.Status = "error"
		res.Explanation = "Unsupported record type. Use A, AAAA, CNAME, MX, TXT, NS, or PTR."
		return res
	}
	res.DurationMs = time.Since(start).Milliseconds()
	res.Status = "ok"
	if len(res.Records) == 0 {
		res.Explanation = fmt.Sprintf("The resolver returned no %s records for %s.", rt, res.Name)
	} else {
		res.Explanation = fmt.Sprintf("%d %s record(s) returned in %d ms.", len(res.Records), rt, res.DurationMs)
	}
	return res
}

func dnsError(res model.DNSResult, start time.Time, err error) model.DNSResult {
	res.DurationMs = time.Since(start).Milliseconds()
	res.Status = "error"
	msg := err.Error()
	switch {
	case strings.Contains(msg, "no such host"):
		res.Explanation = fmt.Sprintf("%s was not found (NXDOMAIN or no records of this type).", res.Name)
	case strings.Contains(msg, "timeout") || errors.Is(err, context.DeadlineExceeded):
		res.Explanation = "The DNS lookup timed out. Check the DNS servers and internet connectivity."
	default:
		res.Explanation = "DNS lookup failed: " + msg
	}
	return res
}

// RunChecks performs a quick set of availability checks with explanations.
func (r *Runner) RunChecks(ctx context.Context, ifaces []platform.InterfaceInfo) model.ChecksResult {
	out := model.ChecksResult{TS: time.Now().UTC().Format("2006-01-02T15:04:05.000Z"), Items: []model.CheckItem{}}
	route := platform.DefaultRoute()
	primaryName, primaryIP := platform.PrimaryIPv4(ifaces)

	// Interface status
	if primaryName != "" {
		up, wireless := false, false
		subnet := ""
		for _, i := range ifaces {
			if i.Name == primaryName {
				up, wireless, subnet = i.Up, i.IsWireless, i.Subnet
			}
		}
		if up {
			detail := fmt.Sprintf("Interface %s is up with IPv4 %s", primaryName, primaryIP)
			if subnet != "" {
				detail += " on " + subnet
			}
			kind := "Ethernet"
			if wireless {
				kind = "Wi-Fi"
			}
			out.Items = append(out.Items, model.CheckItem{ID: "interface", Name: "Interface status", Status: "pass", Detail: detail, Explanation: kind + " connection is active.", Source: "measured", Target: primaryName})
		} else {
			out.Items = append(out.Items, model.CheckItem{ID: "interface", Name: "Interface status", Status: "fail", Detail: "Default interface is down", Explanation: "The primary network interface is not up. Check the cable or Wi-Fi connection.", Source: "measured", Target: primaryName})
		}
	} else {
		out.Items = append(out.Items, model.CheckItem{ID: "interface", Name: "Interface status", Status: "fail", Detail: "No active IPv4 interface", Explanation: "This computer has no usable IPv4 network connection.", Source: "measured"})
	}

	// Default route
	if route.Gateway != "" {
		out.Items = append(out.Items, model.CheckItem{ID: "route", Name: "Default route", Status: "pass", Detail: fmt.Sprintf("Gateway %s via %s", route.Gateway, route.Interface), Explanation: "A default route exists, so traffic to the internet has a path.", Source: "measured", Target: route.Gateway})
	} else {
		out.Items = append(out.Items, model.CheckItem{ID: "route", Name: "Default route", Status: "fail", Detail: "No IPv4 default gateway found", Explanation: "Without a default gateway this computer cannot reach the internet.", Source: "measured"})
	}

	// Gateway reachability
	if route.Gateway != "" {
		p := r.Ping(ctx, route.Gateway, 2)
		status := "pass"
		explanation := "The router replies to ping."
		if p.Received == 0 {
			status = "warn"
			explanation = "The gateway did not answer ping. Some routers block ICMP; if the internet checks pass, this is not necessarily a fault."
		} else if p.Received < p.Count {
			status = "warn"
			explanation = "The gateway answered only some probes. The local link may be unstable."
		}
		item := model.CheckItem{ID: "gateway", Name: "Gateway reachability", Status: status, Detail: fmt.Sprintf("%d/%d replies, avg %.1f ms", p.Received, p.Count, p.AvgMs), Explanation: explanation, LatencyMs: p.AvgMs, Source: "measured", Target: route.Gateway}
		if p.Received == 0 {
			item.Detail = "No replies"
		}
		out.Items = append(out.Items, item)
	} else {
		out.Items = append(out.Items, model.CheckItem{ID: "gateway", Name: "Gateway reachability", Status: "unavailable", Detail: "No gateway to test", Explanation: "A default gateway is required for this check.", Source: "measured"})
	}

	// Internet / IPv4 connectivity
	internet := r.Ping(ctx, "1.1.1.1", 3)
	ifaceUp := primaryName != ""
	switch {
	case internet.Received > 0:
		out.Items = append(out.Items, model.CheckItem{ID: "internet", Name: "Internet reachability (IPv4)", Status: "pass", Detail: fmt.Sprintf("%d/%d replies from 1.1.1.1, avg %.1f ms, loss %.0f%%", internet.Received, internet.Count, internet.AvgMs, internet.LossPct), Explanation: "The computer can reach a public IPv4 address. The internet path is working.", LatencyMs: internet.AvgMs, Source: "measured", Target: "1.1.1.1"})
	case ifaceUp:
		status := "fail"
		explanation := "No replies from 1.1.1.1. The internet may be down, or ICMP to public addresses is blocked on this network."
		if internet.Status == "unavailable" {
			status = "unavailable"
			explanation = internet.Explanation
		}
		out.Items = append(out.Items, model.CheckItem{ID: "internet", Name: "Internet reachability (IPv4)", Status: status, Detail: "No replies from 1.1.1.1", Explanation: explanation, Source: "measured", Target: "1.1.1.1"})
	default:
		out.Items = append(out.Items, model.CheckItem{ID: "internet", Name: "Internet reachability (IPv4)", Status: "unavailable", Detail: "No active interface", Explanation: "This check needs an active network interface.", Source: "measured"})
	}

	// DNS resolution
	start := time.Now()
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	_, dnsErr := net.DefaultResolver.LookupHost(cctx, "one.one.one.one")
	cancel()
	dnsMs := float64(time.Since(start).Milliseconds())
	if dnsErr == nil {
		out.Items = append(out.Items, model.CheckItem{ID: "dns", Name: "DNS resolution", Status: "pass", Detail: fmt.Sprintf("Resolved one.one.one.one in %.0f ms", dnsMs), Explanation: "The configured DNS servers answer queries.", LatencyMs: dnsMs, Source: "measured", Target: "one.one.one.one"})
	} else {
		out.Items = append(out.Items, model.CheckItem{ID: "dns", Name: "DNS resolution", Status: "fail", Detail: "Could not resolve one.one.one.one", Explanation: "DNS queries are failing. Web browsing by name will fail even if the connection works. Check the DNS servers on the router or computer.", Source: "measured", Target: "one.one.one.one"})
	}

	// IPv6
	hasGlobalV6 := false
	for _, i := range ifaces {
		if i.Name == primaryName {
			for _, addr := range i.IPv6 {
				ip := net.ParseIP(addr)
				if ip != nil && ip.IsGlobalUnicast() && !ip.IsPrivate() {
					hasGlobalV6 = true
				}
			}
		}
	}
	if hasGlobalV6 {
		out.Items = append(out.Items, model.CheckItem{ID: "ipv6", Name: "IPv6 connectivity", Status: "pass", Detail: "Global IPv6 address present on " + primaryName, Explanation: "This computer has a global IPv6 address. IPv6 routing was not separately tested here.", Source: "measured", Target: primaryName})
	} else {
		out.Items = append(out.Items, model.CheckItem{ID: "ipv6", Name: "IPv6 connectivity", Status: "unavailable", Detail: "No global IPv6 address", Explanation: "IPv6 is not configured on the active interface. This is normal on many home networks and is not a failure.", Source: "measured"})
	}

	// Packet loss estimate from the internet ping
	if internet.Received > 0 {
		status := "pass"
		expl := "No packet loss observed in the internet probe."
		if internet.LossPct >= 5 {
			status = "warn"
			expl = "Packet loss of 5% or more was observed. This causes stalls in video calls and downloads."
		}
		out.Items = append(out.Items, model.CheckItem{ID: "loss", Name: "Packet loss (probe)", Status: status, Detail: fmt.Sprintf("%.0f%% loss over %d probes", internet.LossPct, internet.Count), Explanation: expl, Source: "measured", Target: "1.1.1.1"})
	}
	return out
}
