# Performance

House Network is designed to stay lightweight on a home computer or a small always-on machine. Everything is sampled locally, batched into SQLite, and reduced over time.

## Sampling and scheduling

All intervals come from settings and are clamped to safe ranges (`model.Settings.Normalize`):

| Loop | Setting | Default | Clamp |
| --- | --- | --- | --- |
| Traffic counters | `trafficSampleIntervalSec` | 2 s | 1–10 s |
| Passive discovery (ARP/NDP + reverse DNS) | `discoveryIntervalSec` | 60 s | 15–3600 s |
| Active subnet scan (when enabled) | `activeScanIntervalSec` | 300 s | 60–86400 s |
| Wi-Fi scan | `wifiIntervalSec` | 30 s | 10–900 s |
| Bluetooth auto scan | `bluetoothAutoScan` + `bluetoothIntervalSec` | off / 60 s | 15–3600 s |
| Bluetooth scan duration | `bluetoothScanDurationSec` | 15 s | 5–60 s |
| Router polling | `pollIntervalSec` per integration | 30 s | per adapter validation |
| SSE tick | fixed | ~2 s | — |
| Maintenance (rollups + pruning) | fixed schedule | periodic | — |

`monitoringIntensity` (`low`, `normal`, `high`) selects the default timing profile used for monitoring loops.

Pausing monitoring (`POST /api/v1/monitoring/pause`) stops sampling and scanning; SSE ticks continue with zeroed live rates and a paused state so the UI stays responsive.

## Bounded work

- **Traffic sampling** reads interface counters once per interval and inserts a batch of rows in a single transaction.
- **Active scans** only probe authorized private subnets of `/22` or smaller, with bounded host count (≤ 1022) and bounded concurrent probes/timeouts. Public ranges and oversized subnets are rejected.
- **SSDP discovery** waits a bounded number of seconds (`waitSec`).
- **Ping/traceroute/port checks** have per-run timeouts and argument validation; port checks are sequential from the UI (max 8 ports, 2 s timeout each).
- **SSE** sends small JSON messages; clients invalidate React Query caches instead of refetching everything on each tick.

## Storage growth and rollups

At default settings on a typical laptop with 1–2 monitored interfaces:

- Raw samples: `86400 s / 2 s = 43,200` rows per interface per day (≈ 3 MB/day). Kept for 24 h, then deleted after rollup.
- Minute rollups: 1,440 rows per interface per day (≈ 0.5 MB/week at 7 days).
- Hourly rollups: 24 rows per interface per day (≈ 0.2 MB over 90 days).
- Daily rollups: 1 row per interface per day (≈ 365 rows over a year).

Because raw rows are pruned at 24 h, steady-state database size stays in the tens of megabytes even after months of use. Wi-Fi observations, connection rows, logs, and health checks are also pruned by retention (`docs/RETENTION.md`).

- Rollups only aggregate **complete** buckets, so the current minute/hour/day is never frozen.
- Rollups are weighted by sample count for averages, and keep separate peak values.
- Query resolution adapts to the span (raw ≤ 24 h → minute ≤ 4 days → hour ≤ 100 days → day beyond).
- Traffic series are downsampled to at most about 180 points before being sent to the browser, keeping charts fast.

## SQLite settings

- WAL journal mode, `synchronous=NORMAL`, 5 s busy timeout, foreign keys enabled.
- A single writer connection avoids lock contention between monitoring goroutines and HTTP handlers; transactions batch multi-row writes (traffic inserts, rollups).
- Indexes cover the hot query paths: traffic (`ts`, `(interface, ts)`), connections (`last_seen`, `state`, `remote_ip`), logs (`ts`, `category`), alerts (`(status, updated_at)`, `(dedupe_key, status)`), device history `(device_id, ts)`, Wi-Fi (`ts`), Bluetooth history `(device_id, ts)`, health (`ts`), diagnostics (`ts`).

## Frontend performance

- Pages fit the viewport; tables scroll internally with virtualization-friendly TanStack Table patterns, and only the visible panel is rendered per route.
- React Query caches responses (`staleTime` 4 s) and refetches on SSE invalidation hints rather than polling every endpoint. Pages that show fast-changing values use modest refetch intervals (e.g., device drawer 12 s).
- Charts use Recharts with animations disabled (`isAnimationActive={false}`), fixed data-point ceilings, and responsive containers so resizing does not reflow the page.
- The static export is code-split per route by Next.js; the initial page ships only the shell, UI primitives, and the current page.
- Demo mode uses in-memory synthetic data and never touches the network or database.

## Expected resource use

On a modern desktop with a single monitored interface and defaults:

- CPU: low single-digit percent in bursts every 2 s; near idle between samples. Scans and Wi-Fi/Bluetooth scans cause short bursts.
- Memory: modest for the Go service (a few tens of MB), plus the webview/desktop shell.
- Disk: tens of MB steady state; backups add a copy per backup until you delete old ones in Storage settings.
- Network: loopback only by default; LAN probes are restricted to authorized private subnets and SSDP; external requests only on explicit opt-in.

If you run on a low-power machine, raise `trafficSampleIntervalSec` (up to 10 s), increase discovery/Wi-Fi intervals, disable active scanning, and choose the `low` intensity profile.

## Known costs

- Reverse DNS lookups during discovery add latency when a DNS resolver is slow; they are time-limited and cached per run.
- Active scans of a `/22` touch up to 1,022 hosts and are intentionally spaced; cancel with `POST /api/v1/devices/scan/cancel`.
- Router polling depends on the router's ubus/API latency; a slow or unreachable router backs off via its error state and next poll interval.
- The speed test is bandwidth-heavy by nature and always requires explicit confirmation.
