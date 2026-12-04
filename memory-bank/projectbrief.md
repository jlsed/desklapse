# DeskLapse - Project Brief

## Mission

> A lightweight, multi-platform desktop timelapse application (Windows, macOS, Linux) that captures automated multi-monitor screenshots in the background and compiles them into compressed timelapse videos via FFmpeg — built with a responsive, hardware-accelerated UI and minimal idle footprint.

## Core Requirements (Initial Setup — M0)

- **Multi-platform from day one**: Targets Windows, macOS, and Linux using Tauri v2 (Rust backend + React 19 / TypeScript / Vite / Tailwind CSS 4 frontend).
- **Runs out of the box**: `npm run build` (`tsc --noEmit` + `vite build`), `npm run test` (Vitest), `cargo test`, `cargo clippy`, and `npm run tauri dev` all green on a fresh clone.
- **Bundled FFmpeg sidecar**: Configured via Tauri `externalBin` per target triple, with support for a user-configured custom binary override.
- **Core AI & repo infrastructure**: `AGENTS.md` (memory-bank-only planning rule, skills & research, checklist verification, memory bank protocol), `memory-bank/`, `docs/adr/`, and core `.agents/skills/` (engineering, Tauri/frontend, and UI design skills; no parallel worktree or `playground/` scaffolding).
- **Iterative feature cadence**: M0 delivers only the runnable shell, IPC health check, FFmpeg sidecar resolution wiring, and OS-standard config/data paths. Product features (capture engine, monitor picker, session management, export pipeline, UI design tokens) are built iteratively in M1+ slices.

## Shipped Milestones (one line each; per-slice detail in `memory-bank/archive/`)

- **M0 (Initial Setup)**: Tauri v2 + React 19 + TypeScript + Tailwind CSS 4 shell, IPC health check, OS-standard paths, FFmpeg sidecar wiring, and core agent infra.
- **M1 (Capture — M1.1–M1.3)**: Background multi-monitor & single-monitor region capture, timing suite, smart resource optimizations, live desktop overlay (+ Wayland crop fallback), system tray, and global hotkeys.
- **M2 (Timelapse Export)**: OBS-matched Export workspace with frame scrubber & In/Out trim, DeskLapse sessions (`Separate`-mode single-track or sequential batch) + external folders, `Fixed FPS` & `Fit to Duration` timing, H.264/H.265/VP9/AV1 codecs across MP4/MOV/MKV/WebM, downscale presets with even-dimension letterbox normalization, live FFmpeg progress/ETA, race-free cancellation, Capture→Export handoff, and Play/Reveal actions.

## Current

- **M2 Complete**: Ready to plan and build **M3 (GIF Converter)** using `ffprobe` inspection and palette-optimized GIF encoding with target file-size fitting.

## Success Criteria (M0)

- `E:\Projects\DeskLapse` initializes cleanly with Tauri v2 + React 19 + TypeScript + Vite + Tailwind CSS 4 and core agent infra.
- Frontend type-check/build (`npm run build`), frontend unit tests (`npm run test`), Rust checks (`cargo test`, `cargo clippy`), and Tauri dev launch (`npm run tauri dev`) all pass.
- Rust ↔ React IPC health check and FFmpeg sidecar path resolution succeed on the host OS.
- A fresh AI session reaches full context from `AGENTS.md` + `memory-bank/` alone.

> Per-slice detail lives in `memory-bank/archive/`; decisions in `docs/adr/`.
