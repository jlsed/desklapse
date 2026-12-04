# ADR 0008: FFmpeg Timelapse Export Pipeline

- **Status**: Accepted
- **Date**: 2026-11-22

## Context

DeskLapse records long-running sessions into sequential `frame_NNNNNN.(jpg|png)` files across single monitors, stitched multi-monitor composites, single-monitor crops, specific application windows (whose dimensions can change mid-session when resized), and `Separate` multi-track subfolders (`monitor_*` / `app_*`). Users also want to compile arbitrary external image folders, trim ranges visually, control either playback framerate (`Fixed FPS`) or target duration (`Fit to Duration`), downscale cleanly without upscaling, and cancel exports safely at any time without corrupting output files or leaking orphan FFmpeg processes.

## Decision

1. **`ffconcat` Manifest + Even-Dimension Letterbox Normalization**:
   - Export jobs write an `ffconcat version 1.0` manifest with explicit per-frame `duration` entries and repeat the final frame without a duration directive so FFmpeg honors the last frame's timing.
   - Instead of legacy `-vsync` (removed in FFmpeg 8+), `-r <fps>` normalizes both `Fixed FPS` (`duration = 1 / fps`) and `Fit to Duration` (either uniform frame subsampling preserving first/last frames when frame count exceeds `target_duration * fps`, or `duration = target_duration / count` stretching when shorter).
   - Selected frames are scanned via fast header-only `image::image_dimensions` to find exact `(max_w, max_h)`, capped to even target dimensions `(W, H)` without upscaling (`Original`, `4K`, `1440p`, `1080p`, `720p`), and filtered through:
     `scale='min(W,iw)':'min(H,ih)':force_original_aspect_ratio=decrease:flags=lanczos,pad=W:H:(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuv420p`
     so odd dimensions or mid-session window resizes center cleanly without aspect distortion or `yuv420p` encoder failure.

2. **Curated Software Codecs & Validated Container Pairings**:
   - M2 ships deterministic software encoders (`libx264`, `libx265` with `-tag:v hvc1` in MP4/MOV, `libvpx-vp9` with `-b:v 0 -cpu-used`, and `libsvtav1` with numeric presets) across valid containers (`.mp4`, `.mov`, `.mkv`, `.webm`), using `-movflags +faststart` on MP4/MOV for instant web/player seeking.

3. **Dedicated Exports Folder, Atomic Finalization & Race-Free Cancellation**:
   - Finished videos default to OS-standard `<app_data_dir>/exports` (`AppPaths.exports_dir`, overridable in UI and persisted under `CaptureSettings.export` in `settings.json`) with collision-safe auto-numbering (`name_2.ext`).
   - FFmpeg writes to `<stem>.tmp.<ext>` (preserving extension for muxer detection) and atomically renames to `<stem>.<ext>` only after exit status `0`.
   - `ExportManager` streams `-progress pipe:1` over `export:progress` and stderr lines over `export:log`, suppresses Windows console flashes (`CREATE_NO_WINDOW`), guards against exporting an actively capturing session directory, kills the child process under lock on cancel or app quit (`RunEvent::Exit` and tray quit), and cleans up temp manifests and `.tmp.<ext>` partial files.

4. **Cached Binary IPC Frame Scrubbing**:
   - `inspect_export_source` caches sorted track frame lists in `ExportManager` and `read_export_frame` streams JPEG bytes via `tauri::ipc::Response` (`ArrayBuffer`) — bypassing re-encode completely when source JPEGs already fit within preview bounds.

## Consequences

- Zero orphan `ffmpeg` processes or half-written `.mp4` files on cancel/quit.
- Separate-mode multi-monitor/multi-app captures can be scrubbed per track and exported either individually or sequentially in a single batch run.
- Hardware encoders (NVENC/QSV/AMF/VideoToolbox/VAAPI) remain a clean additive extension in future releases without altering the manifest or IPC schema.
