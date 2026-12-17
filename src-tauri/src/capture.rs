use crate::monitors::{
    monitor_device_name, plan_monitor_capture, sanitize_folder_segment,
};
use crate::region::clamp_region_to_monitor;
use crate::session::{
    ActiveSession, CreateSessionParams, ResumeTargetInput, apply_resume_target_to_session,
    create_session, format_frame_filename, open_session_for_resume, write_session_metadata,
};
use crate::settings::{
    CaptureRegion, CaptureTargetMode, ImageFormat, MAX_AUTO_STOP_DURATION_MIN, MAX_AUTO_STOP_FRAMES,
    MAX_IDLE_HIBERNATE_SEC, MAX_INTERVAL_MS, MAX_JPEG_QUALITY, MAX_START_DELAY_SEC,
    MIN_AUTO_STOP_DURATION_MIN, MIN_AUTO_STOP_FRAMES, MIN_IDLE_HIBERNATE_SEC, MIN_INTERVAL_MS,
    MIN_JPEG_QUALITY, MultiMonitorMode, PersistentSources, ResolutionCap, ScheduleConfig,
    SelectedWindowTarget, default_idle_hibernate_sec, effective_sessions_dir,
};
use crate::system_state::{IdleStateChecker, LockStateChecker};
use crate::timing::{
    ScheduleWindowState, compute_tick_fingerprint, evaluate_schedule_window,
};
use crate::windows::{
    TrackedWindowSlot, WindowActivityTracker, WindowCaptureTick, WindowSelectionMode,
    capture_tracked_windows, enumerate_windows_response, plan_window_capture, window_display_label,
};
use base64::Engine as _;
use chrono::Local;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilterType, PngEncoder};
use image::{ExtendedColorType, GenericImage, ImageEncoder, RgbImage, Rgba, RgbaImage, imageops};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{SyncSender, TrySendError, sync_channel};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub const EVENT_CAPTURE_STATUS: &str = "capture:status";
pub const EVENT_CAPTURE_LOG: &str = "capture:log";
const FRAME_QUEUE_CAPACITY: usize = 2;
const MAX_STITCHED_CANVAS_DIMENSION: i64 = 32_768;
const METADATA_FLUSH_EVERY_N_FRAMES: u64 = 5;
const SCHEDULE_POLL_SLICE: Duration = Duration::from_secs(5);
const IDLE_HIBERNATE_WAKE_POLL_SLICE: Duration = Duration::from_secs(1);
const WINDOW_WAIT_POLL_SLICE: Duration = Duration::from_millis(500);

#[derive(Debug, Clone)]
pub struct PositionedFrame {
    pub device_name: String,
    pub x: i32,
    pub y: i32,
    pub logical_width: u32,
    pub logical_height: u32,
    pub image: RgbaImage,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum CaptureState {
    #[default]
    Idle,
    Scheduled,
    Countdown,
    Capturing,
    Paused,
    WaitingForDisplay,
    WaitingForWindow,
    Hibernating,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStats {
    pub state: CaptureState,
    pub session_id: Option<String>,
    pub session_dir: Option<String>,
    pub session_name: Option<String>,
    pub frames_captured: u64,
    pub total_session_frames: u64,
    pub frames_dropped: u64,
    pub frames_skipped_unchanged: u64,
    pub bytes_written: u64,
    pub elapsed_ms: u64,
    pub last_capture_duration_ms: Option<u64>,
    pub last_frame_at: Option<String>,
    pub interval_ms: u64,
    pub multi_monitor_mode: MultiMonitorMode,
    pub image_format: ImageFormat,
    pub resolution_cap: ResolutionCap,
    pub target_mode: CaptureTargetMode,
    pub capture_region: Option<CaptureRegion>,
    pub active_monitor_names: Vec<String>,
    pub resumed: bool,
    pub countdown_remaining_sec: Option<u32>,
    pub next_scheduled_start_at: Option<String>,
    pub scheduled_end_at: Option<String>,
    pub status_detail: Option<String>,
}

impl Default for CaptureStats {
    fn default() -> Self {
        Self {
            state: CaptureState::Idle,
            session_id: None,
            session_dir: None,
            session_name: None,
            frames_captured: 0,
            total_session_frames: 0,
            frames_dropped: 0,
            frames_skipped_unchanged: 0,
            bytes_written: 0,
            elapsed_ms: 0,
            last_capture_duration_ms: None,
            last_frame_at: None,
            interval_ms: 2_000,
            multi_monitor_mode: MultiMonitorMode::Stitched,
            image_format: ImageFormat::Jpeg,
            resolution_cap: ResolutionCap::Native,
            target_mode: CaptureTargetMode::Monitors,
            capture_region: None,
            active_monitor_names: Vec::new(),
            resumed: false,
            countdown_remaining_sec: None,
            next_scheduled_start_at: None,
            scheduled_end_at: None,
            status_detail: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureLogEntry {
    pub timestamp: String,
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartCaptureRequest {
    #[serde(default)]
    pub selected_monitors: Vec<String>,
    #[serde(default)]
    pub multi_monitor_mode: MultiMonitorMode,
    pub interval_ms: u64,
    #[serde(default)]
    pub image_format: ImageFormat,
    pub jpeg_quality: u8,
    pub session_name: Option<String>,
    pub output_dir_override: Option<String>,
    pub resume_session_dir: Option<String>,
    #[serde(default)]
    pub start_delay_sec: u32,
    #[serde(default)]
    pub auto_stop_duration_min: Option<u32>,
    #[serde(default)]
    pub auto_stop_max_frames: Option<u64>,
    #[serde(default)]
    pub schedule: ScheduleConfig,
    #[serde(default)]
    pub skip_unchanged_frames: bool,
    #[serde(default)]
    pub idle_hibernate_enabled: bool,
    #[serde(default = "default_idle_hibernate_sec")]
    pub idle_hibernate_timeout_sec: u32,
    #[serde(default)]
    pub auto_pause_on_lock: bool,
    #[serde(default)]
    pub resolution_cap: ResolutionCap,
    #[serde(default)]
    pub target_mode: CaptureTargetMode,
    #[serde(default)]
    pub region: Option<CaptureRegion>,
    #[serde(default)]
    pub selected_windows: Vec<SelectedWindowTarget>,
    #[serde(default)]
    pub blocked_windows: Vec<SelectedWindowTarget>,
    #[serde(default)]
    pub persistent_sources: Option<PersistentSources>,
}

/// Proportionally downscales `img` so its short edge does not exceed `cap`. Never upscales.
pub fn apply_resolution_cap(img: RgbaImage, cap: ResolutionCap) -> RgbaImage {
    let Some(max_short_edge) = cap.max_short_edge() else {
        return img;
    };

    let width = img.width();
    let height = img.height();
    let short_edge = width.min(height);
    if short_edge == 0 || short_edge <= max_short_edge {
        return img;
    }

    let scale = f64::from(max_short_edge) / f64::from(short_edge);
    let target_w = (f64::from(width) * scale).round().max(1.0) as u32;
    let target_h = (f64::from(height) * scale).round().max(1.0) as u32;
    imageops::resize(&img, target_w, target_h, imageops::FilterType::Triangle)
}

/// Stitches one or more positioned monitor captures into a single composite RGBA canvas.
pub fn stitch_frames(frames: Vec<PositionedFrame>) -> Result<RgbaImage, String> {
    if frames.is_empty() {
        return Err("Cannot stitch an empty frame list.".to_string());
    }
    if frames.len() == 1 {
        return Ok(frames.into_iter().next().expect("checked len == 1").image);
    }

    let mut placements = Vec::with_capacity(frames.len());
    let mut min_x = i64::MAX;
    let mut min_y = i64::MAX;
    let mut max_x = i64::MIN;
    let mut max_y = i64::MIN;

    for frame in frames {
        let img_w = frame.image.width();
        let img_h = frame.image.height();
        if img_w == 0 || img_h == 0 {
            return Err(format!(
                "Captured frame for {} has zero dimensions ({img_w}x{img_h}).",
                frame.device_name
            ));
        }

        let scale_x = img_w as f64 / frame.logical_width.max(1) as f64;
        let scale_y = img_h as f64 / frame.logical_height.max(1) as f64;
        let px = (frame.x as f64 * scale_x).round() as i64;
        let py = (frame.y as f64 * scale_y).round() as i64;
        let right = px.saturating_add(i64::from(img_w));
        let bottom = py.saturating_add(i64::from(img_h));

        min_x = min_x.min(px);
        min_y = min_y.min(py);
        max_x = max_x.max(right);
        max_y = max_y.max(bottom);

        placements.push((px, py, frame.image));
    }

    let canvas_w = max_x.saturating_sub(min_x);
    let canvas_h = max_y.saturating_sub(min_y);
    if canvas_w <= 0
        || canvas_h <= 0
        || canvas_w > MAX_STITCHED_CANVAS_DIMENSION
        || canvas_h > MAX_STITCHED_CANVAS_DIMENSION
    {
        return Err(format!(
            "Invalid stitched canvas dimensions: {canvas_w}x{canvas_h}."
        ));
    }

    let mut canvas =
        RgbaImage::from_pixel(canvas_w as u32, canvas_h as u32, Rgba([0, 0, 0, 255]));

    for (px, py, image) in placements {
        let offset_x = u32::try_from(px - min_x)
            .map_err(|_| "Computed negative X stitch offset.".to_string())?;
        let offset_y = u32::try_from(py - min_y)
            .map_err(|_| "Computed negative Y stitch offset.".to_string())?;
        canvas
            .copy_from(&image, offset_x, offset_y)
            .map_err(|err| format!("Failed to copy monitor frame onto composite canvas: {err}"))?;
    }

    Ok(canvas)
}

/// Encodes an `RgbaImage` as JPEG (converting RGBA -> RGB first) or fast lossless PNG.
pub fn encode_rgba_image(
    img: &RgbaImage,
    format: ImageFormat,
    jpeg_quality: u8,
) -> Result<Vec<u8>, String> {
    let width = img.width();
    let height = img.height();
    if width == 0 || height == 0 {
        return Err("Cannot encode an image with zero width or height.".to_string());
    }

    let mut buffer = Vec::new();
    match format {
        ImageFormat::Jpeg => {
            let pixel_count = (width as usize).saturating_mul(height as usize);
            let mut rgb_bytes = Vec::with_capacity(pixel_count.saturating_mul(3));
            for rgba in img.as_raw().chunks_exact(4) {
                rgb_bytes.push(rgba[0]);
                rgb_bytes.push(rgba[1]);
                rgb_bytes.push(rgba[2]);
            }
            let rgb = RgbImage::from_raw(width, height, rgb_bytes).ok_or_else(|| {
                "Failed to construct RGB image buffer for JPEG encoding.".to_string()
            })?;
            let clamped_quality = jpeg_quality.clamp(MIN_JPEG_QUALITY, MAX_JPEG_QUALITY);
            let encoder = JpegEncoder::new_with_quality(&mut buffer, clamped_quality);
            encoder
                .write_image(rgb.as_raw(), width, height, ExtendedColorType::Rgb8)
                .map_err(|err| format!("JPEG encoding failed: {err}"))?;
        }
        ImageFormat::Png => {
            let encoder = PngEncoder::new_with_quality(
                &mut buffer,
                CompressionType::Fast,
                PngFilterType::Adaptive,
            );
            encoder
                .write_image(img.as_raw(), width, height, ExtendedColorType::Rgba8)
                .map_err(|err| format!("PNG encoding failed: {err}"))?;
        }
    }

    Ok(buffer)
}

/// Downscales an `RgbaImage` when wider than `max_width` and encodes it as a JPEG data URL.
pub fn rgba_to_thumbnail_data_url(
    img: &RgbaImage,
    max_width: u32,
    quality: u8,
) -> Result<String, String> {
    let width = img.width();
    let height = img.height();
    if width == 0 || height == 0 {
        return Err("Cannot generate thumbnail from empty image.".to_string());
    }

    let jpeg_bytes = if max_width > 0 && width > max_width {
        let target_height = ((f64::from(height) * f64::from(max_width)) / f64::from(width))
            .round()
            .max(1.0) as u32;
        let resized = imageops::resize(img, max_width, target_height, imageops::FilterType::Triangle);
        encode_rgba_image(&resized, ImageFormat::Jpeg, quality)?
    } else {
        encode_rgba_image(img, ImageFormat::Jpeg, quality)?
    };

    let b64 = base64::engine::general_purpose::STANDARD.encode(jpeg_bytes);
    Ok(format!("data:image/jpeg;base64,{b64}"))
}

#[derive(Debug, Default)]
struct WorkerControl {
    paused: bool,
    stop_requested: bool,
}

#[derive(Debug, Default)]
struct ElapsedTracker {
    accumulated: Duration,
    active_since: Option<Instant>,
}

impl ElapsedTracker {
    fn reset(&mut self) {
        self.accumulated = Duration::ZERO;
        self.active_since = None;
    }

    fn pause(&mut self) {
        if let Some(since) = self.active_since.take() {
            self.accumulated += since.elapsed();
        }
    }

    fn resume(&mut self) {
        if self.active_since.is_none() {
            self.active_since = Some(Instant::now());
        }
    }

    fn stop(&mut self) {
        self.pause();
    }

    fn elapsed_ms(&self) -> u64 {
        let live = self.active_since.map_or(Duration::ZERO, |s| s.elapsed());
        (self.accumulated + live).as_millis() as u64
    }
}

#[derive(Debug, Default)]
struct SharedStats {
    stats: CaptureStats,
    elapsed: ElapsedTracker,
}

impl SharedStats {
    fn snapshot(&self) -> CaptureStats {
        let mut out = self.stats.clone();
        out.elapsed_ms = self.elapsed.elapsed_ms();
        out
    }
}

struct PendingFrameJob {
    frames: Vec<PositionedFrame>,
    tick_started: Instant,
    captured_at_iso: String,
}

enum CaptureTarget {
    Monitors {
        device_names: Vec<String>,
        wait_when_unavailable: bool,
        labels: HashMap<String, String>,
    },
    Region {
        region: CaptureRegion,
        source_key: Option<String>,
    },
    Windows {
        slots: Vec<TrackedWindowSlot>,
        excluded_peer_ids: HashSet<u32>,
    },
}

struct CaptureRunConfig {
    interval: Duration,
    start_delay_sec: u32,
    auto_stop_duration_ms: Option<u64>,
    auto_stop_max_frames: Option<u64>,
    schedule: ScheduleConfig,
    auto_pause_on_lock: bool,
    idle_hibernate_timeout: Option<Duration>,
    target: CaptureTarget,
}

/// Formats an idle-hibernate timeout in seconds into a concise label (`"30s"`, `"2m"`, `"1m 30s"`).
pub fn format_idle_timeout_label(seconds: u32) -> String {
    if seconds < 60 {
        format!("{seconds}s")
    } else if seconds.is_multiple_of(60) {
        format!("{}m", seconds / 60)
    } else {
        format!("{}m {}s", seconds / 60, seconds % 60)
    }
}

struct EncoderRunConfig {
    skip_unchanged_frames: bool,
    resolution_cap: ResolutionCap,
    auto_stop_max_frames: Option<u64>,
    control: Arc<(Mutex<WorkerControl>, Condvar)>,
}

#[derive(Default)]
struct ManagerInner {
    control: Option<Arc<(Mutex<WorkerControl>, Condvar)>>,
    shared_stats: Arc<Mutex<SharedStats>>,
    ticker_handle: Option<JoinHandle<()>>,
    encoder_handle: Option<JoinHandle<()>>,
}

/// Manages the background screen capture and encoding worker threads.
pub struct CaptureManager {
    inner: Mutex<ManagerInner>,
}

impl Default for CaptureManager {
    fn default() -> Self {
        Self::new()
    }
}

impl CaptureManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(ManagerInner::default()),
        }
    }

    pub fn status(&self) -> CaptureStats {
        let guard = self.inner.lock().expect("capture manager lock poisoned");
        let stats_guard = guard.shared_stats.lock().expect("stats lock poisoned");
        stats_guard.snapshot()
    }

    pub fn start(
        &self,
        app: AppHandle,
        default_sessions_dir: PathBuf,
        request: StartCaptureRequest,
    ) -> Result<CaptureStats, String> {
        let interval_ms = request.interval_ms.clamp(MIN_INTERVAL_MS, MAX_INTERVAL_MS);
        let jpeg_quality = request
            .jpeg_quality
            .clamp(MIN_JPEG_QUALITY, MAX_JPEG_QUALITY);
        let start_delay_sec = request.start_delay_sec.min(MAX_START_DELAY_SEC);
        let auto_stop_duration_min = request
            .auto_stop_duration_min
            .filter(|&v| v > 0)
            .map(|v| v.clamp(MIN_AUTO_STOP_DURATION_MIN, MAX_AUTO_STOP_DURATION_MIN));
        let auto_stop_max_frames = request
            .auto_stop_max_frames
            .filter(|&v| v > 0)
            .map(|v| v.clamp(MIN_AUTO_STOP_FRAMES, MAX_AUTO_STOP_FRAMES));
        let idle_hibernate_timeout = if request.idle_hibernate_enabled {
            let secs = request
                .idle_hibernate_timeout_sec
                .clamp(MIN_IDLE_HIBERNATE_SEC, MAX_IDLE_HIBERNATE_SEC);
            Some(Duration::from_secs(u64::from(secs)))
        } else {
            None
        };
        let schedule = request.schedule.clone().sanitized();

        // Validate schedule upfront before creating any session directory.
        let initial_schedule_window = if schedule.enabled {
            Some(evaluate_schedule_window(
                Local::now(),
                &schedule.start_time,
                &schedule.end_time,
            )?)
        } else {
            None
        };

        // Reap any previously auto-stopped threads when Idle, or reject if still active.
        let (stale_ticker, stale_encoder) = {
            let mut guard = self.inner.lock().expect("capture manager lock poisoned");
            let current_state = guard
                .shared_stats
                .lock()
                .expect("stats lock poisoned")
                .stats
                .state;
            if current_state != CaptureState::Idle {
                return Err("A capture session is already active or paused.".to_string());
            }
            guard.control.take();
            (guard.ticker_handle.take(), guard.encoder_handle.take())
        };
        if let Some(handle) = stale_ticker {
            let _ = handle.join();
        }
        if let Some(handle) = stale_encoder {
            let _ = handle.join();
        }

        let mut resumed_session = if let Some(resume_dir) = request
            .resume_session_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(open_session_for_resume(Path::new(resume_dir))?)
        } else {
            None
        };

        let pins = request
            .persistent_sources
            .clone()
            .map(PersistentSources::sanitized)
            .unwrap_or_else(|| {
                resumed_session
                    .as_ref()
                    .map(|s| s.metadata.persistent_sources.clone())
                    .unwrap_or_default()
            });

        let (active_session, resumed, capture_target, active_region, active_monitor_friendly_names) =
            match request.target_mode {
                CaptureTargetMode::Windows => {
                    if crate::region::is_wayland_session() {
                        return Err(
                            "Application window capture is unavailable on Linux Wayland."
                                .to_string(),
                        );
                    }
                    let requested_windows: Vec<SelectedWindowTarget> =
                        if !request.selected_windows.is_empty() {
                            request.selected_windows.clone()
                        } else if pins.apps.is_empty() {
                            resumed_session
                                .as_ref()
                                .map(|session| {
                                    session
                                        .metadata
                                        .windows
                                        .iter()
                                        .map(|w| SelectedWindowTarget {
                                            window_id: w.window_id,
                                            app_name: w.app_name.clone(),
                                            title: w.title.clone(),
                                        })
                                        .collect()
                                })
                                .unwrap_or_default()
                        } else {
                            Vec::new()
                        };
                    let live_resp = enumerate_windows_response()?;
                    if !live_resp.supported {
                        return Err(live_resp.notice.unwrap_or_else(|| {
                            "Application window capture is unavailable in this environment."
                                .to_string()
                        }));
                    }

                    let plan = plan_window_capture(
                        &requested_windows,
                        &pins.apps,
                        &request.blocked_windows,
                        &live_resp.windows,
                    )?;

                    if let Some(mut session) = resumed_session.take() {
                        session.metadata.persistent_sources = pins.clone();
                        let applied = apply_resume_target_to_session(
                            &mut session,
                            ResumeTargetInput::Windows(&plan.targets),
                            interval_ms,
                            jpeg_quality,
                            request.resolution_cap,
                        )?;
                        let mut slots = applied.window_slots;
                        for slot in &mut slots {
                            slot.persistent = pins.has_app(&slot.target.app_name);
                        }
                        (
                            session,
                            true,
                            CaptureTarget::Windows {
                                slots,
                                excluded_peer_ids: plan.excluded_peer_ids,
                            },
                            None,
                            applied.friendly_names,
                        )
                    } else {
                        let sessions_root = effective_sessions_dir(
                            &default_sessions_dir,
                            request.output_dir_override.as_deref(),
                        );
                        let mut session = create_session(
                            &sessions_root,
                            CreateSessionParams {
                                custom_name: request.session_name.as_deref(),
                                multi_monitor_mode: request.multi_monitor_mode,
                                image_format: request.image_format,
                                jpeg_quality,
                                interval_ms,
                                resolution_cap: request.resolution_cap,
                                target_mode: CaptureTargetMode::Windows,
                                capture_region: None,
                                monitors: &[],
                                windows: &plan.targets,
                            },
                        )?;
                        if !pins.is_empty() {
                            session.metadata.persistent_sources = pins.clone();
                            write_session_metadata(&session.session_dir, &session.metadata)?;
                        }
                        let slots: Vec<TrackedWindowSlot> = session
                            .metadata
                            .windows
                            .iter()
                            .map(|w| TrackedWindowSlot {
                                target_key: w.target_key.clone(),
                                target: SelectedWindowTarget {
                                    window_id: w.window_id,
                                    app_name: w.app_name.clone(),
                                    title: w.title.clone(),
                                },
                                persistent: pins.has_app(&w.app_name),
                            })
                            .collect();
                        let friendly: Vec<String> = session
                            .metadata
                            .windows
                            .iter()
                            .map(|w| window_display_label(&w.app_name, &w.title))
                            .collect();
                        (
                            session,
                            false,
                            CaptureTarget::Windows {
                                slots,
                                excluded_peer_ids: plan.excluded_peer_ids,
                            },
                            None,
                            friendly,
                        )
                    }
                }
                CaptureTargetMode::Region => {
                    let live_monitors = crate::monitors::enumerate_monitors(false)?;
                    if live_monitors.is_empty() {
                        return Err("No active monitors detected for capture.".to_string());
                    }
                    let mut region = request
                        .region
                        .clone()
                        .or_else(|| {
                            resumed_session
                                .as_ref()
                                .and_then(|s| s.metadata.capture_region.clone())
                        })
                        .ok_or_else(|| {
                            "Please select a capture area before starting region capture."
                                .to_string()
                        })?;
                    let mon = live_monitors
                        .iter()
                        .find(|m| m.device_name == region.monitor_device_name)
                        .ok_or_else(|| {
                            "The monitor for the selected capture area is not currently connected."
                                .to_string()
                        })?
                        .clone();
                    let (rx, ry, rw, rh) =
                        clamp_region_to_monitor(&region, mon.width, mon.height)?;
                    region.x = rx;
                    region.y = ry;
                    region.width = rw;
                    region.height = rh;
                    region.monitor_friendly_name = mon.friendly_name.clone();

                    if let Some(mut session) = resumed_session.take() {
                        session.metadata.persistent_sources = pins.clone();
                        let applied = apply_resume_target_to_session(
                            &mut session,
                            ResumeTargetInput::Region {
                                monitor: &mon,
                                region: &region,
                            },
                            interval_ms,
                            jpeg_quality,
                            request.resolution_cap,
                        )?;
                        (
                            session,
                            true,
                            CaptureTarget::Region {
                                region: region.clone(),
                                source_key: applied.region_source_key,
                            },
                            Some(region),
                            applied.friendly_names,
                        )
                    } else {
                        let sessions_root = effective_sessions_dir(
                            &default_sessions_dir,
                            request.output_dir_override.as_deref(),
                        );
                        let selected_slice = [mon.clone()];
                        let mut session = create_session(
                            &sessions_root,
                            CreateSessionParams {
                                custom_name: request.session_name.as_deref(),
                                multi_monitor_mode: MultiMonitorMode::Stitched,
                                image_format: request.image_format,
                                jpeg_quality,
                                interval_ms,
                                resolution_cap: request.resolution_cap,
                                target_mode: CaptureTargetMode::Region,
                                capture_region: Some(&region),
                                monitors: &selected_slice,
                                windows: &[],
                            },
                        )?;
                        if !pins.is_empty() {
                            session.metadata.persistent_sources = pins.clone();
                            write_session_metadata(&session.session_dir, &session.metadata)?;
                        }
                        let friendly = vec![format!("{} ({}×{})", mon.friendly_name, rw, rh)];
                        (
                            session,
                            false,
                            CaptureTarget::Region {
                                region: region.clone(),
                                source_key: None,
                            },
                            Some(region),
                            friendly,
                        )
                    }
                }
                CaptureTargetMode::Monitors => {
                    let live_monitors = crate::monitors::enumerate_monitors(false)?;
                    let requested_keys = if !request.selected_monitors.is_empty() {
                        request.selected_monitors.clone()
                    } else if pins.monitors.is_empty() {
                        resumed_session
                            .as_ref()
                            .map(|session| {
                                session
                                    .metadata
                                    .monitors
                                    .iter()
                                    .map(|m| m.device_name.clone())
                                    .filter(|name| !name.starts_with("region_"))
                                    .collect::<Vec<_>>()
                            })
                            .unwrap_or_default()
                    } else {
                        Vec::new()
                    };
                    let plan =
                        plan_monitor_capture(&requested_keys, &pins.monitors, &live_monitors)?;

                    if let Some(mut session) = resumed_session.take() {
                        session.metadata.persistent_sources = pins.clone();
                        let applied = apply_resume_target_to_session(
                            &mut session,
                            ResumeTargetInput::Monitors(&plan.session_monitors),
                            interval_ms,
                            jpeg_quality,
                            request.resolution_cap,
                        )?;
                        (
                            session,
                            true,
                            CaptureTarget::Monitors {
                                device_names: plan.device_names,
                                wait_when_unavailable: plan.has_persistent,
                                labels: plan.labels,
                            },
                            None,
                            applied.friendly_names,
                        )
                    } else {
                        let friendly = plan
                            .session_monitors
                            .iter()
                            .map(|m| m.friendly_name.clone())
                            .collect::<Vec<_>>();
                        let sessions_root = effective_sessions_dir(
                            &default_sessions_dir,
                            request.output_dir_override.as_deref(),
                        );
                        let mut session = create_session(
                            &sessions_root,
                            CreateSessionParams {
                                custom_name: request.session_name.as_deref(),
                                multi_monitor_mode: request.multi_monitor_mode,
                                image_format: request.image_format,
                                jpeg_quality,
                                interval_ms,
                                resolution_cap: request.resolution_cap,
                                target_mode: CaptureTargetMode::Monitors,
                                capture_region: None,
                                monitors: &plan.session_monitors,
                                windows: &[],
                            },
                        )?;
                        if !pins.is_empty() {
                            session.metadata.persistent_sources = pins.clone();
                            write_session_metadata(&session.session_dir, &session.metadata)?;
                        }
                        (
                            session,
                            false,
                            CaptureTarget::Monitors {
                                device_names: plan.device_names,
                                wait_when_unavailable: plan.has_persistent,
                                labels: plan.labels,
                            },
                            None,
                            friendly,
                        )
                    }
                }
            };

        let (initial_state, next_start, sched_end, countdown_rem, detail) =
            match &initial_schedule_window {
                Some(ScheduleWindowState::WaitingForStart {
                    start_time_label,
                    end_time_label,
                    ..
                }) => (
                    CaptureState::Scheduled,
                    Some(start_time_label.clone()),
                    Some(end_time_label.clone()),
                    None,
                    Some(format!("Armed for {start_time_label}–{end_time_label}")),
                ),
                Some(ScheduleWindowState::Active { end_time_label, .. }) => {
                    if start_delay_sec > 0 {
                        (
                            CaptureState::Countdown,
                            None,
                            Some(end_time_label.clone()),
                            Some(start_delay_sec),
                            Some(format!("Starting in {start_delay_sec}s...")),
                        )
                    } else {
                        (
                            CaptureState::Capturing,
                            None,
                            Some(end_time_label.clone()),
                            None,
                            None,
                        )
                    }
                }
                None => {
                    if start_delay_sec > 0 {
                        (
                            CaptureState::Countdown,
                            None,
                            None,
                            Some(start_delay_sec),
                            Some(format!("Starting in {start_delay_sec}s...")),
                        )
                    } else {
                        (CaptureState::Capturing, None, None, None, None)
                    }
                }
            };

        let effective_resolution_cap = active_session.metadata.resolution_cap;
        let initial_stats = CaptureStats {
            state: initial_state,
            session_id: Some(active_session.metadata.session_id.clone()),
            session_dir: Some(active_session.session_dir.to_string_lossy().into_owned()),
            session_name: Some(active_session.metadata.name.clone()),
            frames_captured: 0,
            total_session_frames: active_session.metadata.frame_count,
            frames_dropped: 0,
            frames_skipped_unchanged: 0,
            bytes_written: active_session.total_bytes,
            elapsed_ms: 0,
            last_capture_duration_ms: None,
            last_frame_at: None,
            interval_ms,
            multi_monitor_mode: active_session.metadata.multi_monitor_mode,
            image_format: active_session.metadata.image_format,
            resolution_cap: effective_resolution_cap,
            target_mode: active_session.metadata.target_mode,
            capture_region: active_region.clone(),
            active_monitor_names: active_monitor_friendly_names,
            resumed,
            countdown_remaining_sec: countdown_rem,
            next_scheduled_start_at: next_start,
            scheduled_end_at: sched_end,
            status_detail: detail,
        };

        let shared_stats = {
            let guard = self.inner.lock().expect("capture manager lock poisoned");
            let mut s = guard.shared_stats.lock().expect("stats lock poisoned");
            s.stats = initial_stats.clone();
            s.elapsed.reset();
            if initial_state == CaptureState::Capturing {
                s.elapsed.resume();
            }
            Arc::clone(&guard.shared_stats)
        };

        let control = Arc::new((Mutex::new(WorkerControl::default()), Condvar::new()));
        let (tx, rx) = sync_channel::<PendingFrameJob>(FRAME_QUEUE_CAPACITY);

        let encoder_app = app.clone();
        let encoder_stats = Arc::clone(&shared_stats);
        let encoder_cfg = EncoderRunConfig {
            skip_unchanged_frames: request.skip_unchanged_frames,
            resolution_cap: effective_resolution_cap,
            auto_stop_max_frames,
            control: Arc::clone(&control),
        };
        let encoder_handle = thread::Builder::new()
            .name("desklapse-encoder".to_string())
            .spawn(move || {
                run_encoder_loop(encoder_app, rx, active_session, encoder_stats, encoder_cfg);
            })
            .map_err(|err| format!("Failed to spawn capture encoder thread: {err}"))?;

        let ticker_app = app.clone();
        let ticker_control = Arc::clone(&control);
        let ticker_stats = Arc::clone(&shared_stats);
        let run_cfg = CaptureRunConfig {
            interval: Duration::from_millis(interval_ms),
            start_delay_sec,
            auto_stop_duration_ms: auto_stop_duration_min.map(|m| u64::from(m) * 60_000),
            auto_stop_max_frames,
            schedule,
            auto_pause_on_lock: request.auto_pause_on_lock,
            idle_hibernate_timeout,
            target: capture_target,
        };
        let ticker_handle = thread::Builder::new()
            .name("desklapse-capture".to_string())
            .spawn(move || {
                run_capture_loop(ticker_app, ticker_control, tx, ticker_stats, run_cfg);
            })
            .map_err(|err| format!("Failed to spawn capture ticker thread: {err}"))?;

        {
            let mut guard = self.inner.lock().expect("capture manager lock poisoned");
            guard.control = Some(control);
            guard.ticker_handle = Some(ticker_handle);
            guard.encoder_handle = Some(encoder_handle);
        }

        emit_status(&app, &initial_stats);
        let action_verb = if initial_state == CaptureState::Scheduled {
            "Armed schedule for"
        } else if resumed {
            "Resumed"
        } else {
            "Started"
        };
        emit_log(
            &app,
            "info",
            format!(
                "{action_verb} capture session '{}' ({} ms interval, {:?}).",
                initial_stats.session_name.as_deref().unwrap_or("session"),
                interval_ms,
                initial_stats.image_format
            ),
        );

        Ok(initial_stats)
    }

    pub fn pause(&self, app: &AppHandle) -> Result<CaptureStats, String> {
        let snapshot = {
            let guard = self.inner.lock().expect("capture manager lock poisoned");
            let Some(control) = guard.control.as_ref() else {
                return Err("No active capture session to pause.".to_string());
            };
            {
                let mut s = guard.shared_stats.lock().expect("stats lock poisoned");
                if !matches!(
                    s.stats.state,
                    CaptureState::Capturing
                        | CaptureState::WaitingForDisplay
                        | CaptureState::WaitingForWindow
                        | CaptureState::Hibernating
                ) {
                    return Err("Capture session is not currently recording.".to_string());
                }
                s.stats.state = CaptureState::Paused;
                s.stats.status_detail = None;
                s.elapsed.pause();
            }
            {
                let (lock, cvar) = &**control;
                let mut ctrl = lock.lock().expect("control lock poisoned");
                ctrl.paused = true;
                cvar.notify_all();
            }
            guard
                .shared_stats
                .lock()
                .expect("stats lock poisoned")
                .snapshot()
        };

        emit_status(app, &snapshot);
        emit_log(app, "info", "Capture paused.".to_string());
        Ok(snapshot)
    }

    pub fn resume(&self, app: &AppHandle) -> Result<CaptureStats, String> {
        let snapshot = {
            let guard = self.inner.lock().expect("capture manager lock poisoned");
            let Some(control) = guard.control.as_ref() else {
                return Err("No paused capture session to resume.".to_string());
            };
            {
                let mut s = guard.shared_stats.lock().expect("stats lock poisoned");
                if s.stats.state != CaptureState::Paused {
                    return Err("Capture session is not paused.".to_string());
                }
                s.stats.state = CaptureState::Capturing;
                s.stats.status_detail = None;
                s.elapsed.resume();
            }
            {
                let (lock, cvar) = &**control;
                let mut ctrl = lock.lock().expect("control lock poisoned");
                ctrl.paused = false;
                cvar.notify_all();
            }
            guard
                .shared_stats
                .lock()
                .expect("stats lock poisoned")
                .snapshot()
        };

        emit_status(app, &snapshot);
        emit_log(app, "info", "Capture resumed.".to_string());
        Ok(snapshot)
    }

    pub fn toggle_pause_resume(&self, app: &AppHandle) -> Result<CaptureStats, String> {
        match self.status().state {
            CaptureState::Capturing
            | CaptureState::WaitingForDisplay
            | CaptureState::WaitingForWindow
            | CaptureState::Hibernating => self.pause(app),
            CaptureState::Paused => self.resume(app),
            _ => Err("No active or paused capture session.".to_string()),
        }
    }

    pub fn stop(&self, app: Option<&AppHandle>) -> Result<CaptureStats, String> {
        let (control, ticker_handle, encoder_handle, shared_stats, was_active) = {
            let mut guard = self.inner.lock().expect("capture manager lock poisoned");
            let prev_state = guard
                .shared_stats
                .lock()
                .expect("stats lock poisoned")
                .stats
                .state;
            (
                guard.control.take(),
                guard.ticker_handle.take(),
                guard.encoder_handle.take(),
                Arc::clone(&guard.shared_stats),
                prev_state != CaptureState::Idle,
            )
        };

        if let Some(ctrl_arc) = control {
            let (lock, cvar) = &*ctrl_arc;
            let mut ctrl = lock.lock().expect("control lock poisoned");
            ctrl.stop_requested = true;
            ctrl.paused = false;
            cvar.notify_all();
        }

        // Join outside the manager lock so status queries or shutdown never deadlock.
        if let Some(handle) = ticker_handle {
            let _ = handle.join();
        }
        if let Some(handle) = encoder_handle {
            let _ = handle.join();
        }

        let snapshot = {
            let mut s = shared_stats.lock().expect("stats lock poisoned");
            s.stats.state = CaptureState::Idle;
            s.stats.countdown_remaining_sec = None;
            s.stats.next_scheduled_start_at = None;
            s.stats.scheduled_end_at = None;
            s.stats.status_detail = None;
            s.elapsed.stop();
            s.snapshot()
        };

        if let Some(app_handle) = app {
            emit_status(app_handle, &snapshot);
            if was_active && let Some(session_name) = snapshot.session_name.as_deref() {
                emit_log(
                    app_handle,
                    "info",
                    format!(
                        "Stopped '{}' ({} frames in session).",
                        session_name, snapshot.total_session_frames
                    ),
                );
            }
        }

        Ok(snapshot)
    }
}

fn emit_status(app: &AppHandle, stats: &CaptureStats) {
    crate::tray::sync_tray_for_stats(app, stats);
    let _ = app.emit(EVENT_CAPTURE_STATUS, stats);
}

fn emit_log(app: &AppHandle, level: &str, message: String) {
    let entry = CaptureLogEntry {
        timestamp: Local::now().format("%H:%M:%S").to_string(),
        level: level.to_string(),
        message,
    };
    let _ = app.emit(EVENT_CAPTURE_LOG, entry);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WaitOutcome {
    Elapsed,
    StopRequested,
    Paused,
}

fn wait_cancellable(
    control: &(Mutex<WorkerControl>, Condvar),
    duration: Duration,
) -> WaitOutcome {
    let (lock, cvar) = control;
    let deadline = Instant::now() + duration;
    let mut ctrl = lock.lock().expect("control lock poisoned");

    loop {
        if ctrl.stop_requested {
            return WaitOutcome::StopRequested;
        }
        if ctrl.paused {
            return WaitOutcome::Paused;
        }
        let now = Instant::now();
        if now >= deadline {
            return WaitOutcome::Elapsed;
        }
        let (guard, _) = cvar
            .wait_timeout(ctrl, deadline.saturating_duration_since(now))
            .expect("condvar wait_timeout poisoned");
        ctrl = guard;
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PauseWaitOutcome {
    NotPaused,
    Resumed,
    StopRequested,
}

fn wait_while_paused_outcome(control: &(Mutex<WorkerControl>, Condvar)) -> PauseWaitOutcome {
    let (lock, cvar) = control;
    let mut ctrl = lock.lock().expect("condvar lock poisoned");
    let mut was_paused = false;
    while ctrl.paused && !ctrl.stop_requested {
        was_paused = true;
        ctrl = cvar.wait(ctrl).expect("condvar wait poisoned");
    }
    if ctrl.stop_requested {
        PauseWaitOutcome::StopRequested
    } else if was_paused {
        PauseWaitOutcome::Resumed
    } else {
        PauseWaitOutcome::NotPaused
    }
}

fn wait_while_paused(control: &(Mutex<WorkerControl>, Condvar)) -> bool {
    wait_while_paused_outcome(control) == PauseWaitOutcome::StopRequested
}

pub(crate) fn capture_matching_monitors(
    target_device_names: &[String],
    capture_region: Option<&CaptureRegion>,
) -> Result<Vec<PositionedFrame>, String> {
    let monitors =
        xcap::Monitor::all().map_err(|err| format!("Monitor enumeration failed: {err}"))?;
    if monitors.is_empty() {
        return Err("No displays available to capture.".to_string());
    }

    let mut device_names = Vec::with_capacity(monitors.len());
    for monitor in &monitors {
        device_names.push(monitor_device_name(monitor));
    }

    if let Some(region) = capture_region {
        let Some((idx, _)) = device_names
            .iter()
            .enumerate()
            .find(|(_, name)| *name == &region.monitor_device_name)
        else {
            return Err(format!(
                "Target monitor '{}' for selected area is unavailable.",
                region.monitor_friendly_name
            ));
        };

        let monitor = &monitors[idx];
        let mon_w = monitor.width().unwrap_or(0);
        let mon_h = monitor.height().unwrap_or(0);
        let (rx, ry, rw, rh) = clamp_region_to_monitor(region, mon_w, mon_h)?;
        let image = monitor
            .capture_region(rx, ry, rw, rh)
            .map_err(|err| format!("Failed capturing region on {}: {err}", region.monitor_device_name))?;

        return Ok(vec![PositionedFrame {
            device_name: region.monitor_device_name.clone(),
            x: 0,
            y: 0,
            logical_width: rw,
            logical_height: rh,
            image,
        }]);
    }

    let mut frames = Vec::new();
    for target in target_device_names {
        if let Some((idx, _)) = device_names
            .iter()
            .enumerate()
            .find(|(_, name)| *name == target)
        {
            let monitor = &monitors[idx];
            let image = monitor
                .capture_image()
                .map_err(|err| format!("Failed capturing monitor {target}: {err}"))?;
            frames.push(PositionedFrame {
                device_name: target.clone(),
                x: monitor.x().unwrap_or(0),
                y: monitor.y().unwrap_or(0),
                logical_width: monitor.width().unwrap_or_else(|_| image.width()),
                logical_height: monitor.height().unwrap_or_else(|_| image.height()),
                image,
            });
        }
    }

    if frames.is_empty() {
        return Err("None of the targeted monitors could be captured on this tick.".to_string());
    }

    Ok(frames)
}

fn wait_for_schedule_window(
    app: &AppHandle,
    control: &(Mutex<WorkerControl>, Condvar),
    shared_stats: &Arc<Mutex<SharedStats>>,
    schedule: &ScheduleConfig,
) -> bool {
    let mut logged_waiting = false;

    loop {
        if wait_while_paused(control) {
            return false;
        }

        match evaluate_schedule_window(Local::now(), &schedule.start_time, &schedule.end_time) {
            Ok(ScheduleWindowState::Active { end_time_label, .. }) => {
                let snapshot = {
                    let mut s = shared_stats.lock().expect("stats lock poisoned");
                    s.stats.next_scheduled_start_at = None;
                    s.stats.scheduled_end_at = Some(end_time_label);
                    s.snapshot()
                };
                emit_status(app, &snapshot);
                if logged_waiting {
                    emit_log(
                        app,
                        "info",
                        format!(
                            "Scheduled window started ({}–{}).",
                            schedule.start_time, schedule.end_time
                        ),
                    );
                }
                return true;
            }
            Ok(ScheduleWindowState::WaitingForStart {
                wait_duration,
                start_time_label,
                end_time_label,
            }) => {
                let snapshot = {
                    let mut s = shared_stats.lock().expect("stats lock poisoned");
                    s.stats.state = CaptureState::Scheduled;
                    s.stats.countdown_remaining_sec = None;
                    s.stats.next_scheduled_start_at = Some(start_time_label.clone());
                    s.stats.scheduled_end_at = Some(end_time_label.clone());
                    s.stats.status_detail =
                        Some(format!("Armed for {start_time_label}–{end_time_label}"));
                    s.elapsed.pause();
                    s.snapshot()
                };
                emit_status(app, &snapshot);
                if !logged_waiting {
                    emit_log(
                        app,
                        "info",
                        format!(
                            "Waiting for scheduled window {start_time_label}–{end_time_label}."
                        ),
                    );
                    logged_waiting = true;
                }

                let slice = wait_duration.min(SCHEDULE_POLL_SLICE).max(Duration::from_millis(250));
                if wait_cancellable(control, slice) == WaitOutcome::StopRequested {
                    return false;
                }
            }
            Err(err) => {
                emit_log(app, "error", err);
                return false;
            }
        }
    }
}

fn run_start_countdown(
    app: &AppHandle,
    control: &(Mutex<WorkerControl>, Condvar),
    shared_stats: &Arc<Mutex<SharedStats>>,
    delay_sec: u32,
) -> bool {
    if delay_sec == 0 {
        return true;
    }

    let mut rem = delay_sec;
    while rem > 0 {
        if wait_while_paused(control) {
            return false;
        }

        let snapshot = {
            let mut s = shared_stats.lock().expect("stats lock poisoned");
            s.stats.state = CaptureState::Countdown;
            s.stats.countdown_remaining_sec = Some(rem);
            s.stats.status_detail = Some(format!("Starting in {rem}s..."));
            s.snapshot()
        };
        emit_status(app, &snapshot);

        match wait_cancellable(control, Duration::from_secs(1)) {
            WaitOutcome::StopRequested => return false,
            WaitOutcome::Paused => continue,
            WaitOutcome::Elapsed => rem -= 1,
        }
    }

    let mut s = shared_stats.lock().expect("stats lock poisoned");
    s.stats.countdown_remaining_sec = None;
    s.stats.status_detail = None;
    true
}

fn enqueue_captured_frames(
    app: &AppHandle,
    tx: &SyncSender<PendingFrameJob>,
    shared_stats: &Arc<Mutex<SharedStats>>,
    frames: Vec<PositionedFrame>,
    tick_started: Instant,
) {
    let job = PendingFrameJob {
        frames,
        tick_started,
        captured_at_iso: Local::now().to_rfc3339(),
    };
    if let Err(TrySendError::Full(_)) = tx.try_send(job) {
        let snapshot = {
            let mut s = shared_stats.lock().expect("stats lock poisoned");
            s.stats.frames_dropped = s.stats.frames_dropped.saturating_add(1);
            s.snapshot()
        };
        emit_status(app, &snapshot);
        emit_log(
            app,
            "warn",
            "Encoder busy — skipped frame to keep memory flat.".to_string(),
        );
    }
}

fn run_capture_loop(
    app: AppHandle,
    control: Arc<(Mutex<WorkerControl>, Condvar)>,
    tx: SyncSender<PendingFrameJob>,
    shared_stats: Arc<Mutex<SharedStats>>,
    mut config: CaptureRunConfig,
) {
    let mut lock_checker = LockStateChecker::default();
    let mut idle_checker = IdleStateChecker::default();
    let mut logged_idle_unsupported = false;
    let mut countdown_done = false;

    'session_loop: loop {
        if config.schedule.enabled
            && !wait_for_schedule_window(&app, &control, &shared_stats, &config.schedule)
        {
            break 'session_loop;
        }

        if !countdown_done {
            countdown_done = true;
            if !run_start_countdown(&app, &control, &shared_stats, config.start_delay_sec) {
                break 'session_loop;
            }
        }

        // Transition to active Capturing state.
        {
            let mut s = shared_stats.lock().expect("stats lock poisoned");
            s.stats.state = CaptureState::Capturing;
            s.stats.countdown_remaining_sec = None;
            s.stats.next_scheduled_start_at = None;
            s.stats.status_detail = None;
            s.elapsed.resume();
            let snapshot = s.snapshot();
            drop(s);
            emit_status(&app, &snapshot);
        }

        let mut next_tick = Instant::now();
        let mut waiting_for_display = false;
        let mut waiting_for_window = false;
        let mut hibernating = false;
        let mut window_activity_tracker = WindowActivityTracker::new();
        let mut last_active_window_key: Option<String> = None;
        let mut last_wait_reason: Option<String> = None;
        let mut last_captured_monitors: Option<HashSet<String>> = None;

        loop {
            // 1. Check control flags & auto-stop bounds before sleeping.
            let remaining_duration_ms = {
                let s = shared_stats.lock().expect("stats lock poisoned");
                if let Some(max_frames) = config.auto_stop_max_frames
                    && s.stats.frames_captured >= max_frames
                {
                    break 'session_loop;
                }
                if let Some(limit_ms) = config.auto_stop_duration_ms {
                    let elapsed = s.elapsed.elapsed_ms();
                    if elapsed >= limit_ms {
                        drop(s);
                        emit_log(&app, "info", "Auto-stop reached target duration.".to_string());
                        break 'session_loop;
                    }
                    Some(limit_ms - elapsed)
                } else {
                    None
                }
            };

            // 2. Check pause state via Condvar.
            match wait_while_paused_outcome(&control) {
                PauseWaitOutcome::StopRequested => break 'session_loop,
                PauseWaitOutcome::Resumed => {
                    hibernating = false;
                    waiting_for_display = false;
                    waiting_for_window = false;
                    window_activity_tracker.reset();
                    last_active_window_key = None;
                    last_wait_reason = None;
                    last_captured_monitors = None;
                    next_tick = Instant::now();
                }
                PauseWaitOutcome::NotPaused => {}
            }

            // 3. Re-check schedule boundary when armed.
            if config.schedule.enabled {
                match evaluate_schedule_window(
                    Local::now(),
                    &config.schedule.start_time,
                    &config.schedule.end_time,
                ) {
                    Ok(ScheduleWindowState::WaitingForStart { .. }) => {
                        emit_log(
                            &app,
                            "info",
                            format!(
                                "Scheduled capture window ended ({}).",
                                config.schedule.end_time
                            ),
                        );
                        if config.schedule.repeat_daily {
                            let mut s = shared_stats.lock().expect("stats lock poisoned");
                            s.elapsed.pause();
                            break;
                        }
                        break 'session_loop;
                    }
                    Ok(ScheduleWindowState::Active { .. }) => {}
                    Err(err) => {
                        emit_log(&app, "error", err);
                        break 'session_loop;
                    }
                }
            }

            // 4. Wait until next tick (bounded by duration limit and schedule check slice).
            let now = Instant::now();
            if now < next_tick {
                let mut wait_dur = next_tick.saturating_duration_since(now);
                if let Some(rem_ms) = remaining_duration_ms {
                    wait_dur = wait_dur.min(Duration::from_millis(rem_ms.max(10)));
                }
                if config.schedule.enabled {
                    wait_dur = wait_dur.min(SCHEDULE_POLL_SLICE);
                }
                if hibernating {
                    wait_dur = wait_dur.min(IDLE_HIBERNATE_WAKE_POLL_SLICE);
                }
                if waiting_for_window {
                    wait_dur = wait_dur.min(config.interval.min(WINDOW_WAIT_POLL_SLICE));
                }

                match wait_cancellable(&control, wait_dur) {
                    WaitOutcome::StopRequested => break 'session_loop,
                    WaitOutcome::Paused => {
                        if wait_while_paused_outcome(&control) == PauseWaitOutcome::StopRequested {
                            break 'session_loop;
                        }
                        hibernating = false;
                        waiting_for_display = false;
                        waiting_for_window = false;
                        window_activity_tracker.reset();
                        last_active_window_key = None;
                        last_wait_reason = None;
                        last_captured_monitors = None;
                        next_tick = Instant::now();
                        continue;
                    }
                    WaitOutcome::Elapsed => {
                        continue;
                    }
                }
            }

            let tick_started = Instant::now();
            next_tick = tick_started + config.interval;

            // 5a. Screen lock / display availability check.
            if config.auto_pause_on_lock && lock_checker.is_screen_locked() {
                if !waiting_for_display {
                    waiting_for_display = true;
                    waiting_for_window = false;
                    hibernating = false;
                    window_activity_tracker.reset();
                    last_active_window_key = None;
                    last_wait_reason = None;
                    last_captured_monitors = None;
                    let snapshot = {
                        let mut s = shared_stats.lock().expect("stats lock poisoned");
                        s.stats.state = CaptureState::WaitingForDisplay;
                        s.stats.status_detail =
                            Some("Screen locked — waiting to resume".to_string());
                        s.elapsed.pause();
                        s.snapshot()
                    };
                    emit_status(&app, &snapshot);
                    emit_log(
                        &app,
                        "info",
                        "Screen locked — paused capture until unlock.".to_string(),
                    );
                }
                continue;
            }

            // 5b. OS user-input idle hibernation check.
            if let Some(idle_timeout) = config.idle_hibernate_timeout {
                match idle_checker.idle_duration() {
                    Some(idle_dur) if idle_dur >= idle_timeout => {
                        if !hibernating {
                            hibernating = true;
                            waiting_for_display = false;
                            waiting_for_window = false;
                            window_activity_tracker.reset();
                            last_active_window_key = None;
                            last_wait_reason = None;
                            last_captured_monitors = None;
                            let timeout_label =
                                format_idle_timeout_label(idle_timeout.as_secs() as u32);
                            let snapshot = {
                                let mut s = shared_stats.lock().expect("stats lock poisoned");
                                s.stats.state = CaptureState::Hibernating;
                                s.stats.status_detail =
                                    Some(format!("Hibernating — no input for {timeout_label}"));
                                s.elapsed.pause();
                                s.snapshot()
                            };
                            emit_status(&app, &snapshot);
                            emit_log(
                                &app,
                                "info",
                                format!(
                                    "No user input for {timeout_label} — entered hibernate mode."
                                ),
                            );
                        }
                        next_tick = Instant::now() + IDLE_HIBERNATE_WAKE_POLL_SLICE;
                        continue;
                    }
                    Some(_) => {
                        if hibernating {
                            hibernating = false;
                            window_activity_tracker.reset();
                            last_active_window_key = None;
                            last_wait_reason = None;
                            let snapshot = {
                                let mut s = shared_stats.lock().expect("stats lock poisoned");
                                s.stats.state = CaptureState::Capturing;
                                s.stats.status_detail = None;
                                s.elapsed.resume();
                                s.snapshot()
                            };
                            emit_status(&app, &snapshot);
                            emit_log(
                                &app,
                                "info",
                                "User activity detected — resumed capture from hibernate."
                                    .to_string(),
                            );
                        }
                    }
                    None => {
                        if !logged_idle_unsupported {
                            logged_idle_unsupported = true;
                            emit_log(
                                &app,
                                "warn",
                                "Idle hibernate is unavailable on this desktop environment; continuing normal capture."
                                    .to_string(),
                            );
                        }
                    }
                }
            }

            // 5c. Target capture tick.
            match &mut config.target {
                CaptureTarget::Monitors { .. } | CaptureTarget::Region { .. } => {
                    let (capture_result, wait_when_unavailable, monitor_labels) = match &config.target
                    {
                        CaptureTarget::Monitors {
                            device_names,
                            wait_when_unavailable,
                            labels,
                        } => (
                            capture_matching_monitors(device_names, None),
                            *wait_when_unavailable,
                            Some(labels),
                        ),
                        CaptureTarget::Region { region, source_key } => {
                            let mut res = capture_matching_monitors(&[], Some(region));
                            if let Ok(frames) = &mut res
                                && let Some(key) = source_key
                                && let Some(frame) = frames.first_mut()
                            {
                                frame.device_name = key.clone();
                            }
                            (res, false, None)
                        }
                        CaptureTarget::Windows { .. } => unreachable!(),
                    };
                    match capture_result {
                        Ok(frames) => {
                            if waiting_for_display {
                                waiting_for_display = false;
                                let snapshot = {
                                    let mut s = shared_stats.lock().expect("stats lock poisoned");
                                    s.stats.state = CaptureState::Capturing;
                                    s.stats.status_detail = None;
                                    s.elapsed.resume();
                                    s.snapshot()
                                };
                                emit_status(&app, &snapshot);
                                emit_log(
                                    &app,
                                    "info",
                                    "Display active — resumed capture.".to_string(),
                                );
                            }
                            if wait_when_unavailable {
                                let current_set: HashSet<String> =
                                    frames.iter().map(|f| f.device_name.clone()).collect();
                                if let Some(prev_set) = &last_captured_monitors {
                                    for name in &current_set {
                                        if !prev_set.contains(name) {
                                            let label = monitor_labels
                                                .and_then(|m| m.get(name))
                                                .map(String::as_str)
                                                .unwrap_or(name.as_str());
                                            emit_log(
                                                &app,
                                                "info",
                                                format!(
                                                    "Display '{label}' connected — now capturing."
                                                ),
                                            );
                                        }
                                    }
                                    for name in prev_set {
                                        if !current_set.contains(name) {
                                            let label = monitor_labels
                                                .and_then(|m| m.get(name))
                                                .map(String::as_str)
                                                .unwrap_or(name.as_str());
                                            emit_log(
                                                &app,
                                                "info",
                                                format!(
                                                    "Display '{label}' disconnected — skipping until it reconnects."
                                                ),
                                            );
                                        }
                                    }
                                }
                                last_captured_monitors = Some(current_set);
                            }
                            enqueue_captured_frames(&app, &tx, &shared_stats, frames, tick_started);
                        }
                        Err(err) => {
                            last_captured_monitors = None;
                            if config.auto_pause_on_lock || wait_when_unavailable {
                                if !waiting_for_display {
                                    waiting_for_display = true;
                                    let detail = if wait_when_unavailable {
                                        "Waiting for a pinned display to connect".to_string()
                                    } else {
                                        "Waiting for display...".to_string()
                                    };
                                    let snapshot = {
                                        let mut s =
                                            shared_stats.lock().expect("stats lock poisoned");
                                        s.stats.state = CaptureState::WaitingForDisplay;
                                        s.stats.status_detail = Some(detail);
                                        s.elapsed.pause();
                                        s.snapshot()
                                    };
                                    emit_status(&app, &snapshot);
                                    emit_log(
                                        &app,
                                        "warn",
                                        format!(
                                            "Display unavailable ({err}) — waiting to reconnect..."
                                        ),
                                    );
                                }
                            } else {
                                emit_log(&app, "warn", err);
                            }
                        }
                    }
                }
                CaptureTarget::Windows {
                    slots,
                    excluded_peer_ids,
                } => {
                    let selection_mode = if slots.len() > 1 {
                        WindowSelectionMode::ActiveOnlyStrict
                    } else {
                        WindowSelectionMode::AllVisible
                    };
                    let prev_persistent_ids: Vec<(bool, String, u32)> = slots
                        .iter()
                        .map(|s| (s.persistent, s.target.app_name.clone(), s.target.window_id))
                        .collect();
                    let tick_result = capture_tracked_windows(
                        slots,
                        excluded_peer_ids,
                        selection_mode,
                        &mut window_activity_tracker,
                    );
                    if tick_result.is_ok() {
                        for (idx, (is_persistent, app_name, prev_id)) in
                            prev_persistent_ids.iter().enumerate()
                        {
                            if !is_persistent {
                                continue;
                            }
                            let new_id = slots[idx].target.window_id;
                            if *prev_id == 0 && new_id != 0 {
                                emit_log(
                                    &app,
                                    "info",
                                    format!("Pinned app '{app_name}' detected — now tracking."),
                                );
                            } else if *prev_id != 0 && new_id == 0 {
                                emit_log(
                                    &app,
                                    "info",
                                    format!(
                                        "Pinned app '{app_name}' closed — waiting for it to reopen."
                                    ),
                                );
                            }
                        }
                    }
                    match tick_result {
                        Ok(WindowCaptureTick::Captured {
                            frames,
                            active_label,
                            active_key,
                        }) => {
                            last_wait_reason = None;
                            let next_detail = active_label
                                .as_ref()
                                .map(|label| format!("Active app: {label}"));

                            if waiting_for_window || waiting_for_display {
                                waiting_for_window = false;
                                waiting_for_display = false;
                                let snapshot = {
                                    let mut s = shared_stats.lock().expect("stats lock poisoned");
                                    s.stats.state = CaptureState::Capturing;
                                    s.stats.status_detail = next_detail;
                                    s.elapsed.resume();
                                    s.snapshot()
                                };
                                emit_status(&app, &snapshot);
                                let msg = if let Some(label) = active_label.as_deref() {
                                    format!("Capturing active app: {label}.")
                                } else {
                                    "Selected app window is visible — resumed capture.".to_string()
                                };
                                emit_log(&app, "info", msg);
                                last_active_window_key = active_key;
                            } else if active_key.is_some()
                                && last_active_window_key != active_key
                            {
                                let snapshot = {
                                    let mut s = shared_stats.lock().expect("stats lock poisoned");
                                    s.stats.status_detail = next_detail;
                                    s.snapshot()
                                };
                                emit_status(&app, &snapshot);
                                if let Some(label) = active_label.as_deref() {
                                    let msg = if last_active_window_key.is_some() {
                                        format!("Switched active app to {label}.")
                                    } else {
                                        format!("Capturing active app: {label}.")
                                    };
                                    emit_log(&app, "info", msg);
                                }
                                last_active_window_key = active_key;
                            }
                            enqueue_captured_frames(&app, &tx, &shared_stats, frames, tick_started);
                        }
                        Ok(WindowCaptureTick::Waiting { reason }) => {
                            if !waiting_for_window
                                || last_wait_reason.as_deref() != Some(reason.as_str())
                            {
                                waiting_for_window = true;
                                waiting_for_display = false;
                                last_active_window_key = None;
                                last_wait_reason = Some(reason.clone());
                                let snapshot = {
                                    let mut s = shared_stats.lock().expect("stats lock poisoned");
                                    s.stats.state = CaptureState::WaitingForWindow;
                                    s.stats.status_detail = Some(reason.clone());
                                    s.elapsed.pause();
                                    s.snapshot()
                                };
                                emit_status(&app, &snapshot);
                                emit_log(&app, "info", reason);
                            }
                            next_tick =
                                Instant::now() + config.interval.min(WINDOW_WAIT_POLL_SLICE);
                            continue;
                        }
                        Err(err) => {
                            emit_log(&app, "warn", err);
                        }
                    }
                }
            }
        }
    }
}

fn resolve_source_subfolder(
    session: &mut ActiveSession,
    source_key: &str,
    fallback_idx: usize,
) -> Result<PathBuf, String> {
    if let Some(meta) = session
        .metadata
        .monitors
        .iter()
        .find(|m| m.device_name == source_key)
        && let Some(sub) = &meta.subfolder
    {
        return Ok(session.session_dir.join(sub));
    }

    if let Some(win) = session
        .metadata
        .windows
        .iter()
        .find(|w| w.target_key == source_key)
        && let Some(sub) = &win.subfolder
    {
        return Ok(session.session_dir.join(sub));
    }

    let prefix = if session.metadata.target_mode == CaptureTargetMode::Windows {
        "app"
    } else {
        "monitor"
    };
    let sub = format!(
        "{prefix}_{}_{}",
        fallback_idx + 1,
        sanitize_folder_segment(source_key)
    );
    let path = session.session_dir.join(&sub);
    fs::create_dir_all(&path)
        .map_err(|err| format!("Failed creating subfolder {}: {err}", path.display()))?;
    Ok(path)
}

fn process_frame_job(
    session: &mut ActiveSession,
    job: PendingFrameJob,
    resolution_cap: ResolutionCap,
) -> Result<(u64, Option<String>), String> {
    let format = session.metadata.image_format;
    let quality = session.metadata.jpeg_quality;
    let frame_idx = session.next_frame_index;
    let file_name = format_frame_filename(frame_idx, format);

    let use_separate_folders = session.metadata.multi_monitor_mode == MultiMonitorMode::Separate
        && (job.frames.len() > 1
            || session
                .metadata
                .monitors
                .iter()
                .any(|m| m.subfolder.is_some())
            || session
                .metadata
                .windows
                .iter()
                .any(|w| w.subfolder.is_some()));

    let mut written_bytes = 0u64;

    if use_separate_folders {
        for (idx, frame) in job.frames.into_iter().enumerate() {
            let folder = resolve_source_subfolder(session, &frame.device_name, idx)?;
            let capped = apply_resolution_cap(frame.image, resolution_cap);
            let encoded = encode_rgba_image(&capped, format, quality)?;
            let target_file = folder.join(&file_name);
            fs::write(&target_file, &encoded).map_err(|err| {
                format!("Failed writing frame {}: {err}", target_file.display())
            })?;
            written_bytes = written_bytes.saturating_add(encoded.len() as u64);
        }
    } else {
        let composite = stitch_frames(job.frames)?;
        let capped = apply_resolution_cap(composite, resolution_cap);
        let encoded = encode_rgba_image(&capped, format, quality)?;
        let target_file = session.session_dir.join(&file_name);
        fs::write(&target_file, &encoded).map_err(|err| {
            format!("Failed writing frame {}: {err}", target_file.display())
        })?;
        written_bytes = encoded.len() as u64;
    }

    let ts_warning = crate::session::append_frame_timestamp(
        &session.session_dir,
        frame_idx,
        &job.captured_at_iso,
    )
    .err();

    session.next_frame_index = session.next_frame_index.saturating_add(1);
    session.total_bytes = session.total_bytes.saturating_add(written_bytes);
    session.metadata.frame_count = session.metadata.frame_count.saturating_add(1);
    session.metadata.total_bytes = session.total_bytes;
    session.metadata.updated_at = job.captured_at_iso;

    Ok((written_bytes, ts_warning))
}

fn run_encoder_loop(
    app: AppHandle,
    rx: std::sync::mpsc::Receiver<PendingFrameJob>,
    mut session: ActiveSession,
    shared_stats: Arc<Mutex<SharedStats>>,
    config: EncoderRunConfig,
) {
    let mut ticks_since_flush = 0u64;
    let mut last_fingerprint: Option<u64> = None;

    while let Ok(job) = rx.recv() {
        if let Some(limit) = config.auto_stop_max_frames {
            let already_captured = shared_stats
                .lock()
                .expect("stats lock poisoned")
                .stats
                .frames_captured;
            if already_captured >= limit {
                continue;
            }
        }

        if config.skip_unchanged_frames {
            let fp_inputs: Vec<(&str, &RgbaImage)> = job
                .frames
                .iter()
                .map(|f| (f.device_name.as_str(), &f.image))
                .collect();
            let fp = compute_tick_fingerprint(&fp_inputs);
            if last_fingerprint == Some(fp) {
                let snapshot = {
                    let mut s = shared_stats.lock().expect("stats lock poisoned");
                    s.stats.frames_skipped_unchanged =
                        s.stats.frames_skipped_unchanged.saturating_add(1);
                    s.snapshot()
                };
                emit_status(&app, &snapshot);
                continue;
            }
            last_fingerprint = Some(fp);
        }

        let tick_started = job.tick_started;
        let captured_at_iso = job.captured_at_iso.clone();

        match process_frame_job(&mut session, job, config.resolution_cap) {
            Ok((_, ts_warning)) => {
                if let Some(warn_msg) = ts_warning {
                    emit_log(&app, "warn", warn_msg);
                }
                ticks_since_flush += 1;
                if ticks_since_flush >= METADATA_FLUSH_EVERY_N_FRAMES {
                    if let Err(err) = write_session_metadata(&session.session_dir, &session.metadata)
                    {
                        emit_log(&app, "warn", err);
                    }
                    ticks_since_flush = 0;
                }

                let duration_ms = tick_started.elapsed().as_millis() as u64;
                let (snapshot, new_captured) = {
                    let mut s = shared_stats.lock().expect("stats lock poisoned");
                    s.stats.frames_captured = s.stats.frames_captured.saturating_add(1);
                    s.stats.total_session_frames = session.metadata.frame_count;
                    s.stats.bytes_written = session.total_bytes;
                    s.stats.last_capture_duration_ms = Some(duration_ms);
                    s.stats.last_frame_at = Some(captured_at_iso);
                    let count = s.stats.frames_captured;
                    (s.snapshot(), count)
                };
                emit_status(&app, &snapshot);

                if let Some(limit) = config.auto_stop_max_frames
                    && new_captured >= limit
                {
                    emit_log(
                        &app,
                        "info",
                        format!("Auto-stop reached max frame limit ({limit} frames)."),
                    );
                    let (lock, cvar) = &*config.control;
                    let mut ctrl = lock.lock().expect("control lock poisoned");
                    ctrl.stop_requested = true;
                    cvar.notify_all();
                }
            }
            Err(err) => {
                emit_log(&app, "error", err);
            }
        }
    }

    if let Err(err) = write_session_metadata(&session.session_dir, &session.metadata) {
        emit_log(&app, "error", err);
    }

    let final_snapshot = {
        let mut s = shared_stats.lock().expect("stats lock poisoned");
        s.stats.state = CaptureState::Idle;
        s.stats.countdown_remaining_sec = None;
        s.stats.next_scheduled_start_at = None;
        s.stats.scheduled_end_at = None;
        s.stats.status_detail = None;
        s.elapsed.stop();
        s.snapshot()
    };
    emit_status(&app, &final_snapshot);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid_rgba(width: u32, height: u32, color: [u8; 4]) -> RgbaImage {
        RgbaImage::from_pixel(width, height, Rgba(color))
    }

    #[test]
    fn apply_resolution_cap_scales_short_edge_without_upscaling() {
        let native_qhd = solid_rgba(2560, 1440, [10, 20, 30, 255]);
        assert_eq!(
            apply_resolution_cap(native_qhd.clone(), ResolutionCap::Native).dimensions(),
            (2560, 1440)
        );
        assert_eq!(
            apply_resolution_cap(native_qhd, ResolutionCap::Max1080p).dimensions(),
            (1920, 1080)
        );

        let dual_stitched = solid_rgba(5120, 1440, [10, 20, 30, 255]);
        assert_eq!(
            apply_resolution_cap(dual_stitched, ResolutionCap::Max1080p).dimensions(),
            (3840, 1080)
        );

        let portrait = solid_rgba(1440, 2560, [10, 20, 30, 255]);
        assert_eq!(
            apply_resolution_cap(portrait, ResolutionCap::Max1080p).dimensions(),
            (1080, 1920)
        );

        let small_hd = solid_rgba(1280, 720, [10, 20, 30, 255]);
        assert_eq!(
            apply_resolution_cap(small_hd, ResolutionCap::Max1080p).dimensions(),
            (1280, 720)
        );
    }

    #[test]
    fn stitch_frames_single_monitor_returns_original_dimensions_and_pixels() {
        let img = solid_rgba(16, 12, [10, 20, 30, 255]);
        let stitched = stitch_frames(vec![PositionedFrame {
            device_name: "M1".to_string(),
            x: 0,
            y: 0,
            logical_width: 16,
            logical_height: 12,
            image: img,
        }])
        .expect("single monitor stitch");

        assert_eq!(stitched.dimensions(), (16, 12));
        assert_eq!(stitched.get_pixel(5, 5), &Rgba([10, 20, 30, 255]));
    }

    #[test]
    fn stitch_frames_handles_negative_and_vertical_offsets() {
        let left = solid_rgba(10, 8, [255, 0, 0, 255]);
        let right = solid_rgba(20, 12, [0, 255, 0, 255]);

        let stitched = stitch_frames(vec![
            PositionedFrame {
                device_name: "LEFT".to_string(),
                x: -10,
                y: 4,
                logical_width: 10,
                logical_height: 8,
                image: left,
            },
            PositionedFrame {
                device_name: "MAIN".to_string(),
                x: 0,
                y: 0,
                logical_width: 20,
                logical_height: 12,
                image: right,
            },
        ])
        .expect("stitch side by side");

        assert_eq!(stitched.dimensions(), (30, 12));
        assert_eq!(stitched.get_pixel(0, 0), &Rgba([0, 0, 0, 255]));
        assert_eq!(stitched.get_pixel(2, 6), &Rgba([255, 0, 0, 255]));
        assert_eq!(stitched.get_pixel(15, 2), &Rgba([0, 255, 0, 255]));
    }

    #[test]
    fn stitch_frames_handles_retina_2x_scaling() {
        let left_2x = solid_rgba(20, 10, [100, 150, 200, 255]);
        let right_2x = solid_rgba(20, 10, [50, 100, 150, 255]);

        let stitched = stitch_frames(vec![
            PositionedFrame {
                device_name: "R1".to_string(),
                x: 0,
                y: 0,
                logical_width: 10,
                logical_height: 5,
                image: left_2x,
            },
            PositionedFrame {
                device_name: "R2".to_string(),
                x: 10,
                y: 0,
                logical_width: 10,
                logical_height: 5,
                image: right_2x,
            },
        ])
        .expect("retina 2x stitch");

        assert_eq!(stitched.dimensions(), (40, 10));
        assert_eq!(stitched.get_pixel(5, 5), &Rgba([100, 150, 200, 255]));
        assert_eq!(stitched.get_pixel(25, 5), &Rgba([50, 100, 150, 255]));
    }

    #[test]
    fn encode_rgba_image_produces_valid_jpeg_and_png_bytes() {
        let img = solid_rgba(24, 16, [40, 80, 120, 255]);

        let jpg = encode_rgba_image(&img, ImageFormat::Jpeg, 85).expect("encode jpeg");
        assert!(jpg.starts_with(&[0xFF, 0xD8, 0xFF]));
        let decoded_jpg = image::load_from_memory(&jpg).expect("decode jpeg");
        assert_eq!(decoded_jpg.width(), 24);
        assert_eq!(decoded_jpg.height(), 16);

        let png = encode_rgba_image(&img, ImageFormat::Png, 85).expect("encode png");
        assert!(png.starts_with(&[0x89, 0x50, 0x4E, 0x47]));
        let decoded_png = image::load_from_memory(&png).expect("decode png");
        assert_eq!(decoded_png.width(), 24);
        assert_eq!(decoded_png.height(), 16);
    }

    #[test]
    fn rgba_to_thumbnail_data_url_downscales_wide_images() {
        let wide = solid_rgba(800, 400, [12, 34, 56, 255]);
        let url = rgba_to_thumbnail_data_url(&wide, 200, 70).expect("thumbnail url");
        let b64 = url
            .strip_prefix("data:image/jpeg;base64,")
            .expect("jpeg data url prefix");
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .expect("decode base64");
        let decoded = image::load_from_memory(&bytes).expect("decode thumbnail jpeg");
        assert_eq!(decoded.width(), 200);
        assert_eq!(decoded.height(), 100);
    }

    #[test]
    fn format_idle_timeout_label_formats_seconds_and_minutes() {
        assert_eq!(format_idle_timeout_label(30), "30s");
        assert_eq!(format_idle_timeout_label(60), "1m");
        assert_eq!(format_idle_timeout_label(90), "1m 30s");
        assert_eq!(format_idle_timeout_label(120), "2m");
    }

    #[test]
    fn capture_state_hibernating_serializes_to_camel_case() {
        let json = serde_json::to_string(&CaptureState::Hibernating).expect("serialize state");
        assert_eq!(json, "\"hibernating\"");
        let wait_win =
            serde_json::to_string(&CaptureState::WaitingForWindow).expect("serialize wait window");
        assert_eq!(wait_win, "\"waitingForWindow\"");
    }
}
