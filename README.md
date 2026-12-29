# House Network

A local-first residential network monitoring, security, and diagnostics command center for your own computer and your own home network.

House Network runs entirely on your machine:

- **Desktop app** (Tauri 2) with a bundled Go monitoring service and SQLite database.
- **Web UI** (Next.js static export) that can be served by the local service at `http://127.0.0.1:8787`.
- **No cloud account, no hosted backend, no telemetry.** Nothing leaves your computer unless you explicitly run an opt-in internet test.

![status](https://img.shields.io/badge/status-early%20preview-00e6a0) ![license](https://img.shields.io/badge/license-not%20yet%20specified-687784)

## What it does

| Area | What is real |
| --- | --- |
| **Overview** | Live health checks (gateway, internet, DNS), measured throughput, device counts, active alerts and open findings. |
| **Network Map** | Interactive React Flow topology built from observed and configured relationships (verified / inferred / live traffic), with saved layouts. |
| **Networks** | Authorized local network profiles, interfaces, router integrations, export/import. |
| **Devices** | Inventory from ARP / IPv6 neighbor tables, authorized local scans, and router client lists; vendor lookup from a bundled IEEE OUI table; trust, names, icons, tags, notes, WOL, ping. |
| **Traffic Monitor** | Real interface byte/packet counters sampled locally (per-interface history, rollups, protocol mix from local connections). |
| **Connections** | TCP/UDP connection metadata observed on this computer (no payload capture). |
| **Wi-Fi Analyzer** | Nearby access points from the OS scan, estimated channel utilization, signal history, recommendations. |
| **Bluetooth** | Devices exposed by the operating system, with history where available. |
| **Security Center** | Explainable findings derived from measured events and inventory state (unknown devices, weak Wi-Fi security, reachability failures, latency/loss, bandwidth spikes). |
| **Alerts** | Rule-based alerts with cooldowns, acknowledgement/resolve, quiet hours, and desktop notifications. |
| **Firewall** | Read-only firewall visibility through supported router integrations; firewall editing is not supported. |
| **Diagnostics** | Ping, traceroute, DNS, connectivity checks, and an explicitly confirmed internet speed test. |
| **Network Tools** | MAC/OUI lookup, Wake-on-LAN, TCP port check, SSDP discovery, ARP and routing tables, subnet calculator, opt-in public IP lookup. |
| **Reports** | Historical analytics and export from locally stored measurements. |
| **Activity & Logs** | Searchable activity log with filters and export. |
| **Settings** | Eight tabs covering general, appearance, monitoring, router integrations, notifications, storage, privacy & security, and system. |
| **About** | Version, capabilities, documentation links, and acknowledgements. |

Every capability shown in the UI reports its own status: **available**, **permission required**, **router integration required**, **dependency required**, **unsupported**, or **planned**. Values that were not measured are shown as `—` (unavailable), never as a fabricated zero.

## Demo mode

The app has a clearly separated demo mode for exploring the interface without touching your network:

- Demo data is generated in the browser by an in-memory backend and is used **only** when demo mode is on.
- Demo mode is labelled everywhere: a persistent `DEMO MODE` banner, a `DEMO` badge, and `synthetic · demo` source badges.
- Demo data never mixes with real measurements and never writes to the local database.
- You can enter or exit demo mode from the onboarding screen, the top-bar indicator, Settings → System, or About.

## Quick start (from source)

Requirements:

- Node.js 20+ (npm)
- Go 1.26+ (the monitoring service is written in Go)

```bash
npm install
npm run dev
```

`npm run dev` starts the Go monitoring service on `127.0.0.1:8787` with a generated per-run token, waits for it to be healthy, then starts the Next.js UI on http://localhost:3000 with the API URL and token injected. Both processes stop together on Ctrl+C.

First launch runs a short onboarding flow: choose which interfaces to monitor, which private subnets are authorized for discovery, and how long to keep data. You can skip it and change everything later in Settings.

### Other scripts

| Command | Purpose |
| --- | --- |
| `npm run setup` | Check prerequisites (Node, Go, optional Rust), install dependencies, download Go modules. |
| `npm run dev` | Run the local service and the web UI in development. |
| `npm run build` | Build the static web export (`apps/web/out`) and the Go binary (`services/monitor/bin/`). |
| `npm start` | Serve the built UI and API from the Go service on http://127.0.0.1:8787. |
| `npm run desktop:dev` | Build the web export + Go sidecar and run the Tauri desktop app in development. |
| `npm run desktop:build` | Package the Tauri desktop app with its sidecar (installers for the current OS). |
| `npm run typecheck` | TypeScript strict typecheck for the web app. |
| `npm run lint` | TypeScript, ESLint, gofmt, `go vet`, and `cargo check` (when Rust is installed). |
| `npm run test` | Vitest (web), `go test ./...` (service), and `cargo test` (desktop, when installed). |

Environment variables used by the local service:

| Variable | Default | Meaning |
| --- | --- | --- |
| `HN_ADDR` | `127.0.0.1:8787` | Listen address. Non-loopback addresses are refused unless `HN_ALLOW_REMOTE=1`. |
| `HN_DATA_DIR` | OS application data dir (`~/Library/Application Support/HouseNetwork`, `%APPDATA%\HouseNetwork`, `~/.local/share/house-network`) | Database, API token, backups. |
| `HN_TOKEN` | generated and stored at `<HN_DATA_DIR>/api-token` (mode 0600) | Shared secret required in the `X-HN-Token` header. Minimum 24 characters. |
| `HN_WEB_DIR` | unset | Optional static web export directory served by the service. |
| `HN_ALLOW_REMOTE` | off | **Not recommended.** Allows binding a non-loopback address. The API token is then reachable from your network. |

## Desktop app

The desktop shell lives in `apps/desktop` (Tauri 2, Rust):

- Starts the bundled Go sidecar on `127.0.0.1:8787` using the same data directory and token file as the service, then hands the UI its API URL and token through the `get_api_config` command.
- System tray icon with **Open House Network** / **Quit**, single-instance behaviour, window-state persistence.
- Close-to-tray (`minimizeToTray`), launch at startup (`launchAtStartup`), and native alert notifications (`desktopNotifications`) follow the app's Settings.
- A restrictive Content Security Policy allows only local resources and the loopback API.

`npm run desktop:build` produces platform installers with a SHA-256 checksum in the release workflow:

- Windows: `.exe` (NSIS) and `.msi`
- macOS: `.dmg`
- Linux: `.AppImage`, `.deb`, `.rpm`

## Architecture at a glance

```
apps/web        Next.js App Router + Tailwind + shadcn/ui + React Flow + Recharts + TanStack Table + Zustand + React Query
apps/desktop    Tauri 2 Rust shell (tray, sidecar lifecycle, notifications, autostart, CSP)
services/monitor  Go service: REST + SSE API, monitoring loops, SQLite storage, OS adapters, router adapters
scripts         Node scripts for setup, dev, build, start, desktop, lint, test, sidecar build
docs            Architecture, API, database, routers, capabilities, platforms, security, development, retention, performance
```

Read more:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — components, data flow, monitoring loops, adapters.
- [docs/API.md](docs/API.md) — every REST and SSE endpoint with payload notes.
- [docs/DATABASE.md](docs/DATABASE.md) — SQLite schema, indexes, migrations, rollups.
- [docs/ROUTER_INTEGRATIONS.md](docs/ROUTER_INTEGRATIONS.md) — supported and planned router adapters, how to add one.
- [docs/CAPABILITIES.md](docs/CAPABILITIES.md) — what is measured, what needs setup, what is unavailable.
- [docs/PLATFORM_COMPATIBILITY.md](docs/PLATFORM_COMPATIBILITY.md) — Windows, macOS, Linux notes.
- [docs/SECURITY.md](docs/SECURITY.md) — local API protection, privacy, credential handling.
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — contributing, scripts, tests, release process.
- [docs/RETENTION.md](docs/RETENTION.md) — what is stored, for how long, and how to delete it.
- [docs/PERFORMANCE.md](docs/PERFORMANCE.md) — sampling, downsampling, batching, resource use.

## Honest limitations

House Network never fakes results. You will see these limitations in the UI instead of invented data:

- **Per-device traffic** requires a router integration or a supported AP; with local-only monitoring, traffic is measured per interface on this computer.
- **Firewall rule management and device blocking** are not supported. The Firewall page reads rules from supported router adapters and otherwise explains that no firewall source is configured. Block/unblock returns a clear `409` message.
- **Packet capture** is not implemented (planned).
- **Router integrations**: OpenWrt (ubus JSON-RPC, read-only) is implemented. UniFi, MikroTik, pfSense, OPNsense, ASUS, and TP-Link are listed as planned and cannot be selected.
- **External requests are off by default.** Public IP lookup and the internet speed test require enabling *Allow explicit external requests* in Settings → Privacy & security. The speed test also requires an explicit confirmation each time.
- **Wi-Fi and Bluetooth** depend on OS tools and permissions; unavailable results show a reason instead of zeros.
- **Demo mode** is synthetic and always labelled.

## Privacy

- All measurements and settings stay in the local SQLite database under your user data directory.
- Router credentials are stored in the OS credential store (Keychain / Credential Manager / Secret Service) through `go-keyring`, never in SQLite or log files.
- Connection logging stores metadata only (addresses, ports, protocol, state, process name/pid); packet payloads are never captured.
- No analytics, crash reporting, or update pings.

## Security

The local API is protected by loopback binding, Host validation (DNS rebinding protection), an Origin allowlist, and a per-instance token compared in constant time. See [docs/SECURITY.md](docs/SECURITY.md) for details and how to report a vulnerability.

## License

No license file is included in this repository at this time. All rights are reserved by the author; do not redistribute without permission.
