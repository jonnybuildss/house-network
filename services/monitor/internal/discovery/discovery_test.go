package discovery

import (
	"net"
	"testing"
)

func TestNormalizeMACLoose(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"0:1a:2b:3c:4d:5e", "00:1A:2B:3C:4D:5E"},
		{"aa-bb-cc-dd-ee-ff", "AA:BB:CC:DD:EE:FF"},
		{"AA:BB:CC:DD:EE:FF", "AA:BB:CC:DD:EE:FF"},
		{"(incomplete)", ""},
		{"", ""},
		{"zz:11:22:33:44:55", ""},
	}
	for _, tc := range cases {
		if got := NormalizeMACLoose(tc.in); got != tc.want {
			t.Errorf("NormalizeMACLoose(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestParseARPUnix(t *testing.T) {
	out := `? (192.168.1.1) at 0:11:22:33:44:55 on en0 ifscope [ethernet]
? (192.168.1.20) at aa:bb:cc:dd:ee:ff on en0 ifscope [ethernet]
? (192.168.1.30) at (incomplete) on en0 ifscope [ethernet]
? (192.168.1.40) at 01:00:5e:00:00:fb on en0 ifscope permanent [ethernet]
? (192.168.1.20) at aa:bb:cc:dd:ee:ff on en0 ifscope [ethernet]
`
	entries := ParseARP(out)
	if len(entries) != 2 {
		t.Fatalf("expected 2 usable unique entries, got %d: %+v", len(entries), entries)
	}
	if entries[0].IP != "192.168.1.1" || entries[0].MAC != "00:11:22:33:44:55" || entries[0].Interface != "en0" {
		t.Errorf("unexpected first entry: %+v", entries[0])
	}
	if entries[1].IP != "192.168.1.20" || entries[1].MAC != "AA:BB:CC:DD:EE:FF" {
		t.Errorf("unexpected second entry: %+v", entries[1])
	}
}

func TestParseARPWindows(t *testing.T) {
	out := `Interface: 192.168.1.42 --- 0x8
  Internet Address      Physical Address      Type
  192.168.1.1           00-11-22-33-44-55     dynamic
  192.168.1.77          aa-bb-cc-dd-ee-ff     dynamic
  224.0.0.22            01-00-5e-00-00-16     static
  255.255.255.255       ff-ff-ff-ff-ff-ff     static
`
	entries := ParseARP(out)
	if len(entries) != 2 {
		t.Fatalf("expected 2 usable entries, got %d: %+v", len(entries), entries)
	}
	if entries[0].IP != "192.168.1.1" || entries[0].MAC != "00:11:22:33:44:55" {
		t.Errorf("unexpected entry: %+v", entries[0])
	}
	if entries[1].IP != "192.168.1.77" || entries[1].MAC != "AA:BB:CC:DD:EE:FF" {
		t.Errorf("unexpected entry: %+v", entries[1])
	}
}

func TestParseNDP(t *testing.T) {
	out := `fe80::1 dev eth0 lladdr 00:11:22:33:44:55 router REACHABLE
fd00::5 dev eth0 lladdr 02:11:22:33:44:55 REACHABLE
fd00::9 dev eth0  FAILED
fd00::7 0:1a:2b:3c:4d:5e en0 23h S
fd00::8 0:1a:2b:3c:4d:5e en0 23h S R
fd00::a (incomplete) en0 0h S
`
	entries := ParseNDP(out)
	if len(entries) != 2 {
		t.Fatalf("expected 2 usable IPv6 entries, got %d: %+v", len(entries), entries)
	}
	if entries[0].IP != "fd00::5" || entries[0].MAC != "02:11:22:33:44:55" || entries[0].Interface != "eth0" || !entries[0].IPv6 {
		t.Errorf("unexpected first NDP entry: %+v", entries[0])
	}
	if entries[1].IP != "fd00::7" || entries[1].MAC != "00:1A:2B:3C:4D:5E" || entries[1].Interface != "en0" || !entries[1].IPv6 {
		t.Errorf("unexpected second NDP entry: %+v", entries[1])
	}
}

func TestPrivateRanges(t *testing.T) {
	private := []string{"192.168.1.10", "10.0.0.5", "172.16.5.4", "127.0.0.1", "169.254.1.2", "100.64.10.20", "fd00::1", "fe80::1"}
	for _, s := range private {
		if !IsPrivateIP(net.ParseIP(s)) {
			t.Errorf("%s should be treated as private", s)
		}
	}
	public := []string{"8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111"}
	for _, s := range public {
		if IsPrivateIP(net.ParseIP(s)) {
			t.Errorf("%s must not be treated as private", s)
		}
	}
	if IsPrivateIP(nil) {
		t.Error("nil IP must not be private")
	}
}

func TestIsPrivateCIDR(t *testing.T) {
	if !IsPrivateCIDR("192.168.1.0/24") || !IsPrivateCIDR("100.64.1.0/24") || !IsPrivateCIDR("fd00::/64") {
		t.Error("private CIDRs must be accepted")
	}
	if IsPrivateCIDR("8.8.8.0/24") || IsPrivateCIDR("0.0.0.0/0") || IsPrivateCIDR("not-a-cidr") {
		t.Error("public, default, or malformed CIDRs must be rejected")
	}
}

func TestSubnetHosts(t *testing.T) {
	hosts, err := SubnetHosts("192.168.1.0/30")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(hosts) != 2 || hosts[0] != "192.168.1.1" || hosts[1] != "192.168.1.2" {
		t.Errorf("unexpected hosts for /30: %v", hosts)
	}

	if _, err := SubnetHosts("8.8.8.0/24"); err == nil {
		t.Error("public subnet must be rejected for active scanning")
	}
	if _, err := SubnetHosts("10.0.0.0/8"); err == nil {
		t.Error("oversized subnet must be rejected")
	}
	if _, err := SubnetHosts("fd00::/120"); err == nil {
		t.Error("IPv6 subnet must be rejected for IPv4 host expansion")
	}
	if _, err := SubnetHosts("garbage"); err == nil {
		t.Error("invalid CIDR must be rejected")
	}
}
