//go:build !darwin && !linux && !windows

package platform

import "strconv"

func isElevated() bool { return false }

func wirelessInterfaces() map[string]bool { return map[string]bool{} }

func DefaultRoute() Route { return Route{} }

func DNSServers() []string { return []string{} }

func ConnectedSSID(string) string { return "" }

func pingArgs(host string, count, timeoutSec int) []string {
	return []string{"-c", strconv.Itoa(count), "-W", strconv.Itoa(timeoutSec), host}
}

func tracerouteArgs(host string, maxHops int) []string {
	return []string{"-m", strconv.Itoa(maxHops), host}
}

func routingTableCmd() (string, []string) { return "netstat", []string{"-rn"} }

func arpTableArgs() []string { return []string{"-an"} }
