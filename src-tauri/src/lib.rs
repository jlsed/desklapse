mod capture;
mod export;
mod ffmpeg;
mod hotkeys;
mod monitors;
mod paths;
mod preview;
mod region;
mod session;
mod settings;
mod system_state;
mod timing;
mod tray;
mod windows;

use capture::{CaptureManager, CaptureStats, StartCaptureRequest};
use export::{
    ExportManager, ExportSourceInfo, ExportStatus, ReadExportFrameRequest,
    ReadExportFrameTimestampRequest, StartExportRequest,
};
use ffmpeg::{FfmpegResolution, resolve_ffmpeg_executable, resolve_ffmpeg_for_app};
use hotkeys::{HotkeyManager, HotkeyStatus};
use monitors::{MonitorInfo, enumerate_monitors};
use paths::{AppPaths, resolve_app_paths};
use preview::{
    PreviewCapabilities, PreviewFrameRequest, PreviewManager, capture_preview_jpeg,
    preview_capabilities_for_wayland,
};
use region::{
    RegionOverlayLaunch, RegionOverlayState, cancel_region_selection as close_region_overlay,
    confirm_region_selection as accept_region_overlay, get_overlay_monitor as read_overlay_monitor,
    open_region_overlay as launch_region_overlay,
};
use serde::Serialize;
use session::{SessionSummary, list_recent_sessions};
use settings::{
    CaptureRegion, CaptureSettings, effective_sessions_dir, load_settings_from_path,
    save_settings_to_path,
};
use std::path::PathBuf;
use tauri::{Manager, WindowEvent};
use tauri_plugin_opener::OpenerExt;
use tray::{TrayLifecycleState, request_graceful_quit};
use windows::{WindowListResponse, enumerate_windows_response};

const RECENT_SESSIONS_LIMIT: usize = 25;

/// Minimal IPC health check payload returned to the React frontend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthCheckResponse {
    pub status: String,
    pub app_version: String,
    pub platform: String,
    pub arch: String,
    pub paths: AppPaths,
    pub ffmpeg: FfmpegResolution,
}

/// Verifies Rust <-> React IPC, OS-standard paths, and FFmpeg sidecar resolution.
#[tauri::command]
fn health_check(
    app: tauri::AppHandle,
    custom_ffmpeg_path: Option<String>,
) -> Result<HealthCheckResponse, String> {
    let resolved_paths = resolve_app_paths(&app)?;
    let effective_override = if custom_ffmpeg_path
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| !s.is_empty())
    {
        custom_ffmpeg_path
    } else {
        load_settings_from_path(&resolved_paths.settings_file)
            .ok()
            .and_then(|s| s.custom_ffmpeg_path)
    };
    let ffmpeg_status = resolve_ffmpeg_for_app(&app, effective_override.as_deref());

    Ok(HealthCheckResponse {
        status: "ok".to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        paths: resolved_paths,
        ffmpeg: ffmpeg_status,
    })
}

#[tauri::command]
fn get_settings(app: tauri::AppHandle) -> Result<CaptureSettings, String> {
    let resolved_paths = resolve_app_paths(&app)?;
    load_settings_from_path(&resolved_paths.settings_file)
}

#[tauri::command]
async fn save_settings(
    app: tauri::AppHandle,
    settings: CaptureSettings,
) -> Result<CaptureSettings, String> {
    let resolved_paths = resolve_app_paths(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let saved = save_settings_to_path(&resolved_paths.settings_file, &settings)?;
        app.state::<TrayLifecycleState>()
            .set_minimize_to_tray(saved.minimize_to_tray);
        app.state::<HotkeyManager>().apply_hotkeys(
            &app,
            saved.hotkey_toggle_pause.as_deref(),
            saved.hotkey_stop.as_deref(),
        );
        Ok(saved)
    })
    .await
    .map_err(|err| format!("Save settings worker panicked: {err}"))?
}

#[tauri::command]
async fn list_monitors(include_thumbnails: Option<bool>) -> Result<Vec<MonitorInfo>, String> {
    let with_thumbs = include_thumbnails.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || enumerate_monitors(with_thumbs))
        .await
        .map_err(|err| format!("Monitor enumeration worker panicked: {err}"))?
}

#[tauri::command]
async fn list_windows() -> Result<WindowListResponse, String> {
    tauri::async_runtime::spawn_blocking(enumerate_windows_response)
        .await
        .map_err(|err| format!("Window enumeration worker panicked: {err}"))?
}

#[tauri::command]
async fn list_sessions(
    app: tauri::AppHandle,
    output_dir_override: Option<String>,
) -> Result<Vec<SessionSummary>, String> {
    let resolved_paths = resolve_app_paths(&app)?;
    let base_dir = effective_sessions_dir(
        &resolved_paths.sessions_dir,
        output_dir_override.as_deref(),
    );
    tauri::async_runtime::spawn_blocking(move || {
        list_recent_sessions(&base_dir, RECENT_SESSIONS_LIMIT)
    })
    .await
    .map_err(|err| format!("Session listing worker panicked: {err}"))?
}

#[tauri::command]
async fn start_capture(
    app: tauri::AppHandle,
    request: StartCaptureRequest,
) -> Result<CaptureStats, String> {
    let resolved_paths = resolve_app_paths(&app)?;
    let default_sessions_dir = resolved_paths.sessions_dir;
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<CaptureManager>()
            .start(app.clone(), default_sessions_dir, request)
    })
    .await
    .map_err(|err| format!("Start capture worker panicked: {err}"))?
}

#[tauri::command]
fn pause_capture(
    app: tauri::AppHandle,
    capture: tauri::State<'_, CaptureManager>,
) -> Result<CaptureStats, String> {
    capture.pause(&app)
}

#[tauri::command]
fn resume_capture(
    app: tauri::AppHandle,
    capture: tauri::State<'_, CaptureManager>,
) -> Result<CaptureStats, String> {
    capture.resume(&app)
}

#[tauri::command]
async fn stop_capture(app: tauri::AppHandle) -> Result<CaptureStats, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<CaptureManager>().stop(Some(&app))
    })
    .await
    .map_err(|err| format!("Stop capture worker panicked: {err}"))?
}

#[tauri::command]
fn get_capture_status(capture: tauri::State<'_, CaptureManager>) -> CaptureStats {
    capture.status()
}

#[tauri::command]
fn open_folder_in_explorer(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Folder path is empty.".to_string());
    }
    let target = PathBuf::from(trimmed);
    if !target.exists() {
        return Err(format!("Folder does not exist: {}", target.display()));
    }
    app.opener()
        .open_path(target.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|err| format!("Failed to open folder {}: {err}", target.display()))
}

#[tauri::command]
async fn open_region_overlay(app: tauri::AppHandle) -> Result<RegionOverlayLaunch, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<RegionOverlayState>();
        launch_region_overlay(&app, &state)
    })
    .await
    .map_err(|err| format!("Region overlay launcher panicked: {err}"))?
}

#[tauri::command]
fn get_overlay_monitor(
    overlay_state: tauri::State<'_, RegionOverlayState>,
    index: usize,
) -> Result<MonitorInfo, String> {
    read_overlay_monitor(&overlay_state, index)
}

#[tauri::command]
fn confirm_region_selection(
    app: tauri::AppHandle,
    overlay_state: tauri::State<'_, RegionOverlayState>,
    region: CaptureRegion,
) -> Result<CaptureRegion, String> {
    accept_region_overlay(&app, &overlay_state, region)
}

#[tauri::command]
fn cancel_region_selection(
    app: tauri::AppHandle,
    overlay_state: tauri::State<'_, RegionOverlayState>,
) {
    close_region_overlay(&app, &overlay_state);
}

#[tauri::command]
fn get_hotkey_status(hotkeys: tauri::State<'_, HotkeyManager>) -> HotkeyStatus {
    hotkeys.status()
}

#[tauri::command]
fn get_preview_capabilities() -> PreviewCapabilities {
    preview_capabilities_for_wayland(region::is_wayland_session())
}

#[tauri::command]
async fn capture_preview_frame(
    app: tauri::AppHandle,
    request: PreviewFrameRequest,
) -> Result<tauri::ipc::Response, String> {
    if !app.state::<PreviewManager>().is_window_visible() {
        return Ok(tauri::ipc::Response::new(Vec::new()));
    }

    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let preview = app.state::<PreviewManager>();
        let Some(_guard) = preview.try_acquire_in_flight() else {
            return Ok(Vec::new());
        };
        capture_preview_jpeg(&request)
    })
    .await
    .map_err(|err| format!("Preview capture worker panicked: {err}"))??;

    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    request_graceful_quit(app);
}

#[tauri::command]
async fn inspect_export_source(
    app: tauri::AppHandle,
    source_dir: String,
) -> Result<ExportSourceInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let capture = app.state::<CaptureManager>();
        let export = app.state::<ExportManager>();
        export.inspect_source(&capture, &PathBuf::from(source_dir.trim()))
    })
    .await
    .map_err(|err| format!("Inspect export source worker panicked: {err}"))?
}

#[tauri::command]
async fn read_export_frame(
    app: tauri::AppHandle,
    request: ReadExportFrameRequest,
) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        app.state::<ExportManager>().read_frame_jpeg(&request)
    })
    .await
    .map_err(|err| format!("Export frame preview worker panicked: {err}"))??;

    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
async fn get_export_frame_timestamp(
    app: tauri::AppHandle,
    request: ReadExportFrameTimestampRequest,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<ExportManager>().read_frame_timestamp(&request)
    })
    .await
    .map_err(|err| format!("Export timestamp lookup worker panicked: {err}"))?
}

#[tauri::command]
async fn start_export(
    app: tauri::AppHandle,
    request: StartExportRequest,
) -> Result<ExportStatus, String> {
    let resolved_paths = resolve_app_paths(&app)?;
    let custom_override = if request
        .custom_ffmpeg_path
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| !s.is_empty())
    {
        request.custom_ffmpeg_path.clone()
    } else {
        load_settings_from_path(&resolved_paths.settings_file)
            .ok()
            .and_then(|s| s.custom_ffmpeg_path)
    };

    let ffmpeg_bin = resolve_ffmpeg_executable(&app, custom_override.as_deref())?;
    let default_exports_dir = resolved_paths.exports_dir;

    tauri::async_runtime::spawn_blocking(move || {
        let export = app.state::<ExportManager>();
        let capture = app.state::<CaptureManager>();
        export.start_export(app.clone(), &capture, default_exports_dir, ffmpeg_bin, request)
    })
    .await
    .map_err(|err| format!("Start export worker panicked: {err}"))?
}

#[tauri::command]
fn cancel_export(
    app: tauri::AppHandle,
    export: tauri::State<'_, ExportManager>,
) -> Result<ExportStatus, String> {
    export.cancel(Some(&app))
}

#[tauri::command]
fn get_export_status(export: tauri::State<'_, ExportManager>) -> ExportStatus {
    export.status()
}

#[tauri::command]
fn reveal_file_in_folder(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("File path is empty.".to_string());
    }
    let target = PathBuf::from(trimmed);
    if !target.exists() {
        return Err(format!("Path does not exist: {}", target.display()));
    }
    app.opener()
        .reveal_item_in_dir(&target)
        .or_else(|_| {
            let folder = if target.is_dir() {
                target.as_path()
            } else {
                target.parent().unwrap_or(target.as_path())
            };
            app.opener()
                .open_path(folder.to_string_lossy().into_owned(), None::<&str>)
        })
        .map_err(|err| format!("Failed to reveal {}: {err}", target.display()))
}

#[tauri::command]
fn open_file_default(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("File path is empty.".to_string());
    }
    let target = PathBuf::from(trimmed);
    if !target.exists() {
        return Err(format!("File does not exist: {}", target.display()));
    }
    app.opener()
        .open_path(target.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|err| format!("Failed to open file {}: {err}", target.display()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init());

    if !region::is_wayland_session() {
        builder = builder.plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    app.state::<HotkeyManager>()
                        .handle_shortcut_event(app, shortcut, event);
                })
                .build(),
        );
    }

    let app = builder
        .manage(CaptureManager::new())
        .manage(ExportManager::new())
        .manage(RegionOverlayState::default())
        .manage(HotkeyManager::new())
        .manage(TrayLifecycleState::new(true))
        .manage(PreviewManager::new())
        .setup(|app| {
            let initial_settings = resolve_app_paths(app.handle())
                .ok()
                .and_then(|paths| load_settings_from_path(&paths.settings_file).ok())
                .unwrap_or_default();

            app.state::<TrayLifecycleState>()
                .set_minimize_to_tray(initial_settings.minimize_to_tray);

            tray::setup_tray(app, &CaptureStats::default())?;

            let app_handle = app.handle().clone();
            let toggle_pause = initial_settings.hotkey_toggle_pause.clone();
            let stop_key = initial_settings.hotkey_stop.clone();
            std::thread::spawn(move || {
                app_handle.state::<HotkeyManager>().apply_hotkeys(
                    &app_handle,
                    toggle_pause.as_deref(),
                    stop_key.as_deref(),
                );
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            let preview = window.app_handle().state::<PreviewManager>();
            match event {
                WindowEvent::Focused(true) => preview.set_window_visible(true),
                WindowEvent::Resized(_) => {
                    preview.set_window_visible(!window.is_minimized().unwrap_or(false));
                }
                _ => {}
            }

            let lifecycle = window.app_handle().state::<TrayLifecycleState>();
            if !lifecycle.should_hide_to_tray() {
                return;
            }

            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    preview.set_window_visible(false);
                    let _ = window.hide();
                }
                WindowEvent::Resized(_) => {
                    if window.is_minimized().unwrap_or(false) {
                        let capture_state = window
                            .app_handle()
                            .state::<CaptureManager>()
                            .status()
                            .state;
                        if lifecycle.should_hide_on_minimize(capture_state) {
                            preview.set_window_visible(false);
                            let _ = window.hide();
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            health_check,
            get_settings,
            save_settings,
            list_monitors,
            list_windows,
            list_sessions,
            start_capture,
            pause_capture,
            resume_capture,
            stop_capture,
            get_capture_status,
            open_folder_in_explorer,
            open_region_overlay,
            get_overlay_monitor,
            confirm_region_selection,
            cancel_region_selection,
            get_hotkey_status,
            get_preview_capabilities,
            capture_preview_frame,
            inspect_export_source,
            read_export_frame,
            get_export_frame_timestamp,
            start_export,
            cancel_export,
            get_export_status,
            reveal_file_in_folder,
            open_file_default,
            quit_app
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            app_handle.state::<ExportManager>().shutdown();
            let _ = app_handle.state::<CaptureManager>().stop(None);
        }
    });
}
