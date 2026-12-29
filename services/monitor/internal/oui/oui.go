// Package oui maps MAC address prefixes to manufacturers using a local copy of
// the IEEE Organizationally Unique Identifier registry.
package oui

import (
	_ "embed"
	"strings"
	"sync"
)

// The data file is derived from the public IEEE MA-L registry
// (https://standards-oui.ieee.org/oui/oui.csv) and contains only the 24-bit
// assignment prefix and the organization name.
//
//go:embed data/oui.csv
var rawTable string

var (
	once  sync.Once
	table map[string]string
)

func load() {
	table = make(map[string]string, 42000)
	for _, line := range strings.Split(rawTable, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || line[0] == '#' {
			continue
		}
		prefix, vendor, ok := strings.Cut(line, ",")
		if !ok || len(prefix) < 6 {
			continue
		}
		table[strings.ToUpper(prefix[:6])] = strings.TrimSpace(vendor)
	}
}

// NormalizeMAC returns an uppercase colon-separated MAC address, or "" if the
// input does not look like a 48-bit MAC.
func NormalizeMAC(mac string) string {
	clean := strings.ToUpper(strings.TrimSpace(mac))
	clean = strings.NewReplacer(":", "", "-", "", ".", "", " ", "").Replace(clean)
	if len(clean) != 12 {
		return ""
	}
	for _, r := range clean {
		if !((r >= '0' && r <= '9') || (r >= 'A' && r <= 'F')) {
			return ""
		}
	}
	return clean[0:2] + ":" + clean[2:4] + ":" + clean[4:6] + ":" + clean[6:8] + ":" + clean[8:10] + ":" + clean[10:12]
}

// Lookup returns the manufacturer for a MAC address, or "" when unknown.
func Lookup(mac string) string {
	norm := NormalizeMAC(mac)
	if norm == "" {
		return ""
	}
	once.Do(load)
	return table[strings.ReplaceAll(norm, ":", "")[:6]]
}

// IsRandomized reports whether the MAC has the locally-administered bit set,
// which is typical for privacy-randomized addresses on modern phones and laptops.
func IsRandomized(mac string) bool {
	norm := NormalizeMAC(mac)
	if norm == "" {
		return false
	}
	var first byte
	_, _ = fmtHex(norm[0:2], &first)
	return first&0x02 != 0
}

// IsMulticast reports whether the MAC has the multicast bit set.
func IsMulticast(mac string) bool {
	norm := NormalizeMAC(mac)
	if norm == "" {
		return true
	}
	var first byte
	_, _ = fmtHex(norm[0:2], &first)
	return first&0x01 != 0
}

func fmtHex(s string, out *byte) (int, error) {
	var v byte
	for i := 0; i < len(s); i++ {
		c := s[i]
		v <<= 4
		switch {
		case c >= '0' && c <= '9':
			v |= c - '0'
		case c >= 'A' && c <= 'F':
			v |= c - 'A' + 10
		}
	}
	*out = v
	return len(s), nil
}
