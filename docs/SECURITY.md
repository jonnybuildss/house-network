# Security and Privacy

House Network handles sensitive information about your home network. It is designed to keep that information on your computer and to make every network action explicit.

## Local API protection

| Control | Implementation |
| --- | --- |
| Loopback binding | The service refuses to listen on a non-loopback address unless `HN_ALLOW_REMOTE=1` is set. Default `127.0.0.1:8787`. |
| Token authentication | Every `/api/v1/*` endpoint except `/api/v1/health` requires `X-HN-Token`. Tokens are 256-bit random hex (or `HN_TOKEN`, minimum 24 chars) and compared with `subtle.ConstantTimeCompare`. A missing or wrong token returns `401`. |
| Token storage | `<HN_DATA_DIR>/api-token`, written with mode `0600` in a `0700` data directory. Not stored in the repository; `.gitignore` excludes token/database files. |
| DNS rebinding protection | Requests must carry a loopback `Host` header (`localhost`, `127.0.0.1`, `::1`). Anything else returns `403`. |
| Origin allowlist | Browser `Origin` headers are accepted only for the Tauri origins (`tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost`) and loopback origins (`localhost` / loopback IP on any port). Other web pages cannot call the API even if they know the port; they get `403`. Preflights require an allowed origin. |
| No cookies | Authentication is header-based, so a browser page cannot ride an ambient session (CSRF resistant). |
| Response headers | `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` on API responses. |
| Request bounds | JSON bodies capped at 4 MiB; HTTP header size capped; read-header and idle timeouts set; targets validated before being passed to OS tools (no shell, no spaces, no leading dash). |

`HN_ALLOW_REMOTE=1` disables the loopback checks and logs a warning. The token then becomes reachable over the network and there is no TLS — do not use it on untrusted networks. The static UI does not inject the token for non-loopback hosts.

## How the UI gets its token

- **Served by the Go service**: for loopback HTML navigations, the server injects `window.__HN_CONFIG__` with `{baseUrl: "", token}` into the page. The token never appears in URLs or logs.
- **Desktop app**: the Rust shell reads `<dataDir>/api-token` and exposes it through the Tauri `get_api_config` command; the token stays in process memory.
- **Development**: `npm run dev` generates a per-run token and injects it into the Next.js process as `NEXT_PUBLIC_HN_TOKEN` (development only).

## Router credentials

- Stored only in the OS credential store via `go-keyring` (macOS Keychain, Windows Credential Manager, Linux Secret Service / `pass`), service name `house-network-router`. Never in SQLite, JSON exports, or logs.
- If the keyring is unavailable, saving credentials is refused and the UI explains why.
- Credentials can be replaced by saving a new password (blank keeps the existing secret) and are deleted from the keyring when the integration is removed.
- Router addresses are validated (`http`/`https` only, no embedded credentials, no whitespace/control characters); TLS verification defaults to on.
- There is a single test/list endpoint per integration; errors are sanitized (newlines removed, 300-character bound) before storage.

## Network behaviour and external requests

- **By default the app makes no external requests.** All measurements are local: interface counters, ARP/NDP tables, OS socket tables, Wi-Fi/Bluetooth scans, ICMP/DNS checks to your gateway and resolver targets, and (only if enabled and authorized) private-subnet TCP probes.
- **Opt-in external actions**:
  - Public IP lookup (`POST /api/v1/tools/public-ip`) — only enabled after setting `allowExternalRequests=true` and clicking the button.
  - Internet speed test (`POST /api/v1/diagnostics/speedtest`) — requires `allowExternalRequests=true` **and** `confirm: true` in the request; the UI shows a confirmation dialog that names `speed.cloudflare.com` and explains bandwidth use.
  - `iperf3` tests — require a user-supplied server and a local `iperf3` binary.
- **Active scans** (`POST /api/v1/devices/scan`) only probe private, loopback, link-local, or CGNAT ranges from your authorized list, at most a `/22`, with bounded concurrency and timeouts. Public subnets are rejected (`422`).
- **Port checks** are restricted to private/loopback/authorized hosts.
- **SSDP discovery** sends a standard M-SEARCH multicast on the local link only.
- No telemetry, analytics, crash reporting, ads, or update checks exist in the code.

## Privacy: what is stored

- Device inventory (names, MAC/IP, vendor, hostname, trust, notes, tags), network profiles, traffic counters/rollups, connection metadata (no payloads), Wi-Fi observations, Bluetooth devices, health check results, diagnostic results, alerts, findings, activity logs, settings, saved map layouts, and router integration metadata.
- **Never captured**: packet payloads, HTTP contents, DNS query contents beyond explicit diagnostic lookups, keystrokes, files, or screen contents.
- Connection logging stores local/remote addresses, ports, protocol, state, timestamps, and process name/pid when the OS exposes it. Metadata collection can be disabled in Settings → Privacy.
- Retention for every data class is configurable, and Settings → Storage can clear history, reset the database, create backups, and restore them. See `docs/RETENTION.md`.

## Desktop shell hardening

- **Content Security Policy** in `tauri.conf.json`: `default-src 'self'`; scripts/styles limited to self plus inline (required by the static Next.js export); images self/data/blob; connections limited to self, Tauri IPC, and `http://127.0.0.1:8787`; `object-src 'none'`; `frame-ancestors 'none'`. No remote scripts or fonts are loaded (UI fonts are bundled).
- **Capabilities**: the main window only receives `core:default`. Custom commands (`get_api_config`, `apply_desktop_settings`, `send_notification`) are narrowly scoped; there is no shell, filesystem, or HTTP plugin exposed to the webview.
- **Single instance plugin** prevents a second launch; a second invocation focuses the existing window instead.
- **Sidecar** is launched without a shell, with a fixed loopback address, the shared token file, and no inherited `HN_TOKEN` override. The sidecar is terminated when the app quits.

## Demo mode safety

Demo mode runs entirely in the browser. It cannot call the real API, write to the database, or send packets. It is always visibly labelled so a screenshot or screen share cannot be mistaken for real measurements.

## Supply chain

- Dependencies are pinned in `package-lock.json` and `go.sum`; CI runs `npm audit --omit=dev` and `govulncheck` (advisory) on every push.
- GitHub Actions release artifacts are built from tagged commits and published with SHA-256 checksums.

## Reporting a vulnerability

Please open a private report through GitHub Security Advisories for `jonnybuildss/house-network`, or open an issue that describes the impact without including sensitive details. Include the version, OS, and reproduction steps. Do not attach real router credentials, API tokens, or household data.
