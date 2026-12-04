# ADR 0006: Real-Time Preview Binary IPC & OBS-Style Studio Layout

- **Status:** Accepted
- **Date:** 2026-11-21
- **Context:** Initial M1 capture UI displayed only a one-time static monitor thumbnail inside a scrolling settings form with a wide left sidebar. Users expect an OBS Studio-like workstation with a live real-time preview stage and docked configuration/control panels visible in one viewport.

## Decisions

### 1. Pull-Based Binary `tauri::ipc::Response` Preview Pipeline
- **Mechanism:** The React `LivePreviewStage` pulls frames at a configurable rate (`1–20 FPS`, default `10 FPS`) via `capture_preview_frame`, which executes on `tauri::async_runtime::spawn_blocking` and returns raw JPEG bytes (`tauri::ipc::Response::new(bytes)`) decoded directly as an `ArrayBuffer` and painted to `<canvas>` via `createImageBitmap` (with `URL.createObjectURL` fallback).
- **Alternatives rejected:**
  - *`xcap::VideoRecorder`*: On Windows, `xcap`'s `dxgi_video_recorder` spawns a thread whose loop does not observe `stop()`, preventing clean teardown when switching displays/modes or pausing preview.
  - *Base64 Tauri events (`app.emit`)*: Adds ~33% payload inflation, JSON serialization overhead on every frame, and queue buildup if the WebView lags.
- **Fast Downsampling & Zero-Waste Guards:**
  - `preview::downscale_rgba_to_rgb` computes a single-pass 2×2 box-averaged RGB buffer directly from raw RGBA pixels (avoiding full `imageops::resize` cost on 4K/multi-monitor composites) before encoding JPEG (`max 1280×720`, quality `70`).
  - `PreviewManager` enforces RAII single-flight capture (`in_flight` `AtomicBool`) and pauses polling (`Ok(Vec::new())`) whenever the main window is hidden/minimized to the system tray or when `document.hidden` is true.
  - Linux Wayland sessions report `realTimeSupported: false` (`defaultFps: 1`) from `get_preview_capabilities` so portal screenshot prompts are never spammed automatically.

### 2. OBS Studio-Style Single-Viewport Studio Layout
- Replaced the left `Sidebar` with a compact `TopBar` (`h-10`) preserving all navigation tabs and live status badge.
- Arranged `CaptureView` around a dominant `LivePreviewStage` (with OBS zoom `-`/`+`/`Scale to Window` controls, FPS selector, snapshot, and preview toggle), a contextual source toolbar, a pointer-draggable horizontal splitter (`220–480px`), 5 framed OBS docks (`Sessions`, `Sources`, `Timing`, `Output & Guards`, `Controls`), a collapsible `Activity Log` console drawer, and a bottom telemetry status bar (`Frames`, `REC`, `Size`, `Tick`, `Preview FPS`).

## Consequences
- No new Cargo or npm dependencies required.
- All existing M1.1–M1.3 settings, capture state machine, tray lifecycle, global hotkeys, and region workflows remain untouched.
- Real-time preview naturally self-throttles to the WebView's actual decode pace and consumes zero CPU when minimized to tray or switched to another tab.
