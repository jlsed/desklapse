use crate::monitors::{MonitorInfo, enumerate_monitors};
use crate::settings::{CaptureRegion, MIN_REGION_SIZE};
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub const OVERLAY_LABEL_PREFIX: &str = "region-overlay-";
pub const EVENT_REGION_SELECTED: &str = "region:selected";
pub const EVENT_REGION_CANCELLED: &str = "region:cancelled";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegionOverlayLaunch {
    pub mode: String,
    pub overlay_count: usize,
    pub message: Option<String>,
}

#[derive(Default)]
struct OverlayInner {
    monitors: Vec<MonitorInfo>,
    overlay_labels: Vec<String>,
    main_was_visible: bool,
}

#[derive(Default)]
pub struct RegionOverlayState {
    inner: Mutex<OverlayInner>,
}

/// Pure Wayland detection helper for unit testing across platforms.
pub fn is_wayland_environment(
    wayland_display: Option<&str>,
    xdg_session_type: Option<&str>,
    is_linux: bool,
) -> bool {
    if !is_linux {
        return false;
    }
    if wayland_display
        .map(str::trim)
        .is_some_and(|v| !v.is_empty())
    {
        return true;
    }
    xdg_session_type
        .map(str::trim)
        .is_some_and(|v| v.eq_ignore_ascii_case("wayland"))
}

/// Returns `true` when running on a Linux Wayland session where desktop overlays are restricted.
pub fn is_wayland_session() -> bool {
    let wayland_display = std::env::var("WAYLAND_DISPLAY").ok();
    let xdg_session_type = std::env::var("XDG_SESSION_TYPE").ok();
    is_wayland_environment(
        wayland_display.as_deref(),
        xdg_session_type.as_deref(),
        cfg!(target_os = "linux"),
    )
}

/// Clamps a monitor-relative region strictly inside `[0..monitor_width, 0..monitor_height]`
/// with minimum dimensions `MIN_REGION_SIZE`.
pub fn clamp_region_to_monitor(
    region: &CaptureRegion,
    monitor_width: u32,
    monitor_height: u32,
) -> Result<(u32, u32, u32, u32), String> {
    if monitor_width < MIN_REGION_SIZE || monitor_height < MIN_REGION_SIZE {
        return Err(format!(
            "Monitor dimensions ({monitor_width}x{monitor_height}) are smaller than minimum region size ({MIN_REGION_SIZE}px)."
        ));
    }

    let max_x = monitor_width - MIN_REGION_SIZE;
    let max_y = monitor_height - MIN_REGION_SIZE;
    let x = region.x.min(max_x);
    let y = region.y.min(max_y);
    let width = region.width.clamp(MIN_REGION_SIZE, monitor_width - x);
    let height = region.height.clamp(MIN_REGION_SIZE, monitor_height - y);
    Ok((x, y, width, height))
}

/// Spawns per-monitor transparent snipping overlays, or returns `"inAppFallback"` on Wayland.
pub fn open_region_overlay(
    app: &AppHandle,
    state: &RegionOverlayState,
) -> Result<RegionOverlayLaunch, String> {
    if is_wayland_session() {
        return Ok(RegionOverlayLaunch {
            mode: "inAppFallback".to_string(),
            overlay_count: 0,
            message: Some(
                "Linux Wayland restricts fullscreen desktop overlays — using in-app preview crop."
                    .to_string(),
            ),
        });
    }

    // Ensure any stale overlay windows from an earlier attempt are destroyed first.
    close_all_overlays_and_restore_main(app, state);

    let monitors = enumerate_monitors(false)?;
    if monitors.is_empty() {
        return Err("No active monitors detected for region selection.".to_string());
    }

    let main_was_visible = if let Some(main_win) = app.get_webview_window("main") {
        let vis = main_win.is_visible().unwrap_or(true);
        if vis {
            let _ = main_win.hide();
        }
        vis
    } else {
        false
    };

    let mut labels = Vec::with_capacity(monitors.len());
    {
        let mut guard = state.inner.lock().expect("overlay state lock poisoned");
        guard.monitors = monitors.clone();
        guard.main_was_visible = main_was_visible;
        guard.overlay_labels.clear();
    }

    let mut primary_label: Option<String> = None;

    for (idx, monitor) in monitors.iter().enumerate() {
        let label = format!("{OVERLAY_LABEL_PREFIX}{idx}");
        let url = WebviewUrl::App(format!("index.html?overlay=region&idx={idx}").into());

        let builder = WebviewWindowBuilder::new(app, &label, url)
            .title("DeskLapse Region Selector")
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .visible(false);

        let window = match builder.build() {
            Ok(win) => win,
            Err(err) => {
                {
                    let mut guard = state.inner.lock().expect("overlay state lock poisoned");
                    guard.overlay_labels = labels;
                }
                close_all_overlays_and_restore_main(app, state);
                return Err(format!("Failed to create region overlay window: {err}"));
            }
        };

        #[cfg(target_os = "macos")]
        {
            let _ = window.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(
                f64::from(monitor.x),
                f64::from(monitor.y),
            )));
            let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
                f64::from(monitor.width),
                f64::from(monitor.height),
            )));
        }

        #[cfg(not(target_os = "macos"))]
        {
            let _ = window.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
                monitor.x, monitor.y,
            )));
            let _ = window.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(
                monitor.width,
                monitor.height,
            )));
        }

        let app_clone = app.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { .. } = event {
                let overlay_state = app_clone.state::<RegionOverlayState>();
                cancel_region_selection(&app_clone, &overlay_state);
            }
        });

        let _ = window.show();
        if monitor.is_primary || primary_label.is_none() {
            primary_label = Some(label.clone());
        }
        labels.push(label);
    }

    {
        let mut guard = state.inner.lock().expect("overlay state lock poisoned");
        guard.overlay_labels = labels.clone();
    }

    if let Some(focus_label) = primary_label
        && let Some(win) = app.get_webview_window(&focus_label)
    {
        let _ = win.set_focus();
    }

    Ok(RegionOverlayLaunch {
        mode: "desktopOverlay".to_string(),
        overlay_count: labels.len(),
        message: None,
    })
}

pub fn get_overlay_monitor(state: &RegionOverlayState, idx: usize) -> Result<MonitorInfo, String> {
    let guard = state.inner.lock().expect("overlay state lock poisoned");
    guard
        .monitors
        .get(idx)
        .cloned()
        .ok_or_else(|| format!("Overlay monitor index {idx} is not available."))
}

pub fn close_all_overlays_and_restore_main(app: &AppHandle, state: &RegionOverlayState) {
    let (labels, should_restore_main) = {
        let mut guard = state.inner.lock().expect("overlay state lock poisoned");
        let labels = std::mem::take(&mut guard.overlay_labels);
        guard.monitors.clear();
        let restore = guard.main_was_visible;
        guard.main_was_visible = false;
        (labels, restore)
    };

    for label in labels {
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.destroy();
        }
    }

    if should_restore_main && let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
}

pub fn confirm_region_selection(
    app: &AppHandle,
    state: &RegionOverlayState,
    mut region: CaptureRegion,
) -> Result<CaptureRegion, String> {
    let monitor = {
        let guard = state.inner.lock().expect("overlay state lock poisoned");
        guard
            .monitors
            .iter()
            .find(|m| m.device_name == region.monitor_device_name)
            .cloned()
    };

    if let Some(mon) = monitor {
        let (x, y, w, h) = clamp_region_to_monitor(&region, mon.width, mon.height)?;
        region.x = x;
        region.y = y;
        region.width = w;
        region.height = h;
        if region.monitor_friendly_name.trim().is_empty() {
            region.monitor_friendly_name = mon.friendly_name;
        }
    } else {
        region.width = region.width.max(MIN_REGION_SIZE);
        region.height = region.height.max(MIN_REGION_SIZE);
    }

    close_all_overlays_and_restore_main(app, state);
    let _ = app.emit(EVENT_REGION_SELECTED, &region);
    Ok(region)
}

pub fn cancel_region_selection(app: &AppHandle, state: &RegionOverlayState) {
    close_all_overlays_and_restore_main(app, state);
    let _ = app.emit(EVENT_REGION_CANCELLED, ());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_wayland_only_on_linux_with_wayland_env() {
        assert!(is_wayland_environment(Some("wayland-0"), None, true));
        assert!(is_wayland_environment(None, Some("wayland"), true));
        assert!(is_wayland_environment(None, Some("Wayland"), true));
        assert!(!is_wayland_environment(None, Some("x11"), true));
        assert!(!is_wayland_environment(Some(""), Some(""), true));
        assert!(!is_wayland_environment(Some("wayland-0"), Some("wayland"), false));
    }

    #[test]
    fn clamp_region_to_monitor_enforces_bounds_and_minimum_size() {
        let inside = CaptureRegion {
            monitor_device_name: "DISPLAY1".to_string(),
            monitor_friendly_name: "Primary".to_string(),
            x: 100,
            y: 200,
            width: 800,
            height: 600,
        };
        assert_eq!(
            clamp_region_to_monitor(&inside, 1920, 1080).unwrap(),
            (100, 200, 800, 600)
        );

        let overflowing = CaptureRegion {
            x: 1915,
            y: 1075,
            width: 500,
            height: 500,
            ..inside.clone()
        };
        assert_eq!(
            clamp_region_to_monitor(&overflowing, 1920, 1080).unwrap(),
            (1904, 1064, 16, 16)
        );

        let tiny = CaptureRegion {
            x: 50,
            y: 60,
            width: 3,
            height: 4,
            ..inside.clone()
        };
        assert_eq!(
            clamp_region_to_monitor(&tiny, 1920, 1080).unwrap(),
            (50, 60, 16, 16)
        );

        assert!(clamp_region_to_monitor(&inside, 10, 1080).is_err());
    }
}
