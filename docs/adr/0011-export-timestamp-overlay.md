# ADR 0011: Export Bottom-Right Timestamp Overlay & Capture Timestamp Sidecar

- **Status**: Accepted
- **Date**: 2026-11-23

## Context

DeskLapse records captured frames sequentially as `frame_000001.<ext>` inside timestamped session folders (`src-tauri/src/session.rs`), while `session.json` stores only session-level `createdAt` / `updatedAt` timestamps. Because captures support pause/resume, unchanged-frame skipping, user-input inactivity hibernation, lock/sleep auto-pause, and multi-day session resumption, frame wall-clock timestamps cannot be derived accurately from `createdAt + index * intervalMs`.

Users asked for an opt-in toggle when exporting a session to burn each frame's capture timestamp onto the bottom-right corner of the exported video, plus a matching preview in the Export stage.

## Decision

1. **Per-Frame Capture Timestamp Sidecar (`timestamps.tsv`) + OS `mtime` Fallback**:
   - New captures append `<frame_index>\t<rfc3339_iso>\n` to `<session_dir>/timestamps.tsv` (`append_frame_timestamp` in `src-tauri/src/session.rs`) on the background encoder thread immediately after writing each tick's frame(s) (`process_frame_job` in `src-tauri/src/capture.rs`). A sidecar append failure logs a warning without interrupting capture.
   - `load_timestamps_for_source` (`src-tauri/src/export.rs`) reads `timestamps.tsv` (also checking `source_dir.parent()` when inspecting a `Separate`-mode `monitor_*`/`app_*`/`region_*` subfolder). When a frame lacks a sidecar row (pre-`0.4.0` sessions, external image folders, or manually moved files), `resolve_frame_datetime` falls back cleanly to the file's OS modified timestamp (`fs::metadata(path)?.modified()`).

2. **FFmpeg Burn-In via `libass` (`ass` Filter) over Virtual `0.04s` `ffconcat` Timeline**:
   - Why not `file_packet_meta` + `drawtext` `%{metadata:...}`? Empirical verification against DeskLapse's bundled FFmpeg 8.1 binary showed `image2`/PNG decoders do not propagate `concat` packet metadata onto `AVFrame.metadata`.
   - Why not `sendcmd` + `drawtext` `reinit`? `sendcmd` string escaping across timestamps with spaces and colons requires fragile multi-layer filter escaping and still requires an external font path across OSes.
   - Instead, when `ExportSettings.timestampOverlayEnabled` is `true`, `run_export_worker` generates a temporary `.ass` subtitle script (`write_timestamp_ass`) with bottom-right alignment (`Alignment = 3`), translucent pill box (`BorderStyle = 3`, `&H5A000000`), proportional sizing, and platform system monospace font (`Consolas` on Windows, `Menlo` on macOS, `DejaVu Sans Mono` on Linux), coalescing consecutive identical timestamp strings and extending the final frame across the trailing `ffconcat` sentinel frame.
   - Because `ffconcat` image inputs default to `1/25` (`0.04s`) ticks and `.ass` timestamps use centisecond (`0.01s`) precision, writing `TIMESTAMP_VIRTUAL_FRAME_SEC = 0.04` (`4` centiseconds per input frame) while enabled guarantees zero timestamp quantization drift at 24/30/60/120 FPS and across mixed-dimension filtergraph reconfigurations. After `scale`, `pad`, `setsar=1`, and `ass=filename='...'`, `settb=1/1000000,setpts=expr='round(PTS*{25.0 * frame_duration_sec})':strip_fps=1` combined with `-r {fps}` and `-frames:v {expected_output_frames}` maps cleanly to exact Fixed FPS or Fit-to-Duration (subsampled or stretched) output timing.
   - When `timestampOverlayEnabled` is `false` (default), the original `ffconcat` timing and `-vf` filtergraph remain completely untouched.

3. **Persisted Toggle, Format Presets & WYSIWYG Scrubber Preview**:
   - Added `timestampOverlayEnabled` (default `false`) and `timestampFormat` (`dateTime` 24h, `timeOnly` 24h, `dateTime12h` 12h, `time12h` 12h) to `ExportSettings` (`src-tauri/src/settings.rs`, `src/lib/tauri.ts`).
   - Added `get_export_frame_timestamp` Tauri command backed by `ExportManager::frame_cache` so `ExportPreviewStage.tsx` renders an immediate bottom-right preview pill matching the selected format as users scrub frames.

## Consequences

- **Zero overhead when off**: No extra subtitle files, filter overhead, or UI clutter when disabled.
- **Cross-platform consistency & resilience**: Uses bundled `libass` (DirectWrite on Windows, CoreText on macOS, Fontconfig on Linux), escapes Windows `C:\...` and apostrophe paths for FFmpeg's two-pass filter parser (`escape_ffmpeg_filter_path`), cleans up temporary `.ass`/`.txt` files via RAII (`TempFileGuard`), and surfaces a clear error hint if a user-configured custom FFmpeg binary omits `libass`.
- **Works across all sources**: New captures record exact capture instants unaffected by pauses/hibernation, while legacy sessions and arbitrary external folders still work via file `mtime`.
