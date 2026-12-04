# ADR 0010: Dynamic Session Resume, Saved Area Preservation & Frame Size Guard

- **Status**: Accepted
- **Date**: 2026-11-22

## Context

Previously, resuming an existing DeskLapse session (`Resume Existing`) locked the **Sources** selector in the UI and ignored newly selected application windows in `CaptureManager::start` (`src-tauri/src/capture.rs`), reading only the frozen `session.json` targets recorded when the session was first created. Users who started with one app (e.g., `Blockbench`) and later wanted to add another app (e.g., `Aseprite`) or switch between `Displays`, `Apps`, and `Specific Area` in the same timelapse session could not do so without starting a brand-new session.

At the same time, switching sources or changing `ResolutionCap` inside a `Single Timeline` session can introduce frames with different pixel dimensions. While DeskLapse's FFmpeg export pipeline (`src-tauri/src/export.rs`) already handles mixed frame sizes by computing `max_w × max_h` and centering smaller frames with black padding (`pad=W:H:(ow-iw)/2:(oh-ih)/2:black`), doing so unexpectedly surprises users with blank/black borders around frames—especially when resuming a `Specific Area` crop session with a full display or different app window.

## Decision

1. **Dynamic Target Switching on Resume (`apply_resume_target_to_session`)**:
   - `CaptureManager::start` now resolves `request.target_mode`, `request.selected_windows`, `request.selected_monitors`, `request.region`, `request.interval_ms`, `request.jpeg_quality`, and `request.resolution_cap` uniformly from the live request on both **New** and **Resume** sessions (falling back to `session.json` targets only if the request omitted them), including full `excluded_peer_ids` privacy protection when resuming `Apps` mode.
   - `apply_resume_target_to_session` updates `session.json` immediately on resume:
     - In **Single Timeline** (`!use_separate_subfolders`), `session.metadata.windows` / `monitors` reflect the newly chosen active target(s) and continue writing `frame_NNNNNN.<ext>` sequentially in `<session_dir>`.
     - In **Separate Subfolders** (`use_separate_subfolders`), existing historical track entries (`monitor_*`, `app_*`, `region_*`) are preserved in `session.json` for Export discovery while matching tracks are reused and new targets allocate collision-safe subfolders (`app_N_*`, `monitor_N_*`, `region_N_*`). `export.rs` discovers `region_*` tracks identically via `is_session_subfolder_name`.
   - `create_session` normalizes single-source sessions (`1` window, `1` monitor, or `Specific Area`) to `MultiMonitorMode::Stitched` so they never falsely record `Separate` without subfolders, and `session_uses_separate_subfolders` safely classifies legacy single-source sessions.

2. **Locked Disk Layout & Image Format Invariants**:
   - **Folder layout** (`Single Timeline` vs `Separate Subfolders`) and **Image Format** (`JPEG` vs `PNG`) remain locked on resume so a single session never mixes root-timeline vs subfolder layouts or incompatible MJPEG/PNG image codecs inside FFmpeg `ffconcat` manifests.

3. **Preserved Saved Area & Blank-Area Mismatch Guard**:
   - Any saved `capture_region` in `session.json` is preserved intact even when resuming in `Displays` or `Apps` mode, and `MonitorSelector` / `CaptureView` offer a one-click **`Restore Saved Area (W×H)`** action whenever the active source differs from the saved crop.
   - `list_recent_sessions` probes the first readable root frame (`probe_session_reference_dimensions`) or saved crop/monitor metadata to expose `referenceWidth`, `referenceHeight`, `resolutionCap`, and `hasSeparateSubfolders` in `SessionSummary`.
   - `detectResumeSizeMismatch` (`src/lib/sessionSize.ts`) compares expected capped output dimensions against the session's reference dimensions (with exact `0px` tolerance for `Displays`/`Specific Area` and `WINDOW_BORDER_TOLERANCE_PX = 28` for `Apps` DWM border variance). When mismatched, `CaptureView` shows an inline warning and pops a **`Frame Size Mismatch Warning`** confirmation modal explaining that exporting the timelapse will produce blank areas, offering `Cancel`, `Restore Saved Area`, or `Resume Anyway`.

## Consequences

- Users can freely add/remove apps, switch between `Displays`, `Apps`, and `Specific Area`, and adjust `JPEG Quality` or `Resolution Cap` mid-session without losing frame continuity.
- Saved `Specific Area` crops are never overwritten unless a new `Specific Area` capture is resumed, making it effortless to return to an exact pixel crop after temporary source switches.
- Resumed sessions remain 100% export-compatible (`JPEG`/`PNG` consistency and folder layout invariants preserved) while proactively preventing accidental blank-bordered timelapses.
