use crate::capture::PositionedFrame;
use crate::settings::{PersistentAppSource, SelectedWindowTarget};
use image::RgbaImage;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const MIN_SELECTABLE_WINDOW_SIZE: u32 = 32;
#[allow(dead_code)]
pub const CURSOR_ACTION_THRESHOLD_PX: i32 = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowSelectionMode {
    AllVisible,
    ActiveOnlyStrict,
    ActiveOrFrontmost,
}

#[derive(Debug, Default)]
pub struct WindowActivityTracker {
    #[allow(dead_code)]
    last_cursor_pos: Option<(i32, i32)>,
}

impl WindowActivityTracker {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reset(&mut self) {
        self.last_cursor_pos = None;
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ActiveWindowCandidate {
    pub id: u32,
    pub pid: u32,
    pub is_minimized: bool,
    pub is_focused: bool,
    pub width: u32,
    pub height: u32,
    pub matched_target_index: Option<usize>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ActiveWindowProbe {
    pub foreground_window_ids: Vec<u32>,
    pub foreground_pid: Option<u32>,
    pub pointer_action_window_ids: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    pub id: u32,
    pub pid: u32,
    pub app_name: String,
    pub title: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub is_minimized: bool,
    pub is_focused: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowListResponse {
    pub supported: bool,
    pub notice: Option<String>,
    pub windows: Vec<WindowInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackedWindowSlot {
    pub target_key: String,
    pub target: SelectedWindowTarget,
    pub persistent: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct PersistentBindingCandidate<'a> {
    pub id: u32,
    pub app_name: &'a str,
    pub is_minimized: bool,
    pub is_focused: bool,
}

/// Picks which live window a pinned app slot binds to on a given tick.
/// Among non-reserved windows of `app_name`:
/// 1. First id in `preferred_ids` (pointer-action chain, then foreground chain) that is not minimized.
/// 2. A focused, non-minimized window.
/// 3. `current_id` if still present and not minimized.
/// 4. First non-minimized window in live Z-order.
/// 5. `current_id` if still present (minimized).
/// 6. First minimized window.
pub fn resolve_persistent_app_binding(
    candidates: &[PersistentBindingCandidate<'_>],
    app_name: &str,
    current_id: u32,
    preferred_ids: &[u32],
    reserved_ids: &HashSet<u32>,
) -> Option<u32> {
    let target_app = app_name.trim();
    if target_app.is_empty() {
        return None;
    }

    let eligible: Vec<&PersistentBindingCandidate<'_>> = candidates
        .iter()
        .filter(|c| {
            c.id != 0
                && !reserved_ids.contains(&c.id)
                && c.app_name.trim().eq_ignore_ascii_case(target_app)
        })
        .collect();

    if eligible.is_empty() {
        return None;
    }

    for &pref_id in preferred_ids {
        if pref_id != 0
            && let Some(cand) = eligible
                .iter()
                .find(|c| c.id == pref_id && !c.is_minimized)
        {
            return Some(cand.id);
        }
    }

    if let Some(cand) = eligible.iter().find(|c| c.is_focused && !c.is_minimized) {
        return Some(cand.id);
    }

    if current_id != 0
        && let Some(cand) = eligible
            .iter()
            .find(|c| c.id == current_id && !c.is_minimized)
    {
        return Some(cand.id);
    }

    if let Some(cand) = eligible.iter().find(|c| !c.is_minimized) {
        return Some(cand.id);
    }

    if current_id != 0
        && let Some(cand) = eligible.iter().find(|c| c.id == current_id)
    {
        return Some(cand.id);
    }

    eligible.first().map(|c| c.id)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WindowCapturePlan {
    pub targets: Vec<SelectedWindowTarget>,
    pub excluded_peer_ids: HashSet<u32>,
    pub any_open: bool,
}

/// Resolves blocklisted targets to live window IDs (handle match first, then exact `app_name` + `title`).
pub fn resolve_blocked_window_ids(
    blocked: &[SelectedWindowTarget],
    live: &[WindowInfo],
) -> HashSet<u32> {
    let mut ids = HashSet::new();
    for target in blocked {
        if target.window_id != 0
            && let Some(win) = live.iter().find(|w| w.id == target.window_id)
        {
            ids.insert(win.id);
            continue;
        }
        let target_app = target.app_name.trim();
        let target_title = target.title.trim();
        if target_app.is_empty() || target_title.is_empty() {
            continue;
        }
        for win in live {
            if win.app_name.trim().eq_ignore_ascii_case(target_app)
                && win.title.trim().eq_ignore_ascii_case(target_title)
            {
                ids.insert(win.id);
            }
        }
    }
    ids
}

/// Plans initial window capture targets and privacy exclusions from one-off selections, pinned apps,
/// and blocklisted windows.
pub fn plan_window_capture(
    requested: &[SelectedWindowTarget],
    pinned: &[PersistentAppSource],
    blocked: &[SelectedWindowTarget],
    live: &[WindowInfo],
) -> Result<WindowCapturePlan, String> {
    let blocked_ids = resolve_blocked_window_ids(blocked, live);

    let pinned_set: HashSet<String> = pinned
        .iter()
        .map(|p| p.app_name.trim().to_ascii_lowercase())
        .filter(|name| !name.is_empty())
        .collect();

    let one_off_requested: Vec<SelectedWindowTarget> = requested
        .iter()
        .filter(|w| {
            !(pinned_set.contains(&w.app_name.trim().to_ascii_lowercase())
                || (w.window_id != 0 && blocked_ids.contains(&w.window_id)))
        })
        .cloned()
        .collect();

    if one_off_requested.is_empty() && pinned.is_empty() {
        return Err(
            "Please select at least one open application window or pin an app before starting capture."
                .to_string(),
        );
    }

    let matches = match_window_targets(
        live,
        &one_off_requested,
        &blocked_ids,
        |w| w.id,
        |w| &w.app_name,
        |w| &w.title,
        |w| w.is_minimized,
    );

    let mut selected_or_bound_ids = HashSet::new();
    let mut binding_reserved = blocked_ids.clone();
    let mut targets = Vec::with_capacity(one_off_requested.len() + pinned.len());
    let mut any_open = false;

    for (idx, req_win) in one_off_requested.iter().enumerate() {
        if let Some(WindowMatchResult::Matched { live_index, .. }) = matches.get(idx) {
            let live_win = &live[*live_index];
            selected_or_bound_ids.insert(live_win.id);
            binding_reserved.insert(live_win.id);
            any_open = true;
            targets.push(SelectedWindowTarget {
                window_id: live_win.id,
                app_name: live_win.app_name.clone(),
                title: live_win.title.clone(),
            });
        } else {
            targets.push(req_win.clone());
        }
    }

    if pinned.is_empty() && !any_open {
        return Err(
            "None of the selected application windows are currently open. Refresh the Apps list and select an active window."
                .to_string(),
        );
    }

    let binding_candidates: Vec<PersistentBindingCandidate<'_>> = live
        .iter()
        .map(|w| PersistentBindingCandidate {
            id: w.id,
            app_name: &w.app_name,
            is_minimized: w.is_minimized || w.width == 0 || w.height == 0,
            is_focused: w.is_focused,
        })
        .collect();

    for pin in pinned {
        let trimmed = pin.app_name.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(bound_id) = resolve_persistent_app_binding(
            &binding_candidates,
            trimmed,
            0,
            &[],
            &binding_reserved,
        ) && let Some(live_win) = live.iter().find(|w| w.id == bound_id)
        {
            selected_or_bound_ids.insert(live_win.id);
            binding_reserved.insert(live_win.id);
            any_open = true;
            targets.push(SelectedWindowTarget {
                window_id: live_win.id,
                app_name: live_win.app_name.clone(),
                title: live_win.title.clone(),
            });
        } else {
            targets.push(SelectedWindowTarget {
                window_id: 0,
                app_name: trimmed.to_string(),
                title: String::new(),
            });
        }
    }

    let excluded_peer_ids: HashSet<u32> = live
        .iter()
        .filter(|w| {
            blocked_ids.contains(&w.id)
                || (!selected_or_bound_ids.contains(&w.id)
                    && !pinned_set.contains(&w.app_name.trim().to_ascii_lowercase()))
        })
        .map(|w| w.id)
        .collect();

    Ok(WindowCapturePlan {
        targets,
        excluded_peer_ids,
        any_open,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowMatchResult {
    Matched {
        target_index: usize,
        live_index: usize,
        rebound_id: Option<u32>,
    },
    Missing {
        target_index: usize,
    },
}

#[derive(Debug)]
pub enum WindowCaptureTick {
    Captured {
        frames: Vec<PositionedFrame>,
        active_label: Option<String>,
        active_key: Option<String>,
    },
    Waiting {
        reason: String,
    },
}

/// Filters out DeskLapse's own process, shell desktop helpers, untitled hosts, and tiny popups.
pub fn is_selectable_window(
    pid: u32,
    own_pid: u32,
    _app_name: &str,
    title: &str,
    width: u32,
    height: u32,
    is_minimized: bool,
) -> bool {
    if pid == own_pid {
        return false;
    }

    let trimmed_title = title.trim();
    if trimmed_title.is_empty() || trimmed_title.eq_ignore_ascii_case("Program Manager") {
        return false;
    }

    if !is_minimized
        && (width < MIN_SELECTABLE_WINDOW_SIZE || height < MIN_SELECTABLE_WINDOW_SIZE)
    {
        return false;
    }

    true
}

/// Formats a readable label for an application window without duplicating identical app/title text.
pub fn window_display_label(app_name: &str, title: &str) -> String {
    let app = app_name.trim();
    let ttl = title.trim();
    match (app.is_empty(), ttl.is_empty()) {
        (false, false) if !app.eq_ignore_ascii_case(ttl) => format!("{app} — {ttl}"),
        (false, _) => app.to_string(),
        (true, false) => ttl.to_string(),
        (true, true) => "Window".to_string(),
    }
}

/// Promotes all-zero alpha channels (produced by some Win32 `PrintWindow` calls) to opaque 255.
pub fn normalize_window_alpha(img: &mut RgbaImage) {
    let raw = img.as_mut();
    if raw.chunks_exact(4).any(|px| px[3] != 0) {
        return;
    }
    for px in raw.chunks_exact_mut(4) {
        px[3] = 255;
    }
}

/// Matches saved window targets against live windows using handle-first tracking and
/// privacy-safe reopen fallback that never steals an unselected sibling window.
pub fn match_window_targets<T, IdFn, AppFn, TitleFn, MinFn>(
    live: &[T],
    targets: &[SelectedWindowTarget],
    excluded_peer_ids: &HashSet<u32>,
    id_fn: IdFn,
    app_fn: AppFn,
    title_fn: TitleFn,
    min_fn: MinFn,
) -> Vec<WindowMatchResult>
where
    IdFn: Fn(&T) -> u32,
    AppFn: Fn(&T) -> &str,
    TitleFn: Fn(&T) -> &str,
    MinFn: Fn(&T) -> bool,
{
    let mut claimed = vec![false; live.len()];
    let mut results: Vec<Option<WindowMatchResult>> = vec![None; targets.len()];

    // Pass 1: exact window handle match (tracks through tab/document title edits and minimization).
    for (t_idx, target) in targets.iter().enumerate() {
        if target.window_id == 0 {
            continue;
        }
        if let Some((l_idx, _)) = live
            .iter()
            .enumerate()
            .find(|(l_idx, item)| !claimed[*l_idx] && id_fn(item) == target.window_id)
        {
            claimed[l_idx] = true;
            results[t_idx] = Some(WindowMatchResult::Matched {
                target_index: t_idx,
                live_index: l_idx,
                rebound_id: None,
            });
        }
    }

    // Pass 2: privacy-safe reopen/resume fallback (excludes peer windows that existed at session start).
    for (t_idx, target) in targets.iter().enumerate() {
        if results[t_idx].is_some() {
            continue;
        }

        let target_app = target.app_name.trim();
        let target_title = target.title.trim();

        let matched_idx = if !target_app.is_empty() && !target_title.is_empty() {
            live.iter()
                .enumerate()
                .find(|(l_idx, item)| {
                    !claimed[*l_idx]
                        && !excluded_peer_ids.contains(&id_fn(item))
                        && app_fn(item).trim().eq_ignore_ascii_case(target_app)
                        && title_fn(item).trim().eq_ignore_ascii_case(target_title)
                })
                .map(|(l_idx, _)| l_idx)
        } else {
            None
        }
        .or_else(|| {
            if target_app.is_empty() {
                return None;
            }
            live.iter()
                .enumerate()
                .find(|(l_idx, item)| {
                    !claimed[*l_idx]
                        && !excluded_peer_ids.contains(&id_fn(item))
                        && !min_fn(item)
                        && app_fn(item).trim().eq_ignore_ascii_case(target_app)
                })
                .or_else(|| {
                    live.iter().enumerate().find(|(l_idx, item)| {
                        !claimed[*l_idx]
                            && !excluded_peer_ids.contains(&id_fn(item))
                            && app_fn(item).trim().eq_ignore_ascii_case(target_app)
                    })
                })
                .map(|(l_idx, _)| l_idx)
        })
        .or_else(|| {
            if !target_app.is_empty() || target_title.is_empty() {
                return None;
            }
            live.iter()
                .enumerate()
                .find(|(l_idx, item)| {
                    !claimed[*l_idx]
                        && !excluded_peer_ids.contains(&id_fn(item))
                        && title_fn(item).trim().eq_ignore_ascii_case(target_title)
                })
                .map(|(l_idx, _)| l_idx)
        });

        if let Some(l_idx) = matched_idx {
            claimed[l_idx] = true;
            let live_id = id_fn(&live[l_idx]);
            results[t_idx] = Some(WindowMatchResult::Matched {
                target_index: t_idx,
                live_index: l_idx,
                rebound_id: Some(live_id),
            });
        } else {
            results[t_idx] = Some(WindowMatchResult::Missing {
                target_index: t_idx,
            });
        }
    }

    results
        .into_iter()
        .enumerate()
        .map(|(idx, res)| res.unwrap_or(WindowMatchResult::Missing { target_index: idx }))
        .collect()
}

/// Enumerates selectable open application windows (or returns a Wayland capability notice).
pub fn enumerate_windows_response() -> Result<WindowListResponse, String> {
    if crate::region::is_wayland_session() {
        return Ok(WindowListResponse {
            supported: false,
            notice: Some(
                "Linux Wayland restricts per-window enumeration and capture across apps; use Displays or Specific Area, or switch to an X11 session."
                    .to_string(),
            ),
            windows: Vec::new(),
        });
    }

    let raw_windows =
        xcap::Window::all().map_err(|err| format!("Failed to enumerate windows: {err}"))?;
    let own_pid = std::process::id();
    let mut windows = Vec::with_capacity(raw_windows.len());

    for win in raw_windows {
        let id = win.id().unwrap_or(0);
        let pid = win.pid().unwrap_or(0);
        if id == 0 || pid == own_pid {
            continue;
        }

        let title = win.title().unwrap_or_default().trim().to_string();
        let is_minimized = win.is_minimized().unwrap_or(false);
        let width = win.width().unwrap_or(0);
        let height = win.height().unwrap_or(0);
        let raw_app_name = win.app_name().unwrap_or_default().trim().to_string();

        if !is_selectable_window(
            pid,
            own_pid,
            &raw_app_name,
            &title,
            width,
            height,
            is_minimized,
        ) {
            continue;
        }

        let app_name = if raw_app_name.is_empty() {
            "Window".to_string()
        } else {
            raw_app_name
        };

        windows.push(WindowInfo {
            id,
            pid,
            app_name,
            title,
            x: win.x().unwrap_or(0),
            y: win.y().unwrap_or(0),
            width,
            height,
            is_minimized,
            is_focused: win.is_focused().unwrap_or(false),
        });
    }

    // Keep Z-order within each group, placing visible windows ahead of minimized ones.
    windows.sort_by_key(|w| w.is_minimized);

    Ok(WindowListResponse {
        supported: true,
        notice: None,
        windows,
    })
}

struct LiveWindowCandidate {
    win: xcap::Window,
    id: u32,
    pid: u32,
    app_name: String,
    title: String,
    width: u32,
    height: u32,
    is_minimized: bool,
    is_focused: bool,
}

/// Returns `true` when the cursor moved at least `threshold_px` (Manhattan distance) from `prev`.
#[allow(dead_code)]
pub fn detect_cursor_movement(
    prev: Option<(i32, i32)>,
    current: (i32, i32),
    threshold_px: i32,
) -> bool {
    let Some((px, py)) = prev else {
        return false;
    };
    let dx = current.0.abs_diff(px);
    let dy = current.1.abs_diff(py);
    let dist = dx.saturating_add(dy);
    let threshold = u32::try_from(threshold_px).unwrap_or(0);
    dist >= threshold
}

/// Resolves which single selected window index should be captured on this tick in multi-app mode.
pub fn resolve_active_window_live_index(
    candidates: &[ActiveWindowCandidate],
    excluded_peer_ids: &HashSet<u32>,
    probe: &ActiveWindowProbe,
    mode: WindowSelectionMode,
) -> Option<usize> {
    let is_capturable = |c: &ActiveWindowCandidate| {
        c.matched_target_index.is_some() && !c.is_minimized && c.width > 0 && c.height > 0
    };
    let is_unselected_or_excluded = |id: u32| {
        excluded_peer_ids.contains(&id)
            || candidates
                .iter()
                .any(|c| c.id == id && c.matched_target_index.is_none())
    };

    // 1. Active pointer action over an unoccluded selected window.
    if let Some(&top_hit_id) = probe.pointer_action_window_ids.first()
        && !is_unselected_or_excluded(top_hit_id)
    {
        for &id in &probe.pointer_action_window_ids {
            if let Some(idx) = candidates.iter().position(|c| c.id == id && is_capturable(c)) {
                return Some(idx);
            }
        }
    }

    // 2a. Native foreground window or its root/owner chain.
    let fg_blocked_by_unselected = probe
        .foreground_window_ids
        .first()
        .copied()
        .is_some_and(is_unselected_or_excluded);

    if !fg_blocked_by_unselected {
        for &id in &probe.foreground_window_ids {
            if let Some(idx) = candidates.iter().position(|c| c.id == id && is_capturable(c)) {
                return Some(idx);
            }
        }
    }

    // 2b. Cross-platform `xcap` `is_focused` frontmost Z-order check.
    let mut unselected_focused = false;
    if let Some((idx, front_focused)) = candidates
        .iter()
        .enumerate()
        .find(|(_, c)| !c.is_minimized && c.is_focused)
    {
        if is_capturable(front_focused) {
            return Some(idx);
        }
        unselected_focused = true;
    }

    // 2c. Privacy-safe unique-PID transient popup/dialog fallback.
    if !fg_blocked_by_unselected
        && !unselected_focused
        && let Some(fg_pid) = probe.foreground_pid
    {
        let chain_touches_unselected = probe
            .foreground_window_ids
            .iter()
            .copied()
            .any(is_unselected_or_excluded);
        let has_unselected_visible_peer_with_pid = candidates.iter().any(|c| {
            c.pid == fg_pid && !c.is_minimized && c.matched_target_index.is_none()
        });

        if !chain_touches_unselected && !has_unselected_visible_peer_with_pid {
            let matching: Vec<usize> = candidates
                .iter()
                .enumerate()
                .filter(|(_, c)| c.pid == fg_pid && is_capturable(c))
                .map(|(idx, _)| idx)
                .collect();
            if matching.len() == 1 {
                return Some(matching[0]);
            }
        }
    }

    // 3. Fallback behavior by selection mode.
    match mode {
        WindowSelectionMode::ActiveOnlyStrict => None,
        WindowSelectionMode::ActiveOrFrontmost | WindowSelectionMode::AllVisible => {
            candidates.iter().position(is_capturable)
        }
    }
}

#[cfg(target_os = "windows")]
fn collect_hwnd_chain(hwnd: windows_sys::Win32::Foundation::HWND) -> Vec<u32> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GA_ROOT, GA_ROOTOWNER, GetAncestor};

    if hwnd.is_null() {
        return Vec::new();
    }

    let mut ids = Vec::with_capacity(3);
    let handles = [
        hwnd,
        unsafe { GetAncestor(hwnd, GA_ROOT) },
        unsafe { GetAncestor(hwnd, GA_ROOTOWNER) },
    ];
    for handle in handles {
        if !handle.is_null() {
            let id = handle as usize as u32;
            if id != 0 && !ids.contains(&id) {
                ids.push(id);
            }
        }
    }
    ids
}

#[cfg(target_os = "windows")]
fn query_active_window_probe(tracker: &mut WindowActivityTracker) -> ActiveWindowProbe {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetForegroundWindow, GetWindowThreadProcessId, WindowFromPoint,
    };

    let fg_hwnd = unsafe { GetForegroundWindow() };
    let foreground_window_ids = collect_hwnd_chain(fg_hwnd);
    let foreground_pid = if fg_hwnd.is_null() {
        None
    } else {
        let mut pid: u32 = 0;
        unsafe {
            GetWindowThreadProcessId(fg_hwnd, &mut pid);
        }
        if pid != 0 { Some(pid) } else { None }
    };

    let mut pt = POINT { x: 0, y: 0 };
    let pointer_action_window_ids = if unsafe { GetCursorPos(&mut pt) } != 0 {
        let moved = detect_cursor_movement(
            tracker.last_cursor_pos,
            (pt.x, pt.y),
            CURSOR_ACTION_THRESHOLD_PX,
        );
        tracker.last_cursor_pos = Some((pt.x, pt.y));

        let button_down = unsafe {
            GetAsyncKeyState(i32::from(VK_LBUTTON)) < 0
                || GetAsyncKeyState(i32::from(VK_RBUTTON)) < 0
                || GetAsyncKeyState(i32::from(VK_MBUTTON)) < 0
        };

        if moved || button_down {
            let hit = unsafe { WindowFromPoint(pt) };
            collect_hwnd_chain(hit)
        } else {
            Vec::new()
        }
    } else {
        Vec::new()
    };

    ActiveWindowProbe {
        foreground_window_ids,
        foreground_pid,
        pointer_action_window_ids,
    }
}

#[cfg(not(target_os = "windows"))]
fn query_active_window_probe(tracker: &mut WindowActivityTracker) -> ActiveWindowProbe {
    let _ = tracker;
    ActiveWindowProbe::default()
}

fn capture_single_window_frame(
    cand: &LiveWindowCandidate,
    target_key: &str,
) -> Option<PositionedFrame> {
    let mut img = cand.win.capture_image().ok()?;
    if img.width() == 0 || img.height() == 0 {
        return None;
    }

    normalize_window_alpha(&mut img);

    let x = cand.win.x().unwrap_or(0);
    let y = cand.win.y().unwrap_or(0);
    #[cfg(target_os = "macos")]
    let (logical_width, logical_height) = (cand.width.max(1), cand.height.max(1));
    #[cfg(not(target_os = "macos"))]
    let (logical_width, logical_height) = (img.width(), img.height());

    Some(PositionedFrame {
        device_name: target_key.to_string(),
        x,
        y,
        logical_width,
        logical_height,
        image: img,
    })
}

fn waiting_reason_for_counts(
    minimized_count: usize,
    missing_count: usize,
    missing_pinned_apps: &[String],
    blocked_pinned_apps: &[String],
) -> String {
    if minimized_count == 0 {
        if !blocked_pinned_apps.is_empty() && missing_pinned_apps.is_empty() {
            let noun = if blocked_pinned_apps.len() == 1 {
                "app"
            } else {
                "apps"
            };
            return format!(
                "Waiting for an unblocked window of pinned {noun}: {}",
                blocked_pinned_apps.join(", ")
            );
        }
        if !blocked_pinned_apps.is_empty() && !missing_pinned_apps.is_empty() {
            let mut combined = missing_pinned_apps.to_vec();
            for app in blocked_pinned_apps {
                if !combined
                    .iter()
                    .any(|existing| existing.eq_ignore_ascii_case(app))
                {
                    combined.push(app.clone());
                }
            }
            return format!(
                "Waiting for pinned apps to open or unblock: {}",
                combined.join(", ")
            );
        }
        if !missing_pinned_apps.is_empty() {
            let noun = if missing_pinned_apps.len() == 1 {
                "app"
            } else {
                "apps"
            };
            return format!(
                "Waiting for pinned {noun} to open: {}",
                missing_pinned_apps.join(", ")
            );
        }
    }
    if minimized_count > 0 && missing_count == 0 {
        "Selected app minimized — waiting to restore".to_string()
    } else if minimized_count > 0 {
        "Selected apps minimized or closed — waiting to resume".to_string()
    } else {
        "Selected app closed — waiting to reopen".to_string()
    }
}

/// Captures tracked windows according to `mode` (`AllVisible`, `ActiveOnlyStrict`, or
/// `ActiveOrFrontmost`), or reports `Waiting` when no eligible tracked window can be captured.
pub fn capture_tracked_windows(
    slots: &mut [TrackedWindowSlot],
    excluded_peer_ids: &HashSet<u32>,
    mode: WindowSelectionMode,
    activity_tracker: &mut WindowActivityTracker,
) -> Result<WindowCaptureTick, String> {
    if slots.is_empty() {
        return Err("No application windows configured for capture.".to_string());
    }
    if crate::region::is_wayland_session() {
        return Err("Application window capture is unavailable on Linux Wayland.".to_string());
    }

    let raw_windows =
        xcap::Window::all().map_err(|err| format!("Window enumeration failed: {err}"))?;
    let own_pid = std::process::id();
    let has_persistent = slots.iter().any(|s| s.persistent);
    let needs_probe = mode != WindowSelectionMode::AllVisible || has_persistent;
    let probe = if needs_probe {
        query_active_window_probe(activity_tracker)
    } else {
        ActiveWindowProbe::default()
    };

    let mut candidates = Vec::with_capacity(raw_windows.len());
    for win in raw_windows {
        let id = win.id().unwrap_or(0);
        let pid = win.pid().unwrap_or(0);
        if id == 0 || pid == own_pid {
            continue;
        }
        let title = win.title().unwrap_or_default().trim().to_string();
        let is_minimized = win.is_minimized().unwrap_or(false);
        let width = win.width().unwrap_or(0);
        let height = win.height().unwrap_or(0);
        let raw_app_name = win.app_name().unwrap_or_default().trim().to_string();

        if !is_selectable_window(
            pid,
            own_pid,
            &raw_app_name,
            &title,
            width,
            height,
            is_minimized,
        ) {
            continue;
        }

        let app_name = if raw_app_name.is_empty() {
            "Window".to_string()
        } else {
            raw_app_name
        };

        let is_focused = if needs_probe {
            #[cfg(target_os = "windows")]
            {
                probe.foreground_window_ids.first().copied() == Some(id)
            }
            #[cfg(not(target_os = "windows"))]
            {
                win.is_focused().unwrap_or(false)
            }
        } else {
            false
        };

        candidates.push(LiveWindowCandidate {
            win,
            id,
            pid,
            app_name,
            title,
            width,
            height,
            is_minimized,
            is_focused,
        });
    }

    if has_persistent {
        let mut preferred_ids = Vec::with_capacity(
            probe.pointer_action_window_ids.len() + probe.foreground_window_ids.len(),
        );
        preferred_ids.extend_from_slice(&probe.pointer_action_window_ids);
        preferred_ids.extend_from_slice(&probe.foreground_window_ids);

        let mut reserved_ids: HashSet<u32> = slots
            .iter()
            .filter(|s| !s.persistent && s.target.window_id != 0)
            .map(|s| s.target.window_id)
            .collect();
        reserved_ids.extend(excluded_peer_ids.iter().copied());

        let binding_candidates: Vec<PersistentBindingCandidate<'_>> = candidates
            .iter()
            .map(|c| PersistentBindingCandidate {
                id: c.id,
                app_name: &c.app_name,
                is_minimized: c.is_minimized || c.width == 0 || c.height == 0,
                is_focused: c.is_focused,
            })
            .collect();

        for slot in slots.iter_mut() {
            if !slot.persistent {
                continue;
            }
            if let Some(bound_id) = resolve_persistent_app_binding(
                &binding_candidates,
                &slot.target.app_name,
                slot.target.window_id,
                &preferred_ids,
                &reserved_ids,
            ) {
                reserved_ids.insert(bound_id);
                slot.target.window_id = bound_id;
            } else {
                slot.target.window_id = 0;
            }
        }
    }

    let targets: Vec<SelectedWindowTarget> = slots.iter().map(|s| s.target.clone()).collect();
    let matches = match_window_targets(
        &candidates,
        &targets,
        excluded_peer_ids,
        |c| c.id,
        |c| &c.app_name,
        |c| &c.title,
        |c| c.is_minimized,
    );

    let mut matched_by_live_idx: Vec<Option<usize>> = vec![None; candidates.len()];
    let mut visible_matched = 0usize;
    let mut minimized_count = 0usize;
    let mut missing_count = 0usize;
    let mut missing_pinned_apps: Vec<String> = Vec::new();
    let mut blocked_pinned_apps: Vec<String> = Vec::new();

    for m in matches {
        match m {
            WindowMatchResult::Missing { target_index } => {
                missing_count += 1;
                if slots[target_index].persistent {
                    let app_name = slots[target_index].target.app_name.trim();
                    if !app_name.is_empty() {
                        let app_running = candidates
                            .iter()
                            .any(|c| c.app_name.trim().eq_ignore_ascii_case(app_name));
                        let target_list = if app_running {
                            &mut blocked_pinned_apps
                        } else {
                            &mut missing_pinned_apps
                        };
                        if !target_list
                            .iter()
                            .any(|existing| existing.eq_ignore_ascii_case(app_name))
                        {
                            target_list.push(app_name.to_string());
                        }
                    }
                }
            }
            WindowMatchResult::Matched {
                target_index,
                live_index,
                rebound_id,
            } => {
                let cand = &candidates[live_index];
                if let Some(new_id) = rebound_id {
                    slots[target_index].target.window_id = new_id;
                }
                if !cand.title.is_empty() {
                    slots[target_index].target.title = cand.title.clone();
                }

                matched_by_live_idx[live_index] = Some(target_index);

                if cand.is_minimized || cand.width == 0 || cand.height == 0 {
                    minimized_count += 1;
                } else {
                    visible_matched += 1;
                }
            }
        }
    }

    if visible_matched == 0 {
        return Ok(WindowCaptureTick::Waiting {
            reason: waiting_reason_for_counts(
                minimized_count,
                missing_count,
                &missing_pinned_apps,
                &blocked_pinned_apps,
            ),
        });
    }

    if mode == WindowSelectionMode::AllVisible {
        let mut captured_frames: Vec<(usize, PositionedFrame)> = Vec::new();
        for (live_index, maybe_target_idx) in matched_by_live_idx.iter().enumerate() {
            let Some(target_index) = *maybe_target_idx else {
                continue;
            };
            let cand = &candidates[live_index];
            if cand.is_minimized || cand.width == 0 || cand.height == 0 {
                continue;
            }
            if let Some(frame) = capture_single_window_frame(cand, &slots[target_index].target_key)
            {
                captured_frames.push((live_index, frame));
            } else {
                missing_count += 1;
            }
        }

        if captured_frames.is_empty() {
            return Ok(WindowCaptureTick::Waiting {
                reason: waiting_reason_for_counts(
                    minimized_count,
                    missing_count,
                    &missing_pinned_apps,
                    &blocked_pinned_apps,
                ),
            });
        }

        // `xcap::Window::all()` returns top-to-bottom order; sort descending so `stitch_frames`
        // paints back windows first and frontmost windows last on top.
        captured_frames.sort_by(|a, b| b.0.cmp(&a.0));
        let frames = captured_frames.into_iter().map(|(_, f)| f).collect();
        return Ok(WindowCaptureTick::Captured {
            frames,
            active_label: None,
            active_key: None,
        });
    }

    let active_candidates: Vec<ActiveWindowCandidate> = candidates
        .iter()
        .enumerate()
        .map(|(live_idx, c)| ActiveWindowCandidate {
            id: c.id,
            pid: c.pid,
            is_minimized: c.is_minimized,
            is_focused: c.is_focused,
            width: c.width,
            height: c.height,
            matched_target_index: matched_by_live_idx[live_idx],
        })
        .collect();

    let Some(live_index) =
        resolve_active_window_live_index(&active_candidates, excluded_peer_ids, &probe, mode)
    else {
        return Ok(WindowCaptureTick::Waiting {
            reason: "Waiting for a selected app to be focused".to_string(),
        });
    };

    let Some(target_index) = matched_by_live_idx[live_index] else {
        return Ok(WindowCaptureTick::Waiting {
            reason: "Waiting for a selected app to be focused".to_string(),
        });
    };

    let cand = &candidates[live_index];
    let Some(frame) = capture_single_window_frame(cand, &slots[target_index].target_key) else {
        return Ok(WindowCaptureTick::Waiting {
            reason: "Selected app window is temporarily unavailable — waiting to resume"
                .to_string(),
        });
    };

    let active_label = Some(window_display_label(&cand.app_name, &cand.title));
    let active_key = Some(slots[target_index].target_key.clone());

    Ok(WindowCaptureTick::Captured {
        frames: vec![frame],
        active_label,
        active_key,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture::stitch_frames;
    use image::Rgba;

    struct FakeWindow {
        id: u32,
        app_name: &'static str,
        title: &'static str,
        minimized: bool,
    }

    #[test]
    fn selectable_window_filter_rejects_own_pid_empty_title_program_manager_and_tiny_popups() {
        assert!(!is_selectable_window(
            100, 100, "DeskLapse", "DeskLapse", 1200, 800, false
        ));
        assert!(!is_selectable_window(
            200, 100, "Explorer", "   ", 1920, 48, false
        ));
        assert!(!is_selectable_window(
            200,
            100,
            "Explorer",
            "Program Manager",
            1920,
            1080,
            false
        ));
        assert!(!is_selectable_window(
            200, 100, "App", "Tooltip", 24, 24, false
        ));
        assert!(is_selectable_window(
            200, 100, "Blender", "scene.blend", 0, 0, true
        ));
        assert!(is_selectable_window(
            200, 100, "Code", "App.tsx", 1280, 800, false
        ));
    }

    #[test]
    fn match_window_targets_tracks_handle_across_title_changes() {
        let live = vec![FakeWindow {
            id: 101,
            app_name: "Google Chrome",
            title: "GitHub - Pull Requests",
            minimized: false,
        }];
        let targets = vec![SelectedWindowTarget {
            window_id: 101,
            app_name: "Google Chrome".to_string(),
            title: "Docs - Original Tab".to_string(),
        }];

        let res = match_window_targets(
            &live,
            &targets,
            &HashSet::new(),
            |w| w.id,
            |w| w.app_name,
            |w| w.title,
            |w| w.minimized,
        );
        assert_eq!(
            res,
            vec![WindowMatchResult::Matched {
                target_index: 0,
                live_index: 0,
                rebound_id: None,
            }]
        );
    }

    #[test]
    fn match_window_targets_preserves_privacy_against_unselected_same_app_peer() {
        let targets = vec![SelectedWindowTarget {
            window_id: 101,
            app_name: "Google Chrome".to_string(),
            title: "Work Chrome".to_string(),
        }];
        // Window 102 ("Personal Chrome") was already open at start and unselected.
        let excluded_peers = HashSet::from([102]);

        // Even when Work Chrome (101) closes, Personal Chrome (102) must never be captured.
        let only_personal_live = vec![FakeWindow {
            id: 102,
            app_name: "Google Chrome",
            title: "Personal Chrome",
            minimized: false,
        }];
        let res = match_window_targets(
            &only_personal_live,
            &targets,
            &excluded_peers,
            |w| w.id,
            |w| w.app_name,
            |w| w.title,
            |w| w.minimized,
        );
        assert_eq!(res, vec![WindowMatchResult::Missing { target_index: 0 }]);

        // When user reopens a new Work Chrome window (103, not in excluded_peers), it rebinds cleanly.
        let reopened_live = vec![
            FakeWindow {
                id: 102,
                app_name: "Google Chrome",
                title: "Personal Chrome",
                minimized: false,
            },
            FakeWindow {
                id: 103,
                app_name: "Google Chrome",
                title: "New Tab - Work",
                minimized: false,
            },
        ];
        let rebound = match_window_targets(
            &reopened_live,
            &targets,
            &excluded_peers,
            |w| w.id,
            |w| w.app_name,
            |w| w.title,
            |w| w.minimized,
        );
        assert_eq!(
            rebound,
            vec![WindowMatchResult::Matched {
                target_index: 0,
                live_index: 1,
                rebound_id: Some(103),
            }]
        );
    }

    #[test]
    fn match_window_targets_claims_minimized_target_without_stealing_sibling() {
        let targets = vec![SelectedWindowTarget {
            window_id: 201,
            app_name: "VS Code".to_string(),
            title: "DeskLapse".to_string(),
        }];
        let live = vec![
            FakeWindow {
                id: 202,
                app_name: "VS Code",
                title: "Secret Project",
                minimized: false,
            },
            FakeWindow {
                id: 201,
                app_name: "VS Code",
                title: "DeskLapse",
                minimized: true,
            },
        ];

        let res = match_window_targets(
            &live,
            &targets,
            &HashSet::new(),
            |w| w.id,
            |w| w.app_name,
            |w| w.title,
            |w| w.minimized,
        );
        assert_eq!(
            res,
            vec![WindowMatchResult::Matched {
                target_index: 0,
                live_index: 1,
                rebound_id: None,
            }]
        );
    }

    #[test]
    fn normalize_window_alpha_promotes_all_zero_alpha_and_preserves_mixed_alpha() {
        let mut all_zero = RgbaImage::from_pixel(4, 4, Rgba([30, 60, 90, 0]));
        normalize_window_alpha(&mut all_zero);
        assert_eq!(all_zero.get_pixel(0, 0), &Rgba([30, 60, 90, 255]));
        assert_eq!(all_zero.get_pixel(3, 3), &Rgba([30, 60, 90, 255]));

        let mut mixed = RgbaImage::from_pixel(4, 4, Rgba([30, 60, 90, 0]));
        mixed.put_pixel(1, 1, Rgba([30, 60, 90, 128]));
        normalize_window_alpha(&mut mixed);
        assert_eq!(mixed.get_pixel(0, 0), &Rgba([30, 60, 90, 0]));
        assert_eq!(mixed.get_pixel(1, 1), &Rgba([30, 60, 90, 128]));
    }

    #[test]
    fn overlapping_windows_sorted_bottom_to_top_composite_front_window_on_top() {
        // live_index 3 = back window (red), live_index 1 = front window (blue)
        let mut items = vec![
            (
                1usize,
                PositionedFrame {
                    device_name: "app_1_Front".to_string(),
                    x: 105,
                    y: 105,
                    logical_width: 10,
                    logical_height: 10,
                    image: RgbaImage::from_pixel(10, 10, Rgba([0, 0, 255, 255])),
                },
            ),
            (
                3usize,
                PositionedFrame {
                    device_name: "app_2_Back".to_string(),
                    x: 100,
                    y: 100,
                    logical_width: 20,
                    logical_height: 20,
                    image: RgbaImage::from_pixel(20, 20, Rgba([255, 0, 0, 255])),
                },
            ),
        ];
        items.sort_by(|a, b| b.0.cmp(&a.0));
        let frames: Vec<PositionedFrame> = items.into_iter().map(|(_, f)| f).collect();

        let composite = stitch_frames(frames).expect("stitch overlapping windows");
        assert_eq!(composite.dimensions(), (20, 20));
        // Back window visible in outer border
        assert_eq!(composite.get_pixel(1, 1), &Rgba([255, 0, 0, 255]));
        // Front window overlaps at (5..15, 5..15)
        assert_eq!(composite.get_pixel(8, 8), &Rgba([0, 0, 255, 255]));
    }

    #[test]
    fn window_display_label_avoids_duplicate_app_and_title() {
        assert_eq!(
            window_display_label("VS Code", "App.tsx"),
            "VS Code — App.tsx"
        );
        assert_eq!(window_display_label("Blender", "Blender"), "Blender");
        assert_eq!(window_display_label("", "Untitled"), "Untitled");
        assert_eq!(window_display_label("  ", " "), "Window");
    }

    fn make_candidate(
        id: u32,
        pid: u32,
        matched_target_index: Option<usize>,
        is_focused: bool,
        is_minimized: bool,
    ) -> ActiveWindowCandidate {
        ActiveWindowCandidate {
            id,
            pid,
            is_minimized,
            is_focused,
            width: if is_minimized { 0 } else { 1280 },
            height: if is_minimized { 0 } else { 720 },
            matched_target_index,
        }
    }

    #[test]
    fn detect_cursor_movement_respects_threshold_and_none_baseline() {
        assert!(!detect_cursor_movement(
            None,
            (100, 100),
            CURSOR_ACTION_THRESHOLD_PX
        ));
        assert!(!detect_cursor_movement(
            Some((100, 100)),
            (102, 103),
            CURSOR_ACTION_THRESHOLD_PX
        ));
        assert!(detect_cursor_movement(
            Some((100, 100)),
            (103, 103),
            CURSOR_ACTION_THRESHOLD_PX
        ));
        assert!(detect_cursor_movement(
            Some((100, 100)),
            (94, 100),
            CURSOR_ACTION_THRESHOLD_PX
        ));
    }

    #[test]
    fn resolve_active_window_selects_focused_selected_app_over_others() {
        let candidates = vec![
            make_candidate(101, 1000, Some(0), false, false),
            make_candidate(201, 2000, Some(1), true, false),
            make_candidate(301, 3000, None, false, false),
        ];
        let probe = ActiveWindowProbe {
            foreground_window_ids: vec![201],
            foreground_pid: Some(2000),
            pointer_action_window_ids: Vec::new(),
        };

        assert_eq!(
            resolve_active_window_live_index(
                &candidates,
                &HashSet::new(),
                &probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            Some(1)
        );
    }

    #[test]
    fn resolve_active_window_tracks_owned_dialog_via_foreground_owner_chain() {
        let candidates = vec![
            make_candidate(101, 1000, Some(0), false, false),
            make_candidate(201, 2000, Some(1), false, false),
        ];
        // Owned popup/dialog HWND 9001 has GA_ROOTOWNER = 101.
        let probe = ActiveWindowProbe {
            foreground_window_ids: vec![9001, 101],
            foreground_pid: Some(1000),
            pointer_action_window_ids: Vec::new(),
        };

        assert_eq!(
            resolve_active_window_live_index(
                &candidates,
                &HashSet::new(),
                &probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            Some(0)
        );
    }

    #[test]
    fn resolve_active_window_tracks_unique_pid_transient_popup_without_leaking_unselected_sibling() {
        // Unique-PID case: only one visible selected window (101) for pid 1000.
        let unique_pid_candidates = vec![
            make_candidate(101, 1000, Some(0), false, false),
            make_candidate(201, 2000, Some(1), false, false),
        ];
        let transient_probe = ActiveWindowProbe {
            foreground_window_ids: vec![9500],
            foreground_pid: Some(1000),
            pointer_action_window_ids: Vec::new(),
        };
        assert_eq!(
            resolve_active_window_live_index(
                &unique_pid_candidates,
                &HashSet::new(),
                &transient_probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            Some(0)
        );

        // Unselected same-PID sibling (102) exists: must never leak onto selected 101.
        let shared_pid_candidates = vec![
            make_candidate(102, 1000, None, false, false),
            make_candidate(101, 1000, Some(0), false, false),
            make_candidate(201, 2000, Some(1), false, false),
        ];
        let excluded_peers = HashSet::from([102]);
        let sibling_probe = ActiveWindowProbe {
            foreground_window_ids: vec![102],
            foreground_pid: Some(1000),
            pointer_action_window_ids: Vec::new(),
        };
        assert_eq!(
            resolve_active_window_live_index(
                &shared_pid_candidates,
                &excluded_peers,
                &sibling_probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            None
        );

        // Unowned popup 9501 from pid 1000 while unselected peer 102 is also open must still block.
        let ambiguous_popup_probe = ActiveWindowProbe {
            foreground_window_ids: vec![9501],
            foreground_pid: Some(1000),
            pointer_action_window_ids: Vec::new(),
        };
        assert_eq!(
            resolve_active_window_live_index(
                &shared_pid_candidates,
                &excluded_peers,
                &ambiguous_popup_probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            None
        );
    }

    #[test]
    fn resolve_active_window_switches_on_pointer_action_over_unfocused_selected_app() {
        let candidates = vec![
            make_candidate(101, 1000, Some(0), true, false),
            make_candidate(201, 2000, Some(1), false, false),
        ];
        // Focus is on 101, while user moves/clicks inside child control of selected 201.
        let probe = ActiveWindowProbe {
            foreground_window_ids: vec![101],
            foreground_pid: Some(1000),
            pointer_action_window_ids: vec![8888, 201],
        };

        assert_eq!(
            resolve_active_window_live_index(
                &candidates,
                &HashSet::new(),
                &probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            Some(1)
        );
    }

    #[test]
    fn resolve_active_window_ignores_pointer_over_unselected_occluding_window() {
        let candidates = vec![
            make_candidate(301, 3000, None, false, false), // Unselected occluding window
            make_candidate(101, 1000, Some(0), true, false),
            make_candidate(201, 2000, Some(1), false, false),
        ];
        let excluded = HashSet::from([301]);
        // Pointer hit lands directly on unselected window 301; should NOT pierce through to 201,
        // and still falls back to focused selected window 101.
        let probe = ActiveWindowProbe {
            foreground_window_ids: vec![101],
            foreground_pid: Some(1000),
            pointer_action_window_ids: vec![301, 201],
        };

        assert_eq!(
            resolve_active_window_live_index(
                &candidates,
                &excluded,
                &probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            Some(1)
        );
    }

    #[test]
    fn resolve_active_window_waits_strictly_when_unselected_app_or_desklapse_is_focused() {
        let candidates = vec![
            make_candidate(301, 3000, None, true, false),
            make_candidate(101, 1000, Some(0), false, false),
            make_candidate(201, 2000, Some(1), false, false),
        ];

        let unselected_fg_probe = ActiveWindowProbe {
            foreground_window_ids: vec![301],
            foreground_pid: Some(3000),
            pointer_action_window_ids: Vec::new(),
        };
        assert_eq!(
            resolve_active_window_live_index(
                &candidates,
                &HashSet::new(),
                &unselected_fg_probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            None
        );

        // DeskLapse itself (not present in candidates because own_pid is filtered out) has focus.
        let desklapse_fg_probe = ActiveWindowProbe {
            foreground_window_ids: vec![7777],
            foreground_pid: Some(9999),
            pointer_action_window_ids: Vec::new(),
        };
        assert_eq!(
            resolve_active_window_live_index(
                &candidates,
                &HashSet::new(),
                &desklapse_fg_probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            None
        );
    }

    #[test]
    fn resolve_active_window_respects_frontmost_macos_same_pid_privacy() {
        // On macOS, xcap marks all windows of the active PID with `is_focused = true`,
        // ordered front-to-back in Z-order. If unselected Personal Chrome (102) is frontmost,
        // it must block capturing Work Chrome (101) behind it.
        let candidates_personal_front = vec![
            make_candidate(102, 500, None, true, false),
            make_candidate(101, 500, Some(0), true, false),
            make_candidate(201, 600, Some(1), false, false),
        ];
        assert_eq!(
            resolve_active_window_live_index(
                &candidates_personal_front,
                &HashSet::from([102]),
                &ActiveWindowProbe::default(),
                WindowSelectionMode::ActiveOnlyStrict
            ),
            None
        );

        // When Work Chrome (101) is frontmost in Z-order, it IS captured.
        let candidates_work_front = vec![
            make_candidate(101, 500, Some(0), true, false),
            make_candidate(102, 500, None, true, false),
            make_candidate(201, 600, Some(1), false, false),
        ];
        assert_eq!(
            resolve_active_window_live_index(
                &candidates_work_front,
                &HashSet::from([102]),
                &ActiveWindowProbe::default(),
                WindowSelectionMode::ActiveOnlyStrict
            ),
            Some(0)
        );
    }

    #[test]
    fn resolve_active_window_falls_back_to_frontmost_only_in_preview_mode() {
        let candidates = vec![
            make_candidate(301, 3000, None, true, false),
            make_candidate(101, 1000, Some(0), false, false),
            make_candidate(201, 2000, Some(1), false, false),
        ];
        let probe = ActiveWindowProbe {
            foreground_window_ids: vec![301],
            foreground_pid: Some(3000),
            pointer_action_window_ids: Vec::new(),
        };

        assert_eq!(
            resolve_active_window_live_index(
                &candidates,
                &HashSet::new(),
                &probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            None
        );
        assert_eq!(
            resolve_active_window_live_index(
                &candidates,
                &HashSet::new(),
                &probe,
                WindowSelectionMode::ActiveOrFrontmost
            ),
            Some(1)
        );
    }

    #[test]
    fn resolve_persistent_app_binding_priority_pointer_focus_current_frontmost_minimized() {
        let cands = vec![
            PersistentBindingCandidate {
                id: 10,
                app_name: "Aseprite",
                is_minimized: false,
                is_focused: false,
            },
            PersistentBindingCandidate {
                id: 20,
                app_name: "aseprite",
                is_minimized: false,
                is_focused: true,
            },
            PersistentBindingCandidate {
                id: 30,
                app_name: "Aseprite",
                is_minimized: false,
                is_focused: false,
            },
            PersistentBindingCandidate {
                id: 40,
                app_name: "Aseprite",
                is_minimized: true,
                is_focused: false,
            },
        ];
        let empty = HashSet::new();

        // 1. Preferred pointer/foreground id (non-minimized) beats focused & current.
        assert_eq!(
            resolve_persistent_app_binding(&cands, "Aseprite", 30, &[40, 10], &empty),
            Some(10)
        );
        // 2. Focused non-minimized beats current_id when no preferred id matches.
        assert_eq!(
            resolve_persistent_app_binding(&cands, "Aseprite", 30, &[], &empty),
            Some(20)
        );
        // 3. Current non-minimized beats frontmost Z-order when nothing focused.
        let unfocused = vec![
            PersistentBindingCandidate {
                id: 10,
                app_name: "Aseprite",
                is_minimized: false,
                is_focused: false,
            },
            PersistentBindingCandidate {
                id: 30,
                app_name: "Aseprite",
                is_minimized: false,
                is_focused: false,
            },
        ];
        assert_eq!(
            resolve_persistent_app_binding(&unfocused, "Aseprite", 30, &[], &empty),
            Some(30)
        );
        // 4. First non-minimized in Z-order when current_id is 0 or missing.
        assert_eq!(
            resolve_persistent_app_binding(&unfocused, "Aseprite", 999, &[], &empty),
            Some(10)
        );
        // 5 & 6. Minimized current_id beats other minimized; otherwise first minimized.
        let all_min = vec![
            PersistentBindingCandidate {
                id: 40,
                app_name: "Aseprite",
                is_minimized: true,
                is_focused: false,
            },
            PersistentBindingCandidate {
                id: 50,
                app_name: "Aseprite",
                is_minimized: true,
                is_focused: false,
            },
        ];
        assert_eq!(
            resolve_persistent_app_binding(&all_min, "Aseprite", 50, &[], &empty),
            Some(50)
        );
        assert_eq!(
            resolve_persistent_app_binding(&all_min, "Aseprite", 0, &[], &empty),
            Some(40)
        );
    }

    #[test]
    fn resolve_persistent_app_binding_skips_reserved_and_other_apps_and_returns_none_when_not_running() {
        let cands = vec![
            PersistentBindingCandidate {
                id: 10,
                app_name: "Notepad",
                is_minimized: false,
                is_focused: true,
            },
            PersistentBindingCandidate {
                id: 20,
                app_name: "Aseprite",
                is_minimized: false,
                is_focused: false,
            },
        ];
        let reserved = HashSet::from([20]);
        assert_eq!(
            resolve_persistent_app_binding(&cands, "Aseprite", 0, &[20], &reserved),
            None
        );
        assert_eq!(
            resolve_persistent_app_binding(&cands, "Blender", 0, &[], &HashSet::new()),
            None
        );
        assert_eq!(
            resolve_persistent_app_binding(&cands, "  ", 0, &[], &HashSet::new()),
            None
        );
    }

    #[test]
    fn plan_window_capture_subsumes_pinned_app_windows_and_unblocks_pinned_peers() {
        let live = vec![
            WindowInfo {
                id: 101,
                pid: 500,
                app_name: "Google Chrome".to_string(),
                title: "Work".to_string(),
                x: 0,
                y: 0,
                width: 1200,
                height: 800,
                is_minimized: false,
                is_focused: true,
            },
            WindowInfo {
                id: 102,
                pid: 500,
                app_name: "Google Chrome".to_string(),
                title: "Personal".to_string(),
                x: 100,
                y: 100,
                width: 1200,
                height: 800,
                is_minimized: false,
                is_focused: false,
            },
            WindowInfo {
                id: 201,
                pid: 600,
                app_name: "Code".to_string(),
                title: "DeskLapse".to_string(),
                x: 0,
                y: 0,
                width: 1400,
                height: 900,
                is_minimized: false,
                is_focused: false,
            },
            WindowInfo {
                id: 202,
                pid: 600,
                app_name: "Code".to_string(),
                title: "Other Repo".to_string(),
                x: 50,
                y: 50,
                width: 1400,
                height: 900,
                is_minimized: false,
                is_focused: false,
            },
        ];

        // Without Chrome pinned: selecting Work Chrome excludes Personal Chrome (102) and Other Code (202).
        let req = vec![
            SelectedWindowTarget {
                window_id: 101,
                app_name: "Google Chrome".to_string(),
                title: "Work".to_string(),
            },
            SelectedWindowTarget {
                window_id: 201,
                app_name: "Code".to_string(),
                title: "DeskLapse".to_string(),
            },
        ];
        let unpinned_plan = plan_window_capture(&req, &[], &[], &live).expect("unpinned plan");
        assert!(unpinned_plan.excluded_peer_ids.contains(&102));
        assert!(unpinned_plan.excluded_peer_ids.contains(&202));

        // With Chrome pinned: Chrome one-off selection is subsumed by the pin, Personal Chrome (102)
        // is NOT excluded, while Other Code (202) remains excluded.
        let pinned = vec![PersistentAppSource {
            app_name: "google chrome".to_string(),
        }];
        let pinned_plan = plan_window_capture(&req, &pinned, &[], &live).expect("pinned plan");
        assert_eq!(pinned_plan.targets.len(), 2);
        assert_eq!(pinned_plan.targets[0].window_id, 201);
        assert_eq!(pinned_plan.targets[1].window_id, 101);
        assert!(!pinned_plan.excluded_peer_ids.contains(&102));
        assert!(pinned_plan.excluded_peer_ids.contains(&202));
    }

    #[test]
    fn plan_window_capture_allows_start_with_unopened_pins_but_errors_without_pins() {
        let missing_req = vec![SelectedWindowTarget {
            window_id: 999,
            app_name: "Aseprite".to_string(),
            title: "art.ase".to_string(),
        }];
        assert!(plan_window_capture(&missing_req, &[], &[], &[]).is_err());
        assert!(plan_window_capture(&[], &[], &[], &[]).is_err());

        let pinned = vec![PersistentAppSource {
            app_name: "Aseprite".to_string(),
        }];
        let plan = plan_window_capture(&[], &pinned, &[], &[]).expect("starts with unopened pin");
        assert!(!plan.any_open);
        assert_eq!(plan.targets.len(), 1);
        assert_eq!(plan.targets[0].window_id, 0);
        assert_eq!(plan.targets[0].app_name, "Aseprite");
    }

    #[test]
    fn waiting_reason_lists_missing_and_blocked_pinned_apps() {
        assert_eq!(
            waiting_reason_for_counts(0, 1, &["Aseprite".to_string()], &[]),
            "Waiting for pinned app to open: Aseprite"
        );
        assert_eq!(
            waiting_reason_for_counts(0, 2, &["Aseprite".to_string(), "Blender".to_string()], &[]),
            "Waiting for pinned apps to open: Aseprite, Blender"
        );
        assert_eq!(
            waiting_reason_for_counts(0, 1, &[], &["Google Chrome".to_string()]),
            "Waiting for an unblocked window of pinned app: Google Chrome"
        );
        assert_eq!(
            waiting_reason_for_counts(
                0,
                2,
                &[],
                &["Google Chrome".to_string(), "Code".to_string()]
            ),
            "Waiting for an unblocked window of pinned apps: Google Chrome, Code"
        );
        assert_eq!(
            waiting_reason_for_counts(
                0,
                2,
                &["Aseprite".to_string()],
                &["Google Chrome".to_string()]
            ),
            "Waiting for pinned apps to open or unblock: Aseprite, Google Chrome"
        );
        assert_eq!(
            waiting_reason_for_counts(1, 1, &["Aseprite".to_string()], &[]),
            "Selected apps minimized or closed — waiting to resume"
        );
        assert_eq!(
            waiting_reason_for_counts(0, 1, &[], &[]),
            "Selected app closed — waiting to reopen"
        );
    }

    #[test]
    fn resolve_blocked_window_ids_matches_handle_then_app_title() {
        let live = vec![
            WindowInfo {
                id: 101,
                pid: 500,
                app_name: "Google Chrome".to_string(),
                title: "Work".to_string(),
                x: 0,
                y: 0,
                width: 1200,
                height: 800,
                is_minimized: false,
                is_focused: true,
            },
            WindowInfo {
                id: 102,
                pid: 500,
                app_name: "Google Chrome".to_string(),
                title: "Personal".to_string(),
                x: 100,
                y: 100,
                width: 1200,
                height: 800,
                is_minimized: false,
                is_focused: false,
            },
        ];

        let blocked = vec![
            // Matches live handle 101 even if title changed since blocking.
            SelectedWindowTarget {
                window_id: 101,
                app_name: "Google Chrome".to_string(),
                title: "Old Work Title".to_string(),
            },
            // Handle 999 gone, falls back to exact case-insensitive app + title.
            SelectedWindowTarget {
                window_id: 999,
                app_name: "google chrome".to_string(),
                title: "personal".to_string(),
            },
        ];

        assert_eq!(
            resolve_blocked_window_ids(&blocked, &live),
            HashSet::from([101, 102])
        );
    }

    #[test]
    fn plan_window_capture_skips_blocked_pinned_window_and_excludes_it() {
        let live = vec![
            WindowInfo {
                id: 101,
                pid: 500,
                app_name: "Google Chrome".to_string(),
                title: "Personal".to_string(),
                x: 0,
                y: 0,
                width: 1200,
                height: 800,
                is_minimized: false,
                is_focused: true,
            },
            WindowInfo {
                id: 102,
                pid: 500,
                app_name: "Google Chrome".to_string(),
                title: "Work".to_string(),
                x: 100,
                y: 100,
                width: 1200,
                height: 800,
                is_minimized: false,
                is_focused: false,
            },
        ];
        let pinned = vec![PersistentAppSource {
            app_name: "Google Chrome".to_string(),
        }];
        let blocked = vec![SelectedWindowTarget {
            window_id: 101,
            app_name: "Google Chrome".to_string(),
            title: "Personal".to_string(),
        }];

        let plan = plan_window_capture(&[], &pinned, &blocked, &live).expect("plan succeeds");
        assert!(plan.any_open);
        assert_eq!(plan.targets.len(), 1);
        assert_eq!(plan.targets[0].window_id, 102);
        assert_eq!(plan.targets[0].title, "Work");
        assert!(plan.excluded_peer_ids.contains(&101));
        assert!(!plan.excluded_peer_ids.contains(&102));

        // Verify per-tick persistent binding also skips excluded/blocked focused window 101.
        let binding_candidates: Vec<PersistentBindingCandidate<'_>> = live
            .iter()
            .map(|w| PersistentBindingCandidate {
                id: w.id,
                app_name: &w.app_name,
                is_minimized: w.is_minimized,
                is_focused: w.is_focused,
            })
            .collect();
        let mut reserved = HashSet::new();
        reserved.extend(plan.excluded_peer_ids.iter().copied());
        assert_eq!(
            resolve_persistent_app_binding(
                &binding_candidates,
                "Google Chrome",
                0,
                &[101],
                &reserved,
            ),
            Some(102)
        );
    }

    #[test]
    fn plan_window_capture_waits_when_all_pinned_windows_blocked() {
        let live = vec![WindowInfo {
            id: 101,
            pid: 500,
            app_name: "Google Chrome".to_string(),
            title: "Personal".to_string(),
            x: 0,
            y: 0,
            width: 1200,
            height: 800,
            is_minimized: false,
            is_focused: true,
        }];
        let pinned = vec![PersistentAppSource {
            app_name: "Google Chrome".to_string(),
        }];
        let blocked = vec![SelectedWindowTarget {
            window_id: 101,
            app_name: "Google Chrome".to_string(),
            title: "Personal".to_string(),
        }];

        let plan =
            plan_window_capture(&[], &pinned, &blocked, &live).expect("starts in waiting state");
        assert!(!plan.any_open);
        assert_eq!(plan.targets.len(), 1);
        assert_eq!(plan.targets[0].window_id, 0);
        assert_eq!(plan.targets[0].app_name, "Google Chrome");
        assert!(plan.excluded_peer_ids.contains(&101));
    }

    #[test]
    fn plan_window_capture_drops_blocked_one_off_selection() {
        let live = vec![
            WindowInfo {
                id: 101,
                pid: 500,
                app_name: "Google Chrome".to_string(),
                title: "Personal".to_string(),
                x: 0,
                y: 0,
                width: 1200,
                height: 800,
                is_minimized: false,
                is_focused: true,
            },
            WindowInfo {
                id: 201,
                pid: 600,
                app_name: "Code".to_string(),
                title: "DeskLapse".to_string(),
                x: 50,
                y: 50,
                width: 1200,
                height: 800,
                is_minimized: false,
                is_focused: false,
            },
        ];
        let req = vec![
            SelectedWindowTarget {
                window_id: 101,
                app_name: "Google Chrome".to_string(),
                title: "Personal".to_string(),
            },
            SelectedWindowTarget {
                window_id: 201,
                app_name: "Code".to_string(),
                title: "DeskLapse".to_string(),
            },
        ];
        let blocked = vec![SelectedWindowTarget {
            window_id: 101,
            app_name: "Google Chrome".to_string(),
            title: "Personal".to_string(),
        }];

        let plan = plan_window_capture(&req, &[], &blocked, &live).expect("plan succeeds");
        assert_eq!(plan.targets.len(), 1);
        assert_eq!(plan.targets[0].window_id, 201);
        assert!(plan.excluded_peer_ids.contains(&101));

        // Blocking the sole one-off target yields an error.
        assert!(plan_window_capture(&[req[0].clone()], &[], &blocked, &live).is_err());
    }

    #[test]
    fn active_focus_blocked_foreground_waits_in_strict_and_falls_back_in_frontmost() {
        let candidates = vec![
            ActiveWindowCandidate {
                id: 101,
                pid: 500,
                is_minimized: false,
                is_focused: true,
                width: 1200,
                height: 800,
                matched_target_index: None,
            },
            ActiveWindowCandidate {
                id: 102,
                pid: 500,
                is_minimized: false,
                is_focused: false,
                width: 1200,
                height: 800,
                matched_target_index: Some(0),
            },
        ];
        let excluded_peer_ids = HashSet::from([101]);
        let probe = ActiveWindowProbe {
            foreground_window_ids: vec![101],
            foreground_pid: Some(500),
            pointer_action_window_ids: vec![101],
        };

        assert_eq!(
            resolve_active_window_live_index(
                &candidates,
                &excluded_peer_ids,
                &probe,
                WindowSelectionMode::ActiveOnlyStrict
            ),
            None
        );
        assert_eq!(
            resolve_active_window_live_index(
                &candidates,
                &excluded_peer_ids,
                &probe,
                WindowSelectionMode::ActiveOrFrontmost
            ),
            Some(1)
        );
    }
}
