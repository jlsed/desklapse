use crate::capture::CaptureManager;
use crate::region::is_wayland_session;
use serde::{Deserialize, Serialize};
use std::str::FromStr;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{
    GlobalShortcut, GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState,
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatus {
    pub supported: bool,
    pub pause_resume_shortcut: Option<String>,
    pub stop_shortcut: Option<String>,
    pub pause_resume_active: bool,
    pub stop_active: bool,
    pub warning: Option<String>,
}

impl Default for HotkeyStatus {
    fn default() -> Self {
        Self {
            supported: !is_wayland_session(),
            pause_resume_shortcut: None,
            stop_shortcut: None,
            pause_resume_active: false,
            stop_active: false,
            warning: None,
        }
    }
}

pub fn parse_shortcut_str(raw: &str) -> Result<Shortcut, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Shortcut string cannot be empty.".to_string());
    }
    Shortcut::from_str(trimmed).map_err(|err| format!("Invalid shortcut '{trimmed}': {err}"))
}

#[allow(dead_code)]
pub fn validate_hotkey_pair(
    toggle_pause: Option<&str>,
    stop: Option<&str>,
) -> Result<(Option<Shortcut>, Option<Shortcut>), String> {
    let pause_sc = match toggle_pause.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => Some(parse_shortcut_str(s)?),
        None => None,
    };
    let stop_sc = match stop.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => Some(parse_shortcut_str(s)?),
        None => None,
    };

    if let (Some(p), Some(s)) = (pause_sc, stop_sc)
        && p.id() == s.id()
    {
        return Err("Pause/Resume and Stop shortcuts must be different.".to_string());
    }

    Ok((pause_sc, stop_sc))
}

#[derive(Default)]
struct HotkeyInner {
    pause_id: Option<u32>,
    stop_id: Option<u32>,
    status: HotkeyStatus,
}

#[derive(Default)]
pub struct HotkeyManager {
    inner: Mutex<HotkeyInner>,
}

impl HotkeyManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn status(&self) -> HotkeyStatus {
        self.inner
            .lock()
            .expect("hotkey manager lock poisoned")
            .status
            .clone()
    }

    pub fn handle_shortcut_event(
        &self,
        app: &AppHandle,
        shortcut: &Shortcut,
        event: ShortcutEvent,
    ) {
        if event.state != ShortcutState::Pressed {
            return;
        }

        let (pause_id, stop_id) = {
            let guard = self.inner.lock().expect("hotkey manager lock poisoned");
            (guard.pause_id, guard.stop_id)
        };

        let id = shortcut.id();
        if pause_id == Some(id) {
            let _ = app.state::<CaptureManager>().toggle_pause_resume(app);
        } else if stop_id == Some(id) {
            let app_handle = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let _ = app_handle.state::<CaptureManager>().stop(Some(&app_handle));
            });
        }
    }

    /// Registers global hotkeys off the main thread, gracefully returning a non-fatal status on
    /// Linux Wayland or OS registration conflicts.
    pub fn apply_hotkeys(
        &self,
        app: &AppHandle,
        toggle_pause: Option<&str>,
        stop: Option<&str>,
    ) -> HotkeyStatus {
        let pause_str = toggle_pause
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let stop_str = stop
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        if is_wayland_session() || app.try_state::<GlobalShortcut<tauri::Wry>>().is_none() {
            let status = HotkeyStatus {
                supported: false,
                pause_resume_shortcut: pause_str,
                stop_shortcut: stop_str,
                pause_resume_active: false,
                stop_active: false,
                warning: Some(
                    "Global shortcuts are unavailable on Linux Wayland; use the System Tray or in-app controls."
                        .to_string(),
                ),
            };
            let mut guard = self.inner.lock().expect("hotkey manager lock poisoned");
            guard.pause_id = None;
            guard.stop_id = None;
            guard.status = status.clone();
            return status;
        }

        let gs = app.global_shortcut();
        let _ = gs.unregister_all();

        let mut warnings = Vec::new();
        let mut pause_id = None;
        let mut stop_id = None;
        let mut pause_active = false;
        let mut stop_active = false;

        if let Some(ref p_raw) = pause_str {
            match parse_shortcut_str(p_raw) {
                Ok(sc) => match gs.register(sc) {
                    Ok(()) => {
                        pause_id = Some(sc.id());
                        pause_active = true;
                    }
                    Err(err) => warnings.push(format!(
                        "Could not register Pause/Resume shortcut '{p_raw}': {err}"
                    )),
                },
                Err(err) => warnings.push(err),
            }
        }

        if let Some(ref s_raw) = stop_str {
            match parse_shortcut_str(s_raw) {
                Ok(sc) => {
                    if pause_id == Some(sc.id()) {
                        warnings.push("Stop shortcut cannot match Pause/Resume shortcut.".to_string());
                    } else {
                        match gs.register(sc) {
                            Ok(()) => {
                                stop_id = Some(sc.id());
                                stop_active = true;
                            }
                            Err(err) => warnings.push(format!(
                                "Could not register Stop shortcut '{s_raw}': {err}"
                            )),
                        }
                    }
                }
                Err(err) => warnings.push(err),
            }
        }

        let status = HotkeyStatus {
            supported: true,
            pause_resume_shortcut: pause_str,
            stop_shortcut: stop_str,
            pause_resume_active: pause_active,
            stop_active,
            warning: if warnings.is_empty() {
                None
            } else {
                Some(warnings.join(" "))
            },
        };

        let mut guard = self.inner.lock().expect("hotkey manager lock poisoned");
        guard.pause_id = pause_id;
        guard.stop_id = stop_id;
        guard.status = status.clone();
        status
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::{DEFAULT_HOTKEY_STOP, DEFAULT_HOTKEY_TOGGLE_PAUSE};

    #[test]
    fn parses_default_shortcuts_and_rejects_invalid_strings() {
        let p = parse_shortcut_str(DEFAULT_HOTKEY_TOGGLE_PAUSE).expect("default pause");
        let s = parse_shortcut_str(DEFAULT_HOTKEY_STOP).expect("default stop");
        assert_ne!(p.id(), s.id());

        assert!(parse_shortcut_str("").is_err());
        assert!(parse_shortcut_str("NotAValidKeyCombo+BogusKey").is_err());
    }

    #[test]
    fn validate_hotkey_pair_rejects_duplicates_and_allows_none() {
        assert!(validate_hotkey_pair(None, None).is_ok());
        assert!(
            validate_hotkey_pair(
                Some(DEFAULT_HOTKEY_TOGGLE_PAUSE),
                Some(DEFAULT_HOTKEY_STOP)
            )
            .is_ok()
        );
        assert!(
            validate_hotkey_pair(
                Some(DEFAULT_HOTKEY_TOGGLE_PAUSE),
                Some(DEFAULT_HOTKEY_TOGGLE_PAUSE)
            )
            .is_err()
        );
    }
}
