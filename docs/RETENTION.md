# Data Retention

House Network keeps only what is needed for monitoring history, and every retention window can be changed in **Settings → Storage** (or during onboarding). A maintenance loop rolls up and prunes data on schedule; **Prune now** and **Clear history** run on demand.

## Defaults

| Data | Setting | Default | Range allowed |
| --- | --- | --- | --- |
| Raw traffic samples (2 s interval) | `retention.rawHours` | **24 hours** | 1–168 hours |
| Minute traffic rollups | `retention.minuteDays` | **7 days** | 1–90 days |
| Hourly traffic rollups | `retention.hourDays` | **90 days** | 1–730 days |
| Daily traffic rollups | `retention.dayDays` | **365 days** | 1–3650 days |
| Activity logs | `retention.logDays` / `logRetentionDays` | **30 days** | 1–3650 days |
| Wi-Fi observations & signal history | `retention.wifiHours` | **24 hours** | 1–720 hours |
| Bluetooth history | `retention.bluetoothDays` | **7 days** | 1–365 days |
| Diagnostic results & speed tests | `retention.diagDays` | **90 days** | 1–3650 days |

Values outside the allowed range are clamped when settings are saved. Changing a window takes effect at the next maintenance pass (or immediately with **Prune now**).

## What is kept indefinitely until you delete it

These are configuration/inventory, not measurements, and are not removed by retention:

- Settings (`app.settings`)
- Network profiles
- Device inventory rows and their **user** fields (display name, category, icon, trusted, favorite, tags, notes)
- Router integration records (non-secret fields; credentials live in the OS keyring)
- Saved Network Map layouts

## What retention removes

| Table | Pruned by |
| --- | --- |
| `traffic_samples` | `retention.rawHours` |
| `traffic_rollups` (minute) | `retention.minuteDays` |
| `traffic_rollups` (hour) | `retention.hourDays` |
| `traffic_rollups` (day) | `retention.dayDays` |
| `activity_logs` | `retention.logDays` |
| `device_history` | same window as raw traffic (keeps recent per-device samples) |
| `wifi_observations` | `retention.wifiHours` |
| `bluetooth_history` | `retention.bluetoothDays` |
| `diagnostic_results`, `speed_tests` | `retention.diagDays` |
| `alerts`, `security_findings` (resolved/older) | resolved items older than the log retention window are removed; open findings stay until resolved |

Notes:

- Rollups are computed **before** raw samples are pruned, so long-range charts keep working with old raw rows gone.
- Query resolution adapts to the requested span: raw for ≤ 24 h, minute rollups for ≤ 4 days, hourly for ≤ 100 days, daily beyond. Charts are downsampled to about 180 points.
- Per-device traffic history exists only when a source measures it (router adapter); without one, only interface-level traffic is stored.

## Manual data controls (Settings → Storage)

| Action | Effect | Keeps |
| --- | --- | --- |
| **Create backup** | Writes a consistent SQLite copy to `<HN_DATA_DIR>/backups/` | Everything |
| **Download backup** | Streams a chosen backup file | — |
| **Restore from backup** | Validates and replaces the database, then reopens it | Restored contents |
| **Prune now** | Runs the retention pass immediately | Settings, inventory, user fields |
| **Clear history** | Removes measurements, events, alerts, findings, diagnostic results, speed tests | Settings, networks, devices + user fields, router integrations, layouts |
| **Reset database** | Wipes everything back to a fresh install (requires confirmation) | Nothing (data directory itself and token remain) |
| **Export JSON** | Portable export of settings, network profiles, device user fields, and layouts | — |

Destructive actions require an explicit confirmation in the UI; the API requires `{"confirm": true}` for log clearing, history clearing, and reset.

## Deleting everything manually

1. Quit House Network (including the tray icon / background service).
2. Delete the data directory:
   - macOS: `~/Library/Application Support/HouseNetwork`
   - Windows: `%APPDATA%\HouseNetwork`
   - Linux: `~/.local/share/house-network`
3. Optionally remove stored router credentials from the OS keyring (entries under the service name `house-network-router`). Removing an integration in Settings deletes its credential entry automatically.

## Privacy notes

- Connection metadata, Wi-Fi observations, Bluetooth history, and diagnostic results are all covered by the windows above.
- No data is uploaded anywhere. Backups and exports are local files that you choose where to store or share.
- The demo mode never writes to the database, so there is nothing to retain or delete from demo use.
