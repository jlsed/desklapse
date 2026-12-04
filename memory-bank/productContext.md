# DeskLapse - Product Context

## Why this exists

- DeskLapse provides a fast, low-overhead, open-source desktop timelapse recorder that runs silently in the background across Windows, macOS, and Linux without taxing system resources or suffering from sluggish UI rendering.

## Target user

- Creators, developers, and artists on Windows, macOS, and Linux who want to record long desktop work sessions at configurable intervals and export smooth, compressed timelapse videos.

## Product principles

- **Low idle footprint**: Background capture must consume minimal CPU and RAM so users can leave it running all day.
- **60fps responsive UI**: Never block the WebView/UI thread with capture, disk I/O, or video compilation; all heavy work runs asynchronously in Rust or spawned sidecars.
- **Cross-platform parity**: Core workflows (monitor selection, interval capture, pause/resume, FFmpeg export, persistent settings) work consistently across Windows, macOS, and Linux, respecting OS-specific permissions and standard data directories.
- **Slice cadence**: Every build slice leaves the application compilable, tested, and runnable.

## Scope boundaries

- **In scope for M0 (Initial Setup)**: Project scaffold, core agent/repo infrastructure (`AGENTS.md`, `memory-bank/`, `docs/adr/`, core `.agents/skills/`), Tauri v2 + React/TS/Vite/Tailwind CSS 4 shell, Rust ↔ React IPC health check, OS-standard config/data path wiring, and FFmpeg sidecar configuration.
- **Planned M1+ Iterative Feature Roadmap** *(design & implementation deferred until after M0; each slice will be redesigned for the Tauri v2 + Rust + React architecture)*:
  1. **Capture**: Multi-monitor detection with live thumbnail previews and region/monitor selection; interval selector with customizable presets; Start/Pause/Stop background capture into timestamped session folders (`frame_NNNNNN.png`/`.jpg`); session retention/resume (continuing frame numbering); live session stats and activity log.
  2. **Timelapse Export**: Session folder browser (auto-populated with last session); configurable framerate, CRF quality, and video codec (`libx264`, etc.); FFmpeg `concat` compilation with even-dimension padding and `+faststart`; real-time progress streaming.
  3. **GIF Converter**: Drag-and-drop / file picker with `ffprobe` metadata inspection; palette-based GIF encoding with configurable width (`scale`) and `fps`; auto-fit file size loop (iteratively scaling down `scale`/`fps` within configured bounds to hit a target MB limit); cancellation and reveal-in-folder.
  4. **Combine Videos**: Multi-file drag-and-drop queue with `ffprobe` validation; queue reordering (move up/down, remove, clear); lossless stream-copy concatenation (`-f concat -c copy`) with live logs, cancellation, and reveal-in-folder.
  5. **Settings & Persistence**: OS-standard persistent config (capture interval, framerate, selected monitors, output directory, image format, video codec/quality, window geometry, customizable interval presets, GIF auto-fit defaults), output directory picker, and reset-to-defaults.

