# Platform Compatibility

House Network targets Windows 10/11, macOS 12+ (Intel and Apple Silicon), and modern Linux desktops. The local service is written in pure Go (SQLite via `modernc.org/sqlite`, no CGO), so the same code runs on all three desktop platforms.

## Summary

| Feature | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Desktop shell (Tauri 2) | `.exe` (NSIS), `.msi` | `.dmg` (app bundle) | `.AppImage`, `.deb`, `.rpm` |
| Web UI served by local service | Yes | Yes | Yes |
| Interface counters & throughput | Yes (`GetIfTable2`/gopsutil) | Yes (`getifaddrs`/gopsutil) | Yes (`/proc/net/dev`/gopsutil) |
| ARP / IPv6 neighbor tables | `arp -a`, `netsh`/NDP helpers | `arp -an`, `ndp -an` | `ip neigh` / `arp` |
| TCP/UDP connection table | Yes (OS APIs / `netstat`) | Yes (`netstat`/lsof metadata) | Yes (`/proc/net/*`) |
| Ping / traceroute / DNS | `ping`, `tracert`, Go resolver | `ping`, `traceroute`, Go resolver | `ping`, `traceroute` (if installed), Go resolver |
| Wi-Fi scan | `netsh wlan show networks` (Location may be required) | OS Wi-Fi scan; macOS 14+ needs Location permission for SSID names | `nmcli` or `iw` (may need `CAP_NET_RAW`/polkit) |
| Bluetooth scan | Windows Bluetooth APIs | `system_profiler`/IOBluetooth (permission prompt) | BlueZ (`bluetoothctl`/D-Bus) |
| Routing table | `route print` / `netsh` | `netstat -rn` | `ip route` / `route` |
| OS keyring for router credentials | Windows Credential Manager | Keychain | Secret Service (`gnome-keyring`/KWallet) or `pass` |
| System tray, close-to-tray, autostart, notifications | Yes | Yes | Yes (tray needs a StatusNotifier host; AppIndicator) |
| World-writable installers | Per-user install (NSIS) / MSI | Drag to Applications | AppImage is self-contained; deb/rpm install system-wide |

When an OS tool is missing or permission is denied, the related capability reports `dependency_required`, `permission_required`, `unsupported_os`, or `unavailable` with a reason. It never shows zeros.

## Windows

- Built and tested against Windows 10 1903+ and Windows 11.
- Installer: NSIS `.exe` (per-user, no admin required) and `.msi`.
- The bundled sidecar runs with `CREATE_NO_WINDOW` so no console window flashes.
- Wi-Fi scanning uses `netsh wlan show networks mode=bssid`. On Windows 11 24H2+ the OS may require enabling Location services for Wi-Fi APIs; the UI surfaces `permission_required`.
- Windows Defender SmartScreen may warn about unsigned installers. Code signing is optional in the release workflow (provide signing secrets to sign); no certificate is bundled in the repository.
- Data directory: `%APPDATA%\HouseNetwork`.

## macOS

- Universal build support via separate runner builds (`x86_64-apple-darwin`, `aarch64-apple-darwin`) or cross-compilation with `HN_TARGET_TRIPLE`.
- `.dmg` produced by Tauri bundling. Without signing/notarization secrets the app is ad-hoc signed; Gatekeeper requires right-click → Open the first time.
- Wi-Fi scanning uses OS wireless utilities/CoreWLAN helpers; macOS 14+ requires Location Services permission to read SSID/BSSID names. Grant it in System Settings → Privacy & Security → Location Services for House Network.
- Bluetooth scanning uses `system_profiler`/IOBluetooth and may prompt for Bluetooth permission.
- Data directory: `~/Library/Application Support/HouseNetwork`.

## Linux

- Target distributions: Ubuntu 22.04+/Debian 12+, Fedora 38+, and AppImage on other glibc desktops.
- Packages: `.AppImage`, `.deb`, `.rpm`. System libraries required by Tauri (WebKitGTK 4.1, GTK 3) are declared by the deb/rpm packages; AppImage bundles most of them.
- Wi-Fi scanning requires NetworkManager (`nmcli`) or `iw`; without either, Wi-Fi shows `dependency_required`.
- Traffic counters read `/proc/net/dev`. Connection metadata reads `/proc/net/tcp*`, `/proc/net/udp*`, and `/proc/<pid>/fd` for process attribution (restricted for other users' processes).
- Router credentials need a Secret Service provider (GNOME Keyring, KWallet) or `pass`; otherwise the keyring status shows unavailable and saving credentials is refused.
- Tray icon requires a StatusNotifier host (GNOME needs the AppIndicator extension; KDE/XFCE work out of the box).
- Autostart uses the XDG autostart directory.
- Data directory: `$XDG_DATA_HOME/house-network` or `~/.local/share/house-network`.

## Building from source

Common requirements:

- Node.js 20+ and npm
- Go 1.26+ (the module declares `go 1.26.0`)
- Rust 1.77+ with Cargo (desktop app only)
- Platform toolchain for Tauri: MSVC build tools + WebView2 on Windows; Xcode command line tools on macOS; `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `patchelf` on Debian/Ubuntu (see the Tauri prerequisites guide for equivalents).

Cross-compiling the sidecar for another platform is supported by `scripts/build-sidecar.mjs` through `HN_TARGET_TRIPLE`; the Go service is pure Go and builds with `CGO_ENABLED=0` when cross-compiling.

## Not supported

- Mobile (iOS/Android) apps — the UI is desktop-first and sized for a minimum 1024×640 window.
- Windows on ARM (no prebuilt target in CI; build from source if needed).
- 32-bit x86 platforms.
- Running the service on a remote server with `HN_ALLOW_REMOTE=1` is possible but discouraged and unsupported for non-loopback use; the API has no TLS termination of its own.
