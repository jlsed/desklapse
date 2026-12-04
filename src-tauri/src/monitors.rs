use crate::capture::rgba_to_thumbnail_data_url;
use crate::settings::PersistentMonitorSource;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

const THUMBNAIL_MAX_WIDTH: u32 = 400;
const THUMBNAIL_JPEG_QUALITY: u8 = 70;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub id: u32,
    pub device_name: String,
    pub friendly_name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f32,
    pub is_primary: bool,
    pub thumbnail_data_url: Option<String>,
}

/// Converts a display name (e.g. `\\.\DISPLAY1` or `Display #1`) into a safe folder segment.
pub fn sanitize_folder_segment(input: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut prev_underscore = false;

    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' {
            result.push(ch);
            prev_underscore = false;
        } else if !prev_underscore && !result.is_empty() {
            result.push('_');
            prev_underscore = true;
        }
    }

    while result.ends_with('_') {
        result.pop();
    }

    if result.is_empty() {
        "display".to_string()
    } else {
        result
    }
}

/// Resolves indices into `available` matching `requested_keys` in order,
/// or falls back to the primary monitor when `requested_keys` is empty.
pub fn select_matching_monitors<T, K, P>(
    available: &[T],
    requested_keys: &[String],
    key_fn: K,
    primary_fn: P,
) -> Vec<usize>
where
    K: Fn(&T) -> &str,
    P: Fn(&T) -> bool,
{
    if available.is_empty() {
        return Vec::new();
    }

    if requested_keys.is_empty() {
        let primary_idx = available.iter().position(&primary_fn).unwrap_or(0);
        return vec![primary_idx];
    }

    let mut chosen = Vec::new();
    for key in requested_keys {
        if let Some(idx) = available
            .iter()
            .enumerate()
            .find(|(idx, item)| !chosen.contains(idx) && key_fn(item) == key)
            .map(|(idx, _)| idx)
        {
            chosen.push(idx);
        }
    }
    chosen
}

#[derive(Debug, Clone)]
pub struct MonitorCapturePlan {
    pub session_monitors: Vec<MonitorInfo>,
    pub device_names: Vec<String>,
    pub labels: HashMap<String, String>,
    pub has_persistent: bool,
}

/// Plans display capture targets combining one-off selections and pinned monitors,
/// synthesizing placeholder `MonitorInfo` entries for disconnected pinned monitors.
pub fn plan_monitor_capture(
    requested_keys: &[String],
    pinned: &[PersistentMonitorSource],
    live: &[MonitorInfo],
) -> Result<MonitorCapturePlan, String> {
    if live.is_empty() && pinned.is_empty() {
        return Err("No active monitors detected for capture.".to_string());
    }

    let mut combined_keys = Vec::with_capacity(requested_keys.len() + pinned.len());
    let mut seen_keys = HashSet::new();
    for key in requested_keys {
        let trimmed = key.trim();
        if !trimmed.is_empty() && seen_keys.insert(trimmed.to_string()) {
            combined_keys.push(trimmed.to_string());
        }
    }
    for pin in pinned {
        let trimmed = pin.device_name.trim();
        if !trimmed.is_empty() && seen_keys.insert(trimmed.to_string()) {
            combined_keys.push(trimmed.to_string());
        }
    }

    let indices =
        select_matching_monitors(live, &combined_keys, |m| &m.device_name, |m| m.is_primary);
    if indices.is_empty() && pinned.is_empty() {
        return Err("None of the selected monitors are currently connected.".to_string());
    }

    let mut session_monitors: Vec<MonitorInfo> =
        indices.iter().map(|&idx| live[idx].clone()).collect();
    let mut connected_keys = HashSet::new();
    let mut labels = HashMap::new();
    for mon in &session_monitors {
        connected_keys.insert(mon.device_name.clone());
        labels.insert(mon.device_name.clone(), mon.friendly_name.clone());
    }

    for pin in pinned {
        let device = pin.device_name.trim();
        if device.is_empty() || connected_keys.contains(device) {
            continue;
        }
        let friendly = if pin.friendly_name.trim().is_empty() {
            device.to_string()
        } else {
            pin.friendly_name.trim().to_string()
        };
        labels
            .entry(device.to_string())
            .or_insert_with(|| friendly.clone());
        session_monitors.push(MonitorInfo {
            id: 0,
            device_name: device.to_string(),
            friendly_name: friendly,
            x: pin.x,
            y: pin.y,
            width: pin.width,
            height: pin.height,
            scale_factor: 1.0,
            is_primary: false,
            thumbnail_data_url: None,
        });
    }

    let device_names = session_monitors
        .iter()
        .map(|m| m.device_name.clone())
        .collect();

    Ok(MonitorCapturePlan {
        session_monitors,
        device_names,
        labels,
        has_persistent: !pinned.is_empty(),
    })
}

pub fn monitor_device_name(monitor: &xcap::Monitor) -> String {
    let id = monitor.id().unwrap_or(0);
    monitor
        .name()
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("display_{id}"))
}

pub fn monitor_friendly_name(monitor: &xcap::Monitor, fallback_device_name: &str) -> String {
    monitor
        .friendly_name()
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback_device_name.to_string())
}

/// Enumerates active OS displays and optionally captures downscaled JPEG preview thumbnails.
pub fn enumerate_monitors(include_thumbnails: bool) -> Result<Vec<MonitorInfo>, String> {
    let monitors =
        xcap::Monitor::all().map_err(|err| format!("Failed to enumerate monitors: {err}"))?;

    let mut infos = Vec::with_capacity(monitors.len());
    for monitor in monitors {
        let id = monitor.id().unwrap_or(0);
        let device_name = monitor_device_name(&monitor);
        let friendly_name = monitor_friendly_name(&monitor, &device_name);
        let x = monitor.x().unwrap_or(0);
        let y = monitor.y().unwrap_or(0);
        let width = monitor.width().unwrap_or(0);
        let height = monitor.height().unwrap_or(0);
        let scale_factor = monitor.scale_factor().unwrap_or(1.0);
        let is_primary = monitor.is_primary().unwrap_or(false);

        let thumbnail_data_url = if include_thumbnails {
            monitor.capture_image().ok().and_then(|img| {
                rgba_to_thumbnail_data_url(&img, THUMBNAIL_MAX_WIDTH, THUMBNAIL_JPEG_QUALITY).ok()
            })
        } else {
            None
        };

        infos.push(MonitorInfo {
            id,
            device_name,
            friendly_name,
            x,
            y,
            width,
            height,
            scale_factor,
            is_primary,
            thumbnail_data_url,
        });
    }

    infos.sort_by(|a, b| {
        b.is_primary
            .cmp(&a.is_primary)
            .then_with(|| a.x.cmp(&b.x))
            .then_with(|| a.y.cmp(&b.y))
            .then_with(|| a.device_name.cmp(&b.device_name))
    });

    Ok(infos)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeMonitor {
        key: &'static str,
        primary: bool,
    }

    #[test]
    fn sanitize_folder_segment_handles_os_display_names() {
        assert_eq!(sanitize_folder_segment(r"\\.\DISPLAY1"), "DISPLAY1");
        assert_eq!(sanitize_folder_segment("Display #1"), "Display_1");
        assert_eq!(sanitize_folder_segment("DP-2 (Primary)"), "DP-2_Primary");
        assert_eq!(sanitize_folder_segment("...///"), "display");
    }

    #[test]
    fn select_matching_monitors_falls_back_to_primary_when_empty() {
        let list = vec![
            FakeMonitor {
                key: "LEFT",
                primary: false,
            },
            FakeMonitor {
                key: "MAIN",
                primary: true,
            },
        ];

        let indices = select_matching_monitors(&list, &[], |m| m.key, |m| m.primary);
        assert_eq!(indices, vec![1]);
    }

    #[test]
    fn select_matching_monitors_preserves_order_and_skips_missing() {
        let list = vec![
            FakeMonitor {
                key: "A",
                primary: true,
            },
            FakeMonitor {
                key: "B",
                primary: false,
            },
            FakeMonitor {
                key: "C",
                primary: false,
            },
        ];
        let requested = vec![
            "C".to_string(),
            "MISSING".to_string(),
            "A".to_string(),
            "C".to_string(),
        ];

        let indices = select_matching_monitors(&list, &requested, |m| m.key, |m| m.primary);
        assert_eq!(indices, vec![2, 0]);
    }

    #[test]
    fn plan_monitor_capture_includes_disconnected_pins_as_placeholders() {
        let live = vec![MonitorInfo {
            id: 1,
            device_name: "DISPLAY1".to_string(),
            friendly_name: "Main Display".to_string(),
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            scale_factor: 1.0,
            is_primary: true,
            thumbnail_data_url: None,
        }];
        let pinned = vec![PersistentMonitorSource {
            device_name: "DISPLAY2".to_string(),
            friendly_name: "Studio Monitor".to_string(),
            x: 1920,
            y: 0,
            width: 2560,
            height: 1440,
        }];

        let plan = plan_monitor_capture(&["DISPLAY1".to_string()], &pinned, &live)
            .expect("plan includes connected and disconnected monitors");
        assert!(plan.has_persistent);
        assert_eq!(
            plan.device_names,
            vec!["DISPLAY1".to_string(), "DISPLAY2".to_string()]
        );
        assert_eq!(plan.session_monitors.len(), 2);
        assert_eq!(plan.session_monitors[1].id, 0);
        assert_eq!(plan.session_monitors[1].width, 2560);
        assert_eq!(plan.session_monitors[1].height, 1440);
        assert_eq!(
            plan.labels.get("DISPLAY2").map(String::as_str),
            Some("Studio Monitor")
        );
    }

    #[test]
    fn plan_monitor_capture_errors_only_without_pins() {
        assert!(plan_monitor_capture(&["MISSING".to_string()], &[], &[]).is_err());

        let live = vec![MonitorInfo {
            id: 1,
            device_name: "DISPLAY1".to_string(),
            friendly_name: "Main".to_string(),
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            scale_factor: 1.0,
            is_primary: true,
            thumbnail_data_url: None,
        }];
        assert!(plan_monitor_capture(&["MISSING".to_string()], &[], &live).is_err());

        let pinned = vec![PersistentMonitorSource {
            device_name: "DISPLAY2".to_string(),
            friendly_name: "Side".to_string(),
            x: 1920,
            y: 0,
            width: 1920,
            height: 1080,
        }];
        let plan =
            plan_monitor_capture(&[], &pinned, &live).expect("starts with disconnected pin");
        assert!(plan.has_persistent);
        assert_eq!(plan.device_names, vec!["DISPLAY2".to_string()]);

        let all_off_plan =
            plan_monitor_capture(&[], &pinned, &[]).expect("starts even with zero live displays");
        assert!(all_off_plan.has_persistent);
        assert_eq!(all_off_plan.device_names, vec!["DISPLAY2".to_string()]);
    }
}
