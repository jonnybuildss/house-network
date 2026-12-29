//go:build darwin

package platform

import "testing"

func TestParseDefaultRoute(t *testing.T) {
	output := `Routing tables

Internet:
Destination        Gateway            Flags               Netif Expire
default            192.168.1.254      UGScg                 en0
127.0.0.1          localhost          UGScnp                lo0
192.168.1.0/24     link#15            UCSIg                 en0
`
	route := parseDefaultRoute(output)
	if route.Gateway != "192.168.1.254" {
		t.Errorf("gateway = %q, want 192.168.1.254", route.Gateway)
	}
	if route.Interface != "en0" {
		t.Errorf("interface = %q, want en0", route.Interface)
	}

	if got := parseDefaultRoute("default 10.0.0.1 UGSc en1\n"); got.Gateway != "10.0.0.1" || got.Interface != "en1" {
		t.Errorf("unexpected route: %+v", got)
	}
	if got := parseDefaultRoute("default link#4 UCSIg en0\n"); got.Gateway != "" || got.Interface != "" {
		t.Errorf("non-IPv4 gateway must be ignored, got %+v", got)
	}
	if got := parseDefaultRoute(""); got.Gateway != "" || got.Interface != "" {
		t.Errorf("empty output must return zero route, got %+v", got)
	}
}
