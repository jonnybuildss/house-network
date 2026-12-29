// House Network desktop shell.
//
// Starts the bundled Go monitoring service (the "sidecar") on a loopback port,
// passes its address and token to the bundled web UI, and adds desktop
// behaviours: tray icon, close-to-tray, launch at startup, single instance, and
// native notifications. Nothing here talks to the internet.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_notification::NotificationExt;

const API_PORT: u16 = 8787;
const TARGET_TRIPLE: &str = env!("HN_TARGET_TRIPLE");

#[derive(Clone, Serialize)]
struct ApiConfig {
    #[serde(rename = "baseUrl")]
    base_url: String,
    token: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct DesktopSettings {
    minimize_to_tray: bool,
    launch_at_startup: bool,
    desktop_notifications: bool,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self {
            minimize_to_tray: true,
            launch_at_startup: false,
            desktop_notifications: true,
        }
    }
}

struct AppState {
    config: Mutex<ApiConfig>,
    settings: Mutex<DesktopSettings>,
    quitting: AtomicBool,
    sidecar: Mutex<Option<Child>>,
}

/// Same default data directory as the Go service (services/monitor/internal/config).
fn data_dir() -> PathBuf {
    if let Ok(v) = std::env::var("HN_DATA_DIR") {
        if !v.trim().is_empty() {
            return PathBuf::from(v);
        }
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_default();
    #[cfg(target_os = "macos")]
    {
        return PathBuf::from(&home)
            .join("Library")
            .join("Application Support")
            .join("HouseNetwork");
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.trim().is_empty() {
                return PathBuf::from(appdata).join("HouseNetwork");
            }
        }
        return PathBuf::from(&home)
            .join("AppData")
            .join("Roaming")
            .join("HouseNetwork");
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
            if !xdg.trim().is_empty() {
                return PathBuf::from(xdg).join("house-network");
            }
        }
        return PathBuf::from(&home)
            .join(".local")
            .join("share")
            .join("house-network");
    }
}

fn monitor_exe_name(with_triple: bool) -> String {
    let base = if with_triple {
        format!("house-network-monitor-{TARGET_TRIPLE}")
    } else {
        "house-network-monitor".to_string()
    };
    if cfg!(windows) {
        format!("{base}.exe")
    } else {
        base
    }
}

/// Locate the sidecar binary in production bundles and in development.
fn sidecar_path() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(p) = std::env::var("HN_MONITOR_BIN") {
        if !p.trim().is_empty() {
            candidates.push(PathBuf::from(p));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(monitor_exe_name(false)));
            candidates.push(dir.join(monitor_exe_name(true)));
            // Development layout: target/debug/<exe> → src-tauri/binaries/...
            if let Some(src_tauri) = dir.parent().and_then(|p| p.parent()) {
                candidates.push(src_tauri.join("binaries").join(monitor_exe_name(true)));
                candidates.push(src_tauri.join("binaries").join(monitor_exe_name(false)));
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("binaries").join(monitor_exe_name(true)));
        candidates.push(cwd.join("binaries").join(monitor_exe_name(false)));
    }
    candidates.into_iter().find(|p| p.is_file())
}

/// Minimal HTTP/1.1 GET over loopback (no TLS, no redirects) used only to probe
/// the local monitoring service while it starts.
fn http_get(port: u16, path: &str, token: &str) -> Option<(u16, String)> {
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(500)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(1500)));
    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-HN-Token: {token}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).ok()?;
    let mut raw = Vec::new();
    let _ = stream.read_to_end(&mut raw);
    let text = String::from_utf8_lossy(&raw).into_owned();
    let status = text
        .lines()
        .next()?
        .split_whitespace()
        .nth(1)?
        .parse::<u16>()
        .ok()?;
    Some((status, text))
}

fn read_token(data_dir: &Path) -> Option<String> {
    let raw = fs::read_to_string(data_dir.join("api-token")).ok()?;
    let token = raw.trim().to_string();
    if token.len() >= 24 {
        Some(token)
    } else {
        None
    }
}

fn service_authorized(port: u16, token: &str) -> bool {
    matches!(http_get(port, "/api/v1/bootstrap", token), Some((200, _)))
}

struct Backend {
    config: ApiConfig,
    child: Option<Child>,
}

/// Reuse an already running local service for this data directory, or start
/// the bundled sidecar and wait until it answers with the shared token.
fn start_backend(data_dir: &Path) -> Backend {
    let base_url = format!("http://127.0.0.1:{API_PORT}");
    let _ = fs::create_dir_all(data_dir);

    // Another copy of the service (for example `npm run dev`) may already be
    // running for the same data directory. Reuse it when the token matches.
    if let Some(token) = read_token(data_dir) {
        if service_authorized(API_PORT, &token) {
            return Backend {
                config: ApiConfig { base_url, token },
                child: None,
            };
        }
    }

    let Some(bin) = sidecar_path() else {
        eprintln!("[house-network] monitoring service binary not found; build it with scripts/build-sidecar.mjs");
        return Backend {
            config: ApiConfig {
                base_url,
                token: String::new(),
            },
            child: None,
        };
    };

    let mut command = Command::new(&bin);
    command
        .env("HN_ADDR", format!("127.0.0.1:{API_PORT}"))
        .env("HN_DATA_DIR", data_dir)
        .env("HN_WEB_DIR", "")
        .env_remove("HN_TOKEN")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let child = match command.spawn() {
        Ok(child) => child,
        Err(err) => {
            eprintln!("[house-network] could not start {}: {err}", bin.display());
            return Backend {
                config: ApiConfig {
                    base_url,
                    token: String::new(),
                },
                child: None,
            };
        }
    };

    for _ in 0..80 {
        if let Some(token) = read_token(data_dir) {
            if service_authorized(API_PORT, &token) {
                return Backend {
                    config: ApiConfig { base_url, token },
                    child: Some(child),
                };
            }
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    eprintln!("[house-network] monitoring service did not become ready on {base_url}");
    Backend {
        config: ApiConfig {
            base_url,
            token: String::new(),
        },
        child: Some(child),
    }
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn shutdown_sidecar(app: &AppHandle) {
    let taken = {
        let state = app.state::<AppState>();
        let child = match state.sidecar.lock() {
            Ok(mut guard) => guard.take(),
            Err(_) => None,
        };
        child
    };
    if let Some(mut child) = taken {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn quit(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.quitting.store(true, Ordering::SeqCst);
    shutdown_sidecar(app);
    app.exit(0);
}

#[tauri::command]
fn get_api_config(state: State<'_, AppState>) -> ApiConfig {
    state
        .config
        .lock()
        .map(|c| c.clone())
        .unwrap_or(ApiConfig {
            base_url: format!("http://127.0.0.1:{API_PORT}"),
            token: String::new(),
        })
}

/// Applies desktop preferences forwarded by the web UI when settings change.
#[tauri::command]
fn apply_desktop_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: DesktopSettings,
) -> Result<(), String> {
    if let Ok(mut guard) = state.settings.lock() {
        *guard = settings.clone();
    }
    let autolaunch = app.autolaunch();
    let enabled = autolaunch.is_enabled().unwrap_or(false);
    if settings.launch_at_startup && !enabled {
        autolaunch.enable().map_err(|e| e.to_string())?;
    } else if !settings.launch_at_startup && enabled {
        autolaunch.disable().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Shows a native desktop notification (used for alerts when enabled).
#[tauri::command]
fn send_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

fn main() {
    let data_dir = data_dir();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            get_api_config,
            apply_desktop_settings,
            send_notification
        ])
        .setup(move |app| {
            let backend = start_backend(&data_dir);
            app.manage(AppState {
                config: Mutex::new(backend.config),
                settings: Mutex::new(DesktopSettings::default()),
                quitting: AtomicBool::new(false),
                sidecar: Mutex::new(backend.child),
            });

            let open_item = MenuItemBuilder::with_id("show", "Open House Network").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Quit House Network").build(app)?;
            let menu = MenuBuilder::new(app)
                .item(&open_item)
                .separator()
                .item(&quit_item)
                .build()?;

            let mut tray = TrayIconBuilder::with_id("house-network-tray")
                .tooltip("House Network")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_main(app),
                    "quit" => quit(app),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let state = app.state::<AppState>();
                if state.quitting.load(Ordering::SeqCst) {
                    return;
                }
                let minimize_to_tray = state
                    .settings
                    .lock()
                    .map(|s| s.minimize_to_tray)
                    .unwrap_or(true);
                api.prevent_close();
                if minimize_to_tray {
                    let _ = window.hide();
                } else {
                    quit(app);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building House Network");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            shutdown_sidecar(app);
        }
    });
}
