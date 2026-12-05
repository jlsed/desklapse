<p align="center">
  <img src="public/desklapse_logo.png" alt="DeskLapse logo" width="84" />
</p>

<h1 align="center">DeskLapse</h1>

<p align="center">
  A lightweight, cross-platform desktop timelapse recorder and exporter for Windows, macOS, and Linux, built with Tauri v2, Rust, React 19, and FFmpeg.
</p>

---

## Overview

DeskLapse captures automated screenshots in the background at configurable intervals and compiles them into compressed timelapse videos via FFmpeg. Heavy work—capture ticks, image encoding, disk I/O, and video compilation—runs asynchronously on background Rust threads and spawned FFmpeg sidecar processes so the UI stays responsive and idle overhead stays low.

## Features

### Capture Sources
- **Displays**: Capture a single monitor or multiple monitors as a **Stitched Composite** or **Separate** per-monitor subfolders.
- **Apps**: Capture specific open application windows. Selecting 2+ apps records only the active/focused/interacted app into a **Single Timeline** or **Separate** per-app subfolders, automatically pausing when focus leaves all selected apps.
- **Specific Area**: Select a region on a monitor using a native-DPI transparent snipping overlay (with an in-app preview crop fallback on Linux Wayland).
- **Persistent Session Sources**: Pin displays or apps to a session (`session.json`) so resuming restores them automatically. Sessions can start and wait for unopened pinned apps or disconnected pinned displays, and pinned apps re-bind across windows as they open or close.
- **Crash-Safe Resume**: Resuming an existing session scans frames on disk to continue numbering without overwriting and supports dynamic target/quality adjustments.

### Studio Workspace & Live Preview
- **Real-Time Preview**: Pull-based binary IPC canvas preview (`1–20 FPS`) with zoom controls (`Scale to Window`, `25%–200%`), manual snapshot, and pause/enable toggle.
- **OBS-Inspired Layout**: Single-viewport studio interface with resizable dock panels (`Sessions`, `Sources`, `Timing`, `Output & Guards`, `Controls`), a collapsible Activity Log console, and a live telemetry bar.

### Timing & Resource Guards
- **Timing Suite**: Configurable intervals (`0.5s` and up) with editable presets, delayed start countdown, auto-stop limits (target duration or max frames), and an armed daily schedule window.
- **Smart Optimizations**: Opt-in unchanged-frame skipping (64-bit pixel fingerprint diff), user-input inactivity hibernation, automatic pause/resume on screen lock/sleep or display disconnect, and optional capture resolution caps (`Native`, `1440p`, `1080p`, `720p`).
- **System Tray & Global Hotkeys**: Tray controls (`Show`, `Pause`/`Resume`, `Stop`/`Disarm`, `Quit` with clean frame flush), minimize/close-to-tray behavior, and configurable global shortcuts (`CmdOrControl+Alt+P` and `CmdOrControl+Alt+S` by default).

### Timelapse Export
- **Interactive Scrubber & Trim**: Frame-by-frame scrubbing, flipbook playback, and In/Out trim handles for DeskLapse sessions (single, stitched, or `Separate` per-track/batch) as well as external image folders.
- **Timing & Normalization**: `Fixed FPS` or `Fit to Duration` (uniform subsampling or stretch) with resolution presets (`Original`, `4K`, `1440p`, `1080p`, `720p`) and even-dimension centered letterbox normalization.
- **Timestamp Overlay**: Optional bottom-right per-frame timestamp burn-in (`24h` / `12h` date & time formats) backed by the session's `timestamps.tsv` sidecar (with file `mtime` fallback) and live scrubber preview.
- **Codecs & Containers**: Software encoding with `libx264`, `libx265`, `libvpx-vp9`, and `libsvtav1` across `.mp4`, `.mov`, `.mkv`, and `.webm`, with live FFmpeg progress/ETA, console logs, race-free cancellation, and atomic file output.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Desktop Runtime | Tauri v2 (`tray-icon`, `macos-private-api`, `tauri-plugin-global-shortcut`, `tauri-plugin-dialog`) |
| Backend | Rust (`xcap`, `image`, `chrono`, `windows-sys`) |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, `lucide-react` |
| Video Compilation | FFmpeg (`externalBin` sidecar or custom executable override) |
| Testing & Lint | Vitest + Testing Library, `cargo test`, `cargo clippy` |

## Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (with `npm`)
- [Rust](https://www.rust-lang.org/tools/install) (stable toolchain)
- [Tauri v2 system prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS
- **FFmpeg binary**: Place a target-triple-suffixed `ffmpeg` binary in `src-tauri/binaries/` (see [`src-tauri/binaries/README.md`](src-tauri/binaries/README.md)), or configure a custom FFmpeg path in the app's Diagnostics view.

### Install & Run

```bash
npm install
npm run tauri dev
```

### Build & Verification

```bash
# Frontend type-check and production bundle
npm run build

# Frontend unit tests (Vitest)
npm run test

# Rust linter and unit/integration tests
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml

# Full desktop release bundle (executable + OS installers)
npm run tauri build
```

## Project Structure

```text
├── src/                  # React 19 + TypeScript + Tailwind CSS 4 frontend
│   ├── components/       # CaptureView, ExportView, LivePreviewStage, ExportPreviewStage, docks, modals
│   ├── lib/              # Typed Tauri IPC wrappers, formatting, session size & pin helpers
│   └── styles/           # Dark Studio Tailwind CSS 4 @theme tokens
├── src-tauri/            # Rust Tauri v2 backend
│   ├── src/              # capture, export, preview, session, monitors, windows, timing, tray, hotkeys, ffmpeg
│   ├── binaries/         # Target-triple FFmpeg sidecar binaries (gitignored)
│   └── capabilities/     # Tauri window capabilities (main + region-overlay)
├── docs/adr/             # Architecture Decision Records
└── memory-bank/          # Project context, system patterns, and milestone progress
```

## Platform Notes

- **Windows**: Uses WebView2 (built into Windows 10/11).
- **macOS**: Requires Screen Recording permission for monitor and window capture.
- **Linux**: Supports X11 and Wayland; on Wayland, region selection falls back to an in-app preview crop modal, live preview defaults to manual / 1 FPS, and window-specific capture or global shortcuts may be restricted by the compositor.
