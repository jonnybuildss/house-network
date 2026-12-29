package oui

import "testing"

func TestNormalizeMAC(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"aa-bb-cc-dd-ee-ff", "AA:BB:CC:DD:EE:FF"},
		{"aabb.ccdd.eeff", "AA:BB:CC:DD:EE:FF"},
		{" 00:11:22:33:44:55 ", "00:11:22:33:44:55"},
		{"aabbccddeeff", "AA:BB:CC:DD:EE:FF"},
		{"", ""},
		{"00:11:22:33:44", ""},
		{"zz:11:22:33:44:55", ""},
	}
	for _, tc := range cases {
		if got := NormalizeMAC(tc.in); got != tc.want {
			t.Errorf("NormalizeMAC(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestLocallyAdministeredAndMulticastBits(t *testing.T) {
	if !IsRandomized("02:11:22:33:44:55") {
		t.Error("expected locally administered bit to be detected")
	}
	if IsRandomized("00:11:22:33:44:55") {
		t.Error("globally unique MAC must not be reported as randomized")
	}
	if IsRandomized("not-a-mac") {
		t.Error("invalid MAC must not be reported as randomized")
	}
	if !IsMulticast("01:00:5e:00:00:01") {
		t.Error("expected multicast bit to be detected")
	}
	if IsMulticast("00:11:22:33:44:55") {
		t.Error("unicast MAC must not be reported as multicast")
	}
	if !IsMulticast("nonsense") {
		t.Error("invalid MAC must be rejected as multicast")
	}
}

func TestLookupUnknown(t *testing.T) {
	if got := Lookup("not-a-mac"); got != "" {
		t.Errorf("Lookup(invalid) = %q, want empty string", got)
	}
	// Must not panic and must return a string for any valid MAC.
	_ = Lookup("00:00:00:00:00:00")
	_ = Lookup("02:11:22:33:44:55")
}
