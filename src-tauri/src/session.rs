use crate::monitors::{MonitorInfo, sanitize_folder_segment};
use crate::settings::{
    CaptureRegion, CaptureTargetMode, ImageFormat, MultiMonitorMode, PersistentSources,
    ResolutionCap, SelectedWindowTarget,
};
use crate::windows::{TrackedWindowSlot, window_display_label};
use chrono::Local;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};

pub const SESSION_SCHEMA_VERSION: u32 = 1;
pub const FRAME_TIMESTAMPS_FILE: &str = "timestamps.tsv";
const SESSION_FILE_NAME: &str = "session.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionMonitorMeta {
    pub device_name: String,
    pub friendly_name: String,
    pub subfolder: Option<String>,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionWindowMeta {
    pub target_key: String,
    pub window_id: u32,
    pub app_name: String,
    pub title: String,
    pub subfolder: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionMetadata {
    pub version: u32,
    pub session_id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub multi_monitor_mode: MultiMonitorMode,
    pub image_format: ImageFormat,
    pub jpeg_quality: u8,
    pub interval_ms: u64,
    #[serde(default)]
    pub resolution_cap: ResolutionCap,
    #[serde(default)]
    pub target_mode: CaptureTargetMode,
    #[serde(default)]
    pub capture_region: Option<CaptureRegion>,
    pub monitors: Vec<SessionMonitorMeta>,
    #[serde(default)]
    pub windows: Vec<SessionWindowMeta>,
    #[serde(default)]
    pub persistent_sources: PersistentSources,
    pub frame_count: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub session_dir: String,
    pub session_id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub frame_count: u64,
    pub next_frame_index: u64,
    pub total_bytes: u64,
    pub multi_monitor_mode: MultiMonitorMode,
    pub image_format: ImageFormat,
    pub jpeg_quality: u8,
    pub interval_ms: u64,
    pub target_mode: CaptureTargetMode,
    pub capture_region: Option<CaptureRegion>,
    pub monitor_names: Vec<String>,
    pub monitor_device_names: Vec<String>,
    #[serde(default)]
    pub window_names: Vec<String>,
    #[serde(default)]
    pub resolution_cap: ResolutionCap,
    #[serde(default)]
    pub reference_width: Option<u32>,
    #[serde(default)]
    pub reference_height: Option<u32>,
    #[serde(default)]
    pub has_separate_subfolders: bool,
    #[serde(default)]
    pub persistent_sources: PersistentSources,
}

#[derive(Debug, Clone)]
pub struct ActiveSession {
    pub session_dir: PathBuf,
    pub metadata: SessionMetadata,
    pub next_frame_index: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Copy)]
pub struct CreateSessionParams<'a> {
    pub custom_name: Option<&'a str>,
    pub multi_monitor_mode: MultiMonitorMode,
    pub image_format: ImageFormat,
    pub jpeg_quality: u8,
    pub interval_ms: u64,
    pub resolution_cap: ResolutionCap,
    pub target_mode: CaptureTargetMode,
    pub capture_region: Option<&'a CaptureRegion>,
    pub monitors: &'a [MonitorInfo],
    pub windows: &'a [SelectedWindowTarget],
}

/// Formats a 1-based zero-padded frame filename such as `frame_000001.jpg`.
pub fn format_frame_filename(index: u64, format: ImageFormat) -> String {
    format!("frame_{index:06}.{}", format.extension())
}

/// Parses a `frame_NNNNNN.(jpg|jpeg|png)` filename into its 1-based numeric index.
pub fn parse_frame_index(file_name: &str) -> Option<u64> {
    let lower = file_name.to_ascii_lowercase();
    let rest = lower.strip_prefix("frame_")?;
    let digits = rest
        .strip_suffix(".jpg")
        .or_else(|| rest.strip_suffix(".jpeg"))
        .or_else(|| rest.strip_suffix(".png"))?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse::<u64>().ok()
}

fn is_windows_reserved_name(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

/// Sanitizes an optional user-provided session folder name, falling back to `session_<stamp>`.
pub fn sanitize_session_folder_name(custom_name: Option<&str>, now_local_stamp: &str) -> String {
    let default_name = format!("session_{now_local_stamp}");
    let Some(raw) = custom_name.map(str::trim).filter(|s| !s.is_empty()) else {
        return default_name;
    };

    let mut cleaned = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_control() || matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }

    let trimmed = cleaned.trim_matches(|c: char| c == ' ' || c == '.');
    if trimmed.is_empty() {
        return default_name;
    }

    if is_windows_reserved_name(trimmed) {
        format!("session_{trimmed}")
    } else {
        trimmed.to_string()
    }
}

/// Returns a non-colliding directory path under `base_dir` (`desired_name`, `desired_name_2`, ...).
pub fn unique_session_dir(base_dir: &Path, desired_name: &str) -> PathBuf {
    let candidate = base_dir.join(desired_name);
    if !candidate.exists() {
        return candidate;
    }

    let mut suffix = 2u32;
    loop {
        let next = base_dir.join(format!("{desired_name}_{suffix}"));
        if !next.exists() {
            return next;
        }
        suffix += 1;
    }
}

fn scan_directory_frames(dir: &Path) -> Result<(BTreeSet<u64>, u64), String> {
    let mut indices = BTreeSet::new();
    let mut bytes = 0u64;

    if !dir.exists() {
        return Ok((indices, bytes));
    }

    let entries = fs::read_dir(dir)
        .map_err(|err| format!("Failed to scan directory {}: {err}", dir.display()))?;
    for entry_res in entries {
        let entry = match entry_res {
            Ok(entry) => entry,
            Err(_) => continue,
        };
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if let Some(idx) = parse_frame_index(name) {
            indices.insert(idx);
            if let Ok(meta) = entry.metadata() {
                bytes = bytes.saturating_add(meta.len());
            }
        }
    }

    Ok((indices, bytes))
}

/// Returns `true` when `name` is a DeskLapse per-source subfolder (`monitor_*`, `app_*`, `region_*`).
pub fn is_session_subfolder_name(name: &str) -> bool {
    name.starts_with("monitor_") || name.starts_with("app_") || name.starts_with("region_")
}

/// Scales `(width, height)` proportionally so its short edge does not exceed `cap`. Never upscales.
pub fn cap_dimensions_for_resolution(width: u32, height: u32, cap: ResolutionCap) -> (u32, u32) {
    let Some(max_short_edge) = cap.max_short_edge() else {
        return (width, height);
    };
    let short_edge = width.min(height);
    if short_edge == 0 || short_edge <= max_short_edge {
        return (width, height);
    }
    let scale = f64::from(max_short_edge) / f64::from(short_edge);
    let target_w = (f64::from(width) * scale).round().max(1.0) as u32;
    let target_h = (f64::from(height) * scale).round().max(1.0) as u32;
    (target_w, target_h)
}

/// Returns `true` when the session uses per-source subfolders rather than root timeline frames.
pub fn session_uses_separate_subfolders(session_dir: &Path, metadata: &SessionMetadata) -> bool {
    if metadata.multi_monitor_mode != MultiMonitorMode::Separate {
        return false;
    }
    if metadata.monitors.iter().any(|m| m.subfolder.is_some())
        || metadata.windows.iter().any(|w| w.subfolder.is_some())
    {
        return true;
    }
    let Ok(entries) = fs::read_dir(session_dir) else {
        return false;
    };
    for entry_res in entries {
        let Ok(entry) = entry_res else {
            continue;
        };
        let path = entry.path();
        if path.is_dir()
            && let Some(name) = path.file_name().and_then(|n| n.to_str())
            && is_session_subfolder_name(name)
        {
            return true;
        }
    }
    false
}

/// Probes the existing reference frame size of a session (first readable root frame, or saved crop/monitors).
pub fn probe_session_reference_dimensions(
    session_dir: &Path,
    metadata: &SessionMetadata,
    uses_separate_subfolders: bool,
) -> Option<(u32, u32)> {
    if !uses_separate_subfolders {
        if let Ok(entries) = fs::read_dir(session_dir) {
            let mut numbered: Vec<(u64, PathBuf)> = Vec::new();
            for entry_res in entries {
                let Ok(entry) = entry_res else {
                    continue;
                };
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                if let Some(name) = path.file_name().and_then(|n| n.to_str())
                    && let Some(idx) = parse_frame_index(name)
                {
                    numbered.push((idx, path));
                }
            }
            numbered.sort_by_key(|(idx, _)| *idx);
            for (_, path) in numbered {
                if let Ok((w, h)) = image::image_dimensions(&path)
                    && w > 0
                    && h > 0
                {
                    return Some((w, h));
                }
            }
        }

        if let Some(region) = &metadata.capture_region
            && region.width > 0
            && region.height > 0
        {
            let (w, h) = cap_dimensions_for_resolution(
                region.width,
                region.height,
                metadata.resolution_cap,
            );
            if w > 0 && h > 0 {
                return Some((w, h));
            }
        }

        if metadata.target_mode == CaptureTargetMode::Monitors && !metadata.monitors.is_empty() {
            let mut min_x = i64::MAX;
            let mut min_y = i64::MAX;
            let mut max_x = i64::MIN;
            let mut max_y = i64::MIN;
            for monitor in &metadata.monitors {
                if monitor.width == 0 || monitor.height == 0 {
                    continue;
                }
                let x0 = i64::from(monitor.x);
                let y0 = i64::from(monitor.y);
                min_x = min_x.min(x0);
                min_y = min_y.min(y0);
                max_x = max_x.max(x0.saturating_add(i64::from(monitor.width)));
                max_y = max_y.max(y0.saturating_add(i64::from(monitor.height)));
            }
            if max_x > min_x && max_y > min_y {
                let raw_w = u32::try_from(max_x - min_x).unwrap_or(0);
                let raw_h = u32::try_from(max_y - min_y).unwrap_or(0);
                if raw_w > 0 && raw_h > 0 {
                    return Some(cap_dimensions_for_resolution(
                        raw_w,
                        raw_h,
                        metadata.resolution_cap,
                    ));
                }
            }
        }

        return None;
    }

    metadata
        .capture_region
        .as_ref()
        .filter(|r| r.width > 0 && r.height > 0)
        .map(|r| cap_dimensions_for_resolution(r.width, r.height, metadata.resolution_cap))
}

/// Scans frame files on disk to return `(max_frame_index, frame_tick_count, total_bytes)`.
pub fn scan_session_disk_state(
    session_dir: &Path,
    mode: MultiMonitorMode,
) -> Result<(u64, u64, u64), String> {
    if !session_dir.exists() {
        return Ok((0, 0, 0));
    }

    if mode == MultiMonitorMode::Separate {
        let mut all_indices = BTreeSet::new();
        let mut total_bytes = 0u64;
        let mut found_monitor_subdir = false;

        let entries = fs::read_dir(session_dir).map_err(|err| {
            format!(
                "Failed to scan session directory {}: {err}",
                session_dir.display()
            )
        })?;
        for entry_res in entries {
            let entry = match entry_res {
                Ok(entry) => entry,
                Err(_) => continue,
            };
            let path = entry.path();
            if path.is_dir()
                && let Some(name) = path.file_name().and_then(|n| n.to_str())
                && is_session_subfolder_name(name)
            {
                found_monitor_subdir = true;
                let (sub_indices, sub_bytes) = scan_directory_frames(&path)?;
                all_indices.extend(sub_indices);
                total_bytes = total_bytes.saturating_add(sub_bytes);
            }
        }

        if found_monitor_subdir {
            let max_idx = all_indices.last().copied().unwrap_or(0);
            let tick_count = all_indices.len() as u64;
            return Ok((max_idx, tick_count, total_bytes));
        }
    }

    let (indices, bytes) = scan_directory_frames(session_dir)?;
    let max_idx = indices.last().copied().unwrap_or(0);
    let tick_count = indices.len() as u64;
    Ok((max_idx, tick_count, bytes))
}

/// Atomically writes `session.json` inside `session_dir`.
pub fn write_session_metadata(
    session_dir: &Path,
    metadata: &SessionMetadata,
) -> Result<(), String> {
    fs::create_dir_all(session_dir).map_err(|err| {
        format!(
            "Failed to create session directory {}: {err}",
            session_dir.display()
        )
    })?;

    let target = session_dir.join(SESSION_FILE_NAME);
    let tmp = session_dir.join("session.json.tmp");
    let json = serde_json::to_string_pretty(metadata)
        .map_err(|err| format!("Failed to serialize session metadata: {err}"))?;

    fs::write(&tmp, json).map_err(|err| {
        format!(
            "Failed to write temporary session metadata {}: {err}",
            tmp.display()
        )
    })?;
    fs::rename(&tmp, &target).map_err(|err| {
        format!(
            "Failed to save session metadata {}: {err}",
            target.display()
        )
    })?;

    Ok(())
}

/// Appends `<frame_index>\t<captured_at_iso>\n` to `<session_dir>/timestamps.tsv`.
pub fn append_frame_timestamp(
    session_dir: &Path,
    frame_index: u64,
    captured_at_iso: &str,
) -> Result<(), String> {
    let clean_iso: String = captured_at_iso
        .chars()
        .filter(|&c| !matches!(c, '\r' | '\n' | '\t'))
        .collect();
    let trimmed = clean_iso.trim();
    if trimmed.is_empty() {
        return Ok(());
    }

    fs::create_dir_all(session_dir).map_err(|err| {
        format!(
            "Failed to create session directory {}: {err}",
            session_dir.display()
        )
    })?;

    let path = session_dir.join(FRAME_TIMESTAMPS_FILE);
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|err| format!("Failed to open timestamp sidecar {}: {err}", path.display()))?;

    writeln!(file, "{frame_index}\t{trimmed}").map_err(|err| {
        format!(
            "Failed to append timestamp sidecar {}: {err}",
            path.display()
        )
    })
}

/// Loads per-frame ISO timestamps from `<session_dir>/timestamps.tsv`, ignoring malformed lines.
pub fn load_frame_timestamps(session_dir: &Path) -> HashMap<u64, String> {
    let path = session_dir.join(FRAME_TIMESTAMPS_FILE);
    let Ok(file) = fs::File::open(&path) else {
        return HashMap::new();
    };
    let reader = BufReader::new(file);
    let mut map = HashMap::new();
    for line in reader.lines().map_while(Result::ok) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some((idx_str, ts_str)) = trimmed.split_once('\t') else {
            continue;
        };
        let Ok(idx) = idx_str.trim().parse::<u64>() else {
            continue;
        };
        let ts = ts_str.trim();
        if !ts.is_empty() {
            map.insert(idx, ts.to_string());
        }
    }
    map
}

/// Reads and parses `session.json` inside `session_dir`.
pub fn read_session_metadata(session_dir: &Path) -> Result<SessionMetadata, String> {
    let target = session_dir.join(SESSION_FILE_NAME);
    let content = fs::read_to_string(&target).map_err(|err| {
        format!(
            "Failed to read session metadata {}: {err}",
            target.display()
        )
    })?;
    serde_json::from_str::<SessionMetadata>(&content).map_err(|err| {
        format!(
            "Failed to parse session metadata {}: {err}",
            target.display()
        )
    })
}

/// Creates a brand-new capture session directory (and monitor/app subfolders when `Separate`).
pub fn create_session(
    base_dir: &Path,
    params: CreateSessionParams<'_>,
) -> Result<ActiveSession, String> {
    if params.target_mode == CaptureTargetMode::Windows {
        if params.windows.is_empty() {
            return Err("Cannot create window capture session without at least one window.".to_string());
        }
    } else if params.monitors.is_empty() {
        return Err("Cannot create capture session without at least one monitor.".to_string());
    }

    fs::create_dir_all(base_dir).map_err(|err| {
        format!(
            "Failed to create sessions base directory {}: {err}",
            base_dir.display()
        )
    })?;

    let now = Local::now();
    let stamp = now.format("%Y-%m-%d_%H-%M-%S").to_string();
    let iso_now = now.to_rfc3339();
    let folder_name = sanitize_session_folder_name(params.custom_name, &stamp);
    let session_dir = unique_session_dir(base_dir, &folder_name);
    fs::create_dir_all(&session_dir).map_err(|err| {
        format!(
            "Failed to create session directory {}: {err}",
            session_dir.display()
        )
    })?;

    let session_id = session_dir
        .file_name()
        .and_then(|n| n.to_str())
        .map(ToString::to_string)
        .unwrap_or_else(|| folder_name.clone());

    let display_name = params
        .custom_name
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| session_id.clone());

    let mut monitor_metas = Vec::new();
    let mut window_metas = Vec::new();

    let use_subfolders = match params.target_mode {
        CaptureTargetMode::Windows => {
            params.multi_monitor_mode == MultiMonitorMode::Separate && params.windows.len() > 1
        }
        CaptureTargetMode::Monitors => {
            params.multi_monitor_mode == MultiMonitorMode::Separate && params.monitors.len() > 1
        }
        CaptureTargetMode::Region => false,
    };
    let effective_multi_monitor_mode = if use_subfolders {
        MultiMonitorMode::Separate
    } else {
        MultiMonitorMode::Stitched
    };

    if params.target_mode == CaptureTargetMode::Windows {
        window_metas.reserve(params.windows.len());

        for (idx, win) in params.windows.iter().enumerate() {
            let base_label = if !win.app_name.trim().is_empty() {
                win.app_name.as_str()
            } else {
                win.title.as_str()
            };
            let target_key = format!("app_{}_{}", idx + 1, sanitize_folder_segment(base_label));
            let subfolder = if use_subfolders {
                fs::create_dir_all(session_dir.join(&target_key)).map_err(|err| {
                    format!("Failed to create app subfolder {target_key}: {err}")
                })?;
                Some(target_key.clone())
            } else {
                None
            };

            window_metas.push(SessionWindowMeta {
                target_key,
                window_id: win.window_id,
                app_name: win.app_name.clone(),
                title: win.title.clone(),
                subfolder,
            });
        }
    } else {
        monitor_metas.reserve(params.monitors.len());

        for (idx, monitor) in params.monitors.iter().enumerate() {
            let subfolder = if use_subfolders {
                let sub = format!(
                    "monitor_{}_{}",
                    idx + 1,
                    sanitize_folder_segment(&monitor.device_name)
                );
                fs::create_dir_all(session_dir.join(&sub)).map_err(|err| {
                    format!("Failed to create monitor subfolder {sub}: {err}")
                })?;
                Some(sub)
            } else {
                None
            };

            monitor_metas.push(SessionMonitorMeta {
                device_name: monitor.device_name.clone(),
                friendly_name: monitor.friendly_name.clone(),
                subfolder,
                x: monitor.x,
                y: monitor.y,
                width: monitor.width,
                height: monitor.height,
            });
        }
    }

    let metadata = SessionMetadata {
        version: SESSION_SCHEMA_VERSION,
        session_id,
        name: display_name,
        created_at: iso_now.clone(),
        updated_at: iso_now,
        multi_monitor_mode: effective_multi_monitor_mode,
        image_format: params.image_format,
        jpeg_quality: params.jpeg_quality,
        interval_ms: params.interval_ms,
        resolution_cap: params.resolution_cap,
        target_mode: params.target_mode,
        capture_region: params.capture_region.cloned(),
        monitors: monitor_metas,
        windows: window_metas,
        persistent_sources: PersistentSources::default(),
        frame_count: 0,
        total_bytes: 0,
    };

    write_session_metadata(&session_dir, &metadata)?;

    Ok(ActiveSession {
        session_dir,
        metadata,
        next_frame_index: 1,
        total_bytes: 0,
    })
}

/// Target payload applied when resuming an existing session dynamically.
#[derive(Debug, Clone, Copy)]
pub enum ResumeTargetInput<'a> {
    Monitors(&'a [MonitorInfo]),
    Region {
        monitor: &'a MonitorInfo,
        region: &'a CaptureRegion,
    },
    Windows(&'a [SelectedWindowTarget]),
}

/// Resolved target metadata & subfolder keys after updating a resumed session.
#[derive(Debug, Clone)]
pub struct AppliedResumeTarget {
    #[cfg_attr(not(test), allow(dead_code))]
    pub use_separate_subfolders: bool,
    pub window_slots: Vec<TrackedWindowSlot>,
    pub region_source_key: Option<String>,
    pub friendly_names: Vec<String>,
}

fn collect_used_subfolder_keys(session_dir: &Path, metadata: &SessionMetadata) -> HashSet<String> {
    let mut keys = HashSet::new();
    for mon in &metadata.monitors {
        if let Some(sub) = &mon.subfolder {
            keys.insert(sub.clone());
        }
    }
    for win in &metadata.windows {
        keys.insert(win.target_key.clone());
        if let Some(sub) = &win.subfolder {
            keys.insert(sub.clone());
        }
    }
    if let Ok(entries) = fs::read_dir(session_dir) {
        for entry_res in entries {
            let Ok(entry) = entry_res else {
                continue;
            };
            let path = entry.path();
            if path.is_dir()
                && let Some(name) = path.file_name().and_then(|n| n.to_str())
                && is_session_subfolder_name(name)
            {
                keys.insert(name.to_string());
            }
        }
    }
    keys
}

fn allocate_unique_subfolder(
    session_dir: &Path,
    prefix: &str,
    raw_label: &str,
    used_keys: &mut HashSet<String>,
) -> String {
    let sanitized = sanitize_folder_segment(raw_label);
    let prefix_tag = format!("{prefix}_");
    let existing_prefix_count = used_keys
        .iter()
        .filter(|k| k.starts_with(&prefix_tag))
        .count();
    let mut idx = existing_prefix_count + 1;
    loop {
        let candidate = format!("{prefix}_{idx}_{sanitized}");
        if !used_keys.contains(&candidate) && !session_dir.join(&candidate).exists() {
            used_keys.insert(candidate.clone());
            return candidate;
        }
        idx += 1;
    }
}

/// Applies new capture target(s) to a resumed session while keeping its folder layout,
/// image format, and any saved `capture_region` intact.
pub fn apply_resume_target_to_session(
    session: &mut ActiveSession,
    input: ResumeTargetInput<'_>,
    interval_ms: u64,
    jpeg_quality: u8,
    resolution_cap: ResolutionCap,
) -> Result<AppliedResumeTarget, String> {
    let use_separate_subfolders =
        session_uses_separate_subfolders(&session.session_dir, &session.metadata);

    session.metadata.multi_monitor_mode = if use_separate_subfolders {
        MultiMonitorMode::Separate
    } else {
        MultiMonitorMode::Stitched
    };
    session.metadata.jpeg_quality = jpeg_quality;
    session.metadata.interval_ms = interval_ms;
    session.metadata.resolution_cap = resolution_cap;
    session.metadata.updated_at = Local::now().to_rfc3339();

    let mut used_keys = if use_separate_subfolders {
        collect_used_subfolder_keys(&session.session_dir, &session.metadata)
    } else {
        HashSet::new()
    };

    let mut window_slots = Vec::new();
    let mut region_source_key = None;
    let friendly_names: Vec<String>;

    match input {
        ResumeTargetInput::Windows(resolved_windows) => {
            session.metadata.target_mode = CaptureTargetMode::Windows;
            friendly_names = resolved_windows
                .iter()
                .map(|w| window_display_label(&w.app_name, &w.title))
                .collect();

            if !use_separate_subfolders {
                let mut window_metas = Vec::with_capacity(resolved_windows.len());
                window_slots.reserve(resolved_windows.len());
                for (idx, win) in resolved_windows.iter().enumerate() {
                    let base_label = if !win.app_name.trim().is_empty() {
                        win.app_name.as_str()
                    } else {
                        win.title.as_str()
                    };
                    let target_key =
                        format!("app_{}_{}", idx + 1, sanitize_folder_segment(base_label));
                    window_metas.push(SessionWindowMeta {
                        target_key: target_key.clone(),
                        window_id: win.window_id,
                        app_name: win.app_name.clone(),
                        title: win.title.clone(),
                        subfolder: None,
                    });
                    window_slots.push(TrackedWindowSlot {
                        target_key,
                        target: win.clone(),
                        persistent: false,
                    });
                }
                session.metadata.windows = window_metas;
            } else {
                let mut claimed: HashSet<usize> = HashSet::new();
                for win in resolved_windows {
                    let win_app = win.app_name.trim();
                    let win_title = win.title.trim();

                    let matched_idx = session
                        .metadata
                        .windows
                        .iter()
                        .enumerate()
                        .find(|(idx, existing)| {
                            !claimed.contains(idx)
                                && existing.subfolder.is_some()
                                && win.window_id != 0
                                && existing.window_id == win.window_id
                        })
                        .map(|(idx, _)| idx)
                        .or_else(|| {
                            if win_app.is_empty() {
                                return None;
                            }
                            session
                                .metadata
                                .windows
                                .iter()
                                .enumerate()
                                .find(|(idx, existing)| {
                                    !claimed.contains(idx)
                                        && existing.subfolder.is_some()
                                        && existing.app_name.trim().eq_ignore_ascii_case(win_app)
                                        && existing.title.trim().eq_ignore_ascii_case(win_title)
                                })
                                .map(|(idx, _)| idx)
                        })
                        .or_else(|| {
                            if win_app.is_empty() {
                                return None;
                            }
                            let app_matches: Vec<usize> = session
                                .metadata
                                .windows
                                .iter()
                                .enumerate()
                                .filter(|(idx, existing)| {
                                    !claimed.contains(idx)
                                        && existing.subfolder.is_some()
                                        && existing.app_name.trim().eq_ignore_ascii_case(win_app)
                                })
                                .map(|(idx, _)| idx)
                                .collect();
                            if app_matches.len() == 1 {
                                Some(app_matches[0])
                            } else {
                                None
                            }
                        });

                    if let Some(idx) = matched_idx {
                        claimed.insert(idx);
                        let existing = &mut session.metadata.windows[idx];
                        existing.window_id = win.window_id;
                        existing.app_name = win.app_name.clone();
                        if !win.title.is_empty() {
                            existing.title = win.title.clone();
                        }
                        let sub = existing
                            .subfolder
                            .clone()
                            .expect("matched entry guaranteed to have subfolder");
                        fs::create_dir_all(session.session_dir.join(&sub)).map_err(|err| {
                            format!("Failed to create app subfolder {sub}: {err}")
                        })?;
                        window_slots.push(TrackedWindowSlot {
                            target_key: existing.target_key.clone(),
                            target: win.clone(),
                            persistent: false,
                        });
                    } else {
                        let base_label = if !win_app.is_empty() {
                            win_app
                        } else {
                            win_title
                        };
                        let sub = allocate_unique_subfolder(
                            &session.session_dir,
                            "app",
                            base_label,
                            &mut used_keys,
                        );
                        fs::create_dir_all(session.session_dir.join(&sub)).map_err(|err| {
                            format!("Failed to create app subfolder {sub}: {err}")
                        })?;
                        session.metadata.windows.push(SessionWindowMeta {
                            target_key: sub.clone(),
                            window_id: win.window_id,
                            app_name: win.app_name.clone(),
                            title: win.title.clone(),
                            subfolder: Some(sub.clone()),
                        });
                        window_slots.push(TrackedWindowSlot {
                            target_key: sub,
                            target: win.clone(),
                            persistent: false,
                        });
                    }
                }
            }
        }
        ResumeTargetInput::Monitors(selected_infos) => {
            session.metadata.target_mode = CaptureTargetMode::Monitors;
            friendly_names = selected_infos
                .iter()
                .map(|m| m.friendly_name.clone())
                .collect();

            if !use_separate_subfolders {
                session.metadata.monitors = selected_infos
                    .iter()
                    .map(|m| SessionMonitorMeta {
                        device_name: m.device_name.clone(),
                        friendly_name: m.friendly_name.clone(),
                        subfolder: None,
                        x: m.x,
                        y: m.y,
                        width: m.width,
                        height: m.height,
                    })
                    .collect();
            } else {
                for mon in selected_infos {
                    if let Some(existing) = session
                        .metadata
                        .monitors
                        .iter_mut()
                        .find(|m| m.device_name == mon.device_name && m.subfolder.is_some())
                    {
                        existing.friendly_name = mon.friendly_name.clone();
                        existing.x = mon.x;
                        existing.y = mon.y;
                        existing.width = mon.width;
                        existing.height = mon.height;
                        let sub = existing
                            .subfolder
                            .as_ref()
                            .expect("checked subfolder is_some");
                        fs::create_dir_all(session.session_dir.join(sub)).map_err(|err| {
                            format!("Failed to create monitor subfolder {sub}: {err}")
                        })?;
                    } else {
                        let sub = allocate_unique_subfolder(
                            &session.session_dir,
                            "monitor",
                            &mon.device_name,
                            &mut used_keys,
                        );
                        fs::create_dir_all(session.session_dir.join(&sub)).map_err(|err| {
                            format!("Failed to create monitor subfolder {sub}: {err}")
                        })?;
                        session.metadata.monitors.push(SessionMonitorMeta {
                            device_name: mon.device_name.clone(),
                            friendly_name: mon.friendly_name.clone(),
                            subfolder: Some(sub),
                            x: mon.x,
                            y: mon.y,
                            width: mon.width,
                            height: mon.height,
                        });
                    }
                }
            }
        }
        ResumeTargetInput::Region { monitor, region } => {
            session.metadata.target_mode = CaptureTargetMode::Region;
            session.metadata.capture_region = Some(region.clone());
            let label = format!(
                "{} ({}×{})",
                monitor.friendly_name, region.width, region.height
            );
            friendly_names = vec![label.clone()];

            if !use_separate_subfolders {
                session.metadata.monitors = vec![SessionMonitorMeta {
                    device_name: monitor.device_name.clone(),
                    friendly_name: monitor.friendly_name.clone(),
                    subfolder: None,
                    x: monitor.x,
                    y: monitor.y,
                    width: monitor.width,
                    height: monitor.height,
                }];
            } else {
                let mon_suffix = format!("_{}", sanitize_folder_segment(&monitor.device_name));
                if let Some(existing) = session.metadata.monitors.iter_mut().find(|m| {
                    m.subfolder.as_deref().is_some_and(|s| {
                        s.starts_with("region_") && s.ends_with(&mon_suffix)
                    }) && m.x == region.x as i32
                        && m.y == region.y as i32
                        && m.width == region.width
                        && m.height == region.height
                }) {
                    existing.friendly_name = label;
                    let sub = existing
                        .subfolder
                        .clone()
                        .expect("checked subfolder is_some");
                    fs::create_dir_all(session.session_dir.join(&sub)).map_err(|err| {
                        format!("Failed to create region subfolder {sub}: {err}")
                    })?;
                    region_source_key = Some(sub);
                } else {
                    let sub = allocate_unique_subfolder(
                        &session.session_dir,
                        "region",
                        &monitor.device_name,
                        &mut used_keys,
                    );
                    fs::create_dir_all(session.session_dir.join(&sub)).map_err(|err| {
                        format!("Failed to create region subfolder {sub}: {err}")
                    })?;
                    session.metadata.monitors.push(SessionMonitorMeta {
                        device_name: sub.clone(),
                        friendly_name: label,
                        subfolder: Some(sub.clone()),
                        x: region.x as i32,
                        y: region.y as i32,
                        width: region.width,
                        height: region.height,
                    });
                    region_source_key = Some(sub);
                }
            }
        }
    }

    write_session_metadata(&session.session_dir, &session.metadata)?;

    Ok(AppliedResumeTarget {
        use_separate_subfolders,
        window_slots,
        region_source_key,
        friendly_names,
    })
}

/// Opens an existing session folder for resuming, scanning disk frames for crash safety.
pub fn open_session_for_resume(session_dir: &Path) -> Result<ActiveSession, String> {
    if !session_dir.is_dir() {
        return Err(format!(
            "Session folder does not exist: {}",
            session_dir.display()
        ));
    }

    let mut metadata = read_session_metadata(session_dir)?;

    for monitor in &metadata.monitors {
        if let Some(sub) = &monitor.subfolder {
            let sub_path = session_dir.join(sub);
            if !sub_path.exists() {
                fs::create_dir_all(&sub_path).map_err(|err| {
                    format!(
                        "Failed to restore monitor subfolder {}: {err}",
                        sub_path.display()
                    )
                })?;
            }
        }
    }

    for window in &metadata.windows {
        if let Some(sub) = &window.subfolder {
            let sub_path = session_dir.join(sub);
            if !sub_path.exists() {
                fs::create_dir_all(&sub_path).map_err(|err| {
                    format!(
                        "Failed to restore app subfolder {}: {err}",
                        sub_path.display()
                    )
                })?;
            }
        }
    }

    let use_separate = session_uses_separate_subfolders(session_dir, &metadata);
    let scan_mode = if use_separate {
        MultiMonitorMode::Separate
    } else {
        MultiMonitorMode::Stitched
    };
    let (max_idx, tick_count, total_bytes) = scan_session_disk_state(session_dir, scan_mode)?;

    metadata.frame_count = tick_count;
    metadata.total_bytes = total_bytes;
    metadata.updated_at = Local::now().to_rfc3339();

    Ok(ActiveSession {
        session_dir: session_dir.to_path_buf(),
        metadata,
        next_frame_index: max_idx.saturating_add(1),
        total_bytes,
    })
}

/// Lists recent capture sessions found under `base_dir`, sorted newest-first.
pub fn list_recent_sessions(base_dir: &Path, limit: usize) -> Result<Vec<SessionSummary>, String> {
    if !base_dir.exists() {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(base_dir).map_err(|err| {
        format!(
            "Failed to read sessions directory {}: {err}",
            base_dir.display()
        )
    })?;

    let mut summaries = Vec::new();
    for entry_res in entries {
        let entry = match entry_res {
            Ok(entry) => entry,
            Err(_) => continue,
        };
        let path = entry.path();
        if !path.is_dir() || !path.join(SESSION_FILE_NAME).is_file() {
            continue;
        }

        let Ok(metadata) = read_session_metadata(&path) else {
            continue;
        };

        let has_separate_subfolders = session_uses_separate_subfolders(&path, &metadata);
        let effective_mode = if has_separate_subfolders {
            MultiMonitorMode::Separate
        } else {
            MultiMonitorMode::Stitched
        };

        let (max_idx, tick_count, total_bytes) = scan_session_disk_state(&path, effective_mode)
            .unwrap_or((metadata.frame_count, metadata.frame_count, metadata.total_bytes));

        let (reference_width, reference_height) =
            match probe_session_reference_dimensions(&path, &metadata, has_separate_subfolders) {
                Some((w, h)) => (Some(w), Some(h)),
                None => (None, None),
            };

        summaries.push(SessionSummary {
            session_dir: path.to_string_lossy().into_owned(),
            session_id: metadata.session_id,
            name: metadata.name,
            created_at: metadata.created_at,
            updated_at: metadata.updated_at,
            frame_count: tick_count,
            next_frame_index: max_idx.saturating_add(1),
            total_bytes,
            multi_monitor_mode: effective_mode,
            image_format: metadata.image_format,
            jpeg_quality: metadata.jpeg_quality,
            interval_ms: metadata.interval_ms,
            target_mode: metadata.target_mode,
            capture_region: metadata.capture_region,
            monitor_names: metadata
                .monitors
                .iter()
                .map(|m| m.friendly_name.clone())
                .collect(),
            monitor_device_names: metadata
                .monitors
                .iter()
                .map(|m| m.device_name.clone())
                .collect(),
            window_names: metadata
                .windows
                .iter()
                .map(|w| window_display_label(&w.app_name, &w.title))
                .collect(),
            resolution_cap: metadata.resolution_cap,
            reference_width,
            reference_height,
            has_separate_subfolders,
            persistent_sources: metadata.persistent_sources,
        });
    }

    summaries.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| b.created_at.cmp(&a.created_at))
            .then_with(|| b.session_id.cmp(&a.session_id))
    });
    summaries.truncate(limit);

    Ok(summaries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_test_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock before unix epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("desklapse_session_{label}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn sample_monitors(count: usize) -> Vec<MonitorInfo> {
        (0..count)
            .map(|idx| MonitorInfo {
                id: (idx + 1) as u32,
                device_name: format!(r"\\.\DISPLAY{}", idx + 1),
                friendly_name: format!("Monitor {}", idx + 1),
                x: (idx as i32) * 1920,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
                is_primary: idx == 0,
                thumbnail_data_url: None,
            })
            .collect()
    }

    #[test]
    fn formats_and_parses_frame_filenames() {
        assert_eq!(
            format_frame_filename(1, ImageFormat::Jpeg),
            "frame_000001.jpg"
        );
        assert_eq!(
            format_frame_filename(42, ImageFormat::Png),
            "frame_000042.png"
        );

        assert_eq!(parse_frame_index("frame_000001.jpg"), Some(1));
        assert_eq!(parse_frame_index("FRAME_001234.JPEG"), Some(1234));
        assert_eq!(parse_frame_index("frame_000009.png"), Some(9));
        assert_eq!(parse_frame_index("frame_abc.jpg"), None);
        assert_eq!(parse_frame_index("session.json"), None);
    }

    #[test]
    fn sanitize_and_unique_session_dir_handles_collisions() {
        let dir = temp_test_dir("unique");
        assert_eq!(
            sanitize_session_folder_name(None, "2026-11-20_10-00-00"),
            "session_2026-11-20_10-00-00"
        );
        assert_eq!(
            sanitize_session_folder_name(Some("My: Work/Session*"), "stamp"),
            "My_ Work_Session_"
        );
        assert_eq!(sanitize_session_folder_name(Some("CON"), "stamp"), "session_CON");

        let first = unique_session_dir(&dir, "demo");
        assert_eq!(first, dir.join("demo"));
        fs::create_dir_all(&first).expect("create first");

        let second = unique_session_dir(&dir, "demo");
        assert_eq!(second, dir.join("demo_2"));
        fs::create_dir_all(&second).expect("create second");

        let third = unique_session_dir(&dir, "demo");
        assert_eq!(third, dir.join("demo_3"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn crash_safe_resume_scans_disk_beyond_stale_metadata_for_stitched_and_separate() {
        let dir = temp_test_dir("resume");
        let monitors = sample_monitors(2);

        // Stitched layout with 3 frames on disk while metadata still says 1
        let stitched = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Stitched Run"),
                multi_monitor_mode: MultiMonitorMode::Stitched,
                image_format: ImageFormat::Jpeg,
                jpeg_quality: 85,
                interval_ms: 2000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Monitors,
                capture_region: None,
                monitors: &monitors,
                windows: &[],
            },
        )
        .expect("create stitched");
        fs::write(stitched.session_dir.join("frame_000001.jpg"), b"abc").expect("f1");
        fs::write(stitched.session_dir.join("frame_000002.jpg"), b"abcd").expect("f2");
        fs::write(stitched.session_dir.join("frame_000004.jpg"), b"abcde").expect("f4");

        let resumed_stitched =
            open_session_for_resume(&stitched.session_dir).expect("resume stitched");
        assert_eq!(resumed_stitched.next_frame_index, 5);
        assert_eq!(resumed_stitched.metadata.frame_count, 3);
        assert_eq!(resumed_stitched.total_bytes, 12);

        // Separate layout with monitor subfolders
        let separate = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Separate Run"),
                multi_monitor_mode: MultiMonitorMode::Separate,
                image_format: ImageFormat::Png,
                jpeg_quality: 85,
                interval_ms: 5000,
                resolution_cap: ResolutionCap::Max1080p,
                target_mode: CaptureTargetMode::Monitors,
                capture_region: None,
                monitors: &monitors,
                windows: &[],
            },
        )
        .expect("create separate");
        let sub1 = separate
            .session_dir
            .join(separate.metadata.monitors[0].subfolder.as_ref().unwrap());
        let sub2 = separate
            .session_dir
            .join(separate.metadata.monitors[1].subfolder.as_ref().unwrap());
        fs::write(sub1.join("frame_000001.png"), b"1234").expect("s1f1");
        fs::write(sub1.join("frame_000002.png"), b"12345").expect("s1f2");
        fs::write(sub2.join("frame_000001.png"), b"12").expect("s2f1");

        let resumed_separate =
            open_session_for_resume(&separate.session_dir).expect("resume separate");
        assert_eq!(resumed_separate.next_frame_index, 3);
        assert_eq!(resumed_separate.metadata.frame_count, 2);
        assert_eq!(resumed_separate.total_bytes, 11);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn list_recent_sessions_sorts_newest_first_and_respects_limit() {
        let dir = temp_test_dir("list");
        let monitors = sample_monitors(1);

        let s1 = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Older"),
                multi_monitor_mode: MultiMonitorMode::Stitched,
                image_format: ImageFormat::Jpeg,
                jpeg_quality: 85,
                interval_ms: 2000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Monitors,
                capture_region: None,
                monitors: &monitors,
                windows: &[],
            },
        )
        .expect("s1");
        let mut m1 = s1.metadata.clone();
        m1.updated_at = "2026-11-20T09:00:00+08:00".to_string();
        write_session_metadata(&s1.session_dir, &m1).expect("write m1");

        let s2 = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Newer"),
                multi_monitor_mode: MultiMonitorMode::Stitched,
                image_format: ImageFormat::Png,
                jpeg_quality: 90,
                interval_ms: 1000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Monitors,
                capture_region: None,
                monitors: &monitors,
                windows: &[],
            },
        )
        .expect("s2");
        let mut m2 = s2.metadata.clone();
        m2.updated_at = "2026-11-20T12:00:00+08:00".to_string();
        write_session_metadata(&s2.session_dir, &m2).expect("write m2");

        let s3 = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Middle"),
                multi_monitor_mode: MultiMonitorMode::Stitched,
                image_format: ImageFormat::Jpeg,
                jpeg_quality: 85,
                interval_ms: 2000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Monitors,
                capture_region: None,
                monitors: &monitors,
                windows: &[],
            },
        )
        .expect("s3");
        let mut m3 = s3.metadata.clone();
        m3.updated_at = "2026-11-20T10:30:00+08:00".to_string();
        write_session_metadata(&s3.session_dir, &m3).expect("write m3");

        let list = list_recent_sessions(&dir, 2).expect("list sessions");
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].name, "Newer");
        assert_eq!(list[1].name, "Middle");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_legacy_session_json_without_resolution_cap() {
        let dir = temp_test_dir("legacy");
        let legacy_json = r#"{
  "version": 1,
  "sessionId": "session_legacy",
  "name": "Legacy",
  "createdAt": "2026-11-20T08:00:00+08:00",
  "updatedAt": "2026-11-20T08:05:00+08:00",
  "multiMonitorMode": "stitched",
  "imageFormat": "jpeg",
  "jpegQuality": 85,
  "intervalMs": 2000,
  "monitors": [],
  "frameCount": 0,
  "totalBytes": 0
}"#;
        fs::write(dir.join("session.json"), legacy_json).expect("write legacy json");
        let meta = read_session_metadata(&dir).expect("read legacy metadata");
        assert_eq!(meta.resolution_cap, ResolutionCap::Native);
        assert!(meta.windows.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn windows_sessions_create_and_resume_stitched_and_separate_app_subfolders() {
        let dir = temp_test_dir("windows_resume");
        let windows = vec![
            SelectedWindowTarget {
                window_id: 101,
                app_name: "VS Code".to_string(),
                title: "App.tsx".to_string(),
            },
            SelectedWindowTarget {
                window_id: 202,
                app_name: "Google Chrome".to_string(),
                title: "Docs".to_string(),
            },
        ];

        let stitched = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Apps Stitched"),
                multi_monitor_mode: MultiMonitorMode::Stitched,
                image_format: ImageFormat::Jpeg,
                jpeg_quality: 85,
                interval_ms: 2000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Windows,
                capture_region: None,
                monitors: &[],
                windows: &windows,
            },
        )
        .expect("create stitched windows session");
        assert_eq!(stitched.metadata.target_mode, CaptureTargetMode::Windows);
        assert_eq!(stitched.metadata.windows.len(), 2);
        assert_eq!(stitched.metadata.windows[0].target_key, "app_1_VS_Code");
        assert_eq!(stitched.metadata.windows[0].subfolder, None);
        fs::write(stitched.session_dir.join("frame_000001.jpg"), b"ab").expect("w1");

        let resumed_stitched =
            open_session_for_resume(&stitched.session_dir).expect("resume stitched windows");
        assert_eq!(resumed_stitched.next_frame_index, 2);
        assert_eq!(resumed_stitched.metadata.frame_count, 1);

        let separate = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Apps Separate"),
                multi_monitor_mode: MultiMonitorMode::Separate,
                image_format: ImageFormat::Png,
                jpeg_quality: 85,
                interval_ms: 2000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Windows,
                capture_region: None,
                monitors: &[],
                windows: &windows,
            },
        )
        .expect("create separate windows session");
        let sub1_name = separate.metadata.windows[0]
            .subfolder
            .as_ref()
            .expect("app 1 subfolder")
            .clone();
        let sub2_name = separate.metadata.windows[1]
            .subfolder
            .as_ref()
            .expect("app 2 subfolder")
            .clone();
        assert_eq!(sub1_name, "app_1_VS_Code");
        assert_eq!(sub2_name, "app_2_Google_Chrome");

        fs::write(separate.session_dir.join(&sub1_name).join("frame_000001.png"), b"123").expect("a1f1");
        fs::write(separate.session_dir.join(&sub2_name).join("frame_000001.png"), b"45").expect("a2f1");

        let resumed_separate =
            open_session_for_resume(&separate.session_dir).expect("resume separate windows");
        assert_eq!(resumed_separate.next_frame_index, 2);
        assert_eq!(resumed_separate.metadata.frame_count, 1);
        assert_eq!(resumed_separate.total_bytes, 5);

        let listed = list_recent_sessions(&dir, 10).expect("list window sessions");
        let listed_sep = listed
            .iter()
            .find(|s| s.name == "Apps Separate")
            .expect("separate summary present");
        assert_eq!(
            listed_sep.window_names,
            vec![
                "VS Code — App.tsx".to_string(),
                "Google Chrome — Docs".to_string()
            ]
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn create_session_normalizes_single_source_separate_mode_to_stitched() {
        let dir = temp_test_dir("norm_single_separate");
        let one_window = vec![SelectedWindowTarget {
            window_id: 101,
            app_name: "Blockbench".to_string(),
            title: "Street 1".to_string(),
        }];

        let created = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Single Window"),
                multi_monitor_mode: MultiMonitorMode::Separate,
                image_format: ImageFormat::Jpeg,
                jpeg_quality: 85,
                interval_ms: 5000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Windows,
                capture_region: None,
                monitors: &[],
                windows: &one_window,
            },
        )
        .expect("create single window session");

        assert_eq!(created.metadata.multi_monitor_mode, MultiMonitorMode::Stitched);
        assert_eq!(created.metadata.windows[0].subfolder, None);

        let listed = list_recent_sessions(&dir, 10).expect("list");
        assert_eq!(listed.len(), 1);
        assert!(!listed[0].has_separate_subfolders);
        assert_eq!(listed[0].multi_monitor_mode, MultiMonitorMode::Stitched);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_resume_target_updates_single_timeline_from_one_window_to_two_windows_and_cross_modes() {
        let dir = temp_test_dir("resume_dynamic_stitched");
        let one_window = vec![SelectedWindowTarget {
            window_id: 198968,
            app_name: "Blockbench".to_string(),
            title: "Street 1 - Blockbench".to_string(),
        }];

        let created = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Model & Pixel"),
                multi_monitor_mode: MultiMonitorMode::Stitched,
                image_format: ImageFormat::Jpeg,
                jpeg_quality: 85,
                interval_ms: 5000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Windows,
                capture_region: None,
                monitors: &[],
                windows: &one_window,
            },
        )
        .expect("create initial session");

        // Write a real 640x480 JPEG frame to represent frame_000001.jpg.
        let img = image::RgbImage::from_pixel(640, 480, image::Rgb([12, 34, 56]));
        image::DynamicImage::ImageRgb8(img)
            .save_with_format(created.session_dir.join("frame_000001.jpg"), image::ImageFormat::Jpeg)
            .expect("write jpeg frame");

        let listed = list_recent_sessions(&dir, 10).expect("list initial");
        assert_eq!(listed[0].reference_width, Some(640));
        assert_eq!(listed[0].reference_height, Some(480));
        assert!(!listed[0].has_separate_subfolders);

        // 1) Resume with 2 apps (Blockbench + Aseprite) on Single Timeline.
        let mut resumed = open_session_for_resume(&created.session_dir).expect("open resume");
        let two_windows = vec![
            SelectedWindowTarget {
                window_id: 198968,
                app_name: "Blockbench".to_string(),
                title: "Street 1 - Blockbench".to_string(),
            },
            SelectedWindowTarget {
                window_id: 1117340,
                app_name: "Aseprite".to_string(),
                title: "building1_texture.png".to_string(),
            },
        ];
        let applied_apps = apply_resume_target_to_session(
            &mut resumed,
            ResumeTargetInput::Windows(&two_windows),
            10_000,
            90,
            ResolutionCap::Max1080p,
        )
        .expect("apply 2 windows");
        assert!(!applied_apps.use_separate_subfolders);
        assert_eq!(applied_apps.window_slots.len(), 2);
        assert_eq!(resumed.metadata.windows.len(), 2);
        assert_eq!(resumed.metadata.windows[0].subfolder, None);
        assert_eq!(resumed.metadata.windows[1].subfolder, None);
        assert_eq!(resumed.metadata.image_format, ImageFormat::Jpeg);
        assert_eq!(resumed.metadata.resolution_cap, ResolutionCap::Max1080p);

        // Verify persisted on disk.
        let persisted = read_session_metadata(&created.session_dir).expect("read persisted");
        assert_eq!(persisted.windows.len(), 2);
        assert_eq!(persisted.windows[1].app_name, "Aseprite");

        // 2) Resume the same session in Specific Area mode (320x240).
        let monitors = sample_monitors(1);
        let region = CaptureRegion {
            monitor_device_name: monitors[0].device_name.clone(),
            monitor_friendly_name: monitors[0].friendly_name.clone(),
            x: 100,
            y: 120,
            width: 320,
            height: 240,
        };
        let applied_region = apply_resume_target_to_session(
            &mut resumed,
            ResumeTargetInput::Region {
                monitor: &monitors[0],
                region: &region,
            },
            5000,
            85,
            ResolutionCap::Native,
        )
        .expect("apply region");
        assert_eq!(applied_region.region_source_key, None);
        assert_eq!(resumed.metadata.target_mode, CaptureTargetMode::Region);
        assert_eq!(resumed.metadata.capture_region, Some(region.clone()));
        assert_eq!(resumed.metadata.multi_monitor_mode, MultiMonitorMode::Stitched);

        // 3) Resume the same session in Monitors mode: saved capture_region stays preserved.
        let _applied_mon = apply_resume_target_to_session(
            &mut resumed,
            ResumeTargetInput::Monitors(&monitors),
            5000,
            85,
            ResolutionCap::Native,
        )
        .expect("apply monitors");
        assert_eq!(resumed.metadata.target_mode, CaptureTargetMode::Monitors);
        assert_eq!(resumed.metadata.capture_region, Some(region));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_resume_target_preserves_separate_subfolders_and_appends_new_tracks() {
        let dir = temp_test_dir("resume_dynamic_separate");
        let initial_windows = vec![
            SelectedWindowTarget {
                window_id: 101,
                app_name: "Blockbench".to_string(),
                title: "model.bbmodel".to_string(),
            },
            SelectedWindowTarget {
                window_id: 202,
                app_name: "Aseprite".to_string(),
                title: "tex.png".to_string(),
            },
        ];

        let created = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Separate Dynamic"),
                multi_monitor_mode: MultiMonitorMode::Separate,
                image_format: ImageFormat::Png,
                jpeg_quality: 85,
                interval_ms: 2000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Windows,
                capture_region: None,
                monitors: &[],
                windows: &initial_windows,
            },
        )
        .expect("create separate session");

        // Resume with Blockbench (existing) + Blender (new).
        let mut resumed = open_session_for_resume(&created.session_dir).expect("open resume");
        let updated_windows = vec![
            SelectedWindowTarget {
                window_id: 101,
                app_name: "Blockbench".to_string(),
                title: "model.bbmodel".to_string(),
            },
            SelectedWindowTarget {
                window_id: 303,
                app_name: "Blender".to_string(),
                title: "scene.blend".to_string(),
            },
        ];
        let applied_win = apply_resume_target_to_session(
            &mut resumed,
            ResumeTargetInput::Windows(&updated_windows),
            2000,
            85,
            ResolutionCap::Native,
        )
        .expect("apply updated windows");
        assert!(applied_win.use_separate_subfolders);
        assert_eq!(applied_win.window_slots[0].target_key, "app_1_Blockbench");
        assert_eq!(applied_win.window_slots[1].target_key, "app_3_Blender");
        assert_eq!(resumed.metadata.windows.len(), 3);
        assert!(created.session_dir.join("app_3_Blender").is_dir());

        // Resume the same Separate session with a Specific Area crop.
        let monitors = sample_monitors(1);
        let region = CaptureRegion {
            monitor_device_name: monitors[0].device_name.clone(),
            monitor_friendly_name: monitors[0].friendly_name.clone(),
            x: 10,
            y: 20,
            width: 300,
            height: 200,
        };
        let applied_region = apply_resume_target_to_session(
            &mut resumed,
            ResumeTargetInput::Region {
                monitor: &monitors[0],
                region: &region,
            },
            2000,
            85,
            ResolutionCap::Native,
        )
        .expect("apply region in separate mode");
        let region_key = applied_region
            .region_source_key
            .expect("region subfolder key");
        assert!(region_key.starts_with("region_1_"));
        assert!(created.session_dir.join(&region_key).is_dir());

        // Write a PNG frame inside the region subfolder and verify both disk scan & export discovery.
        let img = image::RgbaImage::from_pixel(300, 200, image::Rgba([0, 255, 0, 255]));
        image::DynamicImage::ImageRgba8(img)
            .save_with_format(
                created.session_dir.join(&region_key).join("frame_000001.png"),
                image::ImageFormat::Png,
            )
            .expect("write region png");

        let (max_idx, count, _) =
            scan_session_disk_state(&created.session_dir, MultiMonitorMode::Separate)
                .expect("scan separate");
        assert_eq!(max_idx, 1);
        assert_eq!(count, 1);

        let (export_info, _) =
            crate::export::inspect_source_dir(&created.session_dir).expect("inspect export");
        assert!(export_info.is_separate_mode);
        assert!(export_info.tracks.iter().any(|t| t.id == region_key));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn frame_timestamps_sidecar_appends_loads_and_ignores_malformed_lines() {
        let dir = temp_test_dir("timestamps_sidecar");
        assert!(load_frame_timestamps(&dir).is_empty());

        append_frame_timestamp(&dir, 1, "2026-11-23T14:05:12+08:00").expect("append 1");
        append_frame_timestamp(&dir, 2, "2026-11-23T14:05:14+08:00\r\n").expect("append 2");

        // Inject malformed lines alongside valid rows.
        let path = dir.join(FRAME_TIMESTAMPS_FILE);
        let mut file = OpenOptions::new()
            .append(true)
            .open(&path)
            .expect("open sidecar");
        writeln!(file, "\nnot_a_number\t2026-11-23T14:05:16+08:00").expect("bad idx");
        writeln!(file, "3").expect("missing tab");
        writeln!(file, "4\t   ").expect("empty ts");
        writeln!(file, "5\t2026-11-23T14:06:00+08:00").expect("valid 5");

        let loaded = load_frame_timestamps(&dir);
        assert_eq!(loaded.len(), 3);
        assert_eq!(
            loaded.get(&1).map(String::as_str),
            Some("2026-11-23T14:05:12+08:00")
        );
        assert_eq!(
            loaded.get(&2).map(String::as_str),
            Some("2026-11-23T14:05:14+08:00")
        );
        assert_eq!(
            loaded.get(&5).map(String::as_str),
            Some("2026-11-23T14:06:00+08:00")
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_session_json_defaults_persistent_sources_and_roundtrips_pins() {
        use crate::settings::{PersistentAppSource, PersistentMonitorSource};

        let dir = temp_test_dir("legacy_pins");
        let legacy_json = r#"{
  "version": 1,
  "sessionId": "session_legacy_pins",
  "name": "Legacy Pins",
  "createdAt": "2026-11-20T08:00:00+08:00",
  "updatedAt": "2026-11-20T08:05:00+08:00",
  "multiMonitorMode": "stitched",
  "imageFormat": "jpeg",
  "jpegQuality": 85,
  "intervalMs": 2000,
  "monitors": [],
  "frameCount": 0,
  "totalBytes": 0
}"#;
        fs::write(dir.join("session.json"), legacy_json).expect("write legacy json");
        let mut meta = read_session_metadata(&dir).expect("read legacy metadata");
        assert!(meta.persistent_sources.is_empty());

        meta.persistent_sources = PersistentSources {
            monitors: vec![PersistentMonitorSource {
                device_name: "DISPLAY2".to_string(),
                friendly_name: "Side Display".to_string(),
                x: 1920,
                y: 0,
                width: 1920,
                height: 1080,
            }],
            apps: vec![PersistentAppSource {
                app_name: "Aseprite".to_string(),
            }],
        };
        write_session_metadata(&dir, &meta).expect("write updated metadata");
        let reloaded = read_session_metadata(&dir).expect("reload metadata");
        assert_eq!(reloaded.persistent_sources, meta.persistent_sources);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_resume_target_reuses_pinned_app_subfolder_when_app_not_running() {
        let dir = temp_test_dir("resume_pinned_subfolder");
        let initial_windows = vec![
            SelectedWindowTarget {
                window_id: 101,
                app_name: "Blockbench".to_string(),
                title: "model.bbmodel".to_string(),
            },
            SelectedWindowTarget {
                window_id: 202,
                app_name: "Aseprite".to_string(),
                title: "sprite.ase".to_string(),
            },
        ];
        let created = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Pinned Separate"),
                multi_monitor_mode: MultiMonitorMode::Separate,
                image_format: ImageFormat::Png,
                jpeg_quality: 85,
                interval_ms: 2000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Windows,
                capture_region: None,
                monitors: &[],
                windows: &initial_windows,
            },
        )
        .expect("create session");

        let mut resumed = open_session_for_resume(&created.session_dir).expect("open resume");
        let resume_windows = vec![
            SelectedWindowTarget {
                window_id: 101,
                app_name: "Blockbench".to_string(),
                title: "model.bbmodel".to_string(),
            },
            SelectedWindowTarget {
                window_id: 0,
                app_name: "Aseprite".to_string(),
                title: String::new(),
            },
        ];
        let applied = apply_resume_target_to_session(
            &mut resumed,
            ResumeTargetInput::Windows(&resume_windows),
            2000,
            85,
            ResolutionCap::Native,
        )
        .expect("apply resume");

        assert_eq!(applied.window_slots.len(), 2);
        assert_eq!(applied.window_slots[1].target_key, "app_2_Aseprite");
        assert_eq!(resumed.metadata.windows.len(), 2);
        assert_eq!(resumed.metadata.windows[1].title, "sprite.ase");

        let _ = fs::remove_dir_all(&dir);
    }
}
