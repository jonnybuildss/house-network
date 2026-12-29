# Database

House Network stores everything in one SQLite database:

```
<HN_DATA_DIR>/house-network.db        (plus -wal / -shm while running)
<HN_DATA_DIR>/api-token               (mode 0600; created if HN_TOKEN is unset)
<HN_DATA_DIR>/backups/                (consistent backups created from Settings → Storage)
```

The driver is `modernc.org/sqlite` (pure Go, no CGO). Connections run with:

- `journal_mode=WAL`
- `synchronous=NORMAL`
- `busy_timeout=5000`
- `foreign_keys=ON`
- one open connection (`SetMaxOpenConns(1)`) so background writers never fight over SQLite locks

All timestamps are stored as UTC strings `YYYY-MM-DDTHH:MM:SS.sssZ` (sortable as text).

## Migrations

Migrations are embedded SQL files in `services/monitor/internal/storage/migrations/` and applied in filename order on startup. Applied versions are recorded in `schema_migrations (version, name, applied_at)`. Never edit an applied migration; add a new numbered file.

Current schema: `0001_init.sql`.

## Tables

### Configuration

| Table | Purpose |
| --- | --- |
| `settings` | Key/value store. The complete user configuration lives under key `app.settings` as JSON (validated and normalized by `model.Settings.Normalize`). |

### Inventory

| Table | Purpose | Key indexes |
| --- | --- | --- |
| `network_profiles` | Authorized local network profiles: name, kind, SSID/BSSID, gateway, subnet/CIDR, DNS, interface, security, monitored/active flags, authorized subnets, router id. | — |
| `devices` | Discovered devices keyed by MAC/identity: names (observed + user display name), category/icon, trust/favorite/tags/notes, IPv4/IPv6, hostname, manufacturer, connection type, source, online state, first/last seen, traffic totals, router id. | `mac`, `ip4`, `online` |
| `device_history` | Time series of per-device online state, download/upload rate, and signal (where a source exists). | `(device_id, ts)` |
| `router_integrations` | Non-secret router integration fields (name, type, address, poll interval, TLS verification, enabled flag, state, last error, last polled). **Credentials are never stored here** — they live in the OS keyring. | — |
| `map_layouts` | Saved Network Map layouts (`name`, JSON positions, timestamps). | — |

### Measurements

| Table | Purpose |
| --- | --- |
| `traffic_samples` | Raw per-interface samples: rx/tx bytes and packets, rx/tx bits per second. Indexed by `ts` and `(interface, ts)`. |
| `traffic_rollups` | Aggregated buckets keyed by `(resolution, bucket, interface)` for `minute`, `hour`, and `day`: weighted average bps, peak bps, summed bytes/packets, and sample count. |
| `connections` | Observed TCP/UDP connection metadata (local/remote address and port, protocol, state, process name/pid when available, first/last seen, active flag). Indexed by `last_seen`, `state`, `remote_ip`. Payloads are never captured. |
| `wifi_observations` | Per-scan access point observations: SSID/BSSID, band, channel, width, frequency, RSSI, noise, security, PHY, connected flag. Indexed by `ts`. |
| `bluetooth_devices` | Devices seen via OS Bluetooth scans, with user-editable fields. |
| `bluetooth_history` | RSSI/presence over time per Bluetooth device. Indexed by `(device_id, ts)`. |
| `health_checks` | Gateway/internet/DNS probes: target, kind, success, latency ms, loss %. Indexed by `ts`. |
| `diagnostic_results` | Stored ping, traceroute, DNS, checks, and iperf results with JSON payloads. Indexed by `ts`. |
| `speed_tests` | Explicitly requested speed test results (down/up bps, latency, jitter, server, timestamps). |

### Findings and events

| Table | Purpose | Key indexes |
| --- | --- | --- |
| `security_findings` | Explainable findings: rule id, title, description, severity, confidence, category, device/network ids, affected, evidence JSON, detection method, recommendation, status, timestamps. | — |
| `alerts` | Alerts created by rules: rule id, type, severity, title, message, details, device/network ids, status (`active`, `acknowledged`, `resolved`), timestamps, dedupe key. | `(status, updated_at)`, `(dedupe_key, status)` |
| `activity_logs` | Application/monitoring log: category, severity, source, message, details, device/network ids. Indexed by `ts` and `category`. | `ts`, `category` |

## Rollups and retention

Traffic data is written raw at the configured sample interval and rolled up by the maintenance loop:

1. **Raw → minute**: complete minutes only, grouped by interface.
2. **Minute → hour**: weighted by sample count.
3. **Hour → day**: weighted by sample count.

Query resolution is picked from the requested span (raw ≤ 24 h, minute ≤ 4 days, hour ≤ 100 days, day beyond), and results are downsampled to at most ~180 points for charts.

Retention pruning deletes rows older than the configured windows (see `docs/RETENTION.md`): raw traffic, rollups per resolution, logs, device history, Wi-Fi observations, Bluetooth history, diagnostic results, speed tests, and resolved alerts/findings.

## Backups, restore, and wipe

- **Backup**: `POST /api/v1/storage/backup` writes a consistent copy into `<dataDir>/backups/` (using SQLite's backup/vacuum semantics); files are listed in Storage settings and downloadable by name (path traversal rejected).
- **Restore**: `POST /api/v1/storage/restore` accepts raw SQLite bytes, validates the file header and integrity, replaces the database, and reopens it. The service reports failure without touching the current database if validation fails.
- **Clear history**: removes measurements, events, findings, and alerts; keeps settings, networks, device user fields, and router integrations.
- **Reset**: wipes the database back to a fresh state after confirmation.
- **JSON export**: portable export of settings, network profiles, device user fields, and saved layouts.

## Integrity and concurrency

- All multi-row writes (traffic batches, rollups) happen inside transactions.
- The Store serializes access with a mutex around multi-step operations, in addition to SQLite's WAL locking.
- `PRAGMA integrity_check` is exposed through the system/storage info.
- Foreign keys link history rows to devices where applicable.

## Size expectations

See `docs/PERFORMANCE.md` for sample sizes. At default settings (2 s sampling, 24 h raw retention, 7 days of minute rollups, 90 days of hourly rollups, 365 days of daily rollups) the database stays in the tens of megabytes on a typical single-interface machine; the Storage tab shows current size and row counts.
