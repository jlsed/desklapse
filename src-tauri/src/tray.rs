use crate::capture::{CaptureManager, CaptureState, CaptureStats};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

pub const TRAY_ID: &str = "desklapse-tray";
pub const MENU_STATUS: &str = "tray-status";
pub const MENU_SHOW: &str = "tray-show";
pub const MENU_TOGGLE_PAUSE: &str = "tray-toggle-pause";
pub const MENU_STOP: &str = "tray-stop";
pub const MENU_QUIT: &str = "tray-quit";

pub struct TrayLifecycleState {
    pub allow_exit: AtomicBool,
    pub minimize_to_tray: AtomicBool,
    last_menu_state: Mutex<Option<CaptureState>>,
}

impl TrayLifecycleState {
    pub fn new(minimize_to_tray: bool) -> Self {
        Self {
            allow_exit: AtomicBool::new(false),
            minimize_to_tray: AtomicBool::new(minimize_to_tray),
            last_menu_state: Mutex::new(None),
        }
    }

    pub fn set_minimize_to_tray(&self, enabled: bool) {
        self.minimize_to_tray.store(enabled, Ordering::SeqCst);
    }

    pub fn should_hide_to_tray(&self) -> bool {
        !self.allow_exit.load(Ordering::SeqCst) && self.minimize_to_tray.load(Ordering::SeqCst)
    }

    pub fn should_hide_on_minimize(&self, capture_state: CaptureState) -> bool {
        self.should_hide_to_tray() && capture_state != CaptureState::Idle
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrayMenuSpec {
    pub tooltip: String,
    pub status_label: String,
    pub toggle_label: String,
    pub toggle_enabled: bool,
    pub stop_label: String,
    pub stop_enabled: bool,
}

/// Pure presentation spec for the tray tooltip and menu items given the current capture stats.
pub fn tray_spec_for_stats(stats: &CaptureStats) -> TrayMenuSpec {
    match stats.state {
        CaptureState::Idle => TrayMenuSpec {
            tooltip: "DeskLapse — Idle".to_string(),
            status_label: "Status: Idle".to_string(),
            toggle_label: "Pause Capture".to_string(),
            toggle_enabled: false,
            stop_label: "Stop Capture".to_string(),
            stop_enabled: false,
        },
        CaptureState::Scheduled => {
            let start = stats.next_scheduled_start_at.as_deref().unwrap_or("--:--");
            TrayMenuSpec {
                tooltip: format!("DeskLapse — Scheduled ({start})"),
                status_label: format!("Status: Scheduled ({start})"),
                toggle_label: "Pause Capture".to_string(),
                toggle_enabled: false,
                stop_label: "Disarm Schedule".to_string(),
                stop_enabled: true,
            }
        }
        CaptureState::Countdown => {
            let rem = stats.countdown_remaining_sec.unwrap_or(0);
            TrayMenuSpec {
                tooltip: format!("DeskLapse — Starting in {rem}s"),
                status_label: format!("Status: Starting in {rem}s"),
                toggle_label: "Pause Capture".to_string(),
                toggle_enabled: false,
                stop_label: "Cancel Countdown".to_string(),
                stop_enabled: true,
            }
        }
        CaptureState::Capturing => TrayMenuSpec {
            tooltip: format!("DeskLapse — Recording ({} frames)", stats.frames_captured),
            status_label: format!("Recording ({} frames)", stats.frames_captured),
            toggle_label: "Pause Capture".to_string(),
            toggle_enabled: true,
            stop_label: "Stop Capture".to_string(),
            stop_enabled: true,
        },
        CaptureState::Paused => TrayMenuSpec {
            tooltip: format!("DeskLapse — Paused ({} frames)", stats.frames_captured),
            status_label: format!("Paused ({} frames)", stats.frames_captured),
            toggle_label: "Resume Capture".to_string(),
            toggle_enabled: true,
            stop_label: "Stop Capture".to_string(),
            stop_enabled: true,
        },
        CaptureState::WaitingForDisplay => TrayMenuSpec {
            tooltip: format!(
                "DeskLapse — Waiting for display ({} frames)",
                stats.frames_captured
            ),
            status_label: format!("Waiting for display ({} frames)", stats.frames_captured),
            toggle_label: "Pause Capture".to_string(),
            toggle_enabled: true,
            stop_label: "Stop Capture".to_string(),
            stop_enabled: true,
        },
        CaptureState::WaitingForWindow => TrayMenuSpec {
            tooltip: format!(
                "DeskLapse — Waiting for app ({} frames)",
                stats.frames_captured
            ),
            status_label: format!("Waiting for app ({} frames)", stats.frames_captured),
            toggle_label: "Pause Capture".to_string(),
            toggle_enabled: true,
            stop_label: "Stop Capture".to_string(),
            stop_enabled: true,
        },
        CaptureState::Hibernating => TrayMenuSpec {
            tooltip: format!("DeskLapse — Hibernating ({} frames)", stats.frames_captured),
            status_label: format!("Hibernating ({} frames)", stats.frames_captured),
            toggle_label: "Pause Capture".to_string(),
            toggle_enabled: true,
            stop_label: "Stop Capture".to_string(),
            stop_enabled: true,
        },
    }
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(preview) = app.try_state::<crate::preview::PreviewManager>() {
        preview.set_window_visible(true);
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn build_tray_menu(app: &AppHandle, spec: &TrayMenuSpec) -> tauri::Result<Menu<tauri::Wry>> {
    let status_item = MenuItem::with_id(app, MENU_STATUS, &spec.status_label, false, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let show_item = MenuItem::with_id(app, MENU_SHOW, "Show DeskLapse", true, None::<&str>)?;
    let toggle_item = MenuItem::with_id(
        app,
        MENU_TOGGLE_PAUSE,
        &spec.toggle_label,
        spec.toggle_enabled,
        None::<&str>,
    )?;
    let stop_item = MenuItem::with_id(
        app,
        MENU_STOP,
        &spec.stop_label,
        spec.stop_enabled,
        None::<&str>,
    )?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "Quit DeskLapse", true, None::<&str>)?;

    Menu::with_items(
        app,
        &[
            &status_item,
            &sep1,
            &show_item,
            &toggle_item,
            &stop_item,
            &sep2,
            &quit_item,
        ],
    )
}

pub fn setup_tray(app: &tauri::App, initial_stats: &CaptureStats) -> Result<(), String> {
    let spec = tray_spec_for_stats(initial_stats);
    let menu = build_tray_menu(app.handle(), &spec)
        .map_err(|err| format!("Failed to build tray menu: {err}"))?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip(&spec.tooltip)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_SHOW => show_main_window(app),
            MENU_TOGGLE_PAUSE => {
                let _ = app.state::<CaptureManager>().toggle_pause_resume(app);
            }
            MENU_STOP => {
                let app_handle = app.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let _ = app_handle.state::<CaptureManager>().stop(Some(&app_handle));
                });
            }
            MENU_QUIT => {
                request_graceful_quit(app.clone());
            }
            _ => {}
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder
        .build(app)
        .map_err(|err| format!("Failed to create system tray icon: {err}"))?;

    if let Some(state) = app.try_state::<TrayLifecycleState>() {
        let mut last = state.last_menu_state.lock().expect("tray menu lock poisoned");
        *last = Some(initial_stats.state);
    }

    Ok(())
}

/// Syncs tray tooltip on every status update and rebuilds the tray menu only when `state` changes.
pub fn sync_tray_for_stats(app: &AppHandle, stats: &CaptureStats) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };

    let spec = tray_spec_for_stats(stats);
    let _ = tray.set_tooltip(Some(&spec.tooltip));

    let state_changed = if let Some(lifecycle) = app.try_state::<TrayLifecycleState>() {
        let mut last = lifecycle
            .last_menu_state
            .lock()
            .expect("tray menu lock poisoned");
        if *last != Some(stats.state) {
            *last = Some(stats.state);
            true
        } else {
            false
        }
    } else {
        false
    };

    if state_changed && let Ok(menu) = build_tray_menu(app, &spec) {
        let _ = tray.set_menu(Some(menu));
    }
}

/// Stops any active capture on a background thread (flushing frames/metadata) and exits cleanly.
pub fn request_graceful_quit(app: AppHandle) {
    if let Some(lifecycle) = app.try_state::<TrayLifecycleState>() {
        lifecycle.allow_exit.store(true, Ordering::SeqCst);
    }
    std::thread::spawn(move || {
        if let Some(export) = app.try_state::<crate::export::ExportManager>() {
            export.shutdown();
        }
        let _ = app.state::<CaptureManager>().stop(None);
        app.exit(0);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_spec_reflects_capture_states() {
        let idle = CaptureStats::default();
        let spec_idle = tray_spec_for_stats(&idle);
        assert_eq!(spec_idle.tooltip, "DeskLapse — Idle");
        assert!(!spec_idle.toggle_enabled);
        assert!(!spec_idle.stop_enabled);

        let recording = CaptureStats {
            state: CaptureState::Capturing,
            frames_captured: 12,
            ..CaptureStats::default()
        };
        let spec_rec = tray_spec_for_stats(&recording);
        assert_eq!(spec_rec.tooltip, "DeskLapse — Recording (12 frames)");
        assert_eq!(spec_rec.toggle_label, "Pause Capture");
        assert!(spec_rec.toggle_enabled);
        assert!(spec_rec.stop_enabled);

        let paused = CaptureStats {
            state: CaptureState::Paused,
            frames_captured: 12,
            ..CaptureStats::default()
        };
        let spec_paused = tray_spec_for_stats(&paused);
        assert_eq!(spec_paused.toggle_label, "Resume Capture");
        assert!(spec_paused.toggle_enabled);

        let scheduled = CaptureStats {
            state: CaptureState::Scheduled,
            next_scheduled_start_at: Some("09:00".to_string()),
            ..CaptureStats::default()
        };
        let spec_sched = tray_spec_for_stats(&scheduled);
        assert_eq!(spec_sched.stop_label, "Disarm Schedule");
        assert!(!spec_sched.toggle_enabled);
        assert!(spec_sched.stop_enabled);

        let countdown = CaptureStats {
            state: CaptureState::Countdown,
            countdown_remaining_sec: Some(4),
            ..CaptureStats::default()
        };
        let spec_cd = tray_spec_for_stats(&countdown);
        assert_eq!(spec_cd.stop_label, "Cancel Countdown");
        assert!(spec_cd.stop_enabled);

        let wait_win = CaptureStats {
            state: CaptureState::WaitingForWindow,
            frames_captured: 9,
            ..CaptureStats::default()
        };
        let spec_wait_win = tray_spec_for_stats(&wait_win);
        assert_eq!(spec_wait_win.tooltip, "DeskLapse — Waiting for app (9 frames)");
        assert_eq!(spec_wait_win.status_label, "Waiting for app (9 frames)");
        assert_eq!(spec_wait_win.toggle_label, "Pause Capture");
        assert!(spec_wait_win.toggle_enabled);
        assert_eq!(spec_wait_win.stop_label, "Stop Capture");
        assert!(spec_wait_win.stop_enabled);

        let hibernating = CaptureStats {
            state: CaptureState::Hibernating,
            frames_captured: 15,
            ..CaptureStats::default()
        };
        let spec_hib = tray_spec_for_stats(&hibernating);
        assert_eq!(spec_hib.tooltip, "DeskLapse — Hibernating (15 frames)");
        assert_eq!(spec_hib.status_label, "Hibernating (15 frames)");
        assert_eq!(spec_hib.toggle_label, "Pause Capture");
        assert!(spec_hib.toggle_enabled);
        assert_eq!(spec_hib.stop_label, "Stop Capture");
        assert!(spec_hib.stop_enabled);
    }

    #[test]
    fn tray_lifecycle_hides_on_minimize_only_during_active_capture() {
        let lifecycle = TrayLifecycleState::new(true);
        assert!(lifecycle.should_hide_to_tray());
        assert!(!lifecycle.should_hide_on_minimize(CaptureState::Idle));

        for active_state in [
            CaptureState::Capturing,
            CaptureState::Paused,
            CaptureState::Countdown,
            CaptureState::Scheduled,
            CaptureState::WaitingForDisplay,
            CaptureState::WaitingForWindow,
            CaptureState::Hibernating,
        ] {
            assert!(
                lifecycle.should_hide_on_minimize(active_state),
                "expected minimize-to-tray when state is {active_state:?}"
            );
        }

        lifecycle.set_minimize_to_tray(false);
        assert!(!lifecycle.should_hide_to_tray());
        assert!(!lifecycle.should_hide_on_minimize(CaptureState::Capturing));

        lifecycle.set_minimize_to_tray(true);
        lifecycle.allow_exit.store(true, Ordering::SeqCst);
        assert!(!lifecycle.should_hide_to_tray());
        assert!(!lifecycle.should_hide_on_minimize(CaptureState::Capturing));
    }
}
