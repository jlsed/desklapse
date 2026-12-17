use crate::capture::{capture_matching_monitors, stitch_frames};
use crate::monitors::{enumerate_monitors, select_matching_monitors};
use crate::settings::{
    CaptureRegion, CaptureTargetMode, MultiMonitorMode, SelectedWindowTarget,
};
use crate::windows::{
    TrackedWindowSlot, WindowActivityTracker, WindowCaptureTick, WindowSelectionMode,
    capture_tracked_windows,
};
use image::codecs::jpeg::JpegEncoder;
use image::{ExtendedColorType, ImageEncoder, RgbImage, RgbaImage};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};

pub const DEFAULT_PREVIEW_MAX_WIDTH: u32 = 1280;
pub const DEFAULT_PREVIEW_MAX_HEIGHT: u32 = 720;
pub const MIN_PREVIEW_DIM: u32 = 160;
pub const MAX_PREVIEW_WIDTH: u32 = 1920;
pub const MAX_PREVIEW_HEIGHT: u32 = 1080;
pub const DEFAULT_PREVIEW_QUALITY: u8 = 70;
pub const MIN_PREVIEW_QUALITY: u8 = 35;
pub const MAX_PREVIEW_QUALITY: u8 = 90;

const fn default_preview_max_width() -> u32 {
    DEFAULT_PREVIEW_MAX_WIDTH
}

const fn default_preview_max_height() -> u32 {
    DEFAULT_PREVIEW_MAX_HEIGHT
}

const fn default_preview_quality() -> u8 {
    DEFAULT_PREVIEW_QUALITY
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewFrameRequest {
    #[serde(default)]
    pub target_mode: CaptureTargetMode,
    #[serde(default)]
    pub selected_monitors: Vec<String>,
    #[allow(dead_code)]
    #[serde(default)]
    pub multi_monitor_mode: MultiMonitorMode,
    #[serde(default)]
    pub region: Option<CaptureRegion>,
    #[serde(default)]
    pub selected_windows: Vec<SelectedWindowTarget>,
    #[serde(default)]
    pub blocked_windows: Vec<SelectedWindowTarget>,
    #[serde(default = "default_preview_max_width")]
    pub max_width: u32,
    #[serde(default = "default_preview_max_height")]
    pub max_height: u32,
    #[serde(default = "default_preview_quality")]
    pub quality: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewCapabilities {
    pub real_time_supported: bool,
    pub default_fps: u32,
    pub notice: Option<String>,
}

/// Tracks main-window visibility and enforces single-flight preview capture.
#[derive(Debug)]
pub struct PreviewManager {
    window_visible: AtomicBool,
    in_flight: AtomicBool,
}

impl Default for PreviewManager {
    fn default() -> Self {
        Self::new()
    }
}

impl PreviewManager {
    pub fn new() -> Self {
        Self {
            window_visible: AtomicBool::new(true),
            in_flight: AtomicBool::new(false),
        }
    }

    pub fn set_window_visible(&self, visible: bool) {
        self.window_visible.store(visible, Ordering::SeqCst);
    }

    pub fn is_window_visible(&self) -> bool {
        self.window_visible.load(Ordering::SeqCst)
    }

    /// Acquires the single-flight lock or returns `None` if a preview frame is already in flight.
    pub fn try_acquire_in_flight(&self) -> Option<InFlightGuard<'_>> {
        self.in_flight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| InFlightGuard { manager: self })
    }
}

/// Panic-safe RAII guard that clears `PreviewManager::in_flight` on drop.
pub struct InFlightGuard<'a> {
    manager: &'a PreviewManager,
}

impl Drop for InFlightGuard<'_> {
    fn drop(&mut self) {
        self.manager.in_flight.store(false, Ordering::SeqCst);
    }
}

/// Returns preview capabilities tailored for the active display server.
pub fn preview_capabilities_for_wayland(is_wayland: bool) -> PreviewCapabilities {
    if is_wayland {
        PreviewCapabilities {
            real_time_supported: false,
            default_fps: 1,
            notice: Some(
                "Linux Wayland restricts continuous screen polling; live preview defaults to manual or 1 FPS refresh."
                    .to_string(),
            ),
        }
    } else {
        PreviewCapabilities {
            real_time_supported: true,
            default_fps: 10,
            notice: None,
        }
    }
}

/// Computes target preview dimensions fitting within `(max_w, max_h)` without upscaling.
pub fn compute_preview_dimensions(
    src_w: u32,
    src_h: u32,
    max_w: u32,
    max_h: u32,
) -> Result<(u32, u32), String> {
    if src_w == 0 || src_h == 0 || max_w == 0 || max_h == 0 {
        return Err("Preview dimensions must be greater than zero.".to_string());
    }
    if src_w <= max_w && src_h <= max_h {
        return Ok((src_w, src_h));
    }

    let scale = (f64::from(max_w) / f64::from(src_w)).min(f64::from(max_h) / f64::from(src_h));
    let target_w = (f64::from(src_w) * scale).round().max(1.0) as u32;
    let target_h = (f64::from(src_h) * scale).round().max(1.0) as u32;
    Ok((target_w, target_h))
}

/// Downscales an `RgbaImage` directly into an `RgbImage` using fast single-pass 2x2 box averaging.
pub fn downscale_rgba_to_rgb(
    img: &RgbaImage,
    max_w: u32,
    max_h: u32,
) -> Result<RgbImage, String> {
    let src_w = img.width();
    let src_h = img.height();
    let (target_w, target_h) = compute_preview_dimensions(src_w, src_h, max_w, max_h)?;
    let raw = img.as_raw();

    if target_w == src_w && target_h == src_h {
        let pixel_count = (src_w as usize).saturating_mul(src_h as usize);
        let mut rgb_bytes = Vec::with_capacity(pixel_count.saturating_mul(3));
        for rgba in raw.chunks_exact(4) {
            rgb_bytes.push(rgba[0]);
            rgb_bytes.push(rgba[1]);
            rgb_bytes.push(rgba[2]);
        }
        return RgbImage::from_raw(target_w, target_h, rgb_bytes)
            .ok_or_else(|| "Failed to construct RGB preview buffer.".to_string());
    }

    let src_w_usize = src_w as usize;
    let src_h_usize = src_h as usize;
    let target_w_usize = target_w as usize;
    let target_h_usize = target_h as usize;
    let mut rgb_bytes = Vec::with_capacity(
        target_w_usize
            .saturating_mul(target_h_usize)
            .saturating_mul(3),
    );

    let max_sx = src_w_usize - 1;
    let max_sy = src_h_usize - 1;

    for ty in 0..target_h_usize {
        let sy = ((ty as u64 * u64::from(src_h)) / u64::from(target_h)) as usize;
        let sy1 = (sy + 1).min(max_sy);
        let row0 = sy * src_w_usize * 4;
        let row1 = sy1 * src_w_usize * 4;

        for tx in 0..target_w_usize {
            let sx = ((tx as u64 * u64::from(src_w)) / u64::from(target_w)) as usize;
            let sx1 = (sx + 1).min(max_sx);
            let p00 = row0 + sx * 4;
            let p10 = row0 + sx1 * 4;
            let p01 = row1 + sx * 4;
            let p11 = row1 + sx1 * 4;

            let r = ((u16::from(raw[p00])
                + u16::from(raw[p10])
                + u16::from(raw[p01])
                + u16::from(raw[p11])
                + 2)
                >> 2) as u8;
            let g = ((u16::from(raw[p00 + 1])
                + u16::from(raw[p10 + 1])
                + u16::from(raw[p01 + 1])
                + u16::from(raw[p11 + 1])
                + 2)
                >> 2) as u8;
            let b = ((u16::from(raw[p00 + 2])
                + u16::from(raw[p10 + 2])
                + u16::from(raw[p01 + 2])
                + u16::from(raw[p11 + 2])
                + 2)
                >> 2) as u8;

            rgb_bytes.push(r);
            rgb_bytes.push(g);
            rgb_bytes.push(b);
        }
    }

    RgbImage::from_raw(target_w, target_h, rgb_bytes)
        .ok_or_else(|| "Failed to construct downscaled RGB preview buffer.".to_string())
}

/// Encodes an RGBA frame as a clamped, downscaled JPEG buffer for low-overhead IPC previewing.
pub fn encode_preview_jpeg(
    img: &RgbaImage,
    max_w: u32,
    max_h: u32,
    quality: u8,
) -> Result<Vec<u8>, String> {
    let clamped_w = max_w.clamp(MIN_PREVIEW_DIM, MAX_PREVIEW_WIDTH);
    let clamped_h = max_h.clamp(MIN_PREVIEW_DIM, MAX_PREVIEW_HEIGHT);
    let clamped_quality = quality.clamp(MIN_PREVIEW_QUALITY, MAX_PREVIEW_QUALITY);

    let rgb = downscale_rgba_to_rgb(img, clamped_w, clamped_h)?;
    let mut buffer = Vec::new();
    let encoder = JpegEncoder::new_with_quality(&mut buffer, clamped_quality);
    encoder
        .write_image(rgb.as_raw(), rgb.width(), rgb.height(), ExtendedColorType::Rgb8)
        .map_err(|err| format!("Preview JPEG encoding failed: {err}"))?;
    Ok(buffer)
}

/// Captures the currently targeted display(s) or region and returns downscaled JPEG bytes.
pub fn capture_preview_jpeg(request: &PreviewFrameRequest) -> Result<Vec<u8>, String> {
    match request.target_mode {
        CaptureTargetMode::Region => {
            let Some(region) = request.region.as_ref() else {
                return Ok(Vec::new());
            };
            let frames = capture_matching_monitors(&[], Some(region))?;
            let Some(frame) = frames.into_iter().next() else {
                return Ok(Vec::new());
            };
            encode_preview_jpeg(
                &frame.image,
                request.max_width,
                request.max_height,
                request.quality,
            )
        }
        CaptureTargetMode::Monitors => {
            let target_keys = if request.selected_monitors.is_empty() {
                let available = enumerate_monitors(false)?;
                if available.is_empty() {
                    return Ok(Vec::new());
                }
                let indices = select_matching_monitors(
                    &available,
                    &[],
                    |m| &m.device_name,
                    |m| m.is_primary,
                );
                if indices.is_empty() {
                    return Ok(Vec::new());
                }
                indices
                    .into_iter()
                    .map(|idx| available[idx].device_name.clone())
                    .collect()
            } else {
                request.selected_monitors.clone()
            };

            let frames = capture_matching_monitors(&target_keys, None)?;
            let composite = stitch_frames(frames)?;
            encode_preview_jpeg(
                &composite,
                request.max_width,
                request.max_height,
                request.quality,
            )
        }
        CaptureTargetMode::Windows => {
            if request.selected_windows.is_empty() || crate::region::is_wayland_session() {
                return Ok(Vec::new());
            }
            let mut slots: Vec<TrackedWindowSlot> = request
                .selected_windows
                .iter()
                .enumerate()
                .map(|(idx, target)| TrackedWindowSlot {
                    target_key: format!("preview_win_{idx}"),
                    target: target.clone(),
                    persistent: false,
                })
                .collect();
            let mode = if slots.len() > 1 {
                WindowSelectionMode::ActiveOrFrontmost
            } else {
                WindowSelectionMode::AllVisible
            };
            let excluded_ids: HashSet<u32> = request
                .blocked_windows
                .iter()
                .map(|w| w.window_id)
                .filter(|&id| id != 0)
                .collect();
            let mut tracker = WindowActivityTracker::new();
            match capture_tracked_windows(&mut slots, &excluded_ids, mode, &mut tracker)? {
                WindowCaptureTick::Captured { frames, .. } => {
                    let composite = stitch_frames(frames)?;
                    encode_preview_jpeg(
                        &composite,
                        request.max_width,
                        request.max_height,
                        request.quality,
                    )
                }
                WindowCaptureTick::Waiting { .. } => Ok(Vec::new()),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    #[test]
    fn compute_preview_dimensions_preserves_aspect_ratio_and_never_upscales() {
        assert_eq!(
            compute_preview_dimensions(2560, 1440, 1280, 720).expect("1440p"),
            (1280, 720)
        );
        assert_eq!(
            compute_preview_dimensions(4480, 1440, 1280, 720).expect("ultrawide"),
            (1280, 411)
        );
        assert_eq!(
            compute_preview_dimensions(1080, 1920, 1280, 720).expect("portrait"),
            (405, 720)
        );
        assert_eq!(
            compute_preview_dimensions(640, 360, 1280, 720).expect("small no upscale"),
            (640, 360)
        );
        assert!(compute_preview_dimensions(0, 1080, 1280, 720).is_err());
        assert!(compute_preview_dimensions(1920, 1080, 0, 720).is_err());
    }

    #[test]
    fn downscale_rgba_to_rgb_preserves_uniform_color_and_handles_edge_sizes() {
        let uniform = RgbaImage::from_pixel(321, 181, Rgba([42, 130, 210, 128]));
        let scaled = downscale_rgba_to_rgb(&uniform, 160, 160).expect("downscale odd dims");
        assert_eq!(scaled.width(), 160);
        assert_eq!(scaled.height(), 90);
        assert_eq!(scaled.get_pixel(0, 0).0, [42, 130, 210]);
        assert_eq!(scaled.get_pixel(159, 89).0, [42, 130, 210]);

        let single = RgbaImage::from_pixel(1, 1, Rgba([9, 80, 200, 0]));
        let single_rgb = downscale_rgba_to_rgb(&single, 1280, 720).expect("1x1 passthrough");
        assert_eq!(single_rgb.width(), 1);
        assert_eq!(single_rgb.height(), 1);
        assert_eq!(single_rgb.get_pixel(0, 0).0, [9, 80, 200]);
    }

    #[test]
    fn encode_preview_jpeg_outputs_valid_jpeg_markers() {
        let img = RgbaImage::from_pixel(640, 360, Rgba([18, 24, 38, 255]));
        let bytes = encode_preview_jpeg(&img, 320, 180, 70).expect("encode preview jpeg");
        assert!(bytes.len() > 100);
        assert_eq!(&bytes[..2], &[0xFF, 0xD8]);
        assert_eq!(&bytes[bytes.len() - 2..], &[0xFF, 0xD9]);
    }

    #[test]
    fn preview_manager_tracks_visibility_and_single_flight() {
        let mgr = PreviewManager::new();
        assert!(mgr.is_window_visible());
        mgr.set_window_visible(false);
        assert!(!mgr.is_window_visible());
        mgr.set_window_visible(true);
        assert!(mgr.is_window_visible());

        {
            let guard = mgr.try_acquire_in_flight();
            assert!(guard.is_some());
            assert!(mgr.try_acquire_in_flight().is_none());
        }
        assert!(mgr.try_acquire_in_flight().is_some());
    }

    #[test]
    fn preview_capabilities_adjust_for_wayland() {
        let standard = preview_capabilities_for_wayland(false);
        assert!(standard.real_time_supported);
        assert_eq!(standard.default_fps, 10);
        assert_eq!(standard.notice, None);

        let wayland = preview_capabilities_for_wayland(true);
        assert!(!wayland.real_time_supported);
        assert_eq!(wayland.default_fps, 1);
        assert!(wayland.notice.is_some());
    }
}
