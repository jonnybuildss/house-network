# Router Integrations

Router integrations add data that cannot be measured from this computer alone: the router's DHCP client list, firewall rules, and reachability status. They are optional, read-only where the adapter supports it, and never required for local monitoring.

## Status

| Adapter | Type id | Status | Access | Data |
| --- | --- | --- | --- | --- |
| OpenWrt (ubus JSON-RPC) | `openwrt` | **Implemented** | Read-only ubus calls over HTTP(S) (`/ubus`) using a router username/password | Connected clients (hostapd/wireless + DHCP leases), firewall rules (read-only), router reachability |
| Ubiquiti UniFi | `unifi` | Planned | — | — |
| MikroTik RouterOS | `mikrotik` | Planned | — | — |
| pfSense | `pfsense` | Planned | — | — |
| OPNsense | `opnsense` | Planned | — | — |
| ASUS (AsusWRT) | `asus` | Planned | — | — |
| TP-Link | `tplink` | Planned | — | — |

Only adapters with status `implemented` or `beta` can be selected in Settings → Router Integrations. Planned adapters are listed for visibility with a clear "planned" label and cannot be configured. Attempts to use them return an explanatory error; nothing is simulated.

## Security model

- **Credentials**: username/password are stored via `go-keyring` in the operating system credential store (macOS Keychain, Windows Credential Manager, Linux Secret Service / `pass` fallback depending on the keyring setup) under the service name `house-network-router`. The database stores only non-secret fields (name, type, address, username, poll interval, TLS verification, enabled flag, state, last error, last polled timestamp).
- If the OS keyring is unavailable, the Settings page reports the keyring status and refuses to save credentials instead of writing plaintext secrets.
- **Addresses** are normalized and restricted to `http://` or `https://`; credentials in URLs (`user@host`) and whitespace/control characters are rejected.
- **TLS verification** is on by default. Disabling it is a per-integration option with a warning.
- **Error sanitizing**: error messages are stripped of newlines and bounded to 300 characters before storage/display.
- Polling is read-only; House Network never writes firewall rules, changes router configuration, or blocks devices through the router in this version.

## Adding an integration

1. Open **Settings → Router Integrations** (or the onboarding flow later) and choose **OpenWrt (ubus)**.
2. Enter a display name, router address (for example `192.168.1.1` or `https://192.168.1.1`), and a router account with read access (the `root` account or a restricted account with ubus read permissions).
3. Use **Test connection** — the adapter logs in via ubus, verifies a session, and reports capabilities. Errors are shown directly (unreachable host, TLS error, invalid credentials, no ubus endpoint).
4. Save. The integration is polled at its interval; **Poll now** triggers an immediate refresh.

When an integration is enabled:

- Router clients are merged into device discovery with source `router`, and router reachability feeds the `router_unreachable` alert.
- The **Firewall** page lists rules returned by the adapter with a `router` source badge and explains that rule management is not supported.
- If the integration becomes unreachable, its state becomes `error` with a sanitized message; values it previously supplied are shown with their last-updated time rather than as fresh data.

## Adapter interface

Adapters live in `services/monitor/internal/routers/` and implement `routers.Adapter`:

```go
type Adapter interface {
    Info() model.RouterAdapterInfo
    Test(ctx context.Context, cfg IntegrationConfig) model.RouterTestResult
    Poll(ctx context.Context, cfg IntegrationConfig) (PollResult, error)
}
```

- `Info()` describes the adapter id, label, capabilities, and whether it is selectable.
- `Test()` validates reachability and credentials.
- `Poll()` returns clients, firewall rules (if supported), and metadata.

Register an adapter with `routers.Register(adapter)` in an `init()` function; the adapter then appears in `/api/v1/routers` and Settings.

Guidelines for new adapters:

- Be read-only unless a feature explicitly requires writes and the UI explains it.
- Never invent data: if an endpoint is unavailable on the device/firmware, return a capability status such as `unsupported` or `unavailable` with a reason.
- Bound all requests with context timeouts and a small response size limit.
- Never log credentials or full auth tokens.
- Sanitize errors with `routers.SanitizeErrorMessage`.
- Test with a mock HTTP server; do not commit real device addresses, credentials, or exports.
