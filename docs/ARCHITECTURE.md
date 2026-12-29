# Architecture

House Network is three cooperating pieces plus a shared set of scripts and documentation:

```
┌──────────────────────────────────────────────────────────────────────┐
│ Desktop shell (optional) — apps/desktop (Tauri 2, Rust)             │
│  • starts the Go sidecar on 127.0.0.1:8787                           │
│  • tray icon, close-to-tray, autostart, native notifications         │
│  • exposes get_api_config, apply_desktop_settings, send_notification │
│  • serves the static web export under a strict CSP                   │
└───────────────┬──────────────────────────────────────────────────────┘
                │ IPC (api URL + token)
┌───────────────▼──────────────────────────────────────────────────────┐
│ Web UI — apps/web (Next.js App Router, static export)                │
│  • 17 pages + onboarding + command palette                           │
│  • React Query for REST, EventSource for live SSE ticks              │
│  • Zustand session store (bootstrap, settings, demo mode)            │
│  • DemoBackend (in-memory, browser-only) used only in demo mode      │
└───────────────┬──────────────────────────────────────────────────────┘
                │ HTTP + SSE on 127.0.0.1:8787, X-HN-Token header
┌───────────────▼──────────────────────────────────────────────────────┐
│ Monitoring service — services/monitor (Go)                           │
│  api/         REST handlers, SSE hub, static export serving          │
│  monitor/     Service: background loops, orchestration, queries      │
│  storage/     SQLite (WAL) + embedded migrations + rollups           │
│  discovery/   ARP, IPv6 NDP, authorized TCP probes, reverse DNS      │
│  traffic/     Interface counters sampler, connection collector       │
│  wifi/ bt/    OS-specific wireless / Bluetooth adapters              │
│  security/    Explainable finding rules                              │
│  routers/     Adapter registry, OpenWrt ubus adapter, keyring creds  │
│  diagnostics/ Ping, traceroute, DNS, checks, speed test, tools       │
│  platform/    OS interface / route / DNS / SSID helpers              │
│  oui/         Embedded IEEE MA-L registry lookup                     │
└──────────────────────────────────────────────────────────────────────┘
```

## Runtime modes

1. **Development (`npm run dev`)**
   Next.js dev server on `http://localhost:3000`; Go service on `127.0.0.1:8787`. The dev script generates a per-run token and injects `NEXT_PUBLIC_HN_API` and `NEXT_PUBLIC_HN_TOKEN` into the web process. The Go service allows loopback origins on any port and answers CORS preflights.

2. **Single process (`npm start`, or `house-network-monitor` with `HN_WEB_DIR`)**
   The Go service serves the static export from `HN_WEB_DIR`. For HTML navigations on loopback hosts, it injects `window.__HN_CONFIG__ = { baseUrl: "", token: "…" }` so the same-origin UI can call `/api/v1/*` with the token. For non-loopback hosts (only when `HN_ALLOW_REMOTE=1`) the token is not injected.

3. **Desktop app (`npm run desktop:dev` / `npm run desktop:build`)**
   Tauri loads the bundled static export. The Rust shell spawns the sidecar binary with `HN_DATA_DIR` and `HN_ADDR=127.0.0.1:8787`, waits for `<dataDir>/api-token` and a successful authenticated `GET /api/v1/bootstrap`, and stores the config in app state. The UI calls `get_api_config` through Tauri IPC when `window.__HN_CONFIG__` is absent.

4. **Demo mode (browser only)**
   `enterDemo()` installs a `DemoBackend` handler in `lib/api.ts`. Every `apiFetch`, download, and event subscription is routed to it until `exitDemo()`. No demo data is ever sent to the Go service, and no real data is displayed in demo mode. Demo state is persisted only as `hn:mode=demo` in `localStorage`.

## Configuration resolution in the UI

`initApiConfig()` (`apps/web/src/lib/api.ts`) resolves, in order:

1. `window.__HN_CONFIG__` injected by the Go service.
2. Tauri `invoke("get_api_config")` when running inside the desktop shell.
3. `NEXT_PUBLIC_HN_API` / `NEXT_PUBLIC_HN_TOKEN` (development).
4. Fallback `http://127.0.0.1:8787` with no token (shows a connection error screen).

## Monitoring service lifecycle

`cmd/monitor/main.go`:

1. Loads configuration from environment (`HN_*`), prepares the data directory, token, and loopback guard.
2. Opens SQLite (`house-network.db`) and applies embedded migrations.
3. Constructs `monitor.Service`, starts background loops with a context cancelled by SIGINT/SIGTERM.
4. Starts the HTTP server (API, SSE, static export). On shutdown it drains the HTTP server for up to 5 seconds and stops the loops.

`monitor.Service` background loops are scheduled from settings (see `docs/PERFORMANCE.md`):

- **Traffic sampler** — interface counters at `trafficSampleIntervalSec`; inserts raw samples in batches and publishes a `tick` event with live rates, health summary, and counts.
- **Discovery** — passive ARP / IPv6 neighbor observation every `discoveryIntervalSec`, plus optional active probing of authorized subnets every `activeScanIntervalSec` (bounded to private ranges, `/22` or smaller). First-seen devices produce `device` events, an informational finding, and alerts per rules.
- **Health checks** — gateway, internet (ICMP), and DNS reachability (when internet checks are enabled); failures/restores raise alerts with cooldowns.
- **Wi-Fi scan** — every `wifiIntervalSec`; stores per-network observations and signal history.
- **Bluetooth scan** — optional periodic scans (duration bounded).
- **Router polling** — each enabled integration is polled at its own interval; clients, firewall state, and reachability are ingested.
- **Maintenance** — rollups (raw → minute → hour → day), retention pruning, and log pruning (`service_maintenance.go`).

All loops are independent goroutines that log errors as activity events; a failing adapter reports `unavailable` rather than zero values.

## Storage

SQLite via `modernc.org/sqlite` (pure Go, no CGO) with WAL mode, `synchronous=NORMAL`, `busy_timeout=5000`, foreign keys on, and a single writer connection. Migrations are embedded SQL files applied in order and recorded in `schema_migrations`. See `docs/DATABASE.md`.

Settings live in the `settings` table as a JSON document under key `app.settings`; updates are validated, normalized, and clamped by `model.Settings.Normalize()`.

## API layer

- `internal/api/server.go` builds the handler tree, applies loopback Host + Origin checks, CORS, security headers, and token auth.
- Routers are grouped into `handlers_core.go`, `handlers_devices.go`, and `handlers_tools.go`.
- Handlers return JSON models from `internal/model/entities.go` (the typed contract mirrored in `apps/web/src/lib/types.ts`) and `{"error": "…"}` with an HTTP status on failure.
- Server-Sent Events (`GET /api/v1/events`) push lightweight `tick` messages about every 2 seconds, plus `activity`, `alerts`, `security`, `device`, `networks`, `settings`, `router`, `monitoring`, and `hello` events. The UI reacts by invalidating React Query caches and updating live counters.

## Frontend structure

```
apps/web/src/
  app/(app)/<page>/page.tsx    One page per feature, each rendered inside AppFrame
  components/shell/            app-shell (sidebar, top bar, status), command-palette, device-drawer, onboarding
  components/ui/               shadcn/ui primitives (Radix based)
  components/charts.tsx        Recharts wrappers (traffic area/line, metric lines, sparkline)
  components/common.tsx        Shared page/panel/metric/state components and source badges
  components/providers.tsx     React Query, appearance sync, SSE bridge, alert notifications, desktop bridge
  lib/api.ts                   Fetch wrapper, SSE subscription, runtime config, demo routing
  lib/demo.ts                  Synthetic DemoBackend and data generators
  lib/store.ts                 Zustand session store (bootstrap, settings, demo, SSE state)
  lib/hooks.ts                 useApi, time ranges, time prefs, speed units
  lib/types.ts                 TypeScript mirrors of the Go models and API payloads
  lib/format.ts, nav.ts        Formatting helpers and navigation model
```

### Layout and viewport rules

- The frame is `100dvh` with the page body as a flex column; pages use `Page` with `min-h-0 flex-1` panels so the viewport never scrolls.
- Tables and long lists scroll inside their own panel with thin `hn-scroll` scrollbars.
- Visual language: dark cyberpunk palette (deep navy, neon mint `#00e6a0`, cyan `#22d3ee`, amber, magenta) with Geist for UI text and JetBrains Mono for technical values; light theme and accent variants are available in Settings → Appearance.

## Desktop shell details

- **Sidecar resolution**: `HN_MONITOR_BIN` override, next to the executable (`house-network-monitor[.exe]`, also the triple-suffixed dev name), `src-tauri/binaries/` during development, or the working directory's `binaries/` folder.
- **Token sharing**: the shell does not generate tokens; it reads `<dataDir>/api-token`, which the Go service creates with mode `0600`. If a service is already running for that data directory with a matching token (for example a dev backend), the shell reuses it instead of spawning another.
- **Close behaviour**: closing the window hides it to the tray when `minimizeToTray` is on (default), otherwise it quits and terminates the sidecar. Tray → Quit always exits and stops the sidecar.
- **Settings forwarding**: the web UI's `DesktopBridge` calls `apply_desktop_settings` whenever settings change; the shell enables/disables autostart accordingly.
- **Notifications**: `AlertTicker` calls `send_notification` for new active alerts when desktop notifications are enabled and quiet hours are inactive.

## Extending

- **New API endpoint**: add the handler and route in `internal/api`, add the model to `internal/model/entities.go`, mirror the type in `apps/web/src/lib/types.ts`, optionally handle demo mode in `lib/demo.ts`, document it in `docs/API.md`.
- **New page**: add `app/(app)/<route>/page.tsx`, register it in `lib/nav.ts` (`NAV_GROUPS` + `PAGE_DESCRIPTIONS`), and add an icon mapping in `components/shell/nav-icons.ts`.
- **New router adapter**: implement the `routers.Adapter` interface and register it; see `docs/ROUTER_INTEGRATIONS.md`.
- **New migration**: add `internal/storage/migrations/000N_name.sql`; never edit an applied migration.
