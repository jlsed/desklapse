use crate::timing::normalize_hh_mm;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const MIN_INTERVAL_MS: u64 = 500;
pub const MAX_INTERVAL_MS: u64 = 86_400_000;
pub const DEFAULT_INTERVAL_MS: u64 = 2_000;
pub const MAX_INTERVAL_PRESETS: usize = 12;
pub const MIN_JPEG_QUALITY: u8 = 50;
pub const MAX_JPEG_QUALITY: u8 = 100;
pub const DEFAULT_JPEG_QUALITY: u8 = 85;
pub const MAX_START_DELAY_SEC: u32 = 60;
pub const MIN_AUTO_STOP_DURATION_MIN: u32 = 1;
pub const MAX_AUTO_STOP_DURATION_MIN: u32 = 1_440;
pub const MIN_AUTO_STOP_FRAMES: u64 = 1;
pub const MAX_AUTO_STOP_FRAMES: u64 = 1_000_000;
pub const DEFAULT_SCHEDULE_START: &str = "09:00";
pub const DEFAULT_SCHEDULE_END: &str = "17:00";
pub const MIN_IDLE_HIBERNATE_SEC: u32 = 5;
pub const MAX_IDLE_HIBERNATE_SEC: u32 = 7_200;
pub const DEFAULT_IDLE_HIBERNATE_SEC: u32 = 120;
pub const MIN_REGION_SIZE: u32 = 16;
pub const DEFAULT_HOTKEY_TOGGLE_PAUSE: &str = "CmdOrControl+Alt+P";
pub const DEFAULT_HOTKEY_STOP: &str = "CmdOrControl+Alt+S";
pub const MIN_EXPORT_FPS: u32 = 1;
pub const MAX_EXPORT_FPS: u32 = 120;
pub const DEFAULT_EXPORT_FPS: u32 = 30;
pub const MIN_TARGET_DURATION_SEC: u32 = 1;
pub const MAX_TARGET_DURATION_SEC: u32 = 3_600;
pub const DEFAULT_TARGET_DURATION_SEC: u32 = 30;
pub const DEFAULT_EXPORT_CRF_H264: u8 = 20;
pub const MAX_PERSISTENT_SOURCES: usize = 32;

pub fn default_interval_presets_ms() -> Vec<u64> {
    vec![1_000, 2_000, 5_000, 10_000, 30_000, 60_000]
}

const fn default_true() -> bool {
    true
}

pub const fn default_idle_hibernate_sec() -> u32 {
    DEFAULT_IDLE_HIBERNATE_SEC
}

fn default_hotkey_toggle_pause() -> Option<String> {
    Some(DEFAULT_HOTKEY_TOGGLE_PAUSE.to_string())
}

fn default_hotkey_stop() -> Option<String> {
    Some(DEFAULT_HOTKEY_STOP.to_string())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ImageFormat {
    #[default]
    Jpeg,
    Png,
}

impl ImageFormat {
    pub fn extension(self) -> &'static str {
        match self {
            ImageFormat::Jpeg => "jpg",
            ImageFormat::Png => "png",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum MultiMonitorMode {
    #[default]
    Stitched,
    Separate,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum CaptureTargetMode {
    #[default]
    Monitors,
    Region,
    Windows,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedWindowTarget {
    pub window_id: u32,
    pub app_name: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistentAppSource {
    pub app_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistentMonitorSource {
    pub device_name: String,
    pub friendly_name: String,
    #[serde(default)]
    pub x: i32,
    #[serde(default)]
    pub y: i32,
    #[serde(default)]
    pub width: u32,
    #[serde(default)]
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersistentSources {
    #[serde(default)]
    pub monitors: Vec<PersistentMonitorSource>,
    #[serde(default)]
    pub apps: Vec<PersistentAppSource>,
}

impl PersistentSources {
    /// Trims names, drops empties, deduplicates (apps case-insensitively, monitors exact),
    /// and caps each list at `MAX_PERSISTENT_SOURCES`.
    pub fn sanitized(self) -> Self {
        let mut unique_monitors =
            Vec::with_capacity(self.monitors.len().min(MAX_PERSISTENT_SOURCES));
        for mut mon in self.monitors {
            let device = mon.device_name.trim().to_string();
            if device.is_empty() {
                continue;
            }
            if unique_monitors
                .iter()
                .any(|existing: &PersistentMonitorSource| existing.device_name == device)
            {
                continue;
            }
            let friendly = mon.friendly_name.trim().to_string();
            mon.device_name = device.clone();
            mon.friendly_name = if friendly.is_empty() {
                device
            } else {
                friendly
            };
            unique_monitors.push(mon);
            if unique_monitors.len() >= MAX_PERSISTENT_SOURCES {
                break;
            }
        }

        let mut unique_apps = Vec::with_capacity(self.apps.len().min(MAX_PERSISTENT_SOURCES));
        let mut seen_apps_lower = Vec::with_capacity(self.apps.len().min(MAX_PERSISTENT_SOURCES));
        for mut app in self.apps {
            let trimmed = app.app_name.trim().to_string();
            if trimmed.is_empty() {
                continue;
            }
            let lower = trimmed.to_ascii_lowercase();
            if seen_apps_lower.contains(&lower) {
                continue;
            }
            seen_apps_lower.push(lower);
            app.app_name = trimmed;
            unique_apps.push(app);
            if unique_apps.len() >= MAX_PERSISTENT_SOURCES {
                break;
            }
        }

        Self {
            monitors: unique_monitors,
            apps: unique_apps,
        }
    }

    pub fn has_app(&self, app_name: &str) -> bool {
        let trimmed = app_name.trim();
        !trimmed.is_empty()
            && self
                .apps
                .iter()
                .any(|app| app.app_name.trim().eq_ignore_ascii_case(trimmed))
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn has_monitor(&self, device_name: &str) -> bool {
        let trimmed = device_name.trim();
        !trimmed.is_empty()
            && self
                .monitors
                .iter()
                .any(|mon| mon.device_name.trim() == trimmed)
    }

    pub fn is_empty(&self) -> bool {
        self.monitors.is_empty() && self.apps.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureRegion {
    pub monitor_device_name: String,
    pub monitor_friendly_name: String,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum ResolutionCap {
    #[default]
    #[serde(rename = "native")]
    Native,
    #[serde(rename = "1440p")]
    Max1440p,
    #[serde(rename = "1080p")]
    Max1080p,
    #[serde(rename = "720p")]
    Max720p,
}

impl ResolutionCap {
    pub fn max_short_edge(self) -> Option<u32> {
        match self {
            ResolutionCap::Native => None,
            ResolutionCap::Max1440p => Some(1440),
            ResolutionCap::Max1080p => Some(1080),
            ResolutionCap::Max720p => Some(720),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ScheduleConfig {
    pub enabled: bool,
    pub start_time: String,
    pub end_time: String,
    pub repeat_daily: bool,
}

impl Default for ScheduleConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            start_time: DEFAULT_SCHEDULE_START.to_string(),
            end_time: DEFAULT_SCHEDULE_END.to_string(),
            repeat_daily: false,
        }
    }
}

impl ScheduleConfig {
    pub fn sanitized(mut self) -> Self {
        self.start_time = normalize_hh_mm(&self.start_time, DEFAULT_SCHEDULE_START);
        self.end_time = normalize_hh_mm(&self.end_time, DEFAULT_SCHEDULE_END);
        self
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ExportTimingMode {
    #[default]
    FixedFps,
    TargetDuration,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ExportContainer {
    #[default]
    Mp4,
    Mov,
    Mkv,
    Webm,
}

impl ExportContainer {
    pub fn extension(self) -> &'static str {
        match self {
            ExportContainer::Mp4 => "mp4",
            ExportContainer::Mov => "mov",
            ExportContainer::Mkv => "mkv",
            ExportContainer::Webm => "webm",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ExportCodec {
    #[default]
    H264,
    H265,
    Vp9,
    Av1,
}

impl ExportCodec {
    pub fn supported_containers(self) -> &'static [ExportContainer] {
        match self {
            ExportCodec::H264 | ExportCodec::H265 => &[
                ExportContainer::Mp4,
                ExportContainer::Mov,
                ExportContainer::Mkv,
            ],
            ExportCodec::Vp9 => &[ExportContainer::Webm, ExportContainer::Mkv],
            ExportCodec::Av1 => &[
                ExportContainer::Mp4,
                ExportContainer::Mkv,
                ExportContainer::Webm,
            ],
        }
    }

    pub fn default_container(self) -> ExportContainer {
        match self {
            ExportCodec::Vp9 => ExportContainer::Webm,
            ExportCodec::H264 | ExportCodec::H265 | ExportCodec::Av1 => ExportContainer::Mp4,
        }
    }

    pub fn crf_range(self) -> (u8, u8) {
        match self {
            ExportCodec::H264 | ExportCodec::H265 => (0, 51),
            ExportCodec::Vp9 | ExportCodec::Av1 => (0, 63),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ExportSpeedPreset {
    Fast,
    #[default]
    Medium,
    Slow,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ExportResolution {
    #[default]
    #[serde(rename = "original")]
    Original,
    #[serde(rename = "4k")]
    Max4k,
    #[serde(rename = "1440p")]
    Max1440p,
    #[serde(rename = "1080p")]
    Max1080p,
    #[serde(rename = "720p")]
    Max720p,
}

impl ExportResolution {
    pub fn max_short_edge(self) -> Option<u32> {
        match self {
            ExportResolution::Original => None,
            ExportResolution::Max4k => Some(2160),
            ExportResolution::Max1440p => Some(1440),
            ExportResolution::Max1080p => Some(1080),
            ExportResolution::Max720p => Some(720),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ExportTimestampFormat {
    #[default]
    DateTime,
    TimeOnly,
    DateTime12h,
    Time12h,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ExportSettings {
    pub timing_mode: ExportTimingMode,
    pub fps: u32,
    pub target_duration_sec: u32,
    pub codec: ExportCodec,
    pub container: ExportContainer,
    pub crf: u8,
    pub speed_preset: ExportSpeedPreset,
    pub resolution: ExportResolution,
    pub export_dir_override: Option<String>,
    pub timestamp_overlay_enabled: bool,
    pub timestamp_format: ExportTimestampFormat,
}

impl Default for ExportSettings {
    fn default() -> Self {
        Self {
            timing_mode: ExportTimingMode::FixedFps,
            fps: DEFAULT_EXPORT_FPS,
            target_duration_sec: DEFAULT_TARGET_DURATION_SEC,
            codec: ExportCodec::H264,
            container: ExportContainer::Mp4,
            crf: DEFAULT_EXPORT_CRF_H264,
            speed_preset: ExportSpeedPreset::Medium,
            resolution: ExportResolution::Original,
            export_dir_override: None,
            timestamp_overlay_enabled: false,
            timestamp_format: ExportTimestampFormat::DateTime,
        }
    }
}

impl ExportSettings {
    pub fn sanitized(mut self) -> Self {
        self.fps = self.fps.clamp(MIN_EXPORT_FPS, MAX_EXPORT_FPS);
        self.target_duration_sec = self
            .target_duration_sec
            .clamp(MIN_TARGET_DURATION_SEC, MAX_TARGET_DURATION_SEC);
        let (min_crf, max_crf) = self.codec.crf_range();
        self.crf = self.crf.clamp(min_crf, max_crf);
        if !self.codec.supported_containers().contains(&self.container) {
            self.container = self.codec.default_container();
        }
        self.export_dir_override = normalize_optional_path(self.export_dir_override);
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CaptureSettings {
    pub interval_ms: u64,
    pub interval_presets_ms: Vec<u64>,
    pub selected_monitors: Vec<String>,
    pub multi_monitor_mode: MultiMonitorMode,
    pub image_format: ImageFormat,
    pub jpeg_quality: u8,
    pub output_dir_override: Option<String>,
    pub custom_ffmpeg_path: Option<String>,
    pub start_delay_sec: u32,
    pub auto_stop_duration_min: Option<u32>,
    pub auto_stop_max_frames: Option<u64>,
    pub schedule: ScheduleConfig,
    pub skip_unchanged_frames: bool,
    pub idle_hibernate_enabled: bool,
    #[serde(default = "default_idle_hibernate_sec")]
    pub idle_hibernate_timeout_sec: u32,
    #[serde(default = "default_true")]
    pub auto_pause_on_lock: bool,
    pub resolution_cap: ResolutionCap,
    pub target_mode: CaptureTargetMode,
    pub region: Option<CaptureRegion>,
    pub selected_windows: Vec<SelectedWindowTarget>,
    #[serde(default)]
    pub blocked_windows: Vec<SelectedWindowTarget>,
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    #[serde(default = "default_hotkey_toggle_pause")]
    pub hotkey_toggle_pause: Option<String>,
    #[serde(default = "default_hotkey_stop")]
    pub hotkey_stop: Option<String>,
    #[serde(default)]
    pub export: ExportSettings,
}

impl Default for CaptureSettings {
    fn default() -> Self {
        Self {
            interval_ms: DEFAULT_INTERVAL_MS,
            interval_presets_ms: default_interval_presets_ms(),
            selected_monitors: Vec::new(),
            multi_monitor_mode: MultiMonitorMode::Stitched,
            image_format: ImageFormat::Jpeg,
            jpeg_quality: DEFAULT_JPEG_QUALITY,
            output_dir_override: None,
            custom_ffmpeg_path: None,
            start_delay_sec: 0,
            auto_stop_duration_min: None,
            auto_stop_max_frames: None,
            schedule: ScheduleConfig::default(),
            skip_unchanged_frames: false,
            idle_hibernate_enabled: false,
            idle_hibernate_timeout_sec: DEFAULT_IDLE_HIBERNATE_SEC,
            auto_pause_on_lock: true,
            resolution_cap: ResolutionCap::Native,
            target_mode: CaptureTargetMode::Monitors,
            region: None,
            selected_windows: Vec::new(),
            blocked_windows: Vec::new(),
            minimize_to_tray: true,
            hotkey_toggle_pause: default_hotkey_toggle_pause(),
            hotkey_stop: default_hotkey_stop(),
            export: ExportSettings::default(),
        }
    }
}

fn normalize_optional_path(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn sanitize_window_targets(windows: Vec<SelectedWindowTarget>) -> Vec<SelectedWindowTarget> {
    let mut unique_windows = Vec::with_capacity(windows.len());
    let mut seen_ids = std::collections::HashSet::new();
    let mut seen_fallback_keys = std::collections::HashSet::new();
    for mut win in windows {
        win.app_name = win.app_name.trim().to_string();
        win.title = win.title.trim().to_string();
        if win.window_id == 0 && win.app_name.is_empty() && win.title.is_empty() {
            continue;
        }
        if win.window_id != 0 {
            if !seen_ids.insert(win.window_id) {
                continue;
            }
        } else if !seen_fallback_keys.insert((win.app_name.clone(), win.title.clone())) {
            continue;
        }
        unique_windows.push(win);
    }
    unique_windows
}

impl CaptureSettings {
    /// Clamps numeric fields, deduplicates presets/monitors, and normalizes blank paths to `None`.
    pub fn sanitized(mut self) -> Self {
        self.interval_ms = self.interval_ms.clamp(MIN_INTERVAL_MS, MAX_INTERVAL_MS);
        self.jpeg_quality = self.jpeg_quality.clamp(MIN_JPEG_QUALITY, MAX_JPEG_QUALITY);
        self.start_delay_sec = self.start_delay_sec.min(MAX_START_DELAY_SEC);
        self.auto_stop_duration_min = self
            .auto_stop_duration_min
            .filter(|&v| v > 0)
            .map(|v| v.clamp(MIN_AUTO_STOP_DURATION_MIN, MAX_AUTO_STOP_DURATION_MIN));
        self.auto_stop_max_frames = self
            .auto_stop_max_frames
            .filter(|&v| v > 0)
            .map(|v| v.clamp(MIN_AUTO_STOP_FRAMES, MAX_AUTO_STOP_FRAMES));
        self.idle_hibernate_timeout_sec = self
            .idle_hibernate_timeout_sec
            .clamp(MIN_IDLE_HIBERNATE_SEC, MAX_IDLE_HIBERNATE_SEC);
        self.schedule = self.schedule.sanitized();

        let mut presets: Vec<u64> = self
            .interval_presets_ms
            .into_iter()
            .map(|ms| ms.clamp(MIN_INTERVAL_MS, MAX_INTERVAL_MS))
            .collect();
        presets.sort_unstable();
        presets.dedup();
        presets.truncate(MAX_INTERVAL_PRESETS);
        if presets.is_empty() {
            presets = default_interval_presets_ms();
        }
        self.interval_presets_ms = presets;

        let mut unique_monitors = Vec::with_capacity(self.selected_monitors.len());
        for key in self.selected_monitors {
            let trimmed = key.trim().to_string();
            if !trimmed.is_empty() && !unique_monitors.contains(&trimmed) {
                unique_monitors.push(trimmed);
            }
        }
        self.selected_monitors = unique_monitors;

        self.output_dir_override = normalize_optional_path(self.output_dir_override);
        self.custom_ffmpeg_path = normalize_optional_path(self.custom_ffmpeg_path);
        self.hotkey_toggle_pause = normalize_optional_path(self.hotkey_toggle_pause);
        self.hotkey_stop = normalize_optional_path(self.hotkey_stop);
        self.region = self.region.and_then(|mut r| {
            let dev = r.monitor_device_name.trim().to_string();
            if dev.is_empty() {
                return None;
            }
            r.monitor_device_name = dev;
            let friendly = r.monitor_friendly_name.trim().to_string();
            r.monitor_friendly_name = if friendly.is_empty() {
                r.monitor_device_name.clone()
            } else {
                friendly
            };
            r.width = r.width.max(MIN_REGION_SIZE);
            r.height = r.height.max(MIN_REGION_SIZE);
            Some(r)
        });

        self.selected_windows = sanitize_window_targets(self.selected_windows);
        self.blocked_windows = sanitize_window_targets(self.blocked_windows);
        self.export = self.export.sanitized();
        self
    }
}

/// Loads persisted settings from `path`, returning defaults if the file does not exist yet.
pub fn load_settings_from_path(path: &Path) -> Result<CaptureSettings, String> {
    if !path.exists() {
        return Ok(CaptureSettings::default());
    }
    let contents = fs::read_to_string(path)
        .map_err(|err| format!("Failed to read settings from {}: {err}", path.display()))?;
    let parsed: CaptureSettings = serde_json::from_str(&contents)
        .map_err(|err| format!("Failed to parse settings JSON at {}: {err}", path.display()))?;
    Ok(parsed.sanitized())
}

/// Sanitizes and atomically writes settings JSON to `path`.
pub fn save_settings_to_path(
    path: &Path,
    settings: &CaptureSettings,
) -> Result<CaptureSettings, String> {
    let clean = settings.clone().sanitized();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            format!(
                "Failed to create settings directory {}: {err}",
                parent.display()
            )
        })?;
    }

    let serialized = serde_json::to_string_pretty(&clean)
        .map_err(|err| format!("Failed to serialize settings: {err}"))?;

    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, serialized).map_err(|err| {
        format!(
            "Failed to write temporary settings file {}: {err}",
            tmp_path.display()
        )
    })?;
    fs::rename(&tmp_path, path).map_err(|err| {
        format!(
            "Failed to finalize settings file {}: {err}",
            path.display()
        )
    })?;

    Ok(clean)
}

/// Resolves the effective sessions directory, honoring a non-empty user override.
pub fn effective_sessions_dir(default_sessions_dir: &Path, override_dir: Option<&str>) -> PathBuf {
    if let Some(custom) = override_dir.map(str::trim).filter(|s| !s.is_empty()) {
        PathBuf::from(custom)
    } else {
        default_sessions_dir.to_path_buf()
    }
}

/// Resolves the effective exports directory, honoring a non-empty user override.
pub fn effective_exports_dir(default_exports_dir: &Path, override_dir: Option<&str>) -> PathBuf {
    if let Some(custom) = override_dir.map(str::trim).filter(|s| !s.is_empty()) {
        PathBuf::from(custom)
    } else {
        default_exports_dir.to_path_buf()
    }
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
        let dir = std::env::temp_dir().join(format!("desklapse_settings_{label}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn returns_defaults_when_settings_file_missing() {
        let dir = temp_test_dir("missing");
        let file = dir.join("settings.json");

        let loaded = load_settings_from_path(&file).expect("load defaults");
        assert_eq!(loaded, CaptureSettings::default());
        assert_eq!(loaded.interval_ms, 2_000);
        assert_eq!(loaded.image_format, ImageFormat::Jpeg);
        assert_eq!(loaded.jpeg_quality, 85);
        assert!(loaded.auto_pause_on_lock);
        assert!(!loaded.skip_unchanged_frames);
        assert!(!loaded.idle_hibernate_enabled);
        assert_eq!(loaded.idle_hibernate_timeout_sec, DEFAULT_IDLE_HIBERNATE_SEC);
        assert_eq!(loaded.resolution_cap, ResolutionCap::Native);
        assert_eq!(loaded.target_mode, CaptureTargetMode::Monitors);
        assert_eq!(loaded.region, None);
        assert!(loaded.selected_windows.is_empty());
        assert!(loaded.minimize_to_tray);
        assert_eq!(
            loaded.hotkey_toggle_pause.as_deref(),
            Some(DEFAULT_HOTKEY_TOGGLE_PAUSE)
        );
        assert_eq!(loaded.hotkey_stop.as_deref(), Some(DEFAULT_HOTKEY_STOP));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_and_load_roundtrip_sanitizes_fields() {
        let dir = temp_test_dir("roundtrip");
        let file = dir.join("nested").join("settings.json");

        let raw = CaptureSettings {
            interval_ms: 100,
            interval_presets_ms: vec![5000, 100, 5000],
            selected_monitors: vec![
                "  DISPLAY1 ".to_string(),
                "".to_string(),
                "DISPLAY1".to_string(),
            ],
            multi_monitor_mode: MultiMonitorMode::Separate,
            image_format: ImageFormat::Png,
            jpeg_quality: 120,
            output_dir_override: Some("   ".to_string()),
            custom_ffmpeg_path: Some(" C:\\ffmpeg\\ffmpeg.exe ".to_string()),
            start_delay_sec: 120,
            auto_stop_duration_min: Some(0),
            auto_stop_max_frames: Some(5_000_000),
            schedule: ScheduleConfig {
                enabled: true,
                start_time: "9:05".to_string(),
                end_time: "99:99".to_string(),
                repeat_daily: true,
            },
            skip_unchanged_frames: true,
            idle_hibernate_enabled: true,
            idle_hibernate_timeout_sec: 1,
            auto_pause_on_lock: false,
            resolution_cap: ResolutionCap::Max1080p,
            target_mode: CaptureTargetMode::Region,
            region: Some(CaptureRegion {
                monitor_device_name: " DISPLAY1 ".to_string(),
                monitor_friendly_name: "".to_string(),
                x: 10,
                y: 20,
                width: 4,
                height: 8,
            }),
            selected_windows: vec![
                SelectedWindowTarget {
                    window_id: 0,
                    app_name: "  ".to_string(),
                    title: "".to_string(),
                },
                SelectedWindowTarget {
                    window_id: 42,
                    app_name: " Code ".to_string(),
                    title: " main.rs ".to_string(),
                },
                SelectedWindowTarget {
                    window_id: 42,
                    app_name: "Duplicate".to_string(),
                    title: "Dup".to_string(),
                },
                SelectedWindowTarget {
                    window_id: 0,
                    app_name: " Chrome ".to_string(),
                    title: " Work ".to_string(),
                },
                SelectedWindowTarget {
                    window_id: 0,
                    app_name: "Chrome".to_string(),
                    title: "Work".to_string(),
                },
            ],
            blocked_windows: Vec::new(),
            minimize_to_tray: false,
            hotkey_toggle_pause: Some("  ".to_string()),
            hotkey_stop: Some(" Ctrl+Shift+X ".to_string()),
            export: ExportSettings {
                timing_mode: ExportTimingMode::TargetDuration,
                fps: 999,
                target_duration_sec: 0,
                codec: ExportCodec::Vp9,
                container: ExportContainer::Mp4,
                crf: 99,
                speed_preset: ExportSpeedPreset::Slow,
                resolution: ExportResolution::Max1080p,
                export_dir_override: Some("   ".to_string()),
                timestamp_overlay_enabled: true,
                timestamp_format: ExportTimestampFormat::DateTime12h,
            },
        };

        let saved = save_settings_to_path(&file, &raw).expect("save settings");
        assert_eq!(saved.interval_ms, MIN_INTERVAL_MS);
        assert_eq!(saved.jpeg_quality, MAX_JPEG_QUALITY);
        assert_eq!(saved.interval_presets_ms, vec![MIN_INTERVAL_MS, 5000]);
        assert_eq!(saved.selected_monitors, vec!["DISPLAY1".to_string()]);
        assert_eq!(saved.output_dir_override, None);
        assert_eq!(
            saved.custom_ffmpeg_path.as_deref(),
            Some("C:\\ffmpeg\\ffmpeg.exe")
        );
        assert_eq!(saved.start_delay_sec, MAX_START_DELAY_SEC);
        assert_eq!(saved.auto_stop_duration_min, None);
        assert_eq!(saved.auto_stop_max_frames, Some(MAX_AUTO_STOP_FRAMES));
        assert_eq!(saved.schedule.start_time, "09:05");
        assert_eq!(saved.schedule.end_time, DEFAULT_SCHEDULE_END);
        assert!(saved.skip_unchanged_frames);
        assert!(saved.idle_hibernate_enabled);
        assert_eq!(saved.idle_hibernate_timeout_sec, MIN_IDLE_HIBERNATE_SEC);
        assert!(!saved.auto_pause_on_lock);
        assert_eq!(saved.resolution_cap, ResolutionCap::Max1080p);
        assert_eq!(saved.target_mode, CaptureTargetMode::Region);
        let region = saved.region.as_ref().expect("region preserved");
        assert_eq!(region.monitor_device_name, "DISPLAY1");
        assert_eq!(region.monitor_friendly_name, "DISPLAY1");
        assert_eq!(region.width, MIN_REGION_SIZE);
        assert_eq!(region.height, MIN_REGION_SIZE);
        assert_eq!(
            saved.selected_windows,
            vec![
                SelectedWindowTarget {
                    window_id: 42,
                    app_name: "Code".to_string(),
                    title: "main.rs".to_string(),
                },
                SelectedWindowTarget {
                    window_id: 0,
                    app_name: "Chrome".to_string(),
                    title: "Work".to_string(),
                },
            ]
        );
        assert!(!saved.minimize_to_tray);
        assert_eq!(saved.hotkey_toggle_pause, None);
        assert_eq!(saved.hotkey_stop.as_deref(), Some("Ctrl+Shift+X"));
        assert_eq!(saved.export.timing_mode, ExportTimingMode::TargetDuration);
        assert_eq!(saved.export.fps, MAX_EXPORT_FPS);
        assert_eq!(saved.export.target_duration_sec, MIN_TARGET_DURATION_SEC);
        assert_eq!(saved.export.codec, ExportCodec::Vp9);
        assert_eq!(saved.export.container, ExportContainer::Webm);
        assert_eq!(saved.export.crf, 63);
        assert_eq!(saved.export.speed_preset, ExportSpeedPreset::Slow);
        assert_eq!(saved.export.resolution, ExportResolution::Max1080p);
        assert_eq!(saved.export.export_dir_override, None);
        assert!(saved.export.timestamp_overlay_enabled);
        assert_eq!(
            saved.export.timestamp_format,
            ExportTimestampFormat::DateTime12h
        );

        let loaded = load_settings_from_path(&file).expect("load saved");
        assert_eq!(loaded, saved);

        let upper_clamped = CaptureSettings {
            idle_hibernate_timeout_sec: 99_999,
            ..CaptureSettings::default()
        }
        .sanitized();
        assert_eq!(
            upper_clamped.idle_hibernate_timeout_sec,
            MAX_IDLE_HIBERNATE_SEC
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn deserializes_partial_json_with_defaults() {
        let dir = temp_test_dir("partial");
        let file = dir.join("settings.json");
        fs::write(&file, r#"{"intervalMs": 5000, "imageFormat": "png"}"#).expect("write partial");

        let loaded = load_settings_from_path(&file).expect("load partial");
        assert_eq!(loaded.interval_ms, 5000);
        assert_eq!(loaded.image_format, ImageFormat::Png);
        assert_eq!(loaded.jpeg_quality, DEFAULT_JPEG_QUALITY);
        assert_eq!(loaded.multi_monitor_mode, MultiMonitorMode::Stitched);
        assert!(loaded.auto_pause_on_lock);
        assert!(!loaded.skip_unchanged_frames);
        assert!(!loaded.idle_hibernate_enabled);
        assert_eq!(loaded.idle_hibernate_timeout_sec, DEFAULT_IDLE_HIBERNATE_SEC);
        assert_eq!(loaded.resolution_cap, ResolutionCap::Native);
        assert_eq!(loaded.target_mode, CaptureTargetMode::Monitors);
        assert_eq!(loaded.region, None);
        assert!(loaded.selected_windows.is_empty());
        assert!(loaded.minimize_to_tray);
        assert_eq!(
            loaded.hotkey_toggle_pause.as_deref(),
            Some(DEFAULT_HOTKEY_TOGGLE_PAUSE)
        );
        assert_eq!(loaded.hotkey_stop.as_deref(), Some(DEFAULT_HOTKEY_STOP));
        assert_eq!(loaded.schedule.start_time, "09:00");
        assert_eq!(loaded.export, ExportSettings::default());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_settings_sanitizes_codec_container_crf_and_effective_exports_dir() {
        let h264_webm = ExportSettings {
            codec: ExportCodec::H264,
            container: ExportContainer::Webm,
            crf: 60,
            fps: 0,
            target_duration_sec: 99_999,
            export_dir_override: Some(" E:\\Videos\\Lapse ".to_string()),
            ..ExportSettings::default()
        }
        .sanitized();
        assert_eq!(h264_webm.container, ExportContainer::Mp4);
        assert_eq!(h264_webm.crf, 51);
        assert_eq!(h264_webm.fps, MIN_EXPORT_FPS);
        assert_eq!(h264_webm.target_duration_sec, MAX_TARGET_DURATION_SEC);
        assert_eq!(
            h264_webm.export_dir_override.as_deref(),
            Some("E:\\Videos\\Lapse")
        );

        let default_dir = PathBuf::from("default-exports");
        assert_eq!(effective_exports_dir(&default_dir, None), default_dir);
        assert_eq!(effective_exports_dir(&default_dir, Some("   ")), default_dir);
        assert_eq!(
            effective_exports_dir(&default_dir, Some(" D:\\Exports ")),
            PathBuf::from("D:\\Exports")
        );
    }

    #[test]
    fn effective_sessions_dir_prefers_non_empty_override() {
        let default_dir = PathBuf::from("default-sessions");
        assert_eq!(effective_sessions_dir(&default_dir, None), default_dir);
        assert_eq!(effective_sessions_dir(&default_dir, Some("  ")), default_dir);
        assert_eq!(
            effective_sessions_dir(&default_dir, Some(" D:\\Captures ")),
            PathBuf::from("D:\\Captures")
        );
    }

    #[test]
    fn windows_target_mode_serializes_as_camel_case_and_persists() {
        let dir = temp_test_dir("windows_mode");
        let file = dir.join("settings.json");
        let raw = CaptureSettings {
            target_mode: CaptureTargetMode::Windows,
            selected_windows: vec![SelectedWindowTarget {
                window_id: 99,
                app_name: "VS Code".to_string(),
                title: "App.tsx".to_string(),
            }],
            ..CaptureSettings::default()
        };
        let saved = save_settings_to_path(&file, &raw).expect("save windows mode");
        let json = fs::read_to_string(&file).expect("read settings json");
        assert!(json.contains(r#""targetMode": "windows""#));

        let loaded = load_settings_from_path(&file).expect("load windows mode");
        assert_eq!(loaded, saved);
        assert_eq!(loaded.target_mode, CaptureTargetMode::Windows);
        assert_eq!(loaded.selected_windows.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn persistent_sources_sanitize_trims_dedupes_caps_and_defaults_when_missing() {
        let empty: PersistentSources =
            serde_json::from_str("{}").expect("empty json deserializes to default");
        assert!(empty.is_empty());
        assert!(!empty.has_app("Aseprite"));
        assert!(!empty.has_monitor("DISPLAY1"));

        let mut monitors = vec![
            PersistentMonitorSource {
                device_name: "  ".to_string(),
                friendly_name: "Ignored".to_string(),
                x: 0,
                y: 0,
                width: 100,
                height: 100,
            },
            PersistentMonitorSource {
                device_name: " DISPLAY1 ".to_string(),
                friendly_name: " ".to_string(),
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
            },
            PersistentMonitorSource {
                device_name: "DISPLAY1".to_string(),
                friendly_name: "Duplicate".to_string(),
                x: 10,
                y: 10,
                width: 800,
                height: 600,
            },
        ];
        for i in 2..=40 {
            monitors.push(PersistentMonitorSource {
                device_name: format!("DISPLAY{i}"),
                friendly_name: format!("Monitor {i}"),
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
            });
        }

        let mut apps = vec![
            PersistentAppSource {
                app_name: "   ".to_string(),
            },
            PersistentAppSource {
                app_name: " Aseprite ".to_string(),
            },
            PersistentAppSource {
                app_name: "aseprite".to_string(),
            },
        ];
        for i in 2..=40 {
            apps.push(PersistentAppSource {
                app_name: format!("App{i}"),
            });
        }

        let cleaned = PersistentSources { monitors, apps }.sanitized();
        assert_eq!(cleaned.monitors.len(), MAX_PERSISTENT_SOURCES);
        assert_eq!(cleaned.monitors[0].device_name, "DISPLAY1");
        assert_eq!(cleaned.monitors[0].friendly_name, "DISPLAY1");
        assert!(cleaned.has_monitor(" DISPLAY1 "));
        assert!(!cleaned.has_monitor(""));

        assert_eq!(cleaned.apps.len(), MAX_PERSISTENT_SOURCES);
        assert_eq!(cleaned.apps[0].app_name, "Aseprite");
        assert!(cleaned.has_app("aseprite"));
        assert!(!cleaned.has_app("   "));
        assert!(!cleaned.is_empty());
    }

    #[test]
    fn legacy_settings_default_blocked_windows_and_sanitize_dedupes() {
        let dir = temp_test_dir("blocked_windows");
        let path = dir.join("settings.json");

        // Legacy settings without blockedWindows field default cleanly to empty.
        fs::write(&path, r#"{"intervalMs": 2000}"#).expect("write legacy");
        let loaded = load_settings_from_path(&path).expect("load legacy");
        assert!(loaded.blocked_windows.is_empty());

        let dirty = CaptureSettings {
            blocked_windows: vec![
                SelectedWindowTarget {
                    window_id: 0,
                    app_name: "   ".to_string(),
                    title: " ".to_string(),
                },
                SelectedWindowTarget {
                    window_id: 42,
                    app_name: " Google Chrome ".to_string(),
                    title: " Personal ".to_string(),
                },
                SelectedWindowTarget {
                    window_id: 42,
                    app_name: "Google Chrome".to_string(),
                    title: "Duplicate Handle".to_string(),
                },
                SelectedWindowTarget {
                    window_id: 0,
                    app_name: " Code ".to_string(),
                    title: " Secret ".to_string(),
                },
                SelectedWindowTarget {
                    window_id: 0,
                    app_name: "Code".to_string(),
                    title: "Secret".to_string(),
                },
            ],
            ..CaptureSettings::default()
        };

        save_settings_to_path(&path, &dirty).expect("save dirty");
        let reloaded = load_settings_from_path(&path).expect("reload");
        assert_eq!(
            reloaded.blocked_windows,
            vec![
                SelectedWindowTarget {
                    window_id: 42,
                    app_name: "Google Chrome".to_string(),
                    title: "Personal".to_string(),
                },
                SelectedWindowTarget {
                    window_id: 0,
                    app_name: "Code".to_string(),
                    title: "Secret".to_string(),
                },
            ]
        );

        let _ = fs::remove_dir_all(dir);
    }
}
