//! T2 — the Tauri shell of the RebellDeck Configurator.
//!
//! The renderer (`ui/`) is the same React build the Electron app serves; every shell
//! call goes through `lib/platform.ts`, whose Tauri branch invokes the commands
//! below. This file is the first slice of T2: paths, files, dialogs, translation of
//! the transport choice, zoom, autostart, the tray (close hides, Quit exits), single
//! instance. OBS, the bridge and the feedback engine arrive in the next slice; until
//! then their commands answer honestly (nothing connected / not implemented yet)
//! rather than pretending.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod feedback;
mod mapping;
mod migration;
mod obs;

use std::sync::Arc;

use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::UpdaterExt;

fn data_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("rebelldeck-configurator"))
}

fn settings_path(app: &AppHandle) -> PathBuf {
    data_dir(app).join("app-settings.json")
}

fn read_settings(app: &AppHandle) -> Value {
    fs::read_to_string(settings_path(app))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_else(|| json!({ "transport": null, "remembered": false }))
}

fn write_settings(app: &AppHandle, value: &Value) {
    let _ = fs::create_dir_all(data_dir(app));
    let _ = fs::write(
        settings_path(app),
        serde_json::to_string_pretty(value).unwrap_or_default(),
    );
}

fn zoom_path(app: &AppHandle) -> PathBuf {
    data_dir(app).join("ui-settings.json")
}

fn read_zoom(app: &AppHandle) -> u32 {
    fs::read_to_string(zoom_path(app))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|v| v.get("zoomPercent").and_then(|p| p.as_u64()))
        .map(|p| p as u32)
        .filter(|p| (75..=175).contains(p))
        .unwrap_or(100)
}

fn transport_info(settings: &Value) -> Value {
    let transport = settings
        .get("transport")
        .and_then(|t| t.as_str())
        .filter(|t| *t == "midi" || *t == "websocket")
        .map(|t| json!(t))
        .unwrap_or(Value::Null);
    let remembered = settings
        .get("remembered")
        .and_then(|r| r.as_bool())
        .unwrap_or(false);
    let effective = if transport.is_null() {
        Value::Null
    } else {
        transport.clone()
    };
    json!({
        "transport": transport,
        "remembered": remembered,
        "effective": effective,
        "existingInstall": false
    })
}

// ---- app -------------------------------------------------------------------------------

/// Tauri hands out Windows paths with the `\\?\` verbatim prefix; the renderer joins
/// them with `/` (joinPath), and a verbatim path rejects forward slashes. Strip the
/// prefix so `resources + "/generator/cli.py"` is a path every API accepts.
fn plain_path(path: std::path::PathBuf) -> String {
    let text = path.to_string_lossy().to_string();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

#[tauri::command]
fn app_get_paths(app: AppHandle) -> Value {
    let exe = std::env::current_exe()
        .map(plain_path)
        .unwrap_or_default();
    let resources = app
        .path()
        .resource_dir()
        .map(plain_path)
        .unwrap_or_default();
    json!({
        "portable": false,
        // Node's process.platform spelling: the renderer branches on 'win32' / 'darwin'
        "platform": match std::env::consts::OS {
            "windows" => "win32",
            "macos" => "darwin",
            other => other,
        },
        "userData": plain_path(data_dir(&app)),
        "temp": plain_path(std::env::temp_dir()),
        "exe": exe,
        "resources": resources,
        "generator": format!("{resources}/generator"),
        "schema": format!("{resources}/schema"),
        "examples": format!("{resources}/examples"),
        "version": app.package_info().version.to_string(),
    })
}

#[cfg(windows)]
const WIN_RUN_KEY: &str = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
#[cfg(windows)]
const WIN_AUTOSTART_NAME: &str = "RebellDeck Configurator";

#[tauri::command]
fn app_get_autostart() -> bool {
    #[cfg(windows)]
    {
        std::process::Command::new("reg")
            .args(["query", WIN_RUN_KEY, "/v", WIN_AUTOSTART_NAME])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[tauri::command]
fn app_set_autostart(enabled: bool) -> bool {
    #[cfg(windows)]
    {
        // Same as the Electron build: the Run value quotes the executable and passes
        // --hidden — Electron's own login item left the path unquoted, which breaks
        // an install path with a space in it.
        let exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        if enabled {
            let _ = std::process::Command::new("reg")
                .args([
                    "add",
                    WIN_RUN_KEY,
                    "/v",
                    WIN_AUTOSTART_NAME,
                    "/t",
                    "REG_SZ",
                    "/d",
                    &format!("\"{exe}\" --hidden"),
                    "/f",
                ])
                .output();
        } else {
            let _ = std::process::Command::new("reg")
                .args(["delete", WIN_RUN_KEY, "/v", WIN_AUTOSTART_NAME, "/f"])
                .output();
        }
        app_get_autostart()
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        false
    }
}

#[tauri::command]
fn app_tray_info(app: AppHandle) -> Value {
    json!({
        "created": true,
        "status": "OBS not connected",
        "autostart": app_get_autostart(),
        "mappingFile": data_dir(&app).join("obs-mapping.json").to_string_lossy().to_string()
    })
}

#[tauri::command]
fn app_hide_to_tray(app: AppHandle) -> bool {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    true
}

// ---- fs / dialog / shell ---------------------------------------------------------------

#[tauri::command]
fn fs_read_file(path: String) -> Value {
    // Lossy UTF-8, like Node's readFileSync(path, 'utf-8'): the renderer probes for
    // the bundled python.exe (a binary) with readFile, and Node answers success with
    // replacement characters where Rust's read_to_string would reject the file.
    match fs::read(&path) {
        Ok(bytes) => json!({ "success": true, "content": String::from_utf8_lossy(&bytes) }),
        Err(error) => json!({ "success": false, "error": error.to_string() }),
    }
}

/// Move the Windows-incompatible `libdep.a` out of a PlatformIO core dir's toolchain
/// `lib/bfd-plugins` directory (to `lib/bfd-plugins-disabled/`). Returns Ok(Some(target)) when
/// something was moved, Ok(None) when there was nothing to do, Err when the move failed.
/// Pure filesystem logic so the unit test below can exercise it on any platform.
fn repair_toolchain_at(core_dir: &std::path::Path) -> Result<Option<std::path::PathBuf>, String> {
    let lib = core_dir
        .join("packages")
        .join("toolchain-rp2040-earlephilhower")
        .join("lib");
    let bad = lib.join("bfd-plugins").join("libdep.a");
    if !bad.exists() {
        return Ok(None);
    }
    let target = lib.join("bfd-plugins-disabled").join("libdep.a");
    if let Some(dir) = target.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    if fs::rename(&bad, &target).is_ok() {
        return Ok(Some(target));
    }
    // A copy is already parked there: remove the one still in bfd-plugins so `ar` stops
    // tripping over it.
    if target.exists() && fs::remove_file(&bad).is_ok() {
        return Ok(Some(target));
    }
    Err("could not move libdep.a".to_string())
}

/// Windows only: the PlatformIO toolchain package `toolchain-rp2040-earlephilhower` ships a
/// static `libdep.a` inside `lib/bfd-plugins/`. The mingw `arm-none-eabi-ar.exe` (binutils
/// 2.43.1) tries to load every file in that directory as a plugin, so the build dies with
/// "arm-none-eabi-ar.exe - Bad Image ... libdep.a ... 0xc000012f". The plugin is only needed
/// for LTO archives, which this firmware does not use, so the file is moved aside (not
/// deleted) before PlatformIO runs its first compile.
/// Returns `{ ok, moved }`; does nothing on other platforms or when the file is absent.
#[tauri::command]
fn repair_windows_toolchain() -> Value {
    #[cfg(windows)]
    {
        let core_dir = std::env::var_os("PLATFORMIO_CORE_DIR")
            .map(std::path::PathBuf::from)
            .or_else(|| std::env::var_os("USERPROFILE").map(|h| std::path::PathBuf::from(h).join(".platformio")));
        let Some(core_dir) = core_dir else {
            return json!({ "ok": true, "moved": false });
        };
        match repair_toolchain_at(&core_dir) {
            Ok(Some(target)) => json!({ "ok": true, "moved": true, "to": target.to_string_lossy() }),
            Ok(None) => json!({ "ok": true, "moved": false }),
            Err(error) => json!({ "ok": false, "moved": false, "error": error }),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = repair_toolchain_at;
        json!({ "ok": true, "moved": false })
    }
}

#[tauri::command]
fn fs_write_file(path: String, content: String) -> Value {
    let result = fs::write(&path, content);
    match result {
        Ok(()) => json!({ "success": true }),
        Err(error) => json!({ "success": false, "error": error.to_string() }),
    }
}

fn apply_filters(mut builder: tauri_plugin_dialog::FileDialogBuilder<tauri::Wry>, options: &Value) -> tauri_plugin_dialog::FileDialogBuilder<tauri::Wry> {
    if let Some(filters) = options.get("filters").and_then(|f| f.as_array()) {
        for filter in filters {
            let name = filter.get("name").and_then(|n| n.as_str()).unwrap_or("Files");
            let extensions: Vec<&str> = filter
                .get("extensions")
                .and_then(|e| e.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str()).collect())
                .unwrap_or_default();
            builder = builder.add_filter(name, &extensions);
        }
    }
    builder
}

#[tauri::command]
fn dialog_open_file(app: AppHandle, options: Value) -> Value {
    let builder = apply_filters(app.dialog().file(), &options);
    let picked = builder.blocking_pick_file();
    match picked.and_then(|p| p.into_path().ok()) {
        Some(path) => json!({ "canceled": false, "filePaths": [path.to_string_lossy().to_string()] }),
        None => json!({ "canceled": true, "filePaths": [] }),
    }
}

#[tauri::command]
fn dialog_save_file(app: AppHandle, options: Value) -> Value {
    let mut builder = apply_filters(app.dialog().file(), &options);
    if let Some(default_path) = options.get("defaultPath").and_then(|p| p.as_str()) {
        builder = builder.set_file_name(default_path);
    }
    let picked = builder.blocking_save_file();
    match picked.and_then(|p| p.into_path().ok()) {
        Some(path) => json!({ "canceled": false, "filePath": path.to_string_lossy().to_string() }),
        None => json!({ "canceled": true }),
    }
}

#[tauri::command]
fn shell_open_external(app: AppHandle, url: String) -> Value {
    use tauri_plugin_opener::OpenerExt;
    match app.opener().open_url(url, None::<&str>) {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({ "ok": false, "error": error.to_string() }),
    }
}

// ---- transport / zoom ------------------------------------------------------------------

#[tauri::command]
fn transport_get(state: tauri::State<'_, SettingsLock>) -> Value {
    transport_info(&state.read())
}

#[tauri::command]
fn transport_set(app: AppHandle, state: tauri::State<'_, SettingsLock>, mode: String, remember: bool) -> Value {
    if mode != "midi" && mode != "websocket" {
        return json!({ "error": format!("unknown transport: {mode}") });
    }
    let mut settings = state.read();
    settings["transport"] = json!(mode);
    settings["remembered"] = json!(remember);
    state.write(&settings);
    write_settings(&app, &settings);
    let info = transport_info(&settings);
    if let Some(feedback) = app.try_state::<Arc<feedback::Feedback>>() {
        feedback.set_owner(info.get("effective").and_then(|e| e.as_str()) == Some("websocket"));
    }
    let _ = app.emit("transport:changed", info.clone());
    info
}

#[tauri::command]
fn ui_get_zoom(app: AppHandle) -> Value {
    json!({ "percent": read_zoom(&app), "presets": [90, 100, 115, 130] })
}

#[tauri::command]
fn ui_set_zoom(app: AppHandle, percent: u32) -> Value {
    let clamped = percent.clamp(75, 175);
    let _ = fs::create_dir_all(data_dir(&app));
    let _ = fs::write(zoom_path(&app), json!({ "zoomPercent": clamped }).to_string());
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(&format!(
            "document.documentElement.style.zoom = '{}'",
            clamped as f64 / 100.0
        ));
    }
    let _ = app.emit("ui:zoomChanged", clamped);
    json!({ "percent": clamped })
}

// ---- honest placeholders until the next T2 slice -----------------------------------------

#[tauri::command]
fn obs_status(service: tauri::State<'_, Arc<obs::ObsService>>) -> Value {
    service.snapshot()
}
#[tauri::command]
async fn obs_refresh(service: tauri::State<'_, Arc<obs::ObsService>>) -> Result<Value, String> {
    let service = Arc::clone(&service);
    service.refresh().await;
    Ok(service.snapshot())
}
#[tauri::command]
async fn obs_request(service: tauri::State<'_, Arc<obs::ObsService>>, request_type: String, data: Option<Value>) -> Result<Value, String> {
    let service = Arc::clone(&service);
    Ok(service.request(&request_type, data.unwrap_or(Value::Null)).await)
}

/// T3 — the bridge. configure stores the mapping (and persists it beside the settings
/// so the bridge is right from the first message of the next launch); deck runs one
/// control message through the plan and returns {control, sent, skipped, ok}.
#[tauri::command]
fn bridge_configure(app: AppHandle, bridge: tauri::State<'_, Arc<bridge::Bridge>>, mapping: Value) -> Value {
    let _ = fs::create_dir_all(data_dir(&app));
    let _ = fs::write(data_dir(&app).join("obs-mapping.json"), mapping.to_string());
    if let Some(feedback) = app.try_state::<Arc<feedback::Feedback>>() {
        feedback.set_mapping(&mapping);
    }
    bridge.configure(&mapping)
}
#[tauri::command]
async fn bridge_status(bridge: tauri::State<'_, Arc<bridge::Bridge>>) -> Result<Value, String> {
    Ok(bridge.status())
}
#[tauri::command]
async fn bridge_deck(bridge: tauri::State<'_, Arc<bridge::Bridge>>, control: String, value: Value) -> Result<Value, String> {
    let bridge = Arc::clone(&bridge);
    Ok(bridge.handle(&control, &value).await)
}
#[tauri::command]
fn feedback_status(feedback: tauri::State<'_, Arc<feedback::Feedback>>) -> Value {
    feedback.snapshot()
}
/// Copy the bundled firmware project out of the read-only resources into the app's
/// data folder — the build writes headers and a .pio cache into the project, which
/// must not happen inside the install directory (the same copy Electron made).
#[tauri::command]
fn firmware_prepare_bundled(app: AppHandle) -> Value {
    let source = app.path().resource_dir().map(|d| d.join("firmware")).unwrap_or_default();
    if !source.join("platformio.ini").exists() {
        return json!({ "success": false, "error": "This build does not carry the firmware sources; select a folder manually." });
    }
    let target = data_dir(&app).join("bundled-firmware");
    let _ = fs::remove_dir_all(&target);
    match copy_dir_filtered(&source, &target) {
        Ok(()) => json!({ "success": true, "path": target.to_string_lossy().to_string() }),
        Err(error) => json!({ "success": false, "error": format!("Could not copy the bundled firmware: {error}") }),
    }
}

fn copy_dir_filtered(source: &std::path::Path, target: &std::path::Path) -> std::io::Result<()> {
    fs::create_dir_all(target)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let name = entry.file_name();
        let text = name.to_string_lossy();
        if text == "__pycache__" || text == ".pio" || text.ends_with(".pyc") {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            copy_dir_filtered(&path, &target.join(&name))?;
        } else {
            fs::copy(&path, target.join(&name))?;
        }
    }
    Ok(())
}

/// Run an external command (the Python generator, PlatformIO) with piped stdin/
/// stdout/stderr, forwarding each line as `process:stdout` / `process:stderr` and
/// answering {code, stdout, stderr} — the shape the renderer's process.spawn returns.
/// `input` has to be written to the child's stdin: the generator reads `--config -`.
#[tauri::command]
async fn process_spawn(app: AppHandle, command: String, args: Vec<String>, options: Option<Value>) -> Result<Value, String> {
    let options = options.unwrap_or(Value::Null);
    let cwd = options.get("cwd").and_then(|v| v.as_str()).map(String::from);
    let input = options.get("input").map(|v| match v {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    });
    let env: Vec<(String, String)> = options
        .get("env")
        .and_then(|e| e.as_object())
        .map(|m| {
            m.iter()
                .map(|(k, v)| (k.clone(), v.as_str().map(String::from).unwrap_or_else(|| v.to_string())))
                .collect()
        })
        .unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || run_process(&app, &command, &args, cwd.as_deref(), input.as_deref(), &env))
        .await
        .map_err(|e| e.to_string())?
}

/// The Linux AppImage wrapper (`AppRun.wrapped`, made by linuxdeploy) points the app's
/// environment at the mounted image: PYTHONHOME=<mount>/usr/, PYTHONPATH/PATH/
/// LD_LIBRARY_PATH/XDG_DATA_DIRS prepended with <mount>/usr/… . The app itself is fine
/// with that, but any child it spawns inherits it — and the system `python3` then looks
/// for its standard library under the AppImage mount and dies with
/// "Python path configuration:" before running a single line of the generator.
/// Children get the user's environment back: the Python variables removed, the mount's
/// own entries filtered out of the path-like variables.
#[cfg(target_os = "linux")]
fn sanitize_appimage_env(cmd: &mut std::process::Command) {
    let appdir = std::env::var("APPDIR").ok();
    if std::env::var("APPIMAGE").is_err() && appdir.is_none() {
        return;
    }
    for var in ["PYTHONHOME", "PYTHONPATH", "PYTHONSTARTUP", "PYTHONUSERBASE", "PYTHONDONTWRITEBYTECODE", "PERLLIB", "QT_PLUGIN_PATH", "GSETTINGS_SCHEMA_DIR"] {
        cmd.env_remove(var);
    }
    let Some(dir) = appdir else { return };
    let dir = dir.trim_end_matches('/');
    for var in ["LD_LIBRARY_PATH", "PATH", "XDG_DATA_DIRS", "GI_TYPELIB_PATH", "GIO_MODULE_DIR", "GTK_PATH", "LD_LIBRARY_PATH_ORIG"] {
        if let Ok(value) = std::env::var(var) {
            let kept: Vec<&str> = value.split(':').filter(|entry| !entry.is_empty() && !entry.trim_end_matches('/').starts_with(dir) && !entry.trim_end_matches('/').starts_with(&format!("{dir}//"))).collect();
            if kept.is_empty() {
                cmd.env_remove(var);
            } else {
                cmd.env(var, kept.join(":"));
            }
        }
    }
}

#[cfg(not(target_os = "linux"))]
fn sanitize_appimage_env(_cmd: &mut std::process::Command) {}

fn run_process(app: &AppHandle, command: &str, args: &[String], cwd: Option<&str>, input: Option<&str>, env: &[(String, String)]) -> Result<Value, String> {
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};
    let mut cmd = Command::new(command);
    cmd.args(args)
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(cwd) = cwd {
        cmd.current_dir(cwd);
    }
    sanitize_appimage_env(&mut cmd);
    for (key, value) in env {
        cmd.env(key, value);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashes per spawn
    }
    let mut child = cmd.spawn().map_err(|e| format!("{e}"))?;
    if let Some(text) = input {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(text.as_bytes());
        }
    }
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let out_app = app.clone();
    let out_thread = std::thread::spawn(move || {
        let mut collected = String::new();
        if let Some(pipe) = stdout_pipe {
            let mut reader = BufReader::new(pipe);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        collected.push_str(&line);
                        let _ = out_app.emit("process:stdout", line.clone());
                    }
                }
            }
        }
        collected
    });
    let err_app = app.clone();
    let err_thread = std::thread::spawn(move || {
        let mut collected = String::new();
        if let Some(pipe) = stderr_pipe {
            let mut reader = BufReader::new(pipe);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        collected.push_str(&line);
                        let _ = err_app.emit("process:stderr", line.clone());
                    }
                }
            }
        }
        collected
    });
    let status = child.wait().map_err(|e| format!("{e}"))?;
    let stdout = out_thread.join().unwrap_or_default();
    let stderr = err_thread.join().unwrap_or_default();
    Ok(json!({ "code": status.code().unwrap_or(-1), "stdout": stdout, "stderr": stderr }))
}
// ---- update flow (tauri-plugin-updater; the same state machine as the Electron build) ------

struct UpdateState {
    state: std::sync::Mutex<Value>,
    pending: tokio::sync::Mutex<PendingUpdate>,
}

#[derive(Default)]
struct PendingUpdate {
    update: Option<tauri_plugin_updater::Update>,
    bytes: Option<Vec<u8>>,
}

impl UpdateState {
    fn new() -> Arc<Self> {
        Arc::new(UpdateState { state: std::sync::Mutex::new(json!({ "status": "idle" })), pending: tokio::sync::Mutex::new(PendingUpdate::default()) })
    }
}

fn publish_update(app: &AppHandle, holder: &Arc<UpdateState>, next: Value) -> Value {
    if let Ok(mut guard) = holder.state.lock() {
        *guard = next.clone();
    }
    let _ = app.emit("update:state", next.clone());
    next
}

fn current_update(holder: &Arc<UpdateState>) -> Value {
    holder.state.lock().map(|guard| guard.clone()).unwrap_or_else(|_| json!({ "status": "idle" }))
}

/// The updater's errors are huge (a GitHub 404 arrives with headers and cookies);
/// say the one thing that is true and actionable, keep the rest off the screen.
fn describe_update_error(raw: &str) -> String {
    let lower = raw.to_lowercase();
    if lower.contains("net::err") || lower.contains("dns") || lower.contains("connect") || lower.contains("timed out") || lower.contains("timeout") || lower.contains("network") {
        return "No answer from the update server. Check the connection and try again.".into();
    }
    if lower.contains("signature") || lower.contains("verify") || lower.contains("checksum") || lower.contains("digest") {
        return "The downloaded file did not match its published signature, so it was discarded.".into();
    }
    if lower.contains("404") || lower.contains("not found") {
        return "The update feed could not be read (404).".into();
    }
    raw.lines().next().unwrap_or("The update check failed.").chars().take(240).collect()
}

#[tauri::command]
fn update_state(holder: tauri::State<'_, Arc<UpdateState>>) -> Value {
    current_update(&holder)
}

#[tauri::command]
async fn update_check(app: AppHandle, holder: tauri::State<'_, Arc<UpdateState>>) -> Result<Value, String> {
    let holder = Arc::clone(&holder);
    publish_update(&app, &holder, json!({ "status": "checking" }));
    let updater = match app.updater() {
        Ok(updater) => updater,
        Err(error) => return Ok(publish_update(&app, &holder, json!({ "status": "error", "message": describe_update_error(&error.to_string()) }))),
    };
    match updater.check().await {
        Ok(Some(update)) => {
            let version = update.version.clone();
            {
                let mut pending = holder.pending.lock().await;
                pending.update = Some(update);
                pending.bytes = None;
            }
            Ok(publish_update(&app, &holder, json!({ "status": "available", "version": version })))
        }
        Ok(None) => {
            let version = app.package_info().version.to_string();
            Ok(publish_update(&app, &holder, json!({ "status": "current", "version": version })))
        }
        Err(error) => Ok(publish_update(&app, &holder, json!({ "status": "error", "message": describe_update_error(&error.to_string()) }))),
    }
}

#[tauri::command]
async fn update_download(app: AppHandle, holder: tauri::State<'_, Arc<UpdateState>>) -> Result<Value, String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    let holder = Arc::clone(&holder);
    let update = {
        let mut pending = holder.pending.lock().await;
        match pending.update.take() {
            Some(update) => update,
            None => return Ok(publish_update(&app, &holder, json!({ "status": "error", "message": "No update is waiting — check for updates first." }))),
        }
    };
    let version = update.version.clone();
    publish_update(&app, &holder, json!({ "status": "downloading", "percent": 0 }));
    let downloaded = Arc::new(AtomicU64::new(0));
    let total = Arc::new(AtomicU64::new(0));
    let last_percent = Arc::new(AtomicU64::new(0));
    let (dl, tt, lp) = (Arc::clone(&downloaded), Arc::clone(&total), Arc::clone(&last_percent));
    let (progress_app, progress_holder) = (app.clone(), Arc::clone(&holder));
    let result = update
        .download(
            move |chunk: usize, content_len: Option<u64>| {
                dl.fetch_add(chunk as u64, Ordering::SeqCst);
                if let Some(content_len) = content_len {
                    tt.store(content_len, Ordering::SeqCst);
                }
                let got = dl.load(Ordering::SeqCst);
                let all = tt.load(Ordering::SeqCst);
                if all > 0 {
                    let percent = ((got as f64 / all as f64) * 100.0).round().clamp(0.0, 100.0) as u64;
                    if percent != lp.swap(percent, Ordering::SeqCst) {
                        publish_update(&progress_app, &progress_holder, json!({ "status": "downloading", "percent": percent }));
                    }
                }
            },
            || {},
        )
        .await;
    match result {
        Ok(bytes) => {
            let mut pending = holder.pending.lock().await;
            pending.update = Some(update);
            pending.bytes = Some(bytes);
            Ok(publish_update(&app, &holder, json!({ "status": "ready", "version": version })))
        }
        Err(error) => {
            let mut pending = holder.pending.lock().await;
            pending.update = Some(update);
            Ok(publish_update(&app, &holder, json!({ "status": "error", "message": describe_update_error(&error.to_string()) })))
        }
    }
}

#[tauri::command]
async fn update_install(app: AppHandle, holder: tauri::State<'_, Arc<UpdateState>>) -> Result<Value, String> {
    let holder = Arc::clone(&holder);
    let (update, bytes) = {
        let mut pending = holder.pending.lock().await;
        match (pending.update.take(), pending.bytes.take()) {
            (Some(update), Some(bytes)) => (update, bytes),
            _ => return Ok(json!({ "ok": false, "error": "No downloaded update to install." })),
        }
    };
    // On Windows this runs the NSIS installer and the app exits; on success the
    // process is replaced, so the answer below only matters when it failed.
    // On Linux (AppImage / .deb) and macOS (app bundle) install() only replaces the
    // files on disk and returns: the running process is still the old binary, so ask
    // the event loop to restart into the new one (the Electron build's quitAndInstall
    // did this for us; Tauri's installer does not).
    match update.install(&bytes) {
        Ok(()) => {
            #[cfg(not(windows))]
            {
                publish_update(&app, &holder, json!({ "status": "restarting" }));
                app.request_restart();
            }
            Ok(json!({ "ok": true }))
        }
        Err(error) => {
            let message = describe_update_error(&error.to_string());
            publish_update(&app, &holder, json!({ "status": "error", "message": message.clone() }));
            Ok(json!({ "ok": false, "error": message }))
        }
    }
}

// ---- T3: native MIDI (linked library, same answers the sidecar gave) ----------------------

struct MidiBridge {
    deck: std::sync::Mutex<rebelldeck_midi::DeckMidi>,
}

fn midi_error(action: &str, error: &str) -> Value {
    json!({ "ok": false, "error": error, "action": action })
}

#[tauri::command]
fn midi_status(bridge: tauri::State<'_, Arc<MidiBridge>>) -> Value {
    let running = bridge.deck.lock().map(|d| d.is_listening()).unwrap_or(false);
    json!({ "available": true, "exe": null, "running": running, "nativeMidi": true, "lastError": null })
}
#[tauri::command]
fn midi_ports(bridge: tauri::State<'_, Arc<MidiBridge>>) -> Value {
    let Ok(deck) = bridge.deck.lock() else {
        return midi_error("ports", "MIDI state unavailable");
    };
    match deck.ports() {
        Ok(ports) => json!({ "ok": true, "ports": ports }),
        Err(error) => midi_error("ports", &error),
    }
}
#[tauri::command]
fn midi_listen(bridge: tauri::State<'_, Arc<MidiBridge>>) -> Value {
    let mut deck = match bridge.deck.lock() {
        Ok(deck) => deck,
        Err(_) => return midi_error("listen", "MIDI state unavailable"),
    };
    match deck.listen() {
        Ok(()) => json!({ "ok": true, "listening": true }),
        Err(error) => midi_error("listen", &error),
    }
}
#[tauri::command]
fn midi_stop(bridge: tauri::State<'_, Arc<MidiBridge>>) -> Value {
    if let Ok(mut deck) = bridge.deck.lock() {
        deck.stop_listen();
    }
    json!({ "ok": true, "stopped": true })
}
#[tauri::command]
fn midi_send(bridge: tauri::State<'_, Arc<MidiBridge>>, kind: String, channel: u8, number: u8, value: u8) -> Value {
    let Ok(mut deck) = bridge.deck.lock() else {
        return midi_error("send", "MIDI state unavailable");
    };
    match deck.send(&kind, channel, number, value) {
        Ok(()) => json!({ "ok": true, "sent": { "kind": kind, "channel": channel, "number": number, "value": value } }),
        Err(error) => {
            // a re-plugged deck may be on a new port: drop the cached connection so
            // the next call looks again
            deck.drop_output();
            midi_error("send", &error)
        }
    }
}
#[tauri::command]
fn midi_sysex(bridge: tauri::State<'_, Arc<MidiBridge>>, bytes: Vec<u8>) -> Value {
    let Ok(mut deck) = bridge.deck.lock() else {
        return midi_error("sysex", "MIDI state unavailable");
    };
    match deck.send_sysex(&bytes) {
        Ok(ports) => json!({ "ok": true, "sent": { "ports": ports, "bytes": bytes } }),
        Err(error) => midi_error("sysex", &error),
    }
}
#[tauri::command]
async fn midi_identity(bridge: tauri::State<'_, Arc<MidiBridge>>, timeout_ms: Option<u64>) -> Result<Value, String> {
    // identity blocks for up to the timeout: run it on the blocking pool
    let state = Arc::clone(&bridge);
    let result = tauri::async_runtime::spawn_blocking(move || match state.deck.lock() {
        Ok(mut deck) => deck.identity(timeout_ms.unwrap_or(5000)),
        Err(_) => Err("MIDI state unavailable".to_string()),
    })
    .await
    .unwrap_or_else(|_| Err("identity task failed".to_string()));
    Ok(match result {
        Ok(value) => {
            let mut body = serde_json::Map::new();
            body.insert("ok".into(), json!(true));
            if let Some(obj) = value.as_object() {
                for (k, v) in obj {
                    body.insert(k.clone(), v.clone());
                }
            }
            Value::Object(body)
        }
        Err(error) => midi_error("identity", &error),
    })
}

// ---- v4 migration from the Electron app ------------------------------------------------------

fn migration_marker(app: &AppHandle) -> PathBuf {
    data_dir(app).join("migration.json")
}

#[tauri::command]
fn migration_check(app: AppHandle) -> Value {
    let marker = fs::read_to_string(migration_marker(&app)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let Some(dir) = migration::electron_profile_dir().filter(|d| d.exists()) else {
        return json!({ "available": false, "alreadyHandled": marker.is_some() });
    };
    let setup = migration::read_electron_setup(&dir);
    let mut info = migration::summary(&setup);
    info["available"] = json!(setup.config_text.is_some() || info["mappingBindings"].as_u64().unwrap_or(0) > 0);
    info["alreadyHandled"] = json!(marker.is_some());
    info
}

#[tauri::command]
fn migration_import(
    app: AppHandle,
    bridge: tauri::State<'_, Arc<bridge::Bridge>>,
    feedback: tauri::State<'_, Arc<feedback::Feedback>>,
    settings: tauri::State<'_, SettingsLock>,
) -> Value {
    let Some(dir) = migration::electron_profile_dir().filter(|d| d.exists()) else {
        return json!({ "ok": false, "error": "no Electron profile found" });
    };
    let setup = migration::read_electron_setup(&dir);
    let mut imported: Vec<&str> = Vec::new();

    // 1. the mapping: the renderer's config carries the same bindings, but copying the
    //    file too means the bridge is right even before the window loads
    if let Some(mapping) = migration::read_json_file(&dir.join("obs-mapping.json")) {
        let _ = fs::create_dir_all(data_dir(&app));
        let _ = fs::write(data_dir(&app).join("obs-mapping.json"), mapping.to_string());
        bridge.configure(&mapping);
        feedback.set_mapping(&mapping);
        imported.push("obs-mapping.json");
    }

    // 2. transport choice: only fills fields the Tauri settings do not have yet
    let mut current = settings.read();
    if let Some(electron_settings) = migration::read_json_file(&dir.join("app-settings.json")) {
        if current.get("transport").and_then(|t| t.as_str()).is_none() {
            if let Some(transport) = electron_settings.get("transport").cloned() {
                current["transport"] = transport;
            }
        }
        if current.get("remembered").and_then(|r| r.as_bool()) != Some(true) {
            if let Some(remembered) = electron_settings.get("remembered").cloned() {
                current["remembered"] = remembered;
            }
        }
        settings.write(&current);
        write_settings(&app, &current);
        let info = transport_info(&current);
        feedback.set_owner(info.get("effective").and_then(|e| e.as_str()) == Some("websocket"));
        let _ = app.emit("transport:changed", info);
        imported.push("app-settings.json");
    }

    // 3. zoom
    let mut zoom: Option<u64> = None;
    if let Some(ui) = migration::read_json_file(&dir.join("ui-settings.json")) {
        if let Some(percent) = ui.get("zoomPercent").and_then(|z| z.as_u64()) {
            zoom = Some(percent.clamp(75, 175));
            let _ = fs::create_dir_all(data_dir(&app));
            let _ = fs::write(zoom_path(&app), json!({ "zoomPercent": zoom }).to_string());
            imported.push("ui-settings.json");
        }
    }

    // 4. the deck configuration itself (localStorage value, read from the LevelDB log)
    let config_text = setup.config_text.clone();
    if config_text.is_some() {
        imported.push("configuration");
    }

    let marker = json!({ "imported": true, "at": SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0), "sources": imported, "electronProfile": dir.to_string_lossy() });
    let _ = fs::create_dir_all(data_dir(&app));
    let _ = fs::write(migration_marker(&app), marker.to_string());

    json!({
        "ok": config_text.is_some(),
        "config": config_text,
        "zoomPercent": zoom,
        "transport": current.get("transport").cloned().unwrap_or(Value::Null),
        "imported": imported,
    })
}

#[tauri::command]
fn migration_dismiss(app: AppHandle) -> Value {
    let _ = fs::create_dir_all(data_dir(&app));
    let _ = fs::write(migration_marker(&app), json!({ "imported": false, "dismissed": true, "at": SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }).to_string());
    json!({ "ok": true })
}

// ---- --selftest: a headless report for the live table (Windows, Debian, CI) ---------------

fn selftest_block(report: &Value) -> String {
    serde_json::to_string_pretty(report).unwrap_or_else(|_| "{}".into())
}

async fn run_selftest(app: AppHandle, out: Option<String>) {
    use std::time::{Duration, Instant};
    let obs = app.state::<Arc<obs::ObsService>>().inner().clone();
    // Wait up to 20 s for the OBS session (it reconnects on its own). "connected" is set
    // the moment Identify is answered, before the first fetch (GetVersion, scenes, sources)
    // has returned — on a slow box the report used to be written in that gap with every
    // field null (seen on the Debian VM), so also wait for the version to be filled in.
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(20) {
        let snap = obs.snapshot();
        if snap["connection"]["phase"] == "connected" && !snap["obs"]["version"].is_null() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    // Give the first subscription events (program scene) a moment to land.
    tokio::time::sleep(Duration::from_millis(500)).await;
    let os = obs.snapshot();
    let obs_report = json!({
        "phase": os["connection"]["phase"],
        "reason": os["connection"]["reason"],
        "obsVersion": os["obs"]["version"],
        "webSocketVersion": os["obs"]["webSocketVersion"],
        "discovery": os["discovery"]["state"],
        "port": os["discovery"]["port"],
        "availableRequests": os["obs"]["availableRequests"].as_array().map(|a| a.len()),
        "scenes": os["scenes"]["count"],
        "programScene": os["scenes"]["programScene"],
        "sources": os["sources"]["count"],
        "eventsTotal": os["events"]["total"],
    });
    let fb = app.state::<Arc<feedback::Feedback>>().inner().snapshot();
    let br = app.state::<Arc<bridge::Bridge>>().inner().status();
    let midi_state = app.state::<Arc<MidiBridge>>().inner().clone();
    let running = midi_state.deck.lock().map(|d| d.is_listening()).unwrap_or(false);
    let ports = midi_state.deck.lock().ok().and_then(|d| d.ports().ok());
    let port_names = |key: &str| -> Vec<String> {
        ports
            .as_ref()
            .and_then(|p| p.get(key))
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|p| p.get("name").and_then(|n| n.as_str()).map(String::from)).collect())
            .unwrap_or_default()
    };
    let identity_state = midi_state.clone();
    let identity = tauri::async_runtime::spawn_blocking(move || match identity_state.deck.lock() {
        Ok(mut deck) => deck.identity(2500),
        Err(_) => Err("MIDI state unavailable".to_string()),
    })
    .await
    .unwrap_or_else(|e| Err(e.to_string()));

    // The generator + shipped default config, run exactly as the live validation runs them.
    let resources = app.path().resource_dir().map(plain_path).unwrap_or_default();
    let join = |parts: &[&str]| -> String {
        let mut path = std::path::PathBuf::from(&resources);
        for part in parts {
            path.push(part);
        }
        path.to_string_lossy().to_string()
    };
    let generator = join(&["generator", "cli.py"]);
    let config = join(&["contract", "default-configs", "dual_pico.json"]);
    let bundled_python = join(&["runtime", "python", "python.exe"]);
    // Linux/macOS: the private toolchain venv (PlatformIO + jsonschema) when it exists,
    // else the system python3 — the same choice the renderer's ensureToolchain makes.
    let venv_python = {
        let mut path = data_dir(&app);
        path.push("toolchain");
        path.push("bin");
        path.push("python3");
        path.to_string_lossy().to_string()
    };
    let python = if cfg!(windows) && std::path::Path::new(&bundled_python).exists() {
        bundled_python
    } else if cfg!(windows) {
        "python".to_string()
    } else if std::path::Path::new(&venv_python).exists() {
        venv_python
    } else {
        "python3".to_string()
    };
    let validation = run_process(&app, &python, &[generator.clone(), "--config".into(), config.clone(), "--validate-only".into()], None, None, &[]);
    let validation_report = match validation {
        Ok(v) => json!({
            "ok": v["code"] == 0,
            "code": v["code"],
            "generatorExists": std::path::Path::new(&generator).exists(),
            "configExists": std::path::Path::new(&config).exists(),
            "python": python,
            "out": v["stdout"].as_str().unwrap_or("").lines().next().unwrap_or(""),
            "err": v["stderr"].as_str().unwrap_or("").lines().next().unwrap_or(""),
        }),
        Err(error) => json!({ "ok": false, "error": error, "generatorExists": std::path::Path::new(&generator).exists(), "python": python }),
    };

    let report = json!({
        "selftest": 1,
        "version": app.package_info().version.to_string(),
        "platform": match std::env::consts::OS { "windows" => "win32", "macos" => "darwin", other => other },
        "resources": resources,
        "obs": obs_report,
        "feedback": { "owner": fb["owner"], "connected": fb["connected"], "controlled": fb["controlled"], "notesSent": fb["notesSent"], "programScene": fb["programScene"] },
        "bridge": { "bindings": br["bindings"], "executed": br["executed"], "failed": br["failed"], "ignored": br["ignored"] },
        "midi": {
            "listening": running,
            "inputs": port_names("inputs"),
            "outputs": port_names("outputs"),
            "identity": match &identity { Ok(v) => json!({ "ok": true, "device": v["device"], "firmware": v["report"]["firmware"], "revision": v["report"]["revision"] }), Err(e) => json!({ "ok": false, "error": e }) },
        },
        "validation": validation_report,
    });
    let target = match out {
        Some(path) if !path.is_empty() => std::path::PathBuf::from(path),
        _ => data_dir(&app).join("selftest.json"),
    };
    let _ = fs::create_dir_all(target.parent().unwrap_or(std::path::Path::new(".")));
    let _ = fs::write(&target, selftest_block(&report));
    println!("{}", selftest_block(&report));
    app.exit(0);
}

// ---- settings holder -------------------------------------------------------------------

struct SettingsLock(std::sync::Mutex<Value>);

impl SettingsLock {
    fn read(&self) -> Value {
        self.0.lock().map(|g| g.clone()).unwrap_or_else(|_| json!({ "transport": null, "remembered": false }))
    }
    fn write(&self, value: &Value) {
        if let Ok(mut guard) = self.0.lock() {
            *guard = value.clone();
        }
    }
}

fn main() {
    // --version: print the version and exit, without starting a window or the tray.
    // Handy for support ("which build is that?") and for scripts.
    if std::env::args().any(|arg| arg == "--version" || arg == "-V") {
        println!("{}", env!("CARGO_PKG_VERSION"));
        return;
    }
    // --selftest [out.json]: headless report for the live table (see docs/DEBIAN-LIVE-TABLE-v4.md)
    let selftest: Option<Option<String>> = std::env::args().position(|arg| arg == "--selftest").map(|index| {
        let args: Vec<String> = std::env::args().collect();
        args.get(index + 1).filter(|value| !value.starts_with("--")).cloned()
    });
    let hidden = std::env::args().any(|arg| arg == "--hidden") || selftest.is_some();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(move |app| {
            let handle = app.handle().clone();
            app.manage(SettingsLock(std::sync::Mutex::new(read_settings(&handle))));
            app.manage(UpdateState::new());

            // T2 — the OBS WebSocket client: one session, reconnecting; its snapshot is
            // pushed to the window as obs:status whenever it changes.
            let obs_service = obs::ObsService::new();
            // T3 slice 3 — the feedback engine (OBS state and events → LED notes).
            let feedback = feedback::Feedback::new(Arc::clone(&obs_service));
            let note_emitter = handle.clone();
            feedback.set_note_listener(Arc::new(move |note| {
                let _ = note_emitter.emit("feedback:note", note);
            }));
            {
                let feedback = Arc::clone(&feedback);
                obs_service.set_event_listener(Arc::new(move |event_type, data| feedback.on_event(&event_type, &data)));
            }
            {
                let feedback = Arc::clone(&feedback);
                let emitter = handle.clone();
                let was_connected = std::sync::atomic::AtomicBool::new(false);
                obs_service.set_listener(Arc::new(move |snapshot| {
                    let connected = snapshot.get("connection").and_then(|c| c.get("phase")).and_then(|p| p.as_str()) == Some("connected");
                    let previous = was_connected.swap(connected, std::sync::atomic::Ordering::SeqCst);
                    if previous != connected {
                        feedback.set_connected(connected);
                    }
                    let _ = emitter.emit("obs:status", snapshot);
                }));
            }
            // feedback ownership follows the transport: only WebSocket mode may drive it
            feedback.set_owner(transport_info(&read_settings(&handle)).get("effective").and_then(|e| e.as_str()) == Some("websocket"));
            obs_service.start();
            let bridge = bridge::Bridge::new(Arc::clone(&obs_service));
            // the mapping FILE is authoritative at launch (the renderer pushes the same
            // mapping once its config loads): without this a window-less start — tray or
            // `--hidden` autostart — would run with an empty bridge
            if let Some(saved) = fs::read_to_string(data_dir(&handle).join("obs-mapping.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
                bridge.configure(&saved);
                feedback.set_mapping(&saved);
            }
            app.manage(bridge);
            app.manage(feedback);
            app.manage(obs_service);

            // T3 — native MIDI linked straight into the shell (no sidecar): deck input
            // goes out as `midi:event`, the renderer's lib/midi.ts plays the deck output.
            let midi_emitter = handle.clone();
            let listener: rebelldeck_midi::EventListener = Arc::new(move |event| {
                let _ = midi_emitter.emit("midi:event", event);
            });
            app.manage(Arc::new(MidiBridge { deck: std::sync::Mutex::new(rebelldeck_midi::DeckMidi::new(Some(listener))) }));

            let open_item = MenuItem::with_id(app, "open", "Open RebellDeck", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit RebellDeck", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &quit_item])?;
            let mut tray = TrayIconBuilder::with_id("main")
                .menu(&menu)
                .tooltip("RebellDeck Configurator")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            let _ = tray.build(app);

            if let Some(window) = app.get_webview_window("main") {
                let zoom = read_zoom(&handle);
                if zoom != 100 {
                    let _ = window.eval(&format!(
                        "document.documentElement.style.zoom = '{}'",
                        zoom as f64 / 100.0
                    ));
                }
                if !hidden {
                    let _ = window.show();
                }
            }
            if let Some(out) = selftest {
                let report_app = handle.clone();
                tauri::async_runtime::spawn(async move { run_selftest(report_app, out).await; });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                // Closing hides to the tray, like the Electron build: the bridge keeps running.
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            app_get_paths,
            app_get_autostart,
            app_set_autostart,
            app_tray_info,
            app_hide_to_tray,
            fs_read_file,
            repair_windows_toolchain,
            fs_write_file,
            dialog_open_file,
            dialog_save_file,
            shell_open_external,
            transport_get,
            transport_set,
            ui_get_zoom,
            ui_set_zoom,
            obs_status,
            obs_refresh,
            obs_request,
            bridge_configure,
            bridge_status,
            bridge_deck,
            migration_check,
            migration_import,
            migration_dismiss,
            feedback_status,
            firmware_prepare_bundled,
            update_state,
            update_check,
            update_download,
            update_install,
            process_spawn,
            midi_status,
            midi_ports,
            midi_listen,
            midi_stop,
            midi_send,
            midi_sysex,
            midi_identity
        ])
        .run(tauri::generate_context!())
        .expect("error while running RebellDeck Configurator");
}

#[cfg(all(test, target_os = "linux"))]
mod appimage_env_tests {
    use super::*;

    /// The AppImage wrapper's variables must not reach a child process: PYTHONHOME
    /// removed, the mount's own entries filtered out of the path-like variables while
    /// the user's own entries stay.
    #[test]
    fn appimage_wrapper_variables_are_stripped() {
        std::env::set_var("APPDIR", "/tmp/.mount_rd123/");
        std::env::set_var("APPIMAGE", "/home/u/RebellDeck.AppImage");
        std::env::set_var("PYTHONHOME", "/tmp/.mount_rd123/usr/");
        std::env::set_var("PYTHONPATH", "/tmp/.mount_rd123/usr/share/pyshared/");
        std::env::set_var("LD_LIBRARY_PATH", "/tmp/.mount_rd123/usr/lib:/tmp/.mount_rd123/usr/lib/x86_64-linux-gnu:/opt/mine/lib");
        std::env::set_var("PATH", "/tmp/.mount_rd123/usr/bin:/tmp/.mount_rd123/bin:/usr/local/bin:/usr/bin:/bin");
        let mut cmd = std::process::Command::new("python3");
        sanitize_appimage_env(&mut cmd);
        let envs: Vec<(String, Option<String>)> = cmd
            .get_envs()
            .map(|(k, v)| (k.to_string_lossy().to_string(), v.map(|v| v.to_string_lossy().to_string())))
            .collect();
        let get = |name: &str| envs.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone());
        assert_eq!(get("PYTHONHOME"), Some(None), "PYTHONHOME is removed");
        assert_eq!(get("PYTHONPATH"), Some(None), "PYTHONPATH is removed");
        assert_eq!(get("LD_LIBRARY_PATH"), Some(Some("/opt/mine/lib".into())), "only the mount entries are dropped");
        assert_eq!(get("PATH"), Some(Some("/usr/local/bin:/usr/bin:/bin".into())), "system PATH survives");
    }
}

#[cfg(test)]
mod toolchain_repair_tests {
    use super::*;

    #[test]
    fn repair_toolchain_at_moves_the_bad_plugin() {
        let base = std::env::temp_dir().join(format!("rd-repair-{}", std::process::id()));
        let plugins = base
            .join("packages/toolchain-rp2040-earlephilhower/lib/bfd-plugins");
        std::fs::create_dir_all(&plugins).unwrap();
        let bad = plugins.join("libdep.a");
        std::fs::write(&bad, b"!<arch>\n").unwrap();
        let moved = repair_toolchain_at(&base).unwrap().expect("moved");
        assert!(!bad.exists(), "libdep.a is gone from bfd-plugins");
        assert!(moved.exists(), "libdep.a is parked in bfd-plugins-disabled");
        assert!(moved.to_string_lossy().contains("bfd-plugins-disabled"));
        assert!(repair_toolchain_at(&base).unwrap().is_none(), "second call finds nothing to do");
        let _ = std::fs::remove_dir_all(&base);
    }
}
