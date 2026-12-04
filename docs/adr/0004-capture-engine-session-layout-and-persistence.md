# ADR-0004: Capture Engine, Session Layout, and Settings Persistence

- **Status**: Accepted
- **Date**: 2026-11-20

## Context

DeskLapse's core Capture feature (M1) must run silently in the background across Windows, macOS, and Linux (X11 and Wayland) without blocking the UI or main thread, support single and multi-monitor workflows (stitched composite or separate per-monitor output), survive unexpected exits without corrupting frame numbering, and persist user preferences reliably.

## Decision

1. **Cross-platform screen capture (`xcap` 0.9 + `image` 0.25)**:
   - Use `xcap` (`0.9.x`) for cross-platform monitor enumeration and frame capture, paired with `image` (`0.25.x`, `jpeg` + `png` features matching `xcap`'s internal `image` version so `RgbaImage` is type-identical).
   - Identify monitors persistently by `device_name` (`monitor.name()`) with runtime `id` fallback, because Windows `HMONITOR` handles are ephemeral across reboots and display reconnects.

2. **Decoupled two-thread bounded capture pipeline**:
   - **Capture ticker thread**: Uses monotonic `std::time::Instant` cadence and `Mutex`/`Condvar` waiting (zero idle CPU, instant Pause/Resume/Stop wakeup). Sends raw `RgbaImage` payloads across a bounded `std::sync::mpsc::sync_channel(2)` via `try_send`. If the encoder falls behind, frames are dropped and counted (`frames_dropped`) instead of buffering unbounded RAM.
   - **Encoder/writer thread**: Stitches multi-monitor frames (`Stitched`) or iterates per monitor (`Separate`), encodes JPEG (default, configurable quality `50..=100`, converting RGBA -> RGB first) or PNG (`CompressionType::Fast`), writes files atomically/sequentially to disk, updates `session.json`, and emits `capture:status` / `capture:log` Tauri events.

3. **Session folder layout and crash-safe resume**:
   - Single monitor / Region / Multi-monitor `Stitched`: `<session_dir>/session.json` + `<session_dir>/frame_000001.<ext>`.
   - Multi-monitor `Separate`: `<session_dir>/session.json` + `<session_dir>/monitor_<idx>_<sanitized_name>/frame_000001.<ext>`.
   - On resume, scan `frame_NNNNNN.*` files on disk to compute `next_frame_index = max_found + 1` rather than trusting `session.json` alone.

4. **Persistent settings (`settings.json`)**:
   - Store user preferences in OS-standard `app_config_dir/settings.json` with `#[serde(default)]` forward compatibility, field clamping/sanitization, and atomic write-temp-then-rename.

5. **Iterative M1 slice cadence**:
   - **M1.1**: Core capture engine, session/settings persistence, and Dark Studio UI shell.
   - **M1.2**: Timing suite (customizable presets 0.5s–minutes, delayed start countdown, auto-stop limits, explicit Arm/Disarm repeating schedule) and smart resource-saving toggles (skip unchanged frames, lock/sleep auto-pause & reconnect recovery, optional resolution cap).
   - **M1.3**: Per-monitor native-DPI live desktop region overlay (+ Wayland preview crop fallback), system tray Close/Minimize-to-tray, and configurable global hotkeys.

## Consequences

- **Positive**: Constant bounded memory footprint during all-day captures, zero UI blocking, cross-platform monitor persistence, and crash-safe session continuation.
- **Trade-off**: `Separate` mode writes nested monitor subfolders that downstream export (M2) must discover via `session.json`; dropping frames under extreme disk/CPU saturation sacrifices individual ticks to protect system responsiveness.
