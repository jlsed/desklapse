use crate::capture::{CaptureManager, CaptureState};
use crate::monitors::sanitize_folder_segment;
use crate::preview::{
    DEFAULT_PREVIEW_MAX_HEIGHT, DEFAULT_PREVIEW_MAX_WIDTH, encode_preview_jpeg,
};
use crate::session::{
    is_session_subfolder_name, load_frame_timestamps, parse_frame_index, read_session_metadata,
};
use crate::settings::{
    ExportCodec, ExportContainer, ExportResolution, ExportSettings, ExportSpeedPreset,
    ExportTimestampFormat, ExportTimingMode, MAX_EXPORT_FPS, MAX_TARGET_DURATION_SEC,
    MIN_EXPORT_FPS, MIN_TARGET_DURATION_SEC, MultiMonitorMode, effective_exports_dir,
};
use crate::windows::window_display_label;
use chrono::{DateTime, Local};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, BufWriter, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub const EVENT_EXPORT_PROGRESS: &str = "export:progress";
pub const EVENT_EXPORT_LOG: &str = "export:log";
const DEFAULT_EXPORT_PREVIEW_QUALITY: u8 = 75;
const DIMENSION_SAMPLE_LIMIT: usize = 25;
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(120);
const MAX_STDERR_LINES_RETAINED: usize = 15;
const MAX_EXPORT_OUTPUTS_IN_STATUS: usize = 32;
const TIMESTAMP_VIRTUAL_FRAME_SEC: f64 = 0.04;
const TIMESTAMP_VIRTUAL_FRAME_CS: u64 = 4;
const TIMESTAMP_VIRTUAL_FPS: f64 = 25.0;

const fn default_preview_max_width() -> u32 {
    DEFAULT_PREVIEW_MAX_WIDTH
}

const fn default_preview_max_height() -> u32 {
    DEFAULT_PREVIEW_MAX_HEIGHT
}

const fn default_export_preview_quality() -> u8 {
    DEFAULT_EXPORT_PREVIEW_QUALITY
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportTrackInfo {
    pub id: String,
    pub label: String,
    pub source_dir: String,
    pub frame_count: usize,
    pub total_bytes: u64,
    pub width: u32,
    pub height: u32,
    pub has_variable_dimensions: bool,
    pub first_frame_number: Option<u64>,
    pub last_frame_number: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSourceInfo {
    pub source_dir: String,
    pub name: String,
    pub is_desklapse_session: bool,
    pub is_separate_mode: bool,
    pub interval_ms: Option<u64>,
    pub image_format: Option<String>,
    pub tracks: Vec<ExportTrackInfo>,
    pub is_active_capture: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadExportFrameRequest {
    pub source_dir: String,
    #[serde(default)]
    pub track_id: Option<String>,
    pub frame_index: usize,
    #[serde(default = "default_preview_max_width")]
    pub max_width: u32,
    #[serde(default = "default_preview_max_height")]
    pub max_height: u32,
    #[serde(default = "default_export_preview_quality")]
    pub quality: u8,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadExportFrameTimestampRequest {
    pub source_dir: String,
    #[serde(default)]
    pub track_id: Option<String>,
    pub frame_index: usize,
    #[serde(default)]
    pub format: ExportTimestampFormat,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartExportRequest {
    pub source_dir: String,
    #[serde(default)]
    pub track_ids: Vec<String>,
    #[serde(default)]
    pub reference_track_id: Option<String>,
    #[serde(default)]
    pub trim_start: Option<usize>,
    #[serde(default)]
    pub trim_end: Option<usize>,
    #[serde(default)]
    pub output_name: Option<String>,
    #[serde(default)]
    pub output_dir_override: Option<String>,
    #[serde(default)]
    pub custom_ffmpeg_path: Option<String>,
    #[serde(default)]
    pub settings: ExportSettings,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ExportJobState {
    #[default]
    Idle,
    Preparing,
    Encoding,
    Completed,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOutputFile {
    pub track_id: String,
    pub track_label: String,
    pub output_path: String,
    pub file_bytes: u64,
    pub frame_count: u64,
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExportStatus {
    pub state: ExportJobState,
    pub job_id: Option<String>,
    pub source_dir: Option<String>,
    pub current_track_label: Option<String>,
    pub track_index: usize,
    pub track_count: usize,
    pub encoded_frames: u64,
    pub total_frames: u64,
    pub percent: f32,
    pub encoding_fps: Option<f32>,
    pub speed: Option<String>,
    pub eta_sec: Option<u64>,
    pub elapsed_ms: u64,
    pub outputs: Vec<ExportOutputFile>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportLogEntry {
    pub timestamp: String,
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FramePlan {
    pub frames: Vec<PathBuf>,
    pub frame_duration_sec: f64,
    pub expected_output_frames: u64,
    pub estimated_duration_sec: f64,
}

#[derive(Debug, Clone, Default)]
pub struct ProgressAccum {
    pub frame: u64,
    pub fps: Option<f32>,
    pub out_time_us: u64,
    pub speed: Option<String>,
}

type TimestampMap = Arc<HashMap<u64, String>>;
type CachedTrackFrame = (PathBuf, TimestampMap);

#[derive(Debug, Clone)]
struct CachedSourceFrames {
    source_dir: String,
    tracks: HashMap<String, Vec<PathBuf>>,
    frame_timestamps: TimestampMap,
}

#[derive(Debug, Clone, Copy)]
pub struct TimestampOverlayArgs<'a> {
    pub ass_path: &'a Path,
    pub frame_duration_sec: f64,
    pub expected_output_frames: u64,
}

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[derive(Debug, Clone)]
struct PreparedTrackJob {
    track_id: String,
    track_label: String,
    plan: FramePlan,
    target_w: u32,
    target_h: u32,
    final_output: PathBuf,
    tmp_output: PathBuf,
}

struct TrackMetadataSeed {
    id: String,
    label: String,
    dir: PathBuf,
}

/// Natural case-insensitive comparison that orders embedded digit sequences numerically.
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    let mut i = 0usize;
    let mut j = 0usize;
    let mut digit_len_tie = Ordering::Equal;
    let mut case_tie = Ordering::Equal;

    while i < ab.len() && j < bb.len() {
        if ab[i].is_ascii_digit() && bb[j].is_ascii_digit() {
            let i_start = i;
            while i < ab.len() && ab[i].is_ascii_digit() {
                i += 1;
            }
            let j_start = j;
            while j < bb.len() && bb[j].is_ascii_digit() {
                j += 1;
            }

            let run_a = &ab[i_start..i];
            let run_b = &bb[j_start..j];
            let trimmed_a = trim_leading_zero_bytes(run_a);
            let trimmed_b = trim_leading_zero_bytes(run_b);

            let num_cmp = trimmed_a
                .len()
                .cmp(&trimmed_b.len())
                .then_with(|| trimmed_a.cmp(trimmed_b));
            if num_cmp != Ordering::Equal {
                return num_cmp;
            }
            if digit_len_tie == Ordering::Equal && run_a.len() != run_b.len() {
                digit_len_tie = run_a.len().cmp(&run_b.len());
            }
        } else {
            let ca = ab[i].to_ascii_lowercase();
            let cb = bb[j].to_ascii_lowercase();
            if ca != cb {
                return ca.cmp(&cb);
            }
            if case_tie == Ordering::Equal && ab[i] != bb[j] {
                case_tie = ab[i].cmp(&bb[j]);
            }
            i += 1;
            j += 1;
        }
    }

    ab.len()
        .saturating_sub(i)
        .cmp(&bb.len().saturating_sub(j))
        .then(digit_len_tie)
        .then(case_tie)
}

fn trim_leading_zero_bytes(bytes: &[u8]) -> &[u8] {
    let first_non_zero = bytes.iter().position(|&b| b != b'0').unwrap_or(bytes.len());
    &bytes[first_non_zero..]
}

fn is_supported_image_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .is_some_and(|ext| matches!(ext.as_str(), "jpg" | "jpeg" | "png"))
}

fn is_jpeg_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .is_some_and(|ext| matches!(ext.as_str(), "jpg" | "jpeg"))
}

/// Lists `.jpg`, `.jpeg`, and `.png` files in `dir`, sorted by frame index then natural filename.
pub fn list_image_files_sorted(dir: &Path) -> Result<(Vec<PathBuf>, u64), String> {
    if !dir.is_dir() {
        return Err(format!("Directory does not exist: {}", dir.display()));
    }

    let entries = fs::read_dir(dir)
        .map_err(|err| format!("Failed to read directory {}: {err}", dir.display()))?;

    let mut items: Vec<(PathBuf, String, Option<u64>)> = Vec::new();
    let mut total_bytes = 0u64;

    for entry_res in entries {
        let Ok(entry) = entry_res else {
            continue;
        };
        let path = entry.path();
        if !path.is_file() || !is_supported_image_path(&path) {
            continue;
        }
        let Some(name_str) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let name = name_str.to_string();
        if let Ok(meta) = entry.metadata() {
            total_bytes = total_bytes.saturating_add(meta.len());
        }
        let frame_idx = parse_frame_index(&name);
        items.push((path, name, frame_idx));
    }

    items.sort_by(|a, b| match (a.2, b.2) {
        (Some(ia), Some(ib)) => ia.cmp(&ib).then_with(|| natural_cmp(&a.1, &b.1)),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => natural_cmp(&a.1, &b.1),
    });

    let paths = items.into_iter().map(|(path, _, _)| path).collect();
    Ok((paths, total_bytes))
}

/// Samples up to `DIMENSION_SAMPLE_LIMIT` evenly spaced image headers to report max dimensions.
pub fn sample_frame_dimensions(frames: &[PathBuf]) -> (u32, u32, bool) {
    if frames.is_empty() {
        return (0, 0, false);
    }

    let indices: Vec<usize> = if frames.len() <= DIMENSION_SAMPLE_LIMIT {
        (0..frames.len()).collect()
    } else {
        let mut out = Vec::with_capacity(DIMENSION_SAMPLE_LIMIT);
        let last = frames.len() - 1;
        for step in 0..DIMENSION_SAMPLE_LIMIT {
            let idx = (step * last) / (DIMENSION_SAMPLE_LIMIT - 1);
            if out.last().copied() != Some(idx) {
                out.push(idx);
            }
        }
        out
    };

    scan_frame_dimensions_at(&indices, frames)
}

fn scan_all_frame_dimensions(frames: &[PathBuf]) -> (u32, u32, bool) {
    let all_indices: Vec<usize> = (0..frames.len()).collect();
    scan_frame_dimensions_at(&all_indices, frames)
}

fn scan_frame_dimensions_at(indices: &[usize], frames: &[PathBuf]) -> (u32, u32, bool) {
    let mut max_w = 0u32;
    let mut max_h = 0u32;
    let mut first_dims: Option<(u32, u32)> = None;
    let mut variable = false;

    for &idx in indices {
        let Ok((w, h)) = image::image_dimensions(&frames[idx]) else {
            continue;
        };
        if w == 0 || h == 0 {
            continue;
        }
        match first_dims {
            None => first_dims = Some((w, h)),
            Some(first) if first != (w, h) => variable = true,
            _ => {}
        }
        max_w = max_w.max(w);
        max_h = max_h.max(h);
    }

    (max_w, max_h, variable)
}

fn is_separate_subfolder_name(name: &str) -> bool {
    crate::session::is_session_subfolder_name(name)
}

fn discover_disk_separate_subfolders(source_dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(source_dir) else {
        return Vec::new();
    };
    let mut dirs = Vec::new();
    for entry_res in entries {
        let Ok(entry) = entry_res else {
            continue;
        };
        let path = entry.path();
        if path.is_dir()
            && let Some(name) = path.file_name().and_then(|n| n.to_str())
            && is_separate_subfolder_name(name)
        {
            dirs.push(path);
        }
    }
    dirs.sort_by(|a, b| {
        let na = a.file_name().and_then(|s| s.to_str()).unwrap_or("");
        let nb = b.file_name().and_then(|s| s.to_str()).unwrap_or("");
        natural_cmp(na, nb)
    });
    dirs
}

fn build_track_info(
    seed: TrackMetadataSeed,
) -> Result<(ExportTrackInfo, Vec<PathBuf>), String> {
    let (frames, total_bytes) = list_image_files_sorted(&seed.dir)?;
    let (width, height, has_variable_dimensions) = sample_frame_dimensions(&frames);
    let first_frame_number = frames
        .first()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .and_then(parse_frame_index);
    let last_frame_number = frames
        .last()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .and_then(parse_frame_index);

    let info = ExportTrackInfo {
        id: seed.id,
        label: seed.label,
        source_dir: seed.dir.to_string_lossy().into_owned(),
        frame_count: frames.len(),
        total_bytes,
        width,
        height,
        has_variable_dimensions,
        first_frame_number,
        last_frame_number,
    };

    Ok((info, frames))
}

/// Inspects a DeskLapse session directory or arbitrary image folder and returns track metadata + frame lists.
pub fn inspect_source_dir(
    source_dir: &Path,
) -> Result<(ExportSourceInfo, HashMap<String, Vec<PathBuf>>), String> {
    if !source_dir.is_dir() {
        return Err(format!(
            "Source directory does not exist: {}",
            source_dir.display()
        ));
    }

    let folder_name = source_dir
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("timelapse")
        .to_string();

    let session_json_path = source_dir.join("session.json");
    let parsed_meta = if session_json_path.is_file() {
        read_session_metadata(source_dir).ok()
    } else {
        None
    };

    let mut seeds: Vec<TrackMetadataSeed> = Vec::new();
    let mut is_separate_mode = false;

    if let Some(meta) = &parsed_meta {
        if meta.multi_monitor_mode == MultiMonitorMode::Separate {
            let mut seen_dirs = HashSet::new();
            for monitor in &meta.monitors {
                if let Some(sub) = &monitor.subfolder {
                    let sub_path = source_dir.join(sub);
                    if sub_path.is_dir() && seen_dirs.insert(sub_path.clone()) {
                        let label = if monitor.friendly_name.trim().is_empty() {
                            sub.clone()
                        } else {
                            monitor.friendly_name.clone()
                        };
                        seeds.push(TrackMetadataSeed {
                            id: sub.clone(),
                            label,
                            dir: sub_path,
                        });
                    }
                }
            }
            for win in &meta.windows {
                if let Some(sub) = &win.subfolder {
                    let sub_path = source_dir.join(sub);
                    if sub_path.is_dir() && seen_dirs.insert(sub_path.clone()) {
                        let label = window_display_label(&win.app_name, &win.title);
                        seeds.push(TrackMetadataSeed {
                            id: sub.clone(),
                            label: if label.trim().is_empty() {
                                sub.clone()
                            } else {
                                label
                            },
                            dir: sub_path,
                        });
                    }
                }
            }
            for sub_path in discover_disk_separate_subfolders(source_dir) {
                if seen_dirs.insert(sub_path.clone()) {
                    let sub_name = sub_path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("track")
                        .to_string();
                    seeds.push(TrackMetadataSeed {
                        id: sub_name.clone(),
                        label: sub_name,
                        dir: sub_path,
                    });
                }
            }
            if !seeds.is_empty() {
                is_separate_mode = true;
            }
        }

        if seeds.is_empty() {
            seeds.push(TrackMetadataSeed {
                id: "root".to_string(),
                label: meta.name.clone(),
                dir: source_dir.to_path_buf(),
            });
        }
    } else {
        let sub_dirs = discover_disk_separate_subfolders(source_dir);
        for sub_path in sub_dirs {
            if let Ok((imgs, _)) = list_image_files_sorted(&sub_path)
                && !imgs.is_empty()
            {
                let sub_name = sub_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("track")
                    .to_string();
                seeds.push(TrackMetadataSeed {
                    id: sub_name.clone(),
                    label: sub_name,
                    dir: sub_path,
                });
            }
        }
        if !seeds.is_empty() {
            is_separate_mode = seeds.len() > 1;
        } else {
            seeds.push(TrackMetadataSeed {
                id: "root".to_string(),
                label: folder_name.clone(),
                dir: source_dir.to_path_buf(),
            });
        }
    }

    let mut tracks = Vec::with_capacity(seeds.len());
    let mut track_frames: HashMap<String, Vec<PathBuf>> = HashMap::with_capacity(seeds.len());
    for seed in seeds {
        let (info, frames) = build_track_info(seed)?;
        track_frames.insert(info.id.clone(), frames);
        tracks.push(info);
    }

    let source_info = ExportSourceInfo {
        source_dir: source_dir.to_string_lossy().into_owned(),
        name: parsed_meta
            .as_ref()
            .map(|m| m.name.clone())
            .unwrap_or(folder_name),
        is_desklapse_session: parsed_meta.is_some(),
        is_separate_mode,
        interval_ms: parsed_meta.as_ref().map(|m| m.interval_ms),
        image_format: parsed_meta
            .as_ref()
            .map(|m| m.image_format.extension().to_ascii_uppercase()),
        tracks,
        is_active_capture: false,
    };

    Ok((source_info, track_frames))
}

/// Maps `[trim_start, trim_end]` from a reference track onto another track in a Separate session.
pub fn map_trim_to_track(
    ref_frames: &[PathBuf],
    trim_start: Option<usize>,
    trim_end: Option<usize>,
    target_frames: &[PathBuf],
) -> (usize, usize) {
    if target_frames.is_empty() {
        return (0, 0);
    }
    if ref_frames.is_empty() {
        return (0, target_frames.len() - 1);
    }

    let ref_start = trim_start.unwrap_or(0).min(ref_frames.len() - 1);
    let ref_end = trim_end
        .unwrap_or(ref_frames.len() - 1)
        .min(ref_frames.len() - 1);
    let (ref_start, ref_end) = if ref_start <= ref_end {
        (ref_start, ref_end)
    } else {
        (ref_end, ref_start)
    };

    let ref_start_num = ref_frames[ref_start]
        .file_name()
        .and_then(|s| s.to_str())
        .and_then(parse_frame_index);
    let ref_end_num = ref_frames[ref_end]
        .file_name()
        .and_then(|s| s.to_str())
        .and_then(parse_frame_index);

    if let (Some(min_id), Some(max_id)) = (ref_start_num, ref_end_num) {
        let mut first_match: Option<usize> = None;
        let mut last_match: Option<usize> = None;
        for (idx, path) in target_frames.iter().enumerate() {
            if let Some(id) = path
                .file_name()
                .and_then(|s| s.to_str())
                .and_then(parse_frame_index)
                && id >= min_id
                && id <= max_id
            {
                if first_match.is_none() {
                    first_match = Some(idx);
                }
                last_match = Some(idx);
            }
        }
        if let (Some(s), Some(e)) = (first_match, last_match) {
            return (s, e);
        }
    }

    let ref_denom = (ref_frames.len() - 1).max(1) as f64;
    let target_last = (target_frames.len() - 1) as f64;
    let mapped_start = ((ref_start as f64 / ref_denom) * target_last).round() as usize;
    let mapped_end = ((ref_end as f64 / ref_denom) * target_last).round() as usize;
    let s = mapped_start.min(target_frames.len() - 1);
    let e = mapped_end.min(target_frames.len() - 1).max(s);
    (s, e)
}

/// Computes the ordered frame sequence and per-frame duration for `FixedFps` or `TargetDuration`.
pub fn select_frames_for_export(
    frames: &[PathBuf],
    trim_start: Option<usize>,
    trim_end: Option<usize>,
    timing_mode: ExportTimingMode,
    fps: u32,
    target_duration_sec: u32,
) -> Result<FramePlan, String> {
    if frames.is_empty() {
        return Err("No captured frames found in this source.".to_string());
    }

    let last_idx = frames.len() - 1;
    let start = trim_start.unwrap_or(0).min(last_idx);
    let end = trim_end.unwrap_or(last_idx).min(last_idx);
    if start > end {
        return Err("Invalid trim range: start frame is after end frame.".to_string());
    }

    let trimmed = &frames[start..=end];
    let safe_fps = fps.clamp(MIN_EXPORT_FPS, MAX_EXPORT_FPS);
    let safe_target_sec = target_duration_sec.clamp(MIN_TARGET_DURATION_SEC, MAX_TARGET_DURATION_SEC);

    match timing_mode {
        ExportTimingMode::FixedFps => {
            let selected = trimmed.to_vec();
            let frame_duration_sec = 1.0 / f64::from(safe_fps);
            let expected_output_frames = selected.len() as u64;
            let estimated_duration_sec = selected.len() as f64 / f64::from(safe_fps);
            Ok(FramePlan {
                frames: selected,
                frame_duration_sec,
                expected_output_frames,
                estimated_duration_sec,
            })
        }
        ExportTimingMode::TargetDuration => {
            let target_frames = (u64::from(safe_target_sec) * u64::from(safe_fps)).max(1) as usize;
            if trimmed.len() > target_frames {
                let mut selected = Vec::with_capacity(target_frames);
                if target_frames == 1 {
                    selected.push(trimmed[0].clone());
                } else {
                    let max_src = trimmed.len() - 1;
                    let denom = target_frames - 1;
                    for i in 0..target_frames {
                        let idx = (i * max_src) / denom;
                        selected.push(trimmed[idx].clone());
                    }
                }
                let frame_duration_sec = 1.0 / f64::from(safe_fps);
                let expected_output_frames = selected.len() as u64;
                let estimated_duration_sec = selected.len() as f64 / f64::from(safe_fps);
                Ok(FramePlan {
                    frames: selected,
                    frame_duration_sec,
                    expected_output_frames,
                    estimated_duration_sec,
                })
            } else {
                let selected = trimmed.to_vec();
                let frame_duration_sec = f64::from(safe_target_sec) / (selected.len() as f64);
                let expected_output_frames =
                    (u64::from(safe_target_sec) * u64::from(safe_fps)).max(1);
                Ok(FramePlan {
                    frames: selected,
                    frame_duration_sec,
                    expected_output_frames,
                    estimated_duration_sec: f64::from(safe_target_sec),
                })
            }
        }
    }
}

fn round_to_nearest_even(value: f64) -> u32 {
    let pairs = (value / 2.0).round().max(1.0) as u32;
    pairs.saturating_mul(2)
}

/// Computes even target dimensions fitting within `resolution` without upscaling.
pub fn compute_even_target_dimensions(
    max_w: u32,
    max_h: u32,
    resolution: ExportResolution,
) -> Result<(u32, u32), String> {
    if max_w == 0 || max_h == 0 {
        return Err("Source frames have invalid zero dimensions.".to_string());
    }

    let round_up_even = |d: u32| (d + (d % 2)).max(2);

    match resolution.max_short_edge() {
        None => Ok((round_up_even(max_w), round_up_even(max_h))),
        Some(cap) => {
            let short_edge = max_w.min(max_h);
            if short_edge <= cap {
                return Ok((round_up_even(max_w), round_up_even(max_h)));
            }
            let scale = f64::from(cap) / f64::from(short_edge);
            let target_w = round_to_nearest_even(f64::from(max_w) * scale);
            let target_h = round_to_nearest_even(f64::from(max_h) * scale);
            Ok((target_w, target_h))
        }
    }
}

/// Escapes a path for FFmpeg `ffconcat` (`file '...'`) across Windows/macOS/Linux.
pub fn escape_concat_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    let slashed = stripped.replace('\\', "/");
    slashed.replace('\'', r"'\''")
}

/// Writes an `ffconcat version 1.0` manifest with explicit durations and trailing last-frame repeat.
pub fn write_concat_manifest(
    manifest_path: &Path,
    frames: &[PathBuf],
    frame_duration_sec: f64,
) -> Result<(), String> {
    if frames.is_empty() {
        return Err("Cannot write concat manifest for zero frames.".to_string());
    }
    if let Some(parent) = manifest_path.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            format!(
                "Failed to create manifest directory {}: {err}",
                parent.display()
            )
        })?;
    }

    let file = File::create(manifest_path).map_err(|err| {
        format!(
            "Failed to create concat manifest {}: {err}",
            manifest_path.display()
        )
    })?;
    let mut writer = BufWriter::new(file);

    writeln!(writer, "ffconcat version 1.0")
        .map_err(|err| format!("Failed writing concat header: {err}"))?;

    for path in frames {
        let escaped = escape_concat_path(path);
        writeln!(writer, "file '{escaped}'")
            .and_then(|_| writeln!(writer, "duration {frame_duration_sec:.9}"))
            .map_err(|err| format!("Failed writing concat entry: {err}"))?;
    }

    // FFmpeg concat demuxer requires repeating the final file without duration to honor its duration.
    let last_escaped = escape_concat_path(frames.last().expect("checked non-empty"));
    writeln!(writer, "file '{last_escaped}'")
        .map_err(|err| format!("Failed writing concat final frame: {err}"))?;
    writer
        .flush()
        .map_err(|err| format!("Failed flushing concat manifest: {err}"))?;

    Ok(())
}

fn is_windows_reserved_stem(name: &str) -> bool {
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

/// Sanitizes an export filename stem, stripping any redundant video extension and unsafe chars.
pub fn sanitize_output_stem(raw: &str, fallback: &str) -> String {
    let mut trimmed = raw.trim();
    for ext in [".mp4", ".mov", ".mkv", ".webm"] {
        if trimmed.len() > ext.len()
            && trimmed[trimmed.len() - ext.len()..].eq_ignore_ascii_case(ext)
        {
            trimmed = &trimmed[..trimmed.len() - ext.len()];
            break;
        }
    }

    let clean_raw = if trimmed.is_empty() {
        fallback.trim()
    } else {
        trimmed
    };

    let mut out = String::with_capacity(clean_raw.len());
    for ch in clean_raw.chars() {
        if ch.is_control() || matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let final_stem = out.trim_matches(|c: char| c == ' ' || c == '.');
    if final_stem.is_empty() {
        "desklapse_export".to_string()
    } else if is_windows_reserved_stem(final_stem) {
        format!("export_{final_stem}")
    } else {
        final_stem.to_string()
    }
}

/// Returns a non-colliding output path (`<stem>.<ext>`, `<stem>_2.<ext>`, ...).
pub fn unique_output_file_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let primary = dir.join(format!("{stem}.{ext}"));
    let primary_tmp = dir.join(format!("{stem}.tmp.{ext}"));
    if !primary.exists() && !primary_tmp.exists() {
        return primary;
    }

    let mut suffix = 2u32;
    loop {
        let candidate = dir.join(format!("{stem}_{suffix}.{ext}"));
        let candidate_tmp = dir.join(format!("{stem}_{suffix}.tmp.{ext}"));
        if !candidate.exists() && !candidate_tmp.exists() {
            return candidate;
        }
        suffix += 1;
    }
}

fn tmp_output_path_for(final_output: &Path, ext: &str) -> PathBuf {
    let parent = final_output.parent().unwrap_or_else(|| Path::new("."));
    let stem = final_output
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("export");
    parent.join(format!("{stem}.tmp.{ext}"))
}

/// Escapes a path for FFmpeg filter string options (`ass=filename='...'`) across Windows/macOS/Linux.
pub fn escape_ffmpeg_filter_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    let slashed = stripped.replace('\\', "/");
    let colon_escaped = slashed.replace(':', r"\:");
    colon_escaped.replace('\'', r"'\\\''")
}

/// Loads per-frame capture timestamps from `source_dir` (checking parent when `source_dir` is a subfolder).
pub fn load_timestamps_for_source(source_dir: &Path) -> HashMap<u64, String> {
    let direct = load_frame_timestamps(source_dir);
    if !direct.is_empty() {
        return direct;
    }
    if let Some(name) = source_dir.file_name().and_then(|n| n.to_str())
        && is_session_subfolder_name(name)
        && let Some(parent) = source_dir.parent()
    {
        return load_frame_timestamps(parent);
    }
    direct
}

/// Formats a local timestamp according to the selected export overlay preset.
pub fn format_frame_timestamp(dt: &DateTime<Local>, format: ExportTimestampFormat) -> String {
    match format {
        ExportTimestampFormat::DateTime => dt.format("%Y-%m-%d %H:%M:%S").to_string(),
        ExportTimestampFormat::TimeOnly => dt.format("%H:%M:%S").to_string(),
        ExportTimestampFormat::DateTime12h => dt.format("%b %d, %Y %I:%M:%S %p").to_string(),
        ExportTimestampFormat::Time12h => dt.format("%I:%M:%S %p").to_string(),
    }
}

/// Resolves a frame's capture time from `timestamps.tsv` first, falling back to file `mtime`.
pub fn resolve_frame_datetime(
    frame_path: &Path,
    sidecar_map: &HashMap<u64, String>,
) -> Option<DateTime<Local>> {
    if let Some(idx) = frame_path
        .file_name()
        .and_then(|n| n.to_str())
        .and_then(parse_frame_index)
        && let Some(iso) = sidecar_map.get(&idx)
        && let Ok(parsed) = DateTime::parse_from_rfc3339(iso)
    {
        return Some(parsed.with_timezone(&Local));
    }

    fs::metadata(frame_path)
        .ok()
        .and_then(|meta| meta.modified().ok())
        .map(DateTime::<Local>::from)
}

/// Resolves and formats a frame's capture timestamp for preview or subtitle burn-in.
pub fn resolve_formatted_frame_timestamp(
    frame_path: &Path,
    sidecar_map: &HashMap<u64, String>,
    format: ExportTimestampFormat,
) -> Option<String> {
    resolve_frame_datetime(frame_path, sidecar_map)
        .map(|dt| format_frame_timestamp(&dt, format))
}

/// Returns the default monospace system font name used for ASS timestamp overlays.
pub fn default_timestamp_font_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "Consolas"
    } else if cfg!(target_os = "macos") {
        "Menlo"
    } else {
        "DejaVu Sans Mono"
    }
}

/// Formats ASS subtitle timestamps in `H:MM:SS.cc` from total centiseconds.
pub fn format_ass_time_cs(total_cs: u64) -> String {
    let cs = total_cs % 100;
    let total_sec = total_cs / 100;
    let sec = total_sec % 60;
    let total_min = total_sec / 60;
    let min = total_min % 60;
    let hours = total_min / 60;
    format!("{hours}:{min:02}:{sec:02}.{cs:02}")
}

fn sanitize_ass_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '\r' | '\n' => out.push(' '),
            '{' => out.push('('),
            '}' => out.push(')'),
            '\\' => out.push('/'),
            other => out.push(other),
        }
    }
    out
}

/// Writes an `.ass` subtitle script aligning per-frame bottom-right timestamps onto a `0.04s` virtual timeline.
pub fn write_timestamp_ass(
    ass_path: &Path,
    frame_labels: &[String],
    target_w: u32,
    target_h: u32,
) -> Result<(), String> {
    if frame_labels.is_empty() {
        return Err("Cannot write ASS timestamp overlay for zero frames.".to_string());
    }
    if let Some(parent) = ass_path.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            format!(
                "Failed to create ASS directory {}: {err}",
                parent.display()
            )
        })?;
    }

    let safe_w = target_w.max(2);
    let safe_h = target_h.max(2);
    let short_edge = safe_w.min(safe_h);
    let font_size = ((f64::from(short_edge) * 0.026).round() as u32).clamp(12, 56);
    let margin_r = ((f64::from(safe_w) * 0.014).round() as u32).clamp(8, 48);
    let margin_v = ((f64::from(safe_h) * 0.018).round() as u32).clamp(8, 44);
    let box_pad = ((f64::from(font_size) * 0.28).round() as u32).clamp(3, 14);
    let font_name = default_timestamp_font_name();

    let file = File::create(ass_path)
        .map_err(|err| format!("Failed to create ASS file {}: {err}", ass_path.display()))?;
    let mut writer = BufWriter::new(file);

    writeln!(
        writer,
        "[Script Info]\nScriptType: v4.00+\nPlayResX: {safe_w}\nPlayResY: {safe_h}\nWrapStyle: 2\nScaledBorderAndShadow: yes\n"
    )
    .map_err(|err| format!("Failed writing ASS header: {err}"))?;

    writeln!(
        writer,
        "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Timestamp,{font_name},{font_size},&H00FFFFFF,&H00FFFFFF,&H5A000000,&H5A000000,0,0,0,0,100,100,0,0,3,{box_pad},0,3,{margin_r},{margin_r},{margin_v},1\n"
    )
    .map_err(|err| format!("Failed writing ASS style: {err}"))?;

    writeln!(
        writer,
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
    )
    .map_err(|err| format!("Failed writing ASS events header: {err}"))?;

    let mut i = 0usize;
    while i < frame_labels.len() {
        let label = sanitize_ass_text(frame_labels[i].trim());
        if label.is_empty() {
            i += 1;
            continue;
        }
        let start_idx = i;
        while i + 1 < frame_labels.len()
            && sanitize_ass_text(frame_labels[i + 1].trim()) == label
        {
            i += 1;
        }
        // Extend the final frame across the trailing concat sentinel frame so its stamp holds.
        let end_idx = if i + 1 == frame_labels.len() {
            frame_labels.len() + 1
        } else {
            i + 1
        };
        let start_time =
            format_ass_time_cs((start_idx as u64).saturating_mul(TIMESTAMP_VIRTUAL_FRAME_CS));
        let end_time =
            format_ass_time_cs((end_idx as u64).saturating_mul(TIMESTAMP_VIRTUAL_FRAME_CS));
        writeln!(
            writer,
            "Dialogue: 0,{start_time},{end_time},Timestamp,,0,0,0,,{label}"
        )
        .map_err(|err| format!("Failed writing ASS dialogue: {err}"))?;
        i += 1;
    }

    writer
        .flush()
        .map_err(|err| format!("Failed flushing ASS file: {err}"))?;

    Ok(())
}

/// Builds deterministic FFmpeg CLI arguments for software timelapse compilation.
#[allow(clippy::too_many_arguments)]
pub fn build_ffmpeg_args(
    manifest_path: &Path,
    output_path: &Path,
    target_w: u32,
    target_h: u32,
    fps: u32,
    codec: ExportCodec,
    container: ExportContainer,
    crf: u8,
    speed: ExportSpeedPreset,
    timestamp_overlay: Option<TimestampOverlayArgs<'_>>,
) -> Vec<String> {
    let safe_fps = fps.clamp(MIN_EXPORT_FPS, MAX_EXPORT_FPS);
    let (min_crf, max_crf) = codec.crf_range();
    let safe_crf = crf.clamp(min_crf, max_crf);
    let effective_container = if codec.supported_containers().contains(&container) {
        container
    } else {
        codec.default_container()
    };

    let base_filter = format!(
        "scale='min({target_w},iw)':'min({target_h},ih)':force_original_aspect_ratio=decrease:flags=lanczos,pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
    );
    let filter = if let Some(overlay) = timestamp_overlay {
        let escaped_ass = escape_ffmpeg_filter_path(overlay.ass_path);
        let pts_scale = TIMESTAMP_VIRTUAL_FPS * overlay.frame_duration_sec;
        format!(
            "{base_filter},ass=filename='{escaped_ass}',settb=1/1000000,setpts=expr='round(PTS*{pts_scale:.12})':strip_fps=1,format=yuv420p"
        )
    } else {
        format!("{base_filter},format=yuv420p")
    };

    let mut args = vec![
        "-hide_banner".to_string(),
        "-y".to_string(),
        "-loglevel".to_string(),
        "info".to_string(),
        "-nostats".to_string(),
        "-progress".to_string(),
        "pipe:1".to_string(),
        "-f".to_string(),
        "concat".to_string(),
        "-safe".to_string(),
        "0".to_string(),
        "-i".to_string(),
        manifest_path.to_string_lossy().into_owned(),
        "-vf".to_string(),
        filter,
        "-r".to_string(),
        safe_fps.to_string(),
    ];

    if let Some(overlay) = timestamp_overlay {
        args.extend([
            "-frames:v".to_string(),
            overlay.expected_output_frames.max(1).to_string(),
        ]);
    }

    let speed_str = match speed {
        ExportSpeedPreset::Fast => "fast",
        ExportSpeedPreset::Medium => "medium",
        ExportSpeedPreset::Slow => "slow",
    };

    match codec {
        ExportCodec::H264 => {
            args.extend([
                "-c:v".to_string(),
                "libx264".to_string(),
                "-preset".to_string(),
                speed_str.to_string(),
                "-crf".to_string(),
                safe_crf.to_string(),
                "-pix_fmt".to_string(),
                "yuv420p".to_string(),
            ]);
        }
        ExportCodec::H265 => {
            args.extend([
                "-c:v".to_string(),
                "libx265".to_string(),
                "-preset".to_string(),
                speed_str.to_string(),
                "-crf".to_string(),
                safe_crf.to_string(),
                "-pix_fmt".to_string(),
                "yuv420p".to_string(),
            ]);
            if matches!(
                effective_container,
                ExportContainer::Mp4 | ExportContainer::Mov
            ) {
                args.extend(["-tag:v".to_string(), "hvc1".to_string()]);
            }
        }
        ExportCodec::Vp9 => {
            let cpu_used = match speed {
                ExportSpeedPreset::Fast => "4",
                ExportSpeedPreset::Medium => "2",
                ExportSpeedPreset::Slow => "1",
            };
            args.extend([
                "-c:v".to_string(),
                "libvpx-vp9".to_string(),
                "-crf".to_string(),
                safe_crf.to_string(),
                "-b:v".to_string(),
                "0".to_string(),
                "-deadline".to_string(),
                "good".to_string(),
                "-cpu-used".to_string(),
                cpu_used.to_string(),
                "-row-mt".to_string(),
                "1".to_string(),
                "-pix_fmt".to_string(),
                "yuv420p".to_string(),
            ]);
        }
        ExportCodec::Av1 => {
            let svt_preset = match speed {
                ExportSpeedPreset::Fast => "8",
                ExportSpeedPreset::Medium => "6",
                ExportSpeedPreset::Slow => "4",
            };
            args.extend([
                "-c:v".to_string(),
                "libsvtav1".to_string(),
                "-preset".to_string(),
                svt_preset.to_string(),
                "-crf".to_string(),
                safe_crf.to_string(),
                "-pix_fmt".to_string(),
                "yuv420p".to_string(),
            ]);
        }
    }

    if matches!(
        effective_container,
        ExportContainer::Mp4 | ExportContainer::Mov
    ) {
        args.extend(["-movflags".to_string(), "+faststart".to_string()]);
    }

    args.push(output_path.to_string_lossy().into_owned());
    args
}

/// Parses one line of FFmpeg `-progress pipe:1` output; returns `true` on `progress=...` flush.
pub fn parse_ffmpeg_progress_line(line: &str, acc: &mut ProgressAccum) -> bool {
    let trimmed = line.trim();
    let Some((key, val)) = trimmed.split_once('=') else {
        return false;
    };
    let val = val.trim();
    match key {
        "frame" => {
            if let Ok(frame) = val.parse::<u64>() {
                acc.frame = frame;
            }
        }
        "fps" => {
            if let Ok(fps) = val.parse::<f32>()
                && fps.is_finite()
                && fps >= 0.0
            {
                acc.fps = Some(fps);
            }
        }
        "out_time_us" => {
            if let Ok(us) = val.parse::<u64>() {
                acc.out_time_us = us;
            }
        }
        "out_time_ms" => {
            if acc.out_time_us == 0
                && let Ok(ms_or_us) = val.parse::<u64>()
            {
                acc.out_time_us = ms_or_us;
            }
        }
        "speed" => {
            if !val.is_empty() && val != "N/A" {
                acc.speed = Some(val.to_string());
            }
        }
        "progress" => {
            return true;
        }
        _ => {}
    }
    false
}

fn normalize_path_for_overlap(path: &Path) -> PathBuf {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut normalized = PathBuf::new();
    for comp in resolved.components() {
        match comp {
            Component::CurDir => {}
            Component::Prefix(prefix) => {
                let raw = prefix.as_os_str().to_string_lossy();
                let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
                if cfg!(target_os = "windows") {
                    normalized.push(stripped.to_ascii_lowercase());
                } else {
                    normalized.push(stripped);
                }
            }
            Component::Normal(part) => {
                if cfg!(target_os = "windows") {
                    normalized.push(part.to_string_lossy().to_ascii_lowercase());
                } else {
                    normalized.push(part);
                }
            }
            other => normalized.push(other.as_os_str()),
        }
    }
    normalized
}

/// Returns `true` when `candidate_dir` is the active capture session or nested/parent of it.
pub fn paths_match_or_nested(active_session_dir: &Path, candidate_dir: &Path) -> bool {
    let norm_active = normalize_path_for_overlap(active_session_dir);
    let norm_candidate = normalize_path_for_overlap(candidate_dir);
    norm_candidate == norm_active
        || norm_candidate.starts_with(&norm_active)
        || norm_active.starts_with(&norm_candidate)
}

pub fn is_source_active_capture(capture: &CaptureManager, source_dir: &Path) -> bool {
    let stats = capture.status();
    if stats.state == CaptureState::Idle {
        return false;
    }
    let Some(active_dir) = stats.session_dir.as_deref() else {
        return false;
    };
    paths_match_or_nested(Path::new(active_dir), source_dir)
}

fn emit_export_log(app: &AppHandle, level: &str, message: impl Into<String>) {
    let entry = ExportLogEntry {
        timestamp: Local::now().format("%H:%M:%S").to_string(),
        level: level.to_string(),
        message: message.into(),
    };
    let _ = app.emit(EVENT_EXPORT_LOG, entry);
}

fn emit_export_status(app: &AppHandle, status: &ExportStatus) {
    let _ = app.emit(EVENT_EXPORT_PROGRESS, status.clone());
}

/// Manages background FFmpeg timelapse compilation, frame caching for scrubbing, and cancellation.
pub struct ExportManager {
    status: Arc<Mutex<ExportStatus>>,
    cancel_flag: Arc<AtomicBool>,
    active_child: Arc<Mutex<Option<Child>>>,
    worker: Mutex<Option<JoinHandle<()>>>,
    frame_cache: Mutex<Option<CachedSourceFrames>>,
}

impl Default for ExportManager {
    fn default() -> Self {
        Self::new()
    }
}

impl ExportManager {
    pub fn new() -> Self {
        Self {
            status: Arc::new(Mutex::new(ExportStatus::default())),
            cancel_flag: Arc::new(AtomicBool::new(false)),
            active_child: Arc::new(Mutex::new(None)),
            worker: Mutex::new(None),
            frame_cache: Mutex::new(None),
        }
    }

    pub fn status(&self) -> ExportStatus {
        self.status.lock().expect("export status lock poisoned").clone()
    }

    pub fn inspect_source(
        &self,
        capture: &CaptureManager,
        source_dir: &Path,
    ) -> Result<ExportSourceInfo, String> {
        let (mut info, track_map) = inspect_source_dir(source_dir)?;
        info.is_active_capture = is_source_active_capture(capture, source_dir);
        let frame_timestamps = Arc::new(load_timestamps_for_source(source_dir));

        let mut cache = self.frame_cache.lock().expect("frame cache lock poisoned");
        *cache = Some(CachedSourceFrames {
            source_dir: info.source_dir.clone(),
            tracks: track_map,
            frame_timestamps,
        });

        Ok(info)
    }

    fn resolve_cached_track_frame(
        &self,
        source_dir: &str,
        track_id: Option<&str>,
        frame_index: usize,
    ) -> Result<Option<CachedTrackFrame>, String> {
        let source_key = source_dir.trim();
        if source_key.is_empty() {
            return Err("Source directory is required to preview frames.".to_string());
        }

        let (frames, timestamps) = {
            let cache_guard = self.frame_cache.lock().expect("frame cache lock poisoned");
            let cached = cache_guard
                .as_ref()
                .filter(|c| c.source_dir == source_key)
                .and_then(|c| {
                    Self::pick_track_frames(&c.tracks, track_id)
                        .map(|list| (list.clone(), Arc::clone(&c.frame_timestamps)))
                });
            drop(cache_guard);

            match cached {
                Some(hit) => hit,
                None => {
                    let source_path = Path::new(source_key);
                    let (info, track_map) = inspect_source_dir(source_path)?;
                    let timestamps = Arc::new(load_timestamps_for_source(source_path));
                    let picked = Self::pick_track_frames(&track_map, track_id)
                        .cloned()
                        .unwrap_or_default();
                    let mut cache_guard =
                        self.frame_cache.lock().expect("frame cache lock poisoned");
                    *cache_guard = Some(CachedSourceFrames {
                        source_dir: info.source_dir,
                        tracks: track_map,
                        frame_timestamps: Arc::clone(&timestamps),
                    });
                    (picked, timestamps)
                }
            }
        };

        if frames.is_empty() {
            return Ok(None);
        }
        let idx = frame_index.min(frames.len() - 1);
        Ok(Some((frames[idx].clone(), timestamps)))
    }

    pub fn read_frame_jpeg(&self, request: &ReadExportFrameRequest) -> Result<Vec<u8>, String> {
        let Some((path, _)) = self.resolve_cached_track_frame(
            &request.source_dir,
            request.track_id.as_deref(),
            request.frame_index,
        )?
        else {
            return Ok(Vec::new());
        };

        let max_w = request.max_width.max(160);
        let max_h = request.max_height.max(160);

        // Fast path: JPEG frames already within preview bounds bypass decode + re-encode.
        if is_jpeg_path(&path)
            && let Ok((w, h)) = image::image_dimensions(&path)
            && w > 0
            && h > 0
            && w <= max_w
            && h <= max_h
            && let Ok(bytes) = fs::read(&path)
        {
            return Ok(bytes);
        }

        let dynamic = image::open(&path)
            .map_err(|err| format!("Failed to decode frame {}: {err}", path.display()))?;
        let rgba = dynamic.to_rgba8();
        encode_preview_jpeg(&rgba, max_w, max_h, request.quality)
    }

    pub fn read_frame_timestamp(
        &self,
        request: &ReadExportFrameTimestampRequest,
    ) -> Result<Option<String>, String> {
        let Some((path, timestamps)) = self.resolve_cached_track_frame(
            &request.source_dir,
            request.track_id.as_deref(),
            request.frame_index,
        )?
        else {
            return Ok(None);
        };

        Ok(resolve_formatted_frame_timestamp(
            &path,
            &timestamps,
            request.format,
        ))
    }

    fn pick_track_frames<'a>(
        tracks: &'a HashMap<String, Vec<PathBuf>>,
        track_id: Option<&str>,
    ) -> Option<&'a Vec<PathBuf>> {
        if let Some(id) = track_id
            && let Some(found) = tracks.get(id)
        {
            return Some(found);
        }
        tracks
            .get("root")
            .or_else(|| tracks.values().next())
    }

    pub fn start_export(
        &self,
        app: AppHandle,
        capture: &CaptureManager,
        default_exports_dir: PathBuf,
        ffmpeg_binary: PathBuf,
        request: StartExportRequest,
    ) -> Result<ExportStatus, String> {
        let source_dir = PathBuf::from(request.source_dir.trim());
        if request.source_dir.trim().is_empty() || !source_dir.is_dir() {
            return Err(format!(
                "Export source directory does not exist: {}",
                request.source_dir
            ));
        }

        if is_source_active_capture(capture, &source_dir) {
            return Err(
                "This session is currently recording. Stop capture before exporting it."
                    .to_string(),
            );
        }

        {
            let guard = self.status.lock().expect("export status lock poisoned");
            if matches!(
                guard.state,
                ExportJobState::Preparing | ExportJobState::Encoding
            ) {
                return Err("An export is already in progress.".to_string());
            }
        }

        // Join any completed previous worker before launching a new one.
        if let Some(prev) = self
            .worker
            .lock()
            .expect("export worker lock poisoned")
            .take()
        {
            let _ = prev.join();
        }

        let clean_settings = request.settings.clone().sanitized();
        let effective_dir = effective_exports_dir(
            &default_exports_dir,
            request
                .output_dir_override
                .as_deref()
                .or(clean_settings.export_dir_override.as_deref()),
        );
        fs::create_dir_all(&effective_dir).map_err(|err| {
            format!(
                "Failed to create exports directory {}: {err}",
                effective_dir.display()
            )
        })?;

        let (source_info, track_frames) = inspect_source_dir(&source_dir)?;
        let selected_tracks = resolve_selected_tracks(&source_info, &request.track_ids)?;
        if selected_tracks.is_empty() {
            return Err("No exportable tracks found in source directory.".to_string());
        }

        let ref_track_id = request
            .reference_track_id
            .as_deref()
            .filter(|id| track_frames.contains_key(*id))
            .unwrap_or(selected_tracks[0].id.as_str());
        let ref_frames = track_frames
            .get(ref_track_id)
            .map(Vec::as_slice)
            .unwrap_or(&[]);

        let ext = clean_settings.container.extension();
        let base_stem = sanitize_output_stem(
            request.output_name.as_deref().unwrap_or(&source_info.name),
            &source_info.name,
        );
        let batch_mode = selected_tracks.len() > 1;
        let has_explicit_name = request
            .output_name
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());

        let mut prepared_jobs = Vec::with_capacity(selected_tracks.len());
        let mut total_frames_all_tracks = 0u64;

        for track in &selected_tracks {
            let frames = track_frames
                .get(&track.id)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            if frames.is_empty() {
                if selected_tracks.len() > 1 {
                    continue;
                }
                return Err(format!(
                    "Track '{}' contains zero image frames.",
                    track.label
                ));
            }

            let (t_start, t_end) = if track.id == ref_track_id {
                let last = frames.len() - 1;
                let s = request.trim_start.unwrap_or(0).min(last);
                let e = request.trim_end.unwrap_or(last).min(last);
                (Some(s), Some(e))
            } else {
                let (ms, me) =
                    map_trim_to_track(ref_frames, request.trim_start, request.trim_end, frames);
                (Some(ms), Some(me))
            };

            let plan = select_frames_for_export(
                frames,
                t_start,
                t_end,
                clean_settings.timing_mode,
                clean_settings.fps,
                clean_settings.target_duration_sec,
            )?;

            let (max_w, max_h, _) = scan_all_frame_dimensions(&plan.frames);
            let (target_w, target_h) =
                compute_even_target_dimensions(max_w, max_h, clean_settings.resolution)?;

            let track_stem = if batch_mode || (!has_explicit_name && source_info.is_separate_mode) {
                let suffix = sanitize_folder_segment(&track.label);
                format!("{base_stem}_{suffix}")
            } else {
                base_stem.clone()
            };

            let final_output = unique_output_file_path(&effective_dir, &track_stem, ext);
            let tmp_output = tmp_output_path_for(&final_output, ext);

            total_frames_all_tracks =
                total_frames_all_tracks.saturating_add(plan.expected_output_frames);
            prepared_jobs.push(PreparedTrackJob {
                track_id: track.id.clone(),
                track_label: track.label.clone(),
                plan,
                target_w,
                target_h,
                final_output,
                tmp_output,
            });
        }

        if prepared_jobs.is_empty() {
            return Err("Selected tracks contain zero image frames.".to_string());
        }

        let job_id = format!(
            "export_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        );

        self.cancel_flag.store(false, AtomicOrdering::SeqCst);
        if let Some(child) = self
            .active_child
            .lock()
            .expect("active child lock poisoned")
            .take()
        {
            drop(child);
        }

        let initial_status = ExportStatus {
            state: ExportJobState::Preparing,
            job_id: Some(job_id),
            source_dir: Some(source_info.source_dir.clone()),
            current_track_label: prepared_jobs.first().map(|j| j.track_label.clone()),
            track_index: 0,
            track_count: prepared_jobs.len(),
            encoded_frames: 0,
            total_frames: total_frames_all_tracks,
            percent: 0.0,
            encoding_fps: None,
            speed: None,
            eta_sec: None,
            elapsed_ms: 0,
            outputs: Vec::new(),
            error: None,
        };

        {
            let mut guard = self.status.lock().expect("export status lock poisoned");
            *guard = initial_status.clone();
        }
        emit_export_status(&app, &initial_status);
        emit_export_log(
            &app,
            "info",
            format!(
                "Starting export of '{}' ({} track{}, {} total frames) via {}",
                source_info.name,
                prepared_jobs.len(),
                if prepared_jobs.len() == 1 { "" } else { "s" },
                total_frames_all_tracks,
                ffmpeg_binary.display()
            ),
        );

        let status_arc = Arc::clone(&self.status);
        let cancel_arc = Arc::clone(&self.cancel_flag);
        let child_arc = Arc::clone(&self.active_child);

        let handle = thread::spawn(move || {
            run_export_worker(
                app,
                ffmpeg_binary,
                source_dir,
                clean_settings,
                prepared_jobs,
                total_frames_all_tracks,
                status_arc,
                cancel_arc,
                child_arc,
            );
        });

        *self.worker.lock().expect("export worker lock poisoned") = Some(handle);
        Ok(initial_status)
    }

    pub fn cancel(&self, app: Option<&AppHandle>) -> Result<ExportStatus, String> {
        self.cancel_flag.store(true, AtomicOrdering::SeqCst);
        let mut child_guard = self
            .active_child
            .lock()
            .expect("active child lock poisoned");
        if let Some(child) = child_guard.as_mut() {
            let _ = child.kill();
        }
        drop(child_guard);

        let current = self.status();
        if let Some(handle) = app
            && matches!(
                current.state,
                ExportJobState::Preparing | ExportJobState::Encoding
            )
        {
            emit_export_log(handle, "warn", "Export cancellation requested.");
        }
        Ok(current)
    }

    pub fn shutdown(&self) {
        let _ = self.cancel(None);
        if let Some(handle) = self
            .worker
            .lock()
            .expect("export worker lock poisoned")
            .take()
        {
            let _ = handle.join();
        }
    }
}

fn resolve_selected_tracks(
    source: &ExportSourceInfo,
    requested_ids: &[String],
) -> Result<Vec<ExportTrackInfo>, String> {
    if source.tracks.is_empty() {
        return Ok(Vec::new());
    }
    if requested_ids.is_empty() {
        return Ok(vec![source.tracks[0].clone()]);
    }

    let mut selected = Vec::with_capacity(requested_ids.len());
    for id in requested_ids {
        let Some(track) = source.tracks.iter().find(|t| &t.id == id) else {
            return Err(format!("Requested export track '{id}' was not found."));
        };
        if !selected.iter().any(|t: &ExportTrackInfo| t.id == track.id) {
            selected.push(track.clone());
        }
    }
    Ok(selected)
}

#[allow(clippy::too_many_arguments)]
fn run_export_worker(
    app: AppHandle,
    ffmpeg_binary: PathBuf,
    source_dir: PathBuf,
    settings: ExportSettings,
    jobs: Vec<PreparedTrackJob>,
    total_frames_all_tracks: u64,
    status_arc: Arc<Mutex<ExportStatus>>,
    cancel_flag: Arc<AtomicBool>,
    active_child: Arc<Mutex<Option<Child>>>,
) {
    let job_started = Instant::now();
    let mut completed_frames_offset = 0u64;
    let mut completed_outputs: Vec<ExportOutputFile> = Vec::new();
    let track_count = jobs.len();
    let sidecar_timestamps = if settings.timestamp_overlay_enabled {
        Some(load_timestamps_for_source(&source_dir))
    } else {
        None
    };

    for (idx, job) in jobs.into_iter().enumerate() {
        if cancel_flag.load(AtomicOrdering::SeqCst) {
            finish_cancelled(&app, &status_arc, job_started, completed_outputs);
            return;
        }

        let stamp_ns = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let manifest_path = std::env::temp_dir().join(format!(
            "desklapse_concat_{}_{}_{}.txt",
            std::process::id(),
            idx,
            stamp_ns
        ));
        let _manifest_guard = TempFileGuard(manifest_path.clone());

        let concat_frame_duration = if settings.timestamp_overlay_enabled {
            TIMESTAMP_VIRTUAL_FRAME_SEC
        } else {
            job.plan.frame_duration_sec
        };

        if let Err(err) =
            write_concat_manifest(&manifest_path, &job.plan.frames, concat_frame_duration)
        {
            finish_failed(&app, &status_arc, job_started, completed_outputs, err);
            return;
        }

        let ass_path = if let Some(ts_map) = sidecar_timestamps.as_ref() {
            let labels: Vec<String> = job
                .plan
                .frames
                .iter()
                .map(|frame_path| {
                    resolve_formatted_frame_timestamp(
                        frame_path,
                        ts_map,
                        settings.timestamp_format,
                    )
                    .unwrap_or_default()
                })
                .collect();
            let path = std::env::temp_dir().join(format!(
                "desklapse_ts_{}_{}_{}.ass",
                std::process::id(),
                idx,
                stamp_ns
            ));
            if let Err(err) = write_timestamp_ass(&path, &labels, job.target_w, job.target_h) {
                let _ = fs::remove_file(&path);
                finish_failed(&app, &status_arc, job_started, completed_outputs, err);
                return;
            }
            Some(path)
        } else {
            None
        };
        let _ass_guard = ass_path.as_ref().map(|p| TempFileGuard(p.clone()));

        let overlay_args = ass_path.as_deref().map(|path| TimestampOverlayArgs {
            ass_path: path,
            frame_duration_sec: job.plan.frame_duration_sec,
            expected_output_frames: job.plan.expected_output_frames,
        });

        let args = build_ffmpeg_args(
            &manifest_path,
            &job.tmp_output,
            job.target_w,
            job.target_h,
            settings.fps,
            settings.codec,
            settings.container,
            settings.crf,
            settings.speed_preset,
            overlay_args,
        );

        {
            let mut guard = status_arc.lock().expect("export status lock poisoned");
            guard.state = ExportJobState::Encoding;
            guard.current_track_label = Some(job.track_label.clone());
            guard.track_index = idx;
            guard.track_count = track_count;
            guard.elapsed_ms = job_started.elapsed().as_millis() as u64;
            emit_export_status(&app, &guard);
        }

        emit_export_log(
            &app,
            "info",
            format!(
                "Track {}/{}: '{}' -> {} ({}x{}, ~{} frames @ {} FPS{})",
                idx + 1,
                track_count,
                job.track_label,
                job.final_output.display(),
                job.target_w,
                job.target_h,
                job.plan.expected_output_frames,
                settings.fps,
                if settings.timestamp_overlay_enabled {
                    ", bottom-right timestamp"
                } else {
                    ""
                }
            ),
        );

        let mut cmd = Command::new(&ffmpeg_binary);
        cmd.args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = match cmd.spawn() {
            Ok(child) => child,
            Err(err) => {
                let _ = fs::remove_file(&job.tmp_output);
                finish_failed(
                    &app,
                    &status_arc,
                    job_started,
                    completed_outputs,
                    format!("Failed to start FFmpeg: {err}"),
                );
                return;
            }
        };

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        {
            let mut child_guard = active_child.lock().expect("active child lock poisoned");
            if cancel_flag.load(AtomicOrdering::SeqCst) {
                let _ = child.kill();
                let _ = child.wait();
                drop(child_guard);
                let _ = fs::remove_file(&job.tmp_output);
                finish_cancelled(&app, &status_arc, job_started, completed_outputs);
                return;
            }
            *child_guard = Some(child);
        }

        let app_for_stderr = app.clone();
        let stderr_lines = Arc::new(Mutex::new(Vec::<String>::new()));
        let stderr_lines_clone = Arc::clone(&stderr_lines);
        let stderr_thread = stderr.map(|pipe| {
            thread::spawn(move || {
                let reader = BufReader::new(pipe);
                for line in reader.lines().map_while(Result::ok) {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    {
                        let mut buf = stderr_lines_clone
                            .lock()
                            .expect("stderr buffer lock poisoned");
                        if buf.len() >= MAX_STDERR_LINES_RETAINED {
                            buf.remove(0);
                        }
                        buf.push(trimmed.to_string());
                    }
                    let level = if trimmed.to_ascii_lowercase().contains("error") {
                        "error"
                    } else {
                        "info"
                    };
                    emit_export_log(&app_for_stderr, level, trimmed.to_string());
                }
            })
        });

        let mut progress_acc = ProgressAccum::default();
        let mut last_emit = Instant::now()
            .checked_sub(PROGRESS_EMIT_INTERVAL)
            .unwrap_or_else(Instant::now);

        if let Some(pipe) = stdout {
            let reader = BufReader::new(pipe);
            for line in reader.lines().map_while(Result::ok) {
                if parse_ffmpeg_progress_line(&line, &mut progress_acc)
                    && last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL
                {
                    last_emit = Instant::now();
                    let clamped_track_frames =
                        progress_acc.frame.min(job.plan.expected_output_frames);
                    let global_encoded = completed_frames_offset
                        .saturating_add(clamped_track_frames)
                        .min(total_frames_all_tracks);
                    let percent = compute_percent(global_encoded, total_frames_all_tracks);
                    let elapsed_ms = job_started.elapsed().as_millis() as u64;
                    let eta_sec = estimate_eta_sec(elapsed_ms, percent);

                    let mut guard = status_arc.lock().expect("export status lock poisoned");
                    guard.encoded_frames = global_encoded;
                    guard.total_frames = total_frames_all_tracks;
                    guard.percent = percent;
                    guard.encoding_fps = progress_acc.fps;
                    guard.speed = progress_acc.speed.clone();
                    guard.eta_sec = eta_sec;
                    guard.elapsed_ms = elapsed_ms;
                    emit_export_status(&app, &guard);
                }
            }
        }

        if let Some(handle) = stderr_thread {
            let _ = handle.join();
        }

        let wait_result = {
            let mut child_guard = active_child.lock().expect("active child lock poisoned");
            child_guard.take().map(|mut c| c.wait())
        };
        drop(_ass_guard);
        drop(_manifest_guard);

        if cancel_flag.load(AtomicOrdering::SeqCst) {
            let _ = fs::remove_file(&job.tmp_output);
            finish_cancelled(&app, &status_arc, job_started, completed_outputs);
            return;
        }

        match wait_result {
            Some(Ok(exit)) if exit.success() => {
                if let Err(err) = fs::rename(&job.tmp_output, &job.final_output) {
                    let _ = fs::remove_file(&job.tmp_output);
                    finish_failed(
                        &app,
                        &status_arc,
                        job_started,
                        completed_outputs,
                        format!(
                            "FFmpeg succeeded but failed to finalize {}: {err}",
                            job.final_output.display()
                        ),
                    );
                    return;
                }

                let file_bytes = fs::metadata(&job.final_output)
                    .map(|m| m.len())
                    .unwrap_or(0);
                let out_file = ExportOutputFile {
                    track_id: job.track_id,
                    track_label: job.track_label.clone(),
                    output_path: job.final_output.to_string_lossy().into_owned(),
                    file_bytes,
                    frame_count: job.plan.expected_output_frames,
                    duration_sec: job.plan.estimated_duration_sec,
                    width: job.target_w,
                    height: job.target_h,
                };
                if completed_outputs.len() < MAX_EXPORT_OUTPUTS_IN_STATUS {
                    completed_outputs.push(out_file);
                }
                completed_frames_offset =
                    completed_frames_offset.saturating_add(job.plan.expected_output_frames);

                let mut guard = status_arc.lock().expect("export status lock poisoned");
                guard.encoded_frames = completed_frames_offset.min(total_frames_all_tracks);
                guard.percent = compute_percent(guard.encoded_frames, total_frames_all_tracks);
                guard.outputs = completed_outputs.clone();
                guard.elapsed_ms = job_started.elapsed().as_millis() as u64;
                emit_export_status(&app, &guard);
                emit_export_log(
                    &app,
                    "info",
                    format!("Completed '{}'", job.final_output.display()),
                );
            }
            Some(Ok(exit)) => {
                let _ = fs::remove_file(&job.tmp_output);
                let tail = stderr_lines
                    .lock()
                    .expect("stderr buffer lock poisoned")
                    .join(" | ");
                let mut detail = if tail.is_empty() {
                    format!("FFmpeg exited with status {exit}.")
                } else {
                    format!("FFmpeg exited with status {exit}: {tail}")
                };
                if settings.timestamp_overlay_enabled
                    && tail.to_ascii_lowercase().contains("no such filter: 'ass'")
                {
                    detail.push_str(" (Custom FFmpeg binary lacks libass; switch to the bundled FFmpeg sidecar or disable Timestamp Overlay.)");
                }
                finish_failed(&app, &status_arc, job_started, completed_outputs, detail);
                return;
            }
            Some(Err(err)) => {
                let _ = fs::remove_file(&job.tmp_output);
                finish_failed(
                    &app,
                    &status_arc,
                    job_started,
                    completed_outputs,
                    format!("Failed waiting for FFmpeg process: {err}"),
                );
                return;
            }
            None => {
                let _ = fs::remove_file(&job.tmp_output);
                finish_failed(
                    &app,
                    &status_arc,
                    job_started,
                    completed_outputs,
                    "FFmpeg process handle was unexpectedly missing.".to_string(),
                );
                return;
            }
        }
    }

    let mut guard = status_arc.lock().expect("export status lock poisoned");
    guard.state = ExportJobState::Completed;
    guard.encoded_frames = total_frames_all_tracks;
    guard.total_frames = total_frames_all_tracks;
    guard.percent = 100.0;
    guard.eta_sec = Some(0);
    guard.elapsed_ms = job_started.elapsed().as_millis() as u64;
    guard.outputs = completed_outputs;
    guard.error = None;
    emit_export_status(&app, &guard);
    emit_export_log(&app, "info", "All export tasks completed successfully.");
}

fn finish_cancelled(
    app: &AppHandle,
    status_arc: &Arc<Mutex<ExportStatus>>,
    started: Instant,
    outputs: Vec<ExportOutputFile>,
) {
    let mut guard = status_arc.lock().expect("export status lock poisoned");
    guard.state = ExportJobState::Cancelled;
    guard.eta_sec = None;
    guard.elapsed_ms = started.elapsed().as_millis() as u64;
    guard.outputs = outputs;
    guard.error = None;
    emit_export_status(app, &guard);
    emit_export_log(app, "warn", "Export cancelled and temporary files removed.");
}

fn finish_failed(
    app: &AppHandle,
    status_arc: &Arc<Mutex<ExportStatus>>,
    started: Instant,
    outputs: Vec<ExportOutputFile>,
    error: String,
) {
    let mut guard = status_arc.lock().expect("export status lock poisoned");
    guard.state = ExportJobState::Failed;
    guard.eta_sec = None;
    guard.elapsed_ms = started.elapsed().as_millis() as u64;
    guard.outputs = outputs;
    guard.error = Some(error.clone());
    emit_export_status(app, &guard);
    emit_export_log(app, "error", error);
}

fn compute_percent(encoded: u64, total: u64) -> f32 {
    if total == 0 {
        return 0.0;
    }
    ((encoded as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as f32
}

fn estimate_eta_sec(elapsed_ms: u64, percent: f32) -> Option<u64> {
    if !(1.0..100.0).contains(&percent) || elapsed_ms < 250 {
        return None;
    }
    let elapsed_sec = elapsed_ms as f64 / 1000.0;
    let remaining = elapsed_sec * ((100.0 - f64::from(percent)) / f64::from(percent));
    Some(remaining.max(0.0).round() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::monitors::MonitorInfo;
    use crate::session::{CreateSessionParams, create_session};
    use crate::settings::{CaptureTargetMode, ImageFormat, ResolutionCap};
    use image::{Rgb, RgbImage};

    fn temp_test_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock before unix epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("desklapse_export_{label}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn write_solid_image(path: &Path, width: u32, height: u32, color: [u8; 3]) {
        let mut img = RgbImage::new(width, height);
        for pixel in img.pixels_mut() {
            *pixel = Rgb(color);
        }
        img.save(path).expect("save synthetic frame");
    }

    #[test]
    fn natural_cmp_and_list_image_files_order_frames_predictably() {
        let dir = temp_test_dir("natural_sort");
        fs::write(dir.join("img10.png"), b"a").expect("w1");
        fs::write(dir.join("img2.png"), b"ab").expect("w2");
        fs::write(dir.join("frame_000003.jpg"), b"abc").expect("w3");
        fs::write(dir.join("frame_000001.jpg"), b"abcd").expect("w4");
        fs::write(dir.join("notes.txt"), b"ignore").expect("w5");

        assert_eq!(natural_cmp("img2.png", "img10.png"), Ordering::Less);
        assert_eq!(natural_cmp("IMG002.png", "img2.png"), Ordering::Greater);

        let (files, bytes) = list_image_files_sorted(&dir).expect("sorted list");
        let names: Vec<String> = files
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            names,
            vec![
                "frame_000001.jpg",
                "frame_000003.jpg",
                "img2.png",
                "img10.png"
            ]
        );
        assert_eq!(bytes, 10);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn inspect_source_handles_separate_session_and_arbitrary_folder() {
        let dir = temp_test_dir("inspect");
        let monitors = vec![
            MonitorInfo {
                id: 1,
                device_name: r"\\.\DISPLAY1".to_string(),
                friendly_name: "Left Display".to_string(),
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
                is_primary: true,
                thumbnail_data_url: None,
            },
            MonitorInfo {
                id: 2,
                device_name: r"\\.\DISPLAY2".to_string(),
                friendly_name: "Right Display".to_string(),
                x: 1920,
                y: 0,
                width: 1280,
                height: 720,
                scale_factor: 1.0,
                is_primary: false,
                thumbnail_data_url: None,
            },
        ];

        let separate = create_session(
            &dir,
            CreateSessionParams {
                custom_name: Some("Dual Run"),
                multi_monitor_mode: MultiMonitorMode::Separate,
                image_format: ImageFormat::Png,
                jpeg_quality: 85,
                interval_ms: 2000,
                resolution_cap: ResolutionCap::Native,
                target_mode: CaptureTargetMode::Monitors,
                capture_region: None,
                monitors: &monitors,
                windows: &[],
            },
        )
        .expect("create separate session");

        let sub1 = separate
            .session_dir
            .join(separate.metadata.monitors[0].subfolder.as_ref().unwrap());
        let sub2 = separate
            .session_dir
            .join(separate.metadata.monitors[1].subfolder.as_ref().unwrap());
        write_solid_image(&sub1.join("frame_000001.png"), 120, 80, [255, 0, 0]);
        write_solid_image(&sub1.join("frame_000002.png"), 140, 90, [0, 255, 0]);
        write_solid_image(&sub2.join("frame_000002.png"), 100, 60, [0, 0, 255]);

        let (info, map) = inspect_source_dir(&separate.session_dir).expect("inspect separate");
        assert!(info.is_desklapse_session);
        assert!(info.is_separate_mode);
        assert_eq!(info.tracks.len(), 2);
        assert_eq!(info.tracks[0].label, "Left Display");
        assert_eq!(info.tracks[0].width, 140);
        assert_eq!(info.tracks[0].height, 90);
        assert!(info.tracks[0].has_variable_dimensions);
        assert_eq!(info.tracks[1].label, "Right Display");
        assert_eq!(info.tracks[1].frame_count, 1);
        assert_eq!(map[&info.tracks[0].id].len(), 2);

        // Arbitrary external folder without session.json
        let ext_dir = dir.join("External Shots");
        fs::create_dir_all(&ext_dir).expect("create external");
        write_solid_image(&ext_dir.join("shot_2.jpg"), 64, 48, [10, 20, 30]);
        write_solid_image(&ext_dir.join("shot_10.jpg"), 64, 48, [40, 50, 60]);

        let (ext_info, ext_map) = inspect_source_dir(&ext_dir).expect("inspect external");
        assert!(!ext_info.is_desklapse_session);
        assert!(!ext_info.is_separate_mode);
        assert_eq!(ext_info.name, "External Shots");
        assert_eq!(ext_info.tracks.len(), 1);
        assert_eq!(ext_info.tracks[0].frame_count, 2);
        assert!(!ext_info.tracks[0].has_variable_dimensions);
        assert_eq!(ext_map["root"].len(), 2);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn select_frames_covers_fixed_fps_and_target_duration_subsample_and_stretch() {
        let frames: Vec<PathBuf> = (1..=100)
            .map(|i| PathBuf::from(format!("frame_{i:06}.jpg")))
            .collect();

        // Fixed FPS over trimmed subset [10..=29] -> 20 frames @ 10 FPS = 2.0s
        let fixed = select_frames_for_export(
            &frames,
            Some(10),
            Some(29),
            ExportTimingMode::FixedFps,
            10,
            30,
        )
        .expect("fixed plan");
        assert_eq!(fixed.frames.len(), 20);
        assert_eq!(fixed.expected_output_frames, 20);
        assert!((fixed.frame_duration_sec - 0.1).abs() < 1e-6);
        assert!((fixed.estimated_duration_sec - 2.0).abs() < 1e-6);

        // Target duration subsample: 100 frames -> 2s @ 10 FPS = 20 frames keeping first & last
        let sub = select_frames_for_export(
            &frames,
            None,
            None,
            ExportTimingMode::TargetDuration,
            10,
            2,
        )
        .expect("subsample plan");
        assert_eq!(sub.frames.len(), 20);
        assert_eq!(sub.frames.first(), frames.first());
        assert_eq!(sub.frames.last(), frames.last());
        assert!((sub.frame_duration_sec - 0.1).abs() < 1e-6);

        // Target duration stretch: 5 frames -> 5s @ 30 FPS = 150 output frames (1s each input)
        let stretch = select_frames_for_export(
            &frames[..5],
            None,
            None,
            ExportTimingMode::TargetDuration,
            30,
            5,
        )
        .expect("stretch plan");
        assert_eq!(stretch.frames.len(), 5);
        assert_eq!(stretch.expected_output_frames, 150);
        assert!((stretch.frame_duration_sec - 1.0).abs() < 1e-6);
        assert!((stretch.estimated_duration_sec - 5.0).abs() < 1e-6);
    }

    #[test]
    fn maps_trim_by_frame_number_across_separate_tracks() {
        let ref_track = vec![
            PathBuf::from("frame_000001.jpg"),
            PathBuf::from("frame_000002.jpg"),
            PathBuf::from("frame_000003.jpg"),
            PathBuf::from("frame_000004.jpg"),
        ];
        let peer_track = vec![
            PathBuf::from("frame_000001.jpg"),
            PathBuf::from("frame_000003.jpg"),
            PathBuf::from("frame_000004.jpg"),
        ];
        assert_eq!(
            map_trim_to_track(&ref_track, Some(1), Some(2), &peer_track),
            (1, 1)
        );
        assert_eq!(
            map_trim_to_track(&ref_track, Some(1), Some(3), &peer_track),
            (1, 2)
        );
    }

    #[test]
    fn even_target_dimensions_never_upscale_and_pad_odd_sizes() {
        assert_eq!(
            compute_even_target_dimensions(1921, 1081, ExportResolution::Original).unwrap(),
            (1922, 1082)
        );
        // Never upscales 720p source when 1080p cap is selected
        assert_eq!(
            compute_even_target_dimensions(1280, 720, ExportResolution::Max1080p).unwrap(),
            (1280, 720)
        );
        // Downscales 4K to 1080p proportionally
        assert_eq!(
            compute_even_target_dimensions(3840, 2160, ExportResolution::Max1080p).unwrap(),
            (1920, 1080)
        );
        // Portrait 1440x2560 capped to 720p short edge -> 720x1280
        assert_eq!(
            compute_even_target_dimensions(1440, 2560, ExportResolution::Max720p).unwrap(),
            (720, 1280)
        );
    }

    #[test]
    fn concat_escaping_manifest_and_ffmpeg_args_match_codec_rules() {
        let dir = temp_test_dir("manifest_args");
        let manifest = dir.join("concat.txt");
        let frames = vec![
            PathBuf::from(r"\\?\C:\Users\bob's\frame_000001.jpg"),
            PathBuf::from(r"C:\Users\bob's\frame_000002.jpg"),
        ];
        assert_eq!(
            escape_concat_path(&frames[0]),
            r"C:/Users/bob'\''s/frame_000001.jpg"
        );

        write_concat_manifest(&manifest, &frames, 0.033333333).expect("write manifest");
        let content = fs::read_to_string(&manifest).expect("read manifest");
        assert!(content.starts_with("ffconcat version 1.0\n"));
        assert!(content.contains("file 'C:/Users/bob'\\''s/frame_000001.jpg'\n"));
        assert!(content.ends_with("file 'C:/Users/bob'\\''s/frame_000002.jpg'\n"));

        let out = dir.join("out.tmp.mp4");
        let h264 = build_ffmpeg_args(
            &manifest,
            &out,
            1920,
            1080,
            30,
            ExportCodec::H264,
            ExportContainer::Mp4,
            20,
            ExportSpeedPreset::Medium,
            None,
        );
        assert!(h264.contains(&"libx264".to_string()));
        assert!(h264.contains(&"+faststart".to_string()));
        assert!(!h264.contains(&"-vsync".to_string()));
        assert!(!h264.contains(&"-frames:v".to_string()));

        let vp9 = build_ffmpeg_args(
            &manifest,
            &dir.join("out.tmp.webm"),
            1280,
            720,
            30,
            ExportCodec::Vp9,
            ExportContainer::Webm,
            30,
            ExportSpeedPreset::Fast,
            None,
        );
        assert!(vp9.windows(2).any(|w| w == ["-b:v", "0"]));
        assert!(vp9.windows(2).any(|w| w == ["-cpu-used", "4"]));
        assert!(!vp9.contains(&"+faststart".to_string()));

        let av1 = build_ffmpeg_args(
            &manifest,
            &dir.join("out.tmp.mkv"),
            1280,
            720,
            30,
            ExportCodec::Av1,
            ExportContainer::Mkv,
            30,
            ExportSpeedPreset::Slow,
            None,
        );
        assert!(av1.contains(&"libsvtav1".to_string()));
        assert!(av1.windows(2).any(|w| w == ["-preset", "4"]));

        let h265 = build_ffmpeg_args(
            &manifest,
            &dir.join("out.tmp.mov"),
            1280,
            720,
            30,
            ExportCodec::H265,
            ExportContainer::Mov,
            22,
            ExportSpeedPreset::Medium,
            None,
        );
        assert!(h265.windows(2).any(|w| w == ["-tag:v", "hvc1"]));

        let ass_file = PathBuf::from(r"\\?\C:\Users\bob's\overlay.ass");
        let with_ts = build_ffmpeg_args(
            &manifest,
            &out,
            1920,
            1080,
            60,
            ExportCodec::H264,
            ExportContainer::Mp4,
            20,
            ExportSpeedPreset::Medium,
            Some(TimestampOverlayArgs {
                ass_path: &ass_file,
                frame_duration_sec: 1.0 / 60.0,
                expected_output_frames: 42,
            }),
        );
        let vf_idx = with_ts
            .iter()
            .position(|a| a == "-vf")
            .expect("-vf present");
        let vf = &with_ts[vf_idx + 1];
        assert!(vf.contains(r"ass=filename='C\:/Users/bob'\\\''s/overlay.ass'"));
        assert!(vf.contains("settb=1/1000000"));
        assert!(vf.contains(":strip_fps=1"));
        assert!(with_ts.windows(2).any(|w| w == ["-frames:v", "42"]));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_progress_lines_sanitizes_names_and_guards_active_capture_overlap() {
        let mut acc = ProgressAccum::default();
        assert!(!parse_ffmpeg_progress_line("frame=42", &mut acc));
        assert!(!parse_ffmpeg_progress_line("fps=61.5", &mut acc));
        assert!(!parse_ffmpeg_progress_line("out_time_us=1400000", &mut acc));
        assert!(!parse_ffmpeg_progress_line("speed=2.05x", &mut acc));
        assert!(parse_ffmpeg_progress_line("progress=continue", &mut acc));
        assert_eq!(acc.frame, 42);
        assert_eq!(acc.fps, Some(61.5));
        assert_eq!(acc.out_time_us, 1_400_000);
        assert_eq!(acc.speed.as_deref(), Some("2.05x"));

        assert_eq!(
            sanitize_output_stem("My: Demo.mp4", "fallback"),
            "My_ Demo"
        );
        assert_eq!(sanitize_output_stem("CON", "fallback"), "export_CON");

        let dir = temp_test_dir("unique_out");
        let first = unique_output_file_path(&dir, "demo", "mp4");
        assert_eq!(first, dir.join("demo.mp4"));
        fs::write(&first, b"1").expect("write first");
        let second = unique_output_file_path(&dir, "demo", "mp4");
        assert_eq!(second, dir.join("demo_2.mp4"));

        let session = dir.join("session_live");
        let sub = session.join("monitor_1_DISPLAY1");
        let other = dir.join("session_old");
        fs::create_dir_all(&sub).expect("create sub");
        fs::create_dir_all(&other).expect("create other");

        assert!(paths_match_or_nested(&session, &session));
        assert!(paths_match_or_nested(&session, &sub));
        assert!(!paths_match_or_nested(&session, &other));

        let _ = fs::remove_dir_all(&dir);
    }

    fn find_bundled_ffmpeg_for_test() -> Option<PathBuf> {
        let binaries_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
        fs::read_dir(&binaries_dir).ok().and_then(|entries| {
            entries
                .filter_map(Result::ok)
                .map(|e| e.path())
                .find(|p| {
                    p.is_file()
                        && p.file_name()
                            .and_then(|n| n.to_str())
                            .is_some_and(|n| n.starts_with("ffmpeg-"))
                })
        })
    }

    #[test]
    fn resolves_frame_timestamps_with_sidecar_parent_and_mtime_fallback() {
        let dir = temp_test_dir("ts_resolve");
        let sub = dir.join("monitor_1_DISPLAY1");
        fs::create_dir_all(&sub).expect("create subfolder");

        let f1 = sub.join("frame_000001.png");
        let f2 = sub.join("frame_000002.png");
        let ext_img = dir.join("custom_shot.png");
        write_solid_image(&f1, 16, 16, [10, 20, 30]);
        write_solid_image(&f2, 16, 16, [40, 50, 60]);
        write_solid_image(&ext_img, 16, 16, [70, 80, 90]);

        crate::session::append_frame_timestamp(&dir, 1, "2026-11-23T14:05:12+08:00")
            .expect("append ts");

        let loaded = load_timestamps_for_source(&sub);
        assert_eq!(loaded.len(), 1);

        let dt1 = resolve_frame_datetime(&f1, &loaded).expect("sidecar dt1");
        let expected_local = DateTime::parse_from_rfc3339("2026-11-23T14:05:12+08:00")
            .unwrap()
            .with_timezone(&Local);
        assert_eq!(dt1, expected_local);

        assert_eq!(
            format_frame_timestamp(&dt1, ExportTimestampFormat::DateTime),
            expected_local.format("%Y-%m-%d %H:%M:%S").to_string()
        );
        assert_eq!(
            format_frame_timestamp(&dt1, ExportTimestampFormat::TimeOnly),
            expected_local.format("%H:%M:%S").to_string()
        );
        assert_eq!(
            format_frame_timestamp(&dt1, ExportTimestampFormat::DateTime12h),
            expected_local.format("%b %d, %Y %I:%M:%S %p").to_string()
        );
        assert_eq!(
            format_frame_timestamp(&dt1, ExportTimestampFormat::Time12h),
            expected_local.format("%I:%M:%S %p").to_string()
        );

        // Frame 2 lacks sidecar entry and falls back to file mtime.
        assert!(resolve_frame_datetime(&f2, &loaded).is_some());
        // External image without frame_NNNNNN index falls back to file mtime.
        assert!(resolve_frame_datetime(&ext_img, &loaded).is_some());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn writes_coalesced_bottom_right_ass_script_and_escapes_filter_paths() {
        let dir = temp_test_dir("ass_script");
        let ass_path = dir.join("overlay.ass");

        let labels = vec![
            "2026-11-23 14:05:12".to_string(),
            "2026-11-23 14:05:12".to_string(),
            "2026-11-23 14:05:14".to_string(),
        ];
        write_timestamp_ass(&ass_path, &labels, 1920, 1080).expect("write ass");

        let content = fs::read_to_string(&ass_path).expect("read ass");
        assert!(content.contains("PlayResX: 1920\nPlayResY: 1080"));
        assert!(content.contains(", BorderStyle, Outline, Shadow, Alignment,"));
        // Style has BorderStyle=3, Shadow=0, Alignment=3 (bottom-right)
        assert!(content.contains(",3,8,0,3,"));
        // First two frames coalesce into 0:00:00.00 -> 0:00:00.08
        assert!(content.contains("Dialogue: 0,0:00:00.00,0:00:00.08,Timestamp,,0,0,0,,2026-11-23 14:05:12"));
        // Final frame extends across sentinel frame: 0:00:00.08 -> 0:00:00.16
        assert!(content.contains("Dialogue: 0,0:00:00.08,0:00:00.16,Timestamp,,0,0,0,,2026-11-23 14:05:14"));

        assert_eq!(
            escape_ffmpeg_filter_path(Path::new(r"\\?\C:\Users\bob's\ts.ass")),
            r"C\:/Users/bob'\\\''s/ts.ass"
        );
        assert_eq!(format_ass_time_cs(366_105), "1:01:01.05");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn real_ffmpeg_compiles_mixed_odd_dimension_frames_into_mp4() {
        let Some(ffmpeg_bin) = find_bundled_ffmpeg_for_test() else {
            return;
        };

        let dir = temp_test_dir("real_ffmpeg");
        let f1 = dir.join("frame_000001.png");
        let f2 = dir.join("frame_000002.png");
        let f3 = dir.join("frame_000003.png");
        write_solid_image(&f1, 161, 121, [220, 40, 40]);
        write_solid_image(&f2, 201, 151, [40, 200, 80]);
        write_solid_image(&f3, 161, 121, [40, 90, 230]);

        let frames = vec![f1, f2, f3];
        let plan = select_frames_for_export(
            &frames,
            None,
            None,
            ExportTimingMode::FixedFps,
            10,
            30,
        )
        .expect("plan");
        let (max_w, max_h, variable) = scan_all_frame_dimensions(&plan.frames);
        assert_eq!((max_w, max_h, variable), (201, 151, true));
        let (target_w, target_h) =
            compute_even_target_dimensions(max_w, max_h, ExportResolution::Original)
                .expect("even dims");
        assert_eq!((target_w, target_h), (202, 152));

        let manifest = dir.join("concat.txt");
        write_concat_manifest(&manifest, &plan.frames, plan.frame_duration_sec)
            .expect("write manifest");

        let out_mp4 = dir.join("mixed_odd.mp4");
        let args = build_ffmpeg_args(
            &manifest,
            &out_mp4,
            target_w,
            target_h,
            10,
            ExportCodec::H264,
            ExportContainer::Mp4,
            23,
            ExportSpeedPreset::Fast,
            None,
        );

        let output = Command::new(&ffmpeg_bin)
            .args(&args)
            .output()
            .expect("run real ffmpeg binary");
        assert!(
            output.status.success(),
            "ffmpeg failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        let meta = fs::metadata(&out_mp4).expect("mp4 output exists");
        assert!(meta.len() > 500);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn real_ffmpeg_burns_distinct_bottom_right_timestamps_across_mixed_dims() {
        let Some(ffmpeg_bin) = find_bundled_ffmpeg_for_test() else {
            return;
        };

        let dir = temp_test_dir("real_ffmpeg_timestamp");
        let f1 = dir.join("frame_000001.png");
        let f2 = dir.join("frame_000002.png");
        let f3 = dir.join("frame_000003.png");
        // Frame 1 and Frame 3 are identical solid red images; Frame 2 has a different odd size.
        write_solid_image(&f1, 321, 241, [220, 40, 40]);
        write_solid_image(&f2, 401, 301, [40, 200, 80]);
        write_solid_image(&f3, 321, 241, [220, 40, 40]);

        crate::session::append_frame_timestamp(&dir, 1, "2026-11-23T09:00:00+08:00").expect("ts1");
        crate::session::append_frame_timestamp(&dir, 2, "2026-11-23T09:05:30+08:00").expect("ts2");
        crate::session::append_frame_timestamp(&dir, 3, "2026-11-23T09:12:45+08:00").expect("ts3");

        let frames = vec![f1, f2, f3];
        let plan = select_frames_for_export(
            &frames,
            None,
            None,
            ExportTimingMode::FixedFps,
            60,
            30,
        )
        .expect("plan");
        let (max_w, max_h, _) = scan_all_frame_dimensions(&plan.frames);
        let (target_w, target_h) =
            compute_even_target_dimensions(max_w, max_h, ExportResolution::Original)
                .expect("even dims");
        assert_eq!((target_w, target_h), (402, 302));

        let sidecar = load_timestamps_for_source(&dir);
        let labels: Vec<String> = plan
            .frames
            .iter()
            .map(|p| {
                resolve_formatted_frame_timestamp(p, &sidecar, ExportTimestampFormat::DateTime)
                    .expect("formatted timestamp")
            })
            .collect();
        assert_ne!(labels[0], labels[2]);

        let manifest = dir.join("concat.txt");
        write_concat_manifest(&manifest, &plan.frames, TIMESTAMP_VIRTUAL_FRAME_SEC)
            .expect("write virtual concat");
        let ass_path = dir.join("timestamps.ass");
        write_timestamp_ass(&ass_path, &labels, target_w, target_h).expect("write ass");

        let out_mp4 = dir.join("stamped.mp4");
        let args = build_ffmpeg_args(
            &manifest,
            &out_mp4,
            target_w,
            target_h,
            60,
            ExportCodec::H264,
            ExportContainer::Mp4,
            18,
            ExportSpeedPreset::Fast,
            Some(TimestampOverlayArgs {
                ass_path: &ass_path,
                frame_duration_sec: plan.frame_duration_sec,
                expected_output_frames: plan.expected_output_frames,
            }),
        );

        let output = Command::new(&ffmpeg_bin)
            .args(&args)
            .output()
            .expect("run real ffmpeg with timestamp overlay");
        assert!(
            output.status.success(),
            "ffmpeg timestamp encode failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );

        // Decode every frame back to PNG and verify bottom-right text + distinct stamps.
        let decoded_pattern = dir.join("decoded_%02d.png");
        let decode_out = Command::new(&ffmpeg_bin)
            .args([
                "-hide_banner",
                "-y",
                "-i",
                out_mp4.to_string_lossy().as_ref(),
                decoded_pattern.to_string_lossy().as_ref(),
            ])
            .output()
            .expect("decode stamped mp4");
        assert!(
            decode_out.status.success(),
            "ffmpeg decode failed: {}",
            String::from_utf8_lossy(&decode_out.stderr)
        );

        let d1 = image::open(dir.join("decoded_01.png"))
            .expect("frame 1")
            .to_rgb8();
        let d2 = image::open(dir.join("decoded_02.png"))
            .expect("frame 2")
            .to_rgb8();
        let d3 = image::open(dir.join("decoded_03.png"))
            .expect("frame 3")
            .to_rgb8();
        assert!(!dir.join("decoded_04.png").exists(), "expected exactly 3 frames");
        assert_eq!(d1.dimensions(), (target_w, target_h));
        assert_eq!(d2.dimensions(), (target_w, target_h));
        assert_eq!(d3.dimensions(), (target_w, target_h));

        // Top-left quadrant remains untouched (black letterbox or red canvas, no white text).
        let top_left_bright = (0..target_h / 4)
            .flat_map(|y| (0..target_w / 4).map(move |x| (x, y)))
            .any(|(x, y)| {
                let p = d1.get_pixel(x, y);
                p[0] > 180 && p[1] > 180 && p[2] > 180
            });
        assert!(!top_left_bright, "unexpected overlay in top-left quadrant");

        // Bottom-right quadrant has bright white text pixels burned in.
        let mut br_d1 = Vec::new();
        let mut br_d3 = Vec::new();
        let mut has_white_glyph = false;
        let mut has_dark_pill = false;
        for y in (target_h / 2)..target_h {
            for x in (target_w / 2)..target_w {
                let p1 = d1.get_pixel(x, y);
                let p3 = d3.get_pixel(x, y);
                if p1[0] > 180 && p1[1] > 180 && p1[2] > 180 {
                    has_white_glyph = true;
                }
                if p1[0] < 90 && p1[1] < 90 && p1[2] < 90 {
                    has_dark_pill = true;
                }
                br_d1.extend_from_slice(&p1.0);
                br_d3.extend_from_slice(&p3.0);
            }
        }
        assert!(has_white_glyph, "missing bright timestamp text at bottom-right");
        assert!(has_dark_pill, "missing dark timestamp pill at bottom-right");
        assert_ne!(
            br_d1, br_d3,
            "identical red input frames 1 and 3 must show different burned-in timestamps"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
