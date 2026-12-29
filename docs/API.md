# Local API

Base URL: `http://127.0.0.1:8787` (loopback only by default).

## Authentication and transport

- Every endpoint except `GET /api/v1/health` requires the header `X-HN-Token: <token>`.
- The token is read from `HN_TOKEN` or from `<HN_DATA_DIR>/api-token` (created with mode `0600`, 64 hex characters). Tokens shorter than 24 characters are rejected at startup.
- Token comparison is constant time. Missing or invalid tokens return `401 {"error": "missing or invalid X-HN-Token header"}`.
- Requests must use a loopback `Host` header (`localhost`, `127.0.0.1`, `::1`). Anything else returns `403` (DNS rebinding protection).
- Browsers may send an `Origin` header. Allowed origins: `tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost`, and any `http(s)` origin whose hostname is `localhost` or a loopback IP. Other origins return `403`. `OPTIONS` preflight returns `204` with CORS headers.
- Responses carry `Cache-Control: no-store` on authenticated endpoints, plus `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY`.
- Request bodies are JSON, limited to 4 MiB. Errors use the shape `{"error": "human-readable message"}` with an appropriate status code (`400`, `401`, `403`, `404`, `409`, `422`, `429`, `500`, `502`, `504`).
- Timestamps are UTC ISO-8601 with milliseconds (`2006-01-02T15:04:05.000Z`).

## Conventions

- Range queries accept `range` = `1m`, `5m`, `15m`, `1h`, `24h`, `7d`, `30d`, or `custom` with RFC3339 `from` and `to` (maximum span 370 days). Resolution is chosen automatically: raw up to 24 h, minute rollups up to 4 days, hourly up to 100 days, daily beyond that.
- Unknown/unsupported results are returned as `null` or a status like `unavailable` / `permission_required` — never as invented zeros.
- `confirm: true` is required by actions that contact external hosts or destroy data (speed test, log clearing, history clearing, reset).

## Health and core

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/v1/health` | Open (no token). Minimal liveness probe. |
| GET | `/api/v1/bootstrap` | App version, OS/arch/hostname, interfaces, networks, settings, capabilities, counts, monitoring state, health snapshot, router adapter list, onboarding flag, keyring status. |
| GET | `/api/v1/capabilities` | `{capabilities: [...]}` with status, reason, and setup hints. |
| GET | `/api/v1/interfaces` | `{interfaces: [...]}` network interfaces with addresses, counters, wireless flag, SSID. |
| GET | `/api/v1/system` | OS, arch, version, Go runtime, data directory, database path/size, permissions, keyring availability, uptime. |
| POST | `/api/v1/onboarding/complete` | `{monitoredInterfaces?, authorizedSubnets?, retention?, onboardingComplete?}` — saves onboarding choices and marks onboarding done. |
| POST | `/api/v1/monitoring/pause` | Pauses background sampling (SSE keeps running). Returns `{monitoring}`. |
| POST | `/api/v1/monitoring/resume` | Resumes background sampling. |
| GET | `/api/v1/overview?range=` | Aggregated dashboard payload: counts, health, interfaces, traffic points, top consumers, networks, recent alerts/findings/logs, monitoring state. |
| GET | `/api/v1/traffic?range=&interface=` | Traffic dashboard: series, summary, per-interface summary, live interface rates, protocol mix, destination summary, connections snapshot. |
| GET | `/api/v1/traffic/export?range=&interface=` | Downloadable CSV/JSON export of traffic history. |
| GET | `/api/v1/events` | Server-Sent Events stream (see below). |
| GET | `/api/v1/settings` | Current normalized settings. |
| PATCH | `/api/v1/settings` | Partial update of any settings field. Values are validated, clamped, and normalized; invalid payloads return `400`. Publishes a `settings` event. |

## Networks

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/v1/networks` | `{networks: [...]}` |
| POST | `/api/v1/networks` | Create a network profile (name required, 1–80 chars). |
| PATCH | `/api/v1/networks/{id}` | Update profile fields. |
| DELETE | `/api/v1/networks/{id}` | Delete a non-active profile. |
| POST | `/api/v1/networks/discover` | Refresh connected networks from the OS; returns `{networks}`. |
| POST | `/api/v1/networks/{id}/activate` | Set the active network profile; returns `{networks}`. |
| GET | `/api/v1/networks/export` | Download `{exportedAt, kind: "house-network-networks", version, networks}`. |
| POST | `/api/v1/networks/import` | `{networks: [...]}`; merges by id and returns `{networks, imported}`. |

## Devices and connections

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/v1/devices` | `{devices: [...], ...}` with trust, online state, manufacturer, IP/MAC, network, traffic (when measured). |
| GET | `/api/v1/devices/export` | Download device inventory export. |
| POST | `/api/v1/devices/scan` | Start an authorized-IP scan of configured `authorizedSubnets` (bounded, `/22` max). Returns `ScanState`. |
| POST | `/api/v1/devices/scan/cancel` | Cancel the running scan. |
| GET | `/api/v1/devices/{id}` | Device detail: device, history, findings, alerts, connections, latest traffic. |
| PATCH | `/api/v1/devices/{id}` | Update user fields: `displayName`, `category`, `customIcon`, `trusted`, `favorite`, `tags`, `notes`. |
| DELETE | `/api/v1/devices/{id}` | Remove a device (the local computer cannot be removed). |
| POST | `/api/v1/devices/{id}/wake` | Send a Wake-on-LAN magic packet to the device's MAC. |
| POST | `/api/v1/devices/{id}/block` | Always `409`: device blocking is not supported by local-only monitoring; requires router support that is not implemented. |
| POST | `/api/v1/devices/{id}/unblock` | Same as above. |
| GET | `/api/v1/connections?active=&deviceId=&protocol=&state=&search=` | `{connections: [...]}` metadata (local/remote address, port, protocol, state, process, first/last seen). |
| GET | `/api/v1/connections/export` | Download connection export. |

## Wireless

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/v1/wifi` | Latest stored scan (`{scan, ...}`) and history. |
| POST | `/api/v1/wifi/scan` | Request a fresh OS scan; returns the scan result (may report `permission_required` or `unsupported`). |
| GET | `/api/v1/wifi/analysis?band=` | Estimated channel utilization and recommendations for `2.4 GHz`, `5 GHz`, or `6 GHz`. |
| GET | `/api/v1/bluetooth` | Last Bluetooth scan result (adapters + devices). |
| POST | `/api/v1/bluetooth/scan` | Run an OS Bluetooth scan (duration from settings, clamped 5–60 s). |
| PATCH | `/api/v1/bluetooth/{id}` | Update user fields (e.g., name, trusted/ignored). |
| GET | `/api/v1/bluetooth/{id}/history` | RSSI/presence history for a device. |

## Security, alerts, firewall

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/v1/security/findings?status=&severity=` | `{findings: [...]}` with evidence, detection method, recommendation, status. |
| PATCH | `/api/v1/security/findings/{id}` | Update status (`open`, `acknowledged`, `resolved`) / confirmation. |
| GET | `/api/v1/alerts?status=&severity=&limit=` | `{alerts: [...]}` |
| PATCH | `/api/v1/alerts/{id}` | Acknowledge or resolve an alert. |
| GET | `/api/v1/alerts/export` | Download alert export. |
| GET | `/api/v1/firewall` | Firewall visibility: rules from enabled router adapters, or an availability status explaining why no firewall data exists. |

Findings and alerts are generated by rules (unknown device online, new device, randomized MAC, weak Wi-Fi security, gateway/internet unreachable, high latency, packet loss, bandwidth spike, router unreachable, monitoring error, …). Each finding carries its evidence and detection method; nothing is asserted without a measured source.

## Router integrations

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/v1/routers` | `{integrations: [...], adapters: [...]}` including adapter capability metadata and connection state (`pending`, `connected`, `error`, `unknown`). |
| POST | `/api/v1/routers/test` | Test unsaved credentials `{name, type, address, username, password, pollIntervalSec, verifyTls, enabled}` without saving. |
| POST | `/api/v1/routers` | Create an integration. Credentials go to the OS keyring; the database stores only non-secret fields. |
| PATCH | `/api/v1/routers/{id}` | Update an integration (blank password keeps the stored secret). |
| DELETE | `/api/v1/routers/{id}` | Remove integration and its stored credentials. |
| POST | `/api/v1/routers/{id}/test` | Test the saved integration. |
| POST | `/api/v1/routers/{id}/poll` | Poll now (clients, firewall rules, reachability). |

## Reports, logs, storage

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/v1/reports?range=&groupBy=` | Usage summary for the range, grouped by day/hour/device/network as supported. |
| GET | `/api/v1/reports/export?range=&groupBy=` | Download report (JSON/CSV). |
| GET | `/api/v1/logs?category=&severity=&search=&limit=&offset=` | `{logs: [...], total, ...}` |
| DELETE | `/api/v1/logs` | Requires `{"confirm": true}`. Clears activity logs. |
| GET | `/api/v1/logs/export` | Download logs (JSON/CSV). |
| GET | `/api/v1/storage` | Database size, row counts, retention settings, backup list, last maintenance run. |
| POST | `/api/v1/storage/backup` | Create a consistent SQLite backup file in `<dataDir>/backups/`. |
| GET | `/api/v1/storage/backups/{name}` | Download a backup file (name validated; no path traversal). |
| POST | `/api/v1/storage/restore` | Raw SQLite file body; validates and replaces the database, then reopens it. |
| POST | `/api/v1/storage/prune` | Run retention pruning now. |
| POST | `/api/v1/storage/clear-history` | Requires `{"confirm": true}`; removes measurements and logs but keeps settings and device user fields. |
| POST | `/api/v1/storage/reset` | Requires confirmation body; wipes database and returns to a fresh state. |
| GET | `/api/v1/storage/export` | Download a portable JSON export (settings, networks, device user fields, layouts). |
| GET | `/api/v1/map/layouts` | Saved map layouts. |
| POST | `/api/v1/map/layouts` | Save a layout `{name, data: {positions}}`. |
| DELETE | `/api/v1/map/layouts/{id}` | Delete a saved layout. |

## Diagnostics and tools

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/v1/diagnostics/ping` | `{target, count?}` — validates target, runs OS ping without a shell. |
| POST | `/api/v1/diagnostics/traceroute` | `{target, maxHops?}` — validates target, runs OS traceroute/tracert. |
| POST | `/api/v1/diagnostics/dns` | `{name, type}` (`A`, `AAAA`, `CNAME`, `MX`, `NS`, `TXT`, `SRV`, …). |
| POST | `/api/v1/diagnostics/speedtest` | **External.** Requires `{"confirm": true}` and `allowExternalRequests=true` in settings. Uses `speed.cloudflare.com`. |
| GET | `/api/v1/diagnostics/speedtests` | Stored speed test results. |
| POST | `/api/v1/diagnostics/checks` | Run connectivity checks: gateway, internet, DNS, reverse DNS, IPv6, interfaces, packet loss, default route. |
| GET | `/api/v1/diagnostics/history?kind=` | Stored diagnostic results. |
| GET | `/api/v1/diagnostics/iperf` | Whether an `iperf3` binary is available on this computer. |
| POST | `/api/v1/diagnostics/iperf` | Run `iperf3` against a user-supplied server (requires `iperf3`; returns `dependency_required` explanation otherwise). |
| POST | `/api/v1/tools/mac` | `{input}` → `{input, mac, valid, manufacturer, randomized, multicast}` — local OUI lookup, no network. |
| POST | `/api/v1/tools/wol` | `{mac, broadcast?}` → `{ok, message}`. |
| POST | `/api/v1/tools/port-check` | `{host, port, timeoutMs?}` → `{host, port, status, latencyMs, error?, explanation, source}`. Only private/loopback hosts or explicitly authorized targets. |
| POST | `/api/v1/tools/ssdp` | `{waitSec?}` → `{devices, durationMs, waitedSec}` via SSDP M-SEARCH multicast. |
| GET | `/api/v1/tools/routing-table` | `{raw, exitCode, durationMs, source}` (OS routing table text). |
| GET | `/api/v1/tools/arp-table` | `{entries, raw, source}` where entries are `{ip, mac, interface?, ipv6?}`. |
| POST | `/api/v1/tools/public-ip` | **External.** Requires `allowExternalRequests=true`. `{ip, isp, location, checkedAt, source, external}`. |
| POST | `/api/v1/tools/subnet` | `{cidr}` → IPv4 network/broadcast/first/last/host count/wildcard mask and usability flags. |

## Server-Sent Events

`GET /api/v1/events` (token required; SSE is same-origin via the static server or sent with fetch-event headers via the API origin in dev):

- `hello` — `{ts, version, subscribers}` on connect.
- `tick` — about every 2 s: `{ts, totals, interfaces, health, monitoring, counts}`.
- `activity` — a new activity log entry (category `alert` entries trigger in-app toasts when enabled and outside quiet hours).
- `alerts`, `security`, `device`, `networks`, `settings`, `router`, `monitoring` — invalidation hints for the UI.

The client reconnects automatically and shows a `LIVE` / `STALE` / `OFFLINE` indicator in the top bar.

## Status codes used by the UI

| Code | Typical cause |
| --- | --- |
| `400` | Invalid JSON or field validation failure. |
| `401` | Missing/wrong token. |
| `403` | Non-loopback Host, disallowed Origin, or blocked action. |
| `404` | Unknown id or resource. |
| `409` | Honest refusal: unsupported action (device block), conflicting state. |
| `422` | Unprocessable input (e.g., authorizing a public subnet). |
| `429` | Cooldown or rate guard on expensive actions. |
| `502` / `504` | Router adapter or external service failure/timeout. |
