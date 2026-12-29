package routers

import (
	"strings"
	"testing"
)

func TestNormalizeAddress(t *testing.T) {
	cases := []struct {
		in      string
		want    string
		wantErr bool
	}{
		{"192.168.1.1", "http://192.168.1.1", false},
		{"192.168.1.1/", "http://192.168.1.1", false},
		{"https://router.local/", "https://router.local", false},
		{"http://openwrt.lan:8080/", "http://openwrt.lan:8080", false},
		{"  http://192.168.0.1  ", "http://192.168.0.1", false},
		{"", "", true},
		{"   ", "", true},
		{"ftp://192.168.1.1", "", true},
		{"http://user@192.168.1.1", "", true},
		{"http://192.168.1.1 /x", "", true},
	}
	for _, tc := range cases {
		got, err := NormalizeAddress(tc.in)
		if tc.wantErr {
			if err == nil {
				t.Errorf("NormalizeAddress(%q) should fail, got %q", tc.in, got)
			}
			continue
		}
		if err != nil {
			t.Errorf("NormalizeAddress(%q) unexpected error: %v", tc.in, err)
			continue
		}
		if got != tc.want {
			t.Errorf("NormalizeAddress(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestSanitizeErrorMessage(t *testing.T) {
	got := SanitizeErrorMessage("  first line\nsecond line\r\nthird  ")
	if strings.ContainsAny(got, "\r\n") {
		t.Errorf("newlines must be removed, got %q", got)
	}
	if got != "first line second line  third" {
		t.Errorf("unexpected sanitized message: %q", got)
	}

	long := strings.Repeat("x", 500)
	out := SanitizeErrorMessage(long)
	if !strings.HasSuffix(out, "…") {
		t.Errorf("long message must be truncated with an ellipsis")
	}
	if len([]rune(out)) != 301 {
		t.Errorf("truncated message should be 301 characters, got %d", len([]rune(out)))
	}
}
