package diagnostics

import (
	"strings"
	"testing"
)

func TestValidateTarget(t *testing.T) {
	valid := []string{"example.com", "192.168.1.1", "fe80::1", "router.local", "sub.domain-name.example"}
	for _, target := range valid {
		if err := ValidateTarget(target); err != nil {
			t.Errorf("ValidateTarget(%q) returned unexpected error: %v", target, err)
		}
	}

	invalid := []string{
		"",
		"   ",
		"-flag",
		"a b",
		"a;b",
		"foo/bar",
		"http://example.com",
		"$(whoami)",
		"a|b",
		strings.Repeat("a", 300),
	}
	for _, target := range invalid {
		if err := ValidateTarget(target); err == nil {
			t.Errorf("ValidateTarget(%q) should be rejected", target)
		}
	}
}
