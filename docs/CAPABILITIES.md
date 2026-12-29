# Capability Matrix

House Network reports the status of every capability at runtime (`GET /api/v1/capabilities`, shown in the UI with `CapabilityNotice` badges). Statuses are:

| Status | Meaning |
| --- | --- |
| `available` | Working with local measurements on this computer. |
| `partial` | Working with limits (e.g., some interfaces or fields unavailable). |
| `permission_required` | The OS denied access (Location, Wi-Fi scan, Bluetooth, etc.); the UI explains how to grant it. |
| `router_required` | Needs a configured router integration to obtain this data. |
| `dependency_required` | Needs an external tool (e.g., `iperf3`, `traceroute`, `ping`) that was not found. |
| `unsupported_os` / `unsupported_hardware` | This operating system or hardware cannot provide it. |
| `unavailable` | Temporarily unavailable (adapter error, service stopped, feature disabled). |
| `planned` | Not implemented yet, and never simulated. |

## Measured locally (no router needed)

| Capability | Source | Notes |
| --- | --- | --- |
| Interface throughput (rx/tx bps, bytes, packets) | OS interface counters sampled every `trafficSampleIntervalSec` | Per-interface, on this computer. Interfaces are only sampled when selected in onboarding/Settings (`monitoredInterfaces`). |
| Interface addresses, link state, Wi-Fi flag/SSID | OS interface list | SSID may be unknown without OS permission. |
| Device discovery (passive) | ARP table + IPv6 neighbor table | Finds devices that recently communicated with this computer/broadcast domain. |
| Device discovery (active) | TCP connect probes to hosts in authorized private subnets | Only private/loopback/link-local ranges, subnet size limited to `/22` or smaller, bounded concurrency/timeouts. |
| Device identification | Reverse DNS, hostname, vendor from bundled IEEE OUI table, open-port hints, OS heuristics | Fields without a source stay empty and display as `—`. |
| Randomized MAC / multicast detection | Locally administered and multicast bits in the MAC | Flags modern phones/laptops using private Wi-Fi addresses. |
| Connections | OS socket table (TCP/UDP metadata) | No payload capture. Process names when the OS exposes them. |
| Connectivity checks | ICMP echo to gateway/internet, DNS resolution | Internet checks follow the `internetChecksEnabled` setting. |
| Ping, traceroute, DNS lookups | OS tools with validated arguments | `traceroute`/`tracert` may be missing (`dependency_required`). |
| Wi-Fi scan & analysis | OS wireless scan | Neighbor list, channel width, band, RSSI, security; channel utilization is an *estimate* from beacon signal strength (clearly labelled). |
| Bluetooth devices | OS Bluetooth APIs/tools | Scan duration and scheduling are configurable; device names/RSSI depend on OS support. |
| Security findings & alerts | Rules over measured data and inventory state | Deduplicated, with cooldown windows and explainable evidence. |
| LAN tools: MAC lookup, WOL, SSDP discovery, port check, ARP/routing table, subnet calculator | Local OS tables / LAN protocols | Port check targets are restricted to private/loopback/authorized hosts. |
| Wake-on-LAN | Magic packet sent locally | Requires the target NIC to have WoL enabled. |

## Needs explicit opt-in (external requests)

| Capability | Requirement | Notes |
| --- | --- | --- |
| Public IP lookup | `allowExternalRequests=true` in Settings → Privacy & security | Contacts an external IP echo service; returns IP, ISP/org, location (coarse), timestamp, source. Disabled by default; UI buttons are disabled with an explanation. |
| Internet speed test | `allowExternalRequests=true` **and** `{"confirm": true}` per run | Sends/receives data to `speed.cloudflare.com`. Shows a confirmation dialog describing bandwidth use. Results are stored locally. |

## Router integration required

| Capability | Requirement | Notes |
| --- | --- | --- |
| Router DHCP client list merged into device inventory | An enabled router adapter (OpenWrt implemented) | Clients appear with source `router`. |
| Per-device traffic | Router/AP traffic statistics via an adapter that provides them | Without it, per-device throughput is `—`; only per-interface totals exist. The UI marks the source honestly. |
| Firewall visibility | Router adapter with firewall read support (OpenWrt implemented) | Rules are read-only, with a source badge and last-updated time. |
| Firewall rule management | — | **Unsupported.** No adapter writes rules. The Firewall page explains this. |
| Device blocking / unblocking | — | **Unsupported.** API returns `409` with an explanation; the UI disables the action with a tooltip. |
| Router reachability monitoring | Configured adapter | Feeds alerts and the router state indicator. |

## Dependency or permission required

| Capability | Requirement |
| --- | --- |
| `iperf3` throughput test | `iperf3` installed and on `PATH`; status checked by `GET /api/v1/diagnostics/iperf`. |
| Traceroute | OS `traceroute`/`tracert` binary. |
| Wi-Fi scan details (SSID names on macOS 14+, etc.) | Location permission for the desktop app/terminal; Linux `nl80211` access. |
| Bluetooth scanning | OS Bluetooth permission (macOS) or BlueZ/Windows APIs in range; may be unavailable in VMs. |
| Routing/ARP tables | OS commands (`ip`/`route`/`arp`/`netsh`). Missing commands report `dependency_required`. |

## Planned / not implemented

| Capability | Status |
| --- | --- |
| Packet capture / deep packet inspection | `planned`. Traffic content is never captured in this version. |
| Firewall rule editing | Not supported; explained in the UI. |
| Device blocking | Not supported; explained in the UI. |
| UniFi, MikroTik, pfSense, OPNsense, ASUS, TP-Link adapters | `planned`; listed but not selectable. |
| Router traffic shaping / QoS controls | Not supported. |

## Demo mode

Demo mode is a synthetic, browser-only experience for exploring the UI. It is always labelled (`DEMO MODE` banner, `DEMO` badge, `synthetic · demo` source badges), never mixes with real measurements, and never writes to the database or contacts the network.
