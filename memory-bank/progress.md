# DeskLapse - Progress

## Current Status

- **v0.8.0 Released (Per-Window Blocklist for Pinned Apps)**: Added Apps-mode per-window blocklisting for pinned applications (`CaptureSettings.blocked_windows` in `settings.json`, never persisted to `session.json`). Pinned-app window rows in `MonitorSelector.tsx` remain clickable while idle to toggle `Blocked` (`Eye` ↔ `EyeOff` + monochrome `Blocked` badge), while `windows.rs` / `capture.rs` / `preview.rs` reserve blocked handles out of pinned binding, feed them into `excluded_peer_ids` for Active-Focus privacy enforcement, and filter them out of live preview. Recorded `docs/adr/0015-pinned-app-window-blocklist.md`, expanded Rust (`93/93`) and Vitest (`51/51`) tests, synchronized version `0.7.0` → `0.8.0` across all 5 manifests, passed all build/lint/test gates, and built the `0.8.0` release executable & MSI/NSIS installers (`npm run tauri build`).

## Milestones

| Milestone | Status | Evidence |
| --- | --- | --- |
| M0 - Initial Setup (Scaffold + Core Infra) | complete | All 9 M0 checklist items verified on 2026-11-20 (see Validation Evidence below) |
| M1.1 - Core Capture Engine, Persistence & Dark Studio Shell | complete | All 8 M1.1 checklist items verified on 2026-11-20 (see Validation Evidence below) |
| M1.2 - Timing Suite & Smart Optimizations | complete | All 7 M1.2 checklist items verified on 2026-11-20 (see Validation Evidence below) |
| M1.3 - Live Region Overlay, System Tray & Global Hotkeys | complete | All 3 M1.3 checklist items verified on 2026-11-20 (see Validation Evidence below) |
| M2 - Timelapse Export | complete | All 7 M2 checklist items verified on 2026-11-22 (see Validation Evidence below) |
| M3+ - GIF Converter, Combine Videos, Full Settings | planned | Roadmap recorded in `productContext.md`; scheduled after M2 |

## M0 Initial Setup Checklist

- [x] Initialize Tauri v2 + React 19 + TypeScript + Vite + Tailwind CSS 4 project at `E:\Projects\DeskLapse`
- [x] Add `AGENTS.md`, `docs/adr/`, and core `.agents/skills/` (no parallel worktree or `playground/` infra)
- [x] Implement minimal Rust ↔ React IPC health check command and UI shell
- [x] Wire OS-standard `app_config_dir` / `app_data_dir` path helpers in Rust
- [x] Configure Tauri `externalBin` FFmpeg sidecar resolution (with custom path override hook)
- [x] Verify `npm run build` (`tsc --noEmit` + `vite build`) passes
- [x] Verify `npm run test` (Vitest) passes
- [x] Verify `cargo test` and `cargo clippy --all-targets` pass
- [x] Verify `npm run tauri dev` launches cleanly

## M1.1 Core Capture Engine, Persistence & Dark Studio Shell Checklist

- [x] Add `xcap`, `image`, `chrono`, `base64`, and `tauri-plugin-dialog` + `@tauri-apps/plugin-dialog` + `lucide-react`
- [x] Implement `settings.rs` (`settings.json` persistence, field sanitization/clamping, custom output directory helper) with unit tests
- [x] Implement `monitors.rs` (`xcap` multi-monitor enumeration, persistent `device_name` matching, on-demand JPEG thumbnails) with unit tests
- [x] Implement `session.rs` (timestamped/custom folders, `session.json`, `Stitched` & `Separate` layouts, crash-safe resume scan) with unit tests
- [x] Implement `capture.rs` (two-thread bounded pipeline, `stitch_frames`, JPEG/PNG encoding, live `capture:status` / `capture:log` events) with unit tests
- [x] Wire typed Tauri IPC commands (`get_settings`, `save_settings`, `list_monitors`, `list_sessions`, `start_capture`, `pause_capture`, `resume_capture`, `stop_capture`, `get_capture_status`, `open_folder_in_explorer`) and clean exit flush
- [x] Implement Dark Studio Tailwind CSS 4 `@theme` tokens (`src/styles/tokens.css`), persistent sidebar, Capture workspace, Diagnostics view, and placeholder views
- [x] Verify `npm run build`, `npm run test`, `cargo test`, `cargo clippy --all-targets -- -D warnings`, and `npm run tauri dev` pass

## M1.2 Timing Suite & Smart Optimizations Checklist

- [x] Editable/customizable interval presets (0.5s through minutes)
- [x] Delayed start countdown before first frame
- [x] Auto-stop limit (target duration or max frame count)
- [x] Explicit Arm/Disarm scheduled time window with optional Repeat daily
- [x] Opt-in skip unchanged frames (fast pixel/hash diff)
- [x] Opt-in hibernate on user-input inactivity (`IdleStateChecker` + `CaptureState::Hibernating`)
- [x] Auto-skip/pause on screen lock or monitor sleep & display reconnect recovery
- [x] Optional capture resolution cap (Native / 1440p / 1080p / 720p)

## M1.3 Live Region Overlay, System Tray & Global Hotkeys Checklist

- [x] Per-monitor native-DPI transparent snipping overlay (single-monitor region via `xcap::Monitor::capture_region`) + Wayland in-app preview crop fallback
- [x] System tray with Close/Minimize-to-tray (Show, Pause/Resume, Stop, Quit with clean flush)
- [x] Configurable global keyboard shortcuts (Pause/Resume, Stop) with graceful Wayland fallback

## M2 Timelapse Export Checklist

- [x] OS-standard `<app_data_dir>/exports` path (`AppPaths.exports_dir`), persisted `CaptureSettings.export` preferences, and FFmpeg executable path resolution (`ffmpeg.rs`)
- [x] Export source inspection (`session.json` + arbitrary natural-sorted image folder fallback + `Separate`-mode multi-track discovery) and cached binary IPC frame scrubbing (`read_export_frame`)
- [x] `Fixed FPS` & `Fit to Duration` (subsample/stretch) frame selection, In/Out trim (+ cross-track mapping), and even-dimension centered letterbox normalization (`Original` / `4K` / `1440p` / `1080p` / `720p`, never upscaling)
- [x] Curated software codecs (`libx264`, `libx265`, `libvpx-vp9`, `libsvtav1`) with valid containers (`.mp4`/`.mov`/`.mkv`/`.webm`), `+faststart`, collision-safe naming, and atomic `.tmp.<ext>` finalization
- [x] Background `ExportManager` worker with live `export:progress` / `export:log` streaming, active-capture overlap guard, race-free `cancel_export` + app-exit FFmpeg termination & partial-file cleanup
- [x] Studio `ExportView` + `ExportPreviewStage` (flipbook play/pause, scrubber, trim handles, 4 OBS docks, FFmpeg console), `TopBar` live export pill, `CaptureView` Export Session handoff, `Play Video`, and `Reveal in Folder`
- [x] Verify `npm run build`, `npm run test`, `cargo test` (including real bundled FFmpeg 8.1 compilation test), `cargo clippy --all-targets -- -D warnings`, and `npm run tauri dev -- --no-watch` pass

## v0.8.0 Per-Window Blocklist for Pinned Apps Checklist

- [x] Add `CaptureSettings.blocked_windows` (`#[serde(default)]`) and shared `sanitize_window_targets` in `src-tauri/src/settings.rs` (`settings.json`-scoped only, never written to `session.json`)
- [x] Add `resolve_blocked_window_ids`, update `plan_window_capture`, `capture_tracked_windows`, and `waiting_reason_for_counts` in `src-tauri/src/windows.rs`, and wire `blocked_windows` into `StartCaptureRequest` (`capture.rs`) and `PreviewFrameRequest` (`preview.rs`)
- [x] Add `isWindowBlocked`, `toggleBlockedWindow`, `pruneBlockedWindows`, and unpin block pruning in `src/lib/persistentSources.ts`; wire reconciliation & capture/preview payloads across `App.tsx`, `CaptureView.tsx`, and `LivePreviewStage.tsx`
- [x] Enable pinned-app window rows in `src/components/MonitorSelector.tsx` with `Eye` / `EyeOff` toggle, `Blocked` badge, `· N blocked` summary, and updated pin footnote while keeping `Clear` selections-only
- [x] Document ADR `docs/adr/0015-pinned-app-window-blocklist.md`, bump SemVer `0.7.0` → `0.8.0` across all 5 manifests (`NavRail.tsx` `v0.8`), expand Rust (`93/93`) and Vitest (`51/51`) tests, pass all verification gates, and compile the `0.8.0` release build (`npm run tauri build`)

## v0.7.0 Hybrid Step-Flow Workbench & Active Render Deck Export Checklist

- [x] Rebuild `src/components/ExportPreviewStage.tsx` with monochrome trim track scrubber, inline `In`/`Out`/scale controls, and `encodingMode` header & locked trim progress bar
- [x] Rebuild `src/components/ExportView.tsx` into dual-mode **E2 Step-Flow Workbench** (top command bar + 4 numbered Bento cards + collapsible console drawer) and **E4 Active Render Deck** (`Encoding` stage, `Active Render` KPIs, `Batch Track Queue`, `FFmpeg Console` / `Profile` tabs)
- [x] Update `src/components/NavRail.tsx` (`v0.7`) and expand `src/App.test.tsx` with E2 → E4 transition coverage (`49/49` tests passing)
- [x] Document ADR `docs/adr/0014-bento-export-pipeline-and-render-deck.md`, bump SemVer `0.6.0` → `0.7.0` across all 5 manifests, and verify all 5 gates (`npm run build`, `npm run test`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `npm run tauri dev -- --no-watch`)

## v0.6.0 Monochrome Atelier & Canvas-First Capture Redesign Checklist

- [x] Update `src/styles/tokens.css` to Monochrome Atelier tokens (`--color-accent: #fafafa`, `--color-accent-ink: #09090b`, `#09090b` canvas, `#111113` surface, `#ff3b30` rec, `#22c55e` ok) and fix contrast in `ExportView.tsx` and `RegionCropModal.tsx`
- [x] Replace `TopBar.tsx` with the `56px` left icon rail `src/components/NavRail.tsx` and wire flex-row shell layout in `src/App.tsx`
- [x] Rebuild `src/components/LivePreviewStage.tsx` with radial studio backdrop, floating top-left/top-right HUD pills, vermilion recording border, and `floatingDock` overlay slot
- [x] Rebuild `src/components/CaptureView.tsx` (floating bottom command pill, idle Activity Log popover, adaptive `Setup | Timing | Output & Guards` -> `Live Telemetry` right sheet) and add `embedded` drawer styling to `MonitorSelector.tsx`, `TimingPanel.tsx`, and `OptimizationsPanel.tsx`
- [x] Update/expand `src/App.test.tsx` (48/48 Vitest tests passing), record `docs/adr/0013-monochrome-atelier-capture-ui.md`, bump SemVer `0.5.0` → `0.6.0` across all 5 manifests, and verify all 5 gates (`npm run build`, `npm run test`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `npm run tauri dev -- --no-watch`)

## v0.5.0 Persistent Session Sources Checklist

- [x] Add `PersistentAppSource`, `PersistentMonitorSource`, and `PersistentSources` (`sanitized`, `has_app`, `has_monitor`, `is_empty`) in `src-tauri/src/settings.rs` and persist `persistent_sources` in `SessionMetadata` / `SessionSummary` (`src-tauri/src/session.rs`)
- [x] Implement `resolve_persistent_app_binding`, `plan_window_capture`, per-tick persistent slot re-binding, and pinned-app wait messages in `src-tauri/src/windows.rs`, plus `plan_monitor_capture` disconnected placeholders in `src-tauri/src/monitors.rs`
- [x] Wire `StartCaptureRequest.persistent_sources`, start-and-wait display handling, and live pinned app/display Activity Log events in `src-tauri/src/capture.rs` (and `preview.rs`)
- [x] Implement frontend `persistentSources.ts` helpers, session-scoped draft pins in `App.tsx`, automatic resume pin restoration & summaries in `CaptureView.tsx`, and per-row pin buttons + `Not running` / `Disconnected` / `Pinned` UI in `MonitorSelector.tsx`
- [x] Document ADR `docs/adr/0012-persistent-session-sources.md`, bump SemVer `0.4.0` → `0.5.0` across all 5 manifests, and verify all 5 gates (`npm run build`, `npm run test`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `npm run tauri dev -- --no-watch`)

## Validation Evidence (v0.8.0 Per-Window Blocklist for Pinned Apps — 2026-12-17)

- **Version sync (`0.8.0`)**: Verified synchronized across `package.json`, `package-lock.json` (root + `packages[""]`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (`desklapse 0.8.0`), and `src-tauri/tauri.conf.json`.
- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2150 modules transformed`, `dist/` built in `2.54s`).
- `npm run test` (`vitest run`): exited 0 (`4 passed (4)` test files, `51 passed (51)` tests across `src/lib/sessionSize.test.ts` (6), `src/lib/format.test.ts` (4), `src/lib/persistentSources.test.ts` (7), and `src/App.test.tsx` (34)).
- `cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets -- -D warnings`: exited 0 (`Finished dev profile`, `0` warnings/errors).
- `cargo test --manifest-path src-tauri\Cargo.toml`: exited 0 (`93 passed; 0 failed` in `desklapse_lib` unit tests, including 6 new tests in `settings::tests` and `windows::tests`).
- `npm run tauri build`: exited 0 (`2.87s` frontend build, `5m 13s` release Rust compile), producing `src-tauri/target/release/desklapse.exe` (`8,140,800` bytes), `src-tauri/target/release/bundle/msi/DeskLapse_0.8.0_x64_en-US.msi` (`88,850,432` bytes / `84.73 MiB`), and `src-tauri/target/release/bundle/nsis/DeskLapse_0.8.0_x64-setup.exe` (`60,525,943` bytes / `57.72 MiB`).

## Validation Evidence (v0.7.0 Hybrid E2/E4 Export Redesign — 2026-12-13)

- **Version sync (`0.7.0`)**: Verified synchronized across `package.json`, `package-lock.json` (root + `packages[""]`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (`desklapse 0.7.0`), and `src-tauri/tauri.conf.json`.
- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2150 modules transformed`, `dist/` built in `1.15s`).
- `npm run test` (`vitest run`): exited 0 (`4 passed (4)` test files, `49 passed (49)` tests across `src/lib/format.test.ts` (4), `src/lib/sessionSize.test.ts` (6), `src/lib/persistentSources.test.ts` (6), and `src/App.test.tsx` (33)).
- `cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets -- -D warnings`: exited 0 (`Finished dev profile`, `0` warnings/errors).
- `cargo test --manifest-path src-tauri\Cargo.toml`: exited 0 (`87 passed; 0 failed` in `desklapse_lib` unit tests).
- `npm run tauri dev -- --no-watch` (with isolated temporary `WEBVIEW2_USER_DATA_FOLDER`): Vite ready (`VITE v8.3.8 ready in 697 ms`), Rust compiled `desklapse v0.7.0` in `5.53s`, `SMOKE_OK: E:\Projects\DeskLapse\src-tauri\target\debug\desklapse.exe running (PID 25576)`.
- `npm run tauri build`: exited 0 (`2.65s` frontend build, `7m 26s` release Rust compile), producing `src-tauri/target/release/desklapse.exe` (`8,131,072` bytes), `src-tauri/target/release/bundle/msi/DeskLapse_0.7.0_x64_en-US.msi` (`88,846,336` bytes / `84.73 MiB`), and `src-tauri/target/release/bundle/nsis/DeskLapse_0.7.0_x64-setup.exe` (`60,509,172` bytes / `57.71 MiB`).

## Validation Evidence (v0.6.0 Monochrome Atelier Capture Redesign — 2026-12-13)

- **Version sync (`0.6.0`)**: Verified synchronized across `package.json`, `package-lock.json` (root + `packages[""]`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (`desklapse 0.6.0`), and `src-tauri/tauri.conf.json`.
- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2150 modules transformed`, `dist/` built in `999ms`).
- `npm run test` (`vitest run`): exited 0 (`4 passed (4)` test files, `48 passed (48)` tests across `src/lib/format.test.ts` (4), `src/lib/sessionSize.test.ts` (6), `src/lib/persistentSources.test.ts` (6), and `src/App.test.tsx` (32)).
- `cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets -- -D warnings`: exited 0 (`Finished dev profile`, 0 warnings/errors).
- `cargo test --manifest-path src-tauri\Cargo.toml`: exited 0 (`87 passed; 0 failed` in `desklapse_lib` unit tests).
- `npm run tauri dev -- --no-watch` (with isolated temporary `WEBVIEW2_USER_DATA_FOLDER`): Vite ready (`VITE v8.3.8 ready in 2308 ms`), Rust compiled `desklapse v0.6.0` in `8.36s`, `SMOKE_OK: E:\Projects\DeskLapse\src-tauri\target\debug\desklapse.exe running (PID 21888)`.

## Validation Evidence (v0.5.0 Persistent Session Sources — 2026-12-04)

- **Version sync (`0.5.0`)**: Verified synchronized across `package.json`, `package-lock.json` (root + `packages[""]`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (`desklapse 0.5.0`), and `src-tauri/tauri.conf.json`.
- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2150 modules transformed`, `dist/` built in `1.18s`).
- `npm run test` (`vitest run`): exited 0 (`4 passed (4)` test files, `47 passed (47)` tests across `src/lib/format.test.ts` (4), `src/lib/sessionSize.test.ts` (6), `src/lib/persistentSources.test.ts` (6), and `src/App.test.tsx` (31)).
- `cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets -- -D warnings`: exited 0 (`Finished dev profile`, 0 warnings/errors).
- `cargo test --manifest-path src-tauri\Cargo.toml`: exited 0 (`87 passed; 0 failed` in `desklapse_lib` unit tests, including 10 new tests across `settings`, `session`, `windows`, and `monitors`).
- `npm run tauri dev -- --no-watch` (with isolated temporary `WEBVIEW2_USER_DATA_FOLDER`): Vite ready in `941 ms`, Rust compiled in `8.56s`, `SMOKE_OK: E:\Projects\DeskLapse\src-tauri\target\debug\desklapse.exe running (PID 23108)`.
- `npm run tauri build`: exited 0 (`1.43s` frontend build, `5m 25s` release Rust compile), producing `src-tauri/target/release/desklapse.exe` (`8,126,464` bytes), `src-tauri/target/release/bundle/msi/DeskLapse_0.5.0_x64_en-US.msi` (`88,838,144` bytes / `84.72 MiB`), and `src-tauri/target/release/bundle/nsis/DeskLapse_0.5.0_x64-setup.exe` (`60,504,886` bytes / `57.70 MiB`).

## Validation Evidence (v0.4.0 Export Bottom-Right Timestamp Overlay Toggle — 2026-11-23)

- **Version sync (`0.4.0`)**: Verified synchronized across `package.json`, `package-lock.json` (root + `packages[""]`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (`desklapse 0.4.0`), and `src-tauri/tauri.conf.json`.
- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2149 modules transformed`, `dist/` built in 933ms).
- `npm run test` (`vitest run`): exited 0 (`3 passed (3)` test files, `38 passed (38)` tests across `src/lib/sessionSize.test.ts` (6), `src/lib/format.test.ts` (4), and `src/App.test.tsx` (28), including the new Export Timestamp Overlay toggle/preview/IPC test).
- `cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets -- -D warnings`: exited 0 (`Finished dev profile`, 0 warnings/errors).
- `cargo test --manifest-path src-tauri\Cargo.toml`: exited 0 (`77 passed; 0 failed` in `desklapse_lib` unit tests, including `session::tests::frame_timestamps_sidecar_appends_loads_and_ignores_malformed_lines`, `export::tests::resolves_frame_timestamps_with_sidecar_parent_and_mtime_fallback`, `export::tests::writes_coalesced_bottom_right_ass_script_and_escapes_filter_paths`, and `export::tests::real_ffmpeg_burns_distinct_bottom_right_timestamps_across_mixed_dims`).
- `npm run tauri dev -- --no-watch` (with isolated temporary `WEBVIEW2_USER_DATA_FOLDER`): Vite ready in `4310 ms`, Rust compiled in `6.82s`, `SMOKE_OK: E:\Projects\DeskLapse\src-tauri\target\debug\desklapse.exe running (PID 7500)`.
- `npm run tauri build`: exited 0 (`3.33s` frontend build, `4m 43s` release Rust compile), producing `src-tauri/target/release/desklapse.exe` (`8,075,264` bytes), `src-tauri/target/release/bundle/msi/DeskLapse_0.4.0_x64_en-US.msi` (`88,817,664` bytes / `84.70 MiB`), and `src-tauri/target/release/bundle/nsis/DeskLapse_0.4.0_x64-setup.exe` (`60,477,137` bytes / `57.68 MiB`).

## Validation Evidence (v0.3.0 Dynamic Session Resume & Frame Size Guard — 2026-11-22)

- **Version sync (`0.3.0`)**: Verified synchronized across `package.json`, `package-lock.json` (root + `packages[""]`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (`desklapse 0.3.0`), and `src-tauri/tauri.conf.json`.
- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2149 modules transformed`, `dist/` built in 4.82s).
- `npm run test` (`vitest run`): exited 0 (`3 passed (3)` test files, `37 passed (37)` tests across `src/lib/format.test.ts` (4), `src/lib/sessionSize.test.ts` (6), and `src/App.test.tsx` (27)).
- `cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets -- -D warnings`: exited 0 (`Finished dev profile`, 0 warnings/errors).
- `cargo test --manifest-path src-tauri\Cargo.toml`: exited 0 (`73 passed; 0 failed` in `desklapse_lib` unit tests, including 3 new `session::tests` dynamic resume cases).
- `npm run tauri dev -- --no-watch` (with isolated temporary `WEBVIEW2_USER_DATA_FOLDER` so the separately running installed v0.2.0 `C:\Program Files\DeskLapse\desklapse.exe` PID `25100` stayed untouched): Vite ready in `875 ms`, Rust finished in `0.83s`, `SMOKE_OK: E:\Projects\DeskLapse\src-tauri\target\debug\desklapse.exe running (PID 26092)`.
- `npm run tauri build`: exited 0 (`3.59s` frontend build, `4m 59s` release Rust compile), producing `src-tauri/target/release/desklapse.exe` (`8,020,992` bytes), `src-tauri/target/release/bundle/msi/DeskLapse_0.3.0_x64_en-US.msi` (`88,793,088` bytes / `84.68 MiB`), and `src-tauri/target/release/bundle/nsis/DeskLapse_0.3.0_x64-setup.exe` (`60,454,433` bytes / `57.65 MiB`).

## Validation Evidence (v0.2.0 Multi-App Active-Focus Capture & SemVer Release — 2026-11-22)

- **Version sync (`0.2.0`)**: Verified synchronized across `package.json`, `package-lock.json` (root + `packages[""]`), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`.
- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2148 modules transformed`, `dist/` built in 4.86s).
- `npm run test` (`vitest run`): exited 0 (`2 passed (2)` test files, `29 passed (29)` tests across `src/lib/format.test.ts` (4) and `src/App.test.tsx` (25)).
- `cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets -- -D warnings`: exited 0 (`Finished dev profile`, 0 warnings/errors).
- `cargo test --manifest-path src-tauri\Cargo.toml`: exited 0 (`70 passed; 0 failed` in `desklapse_lib` unit tests, including 9 new `windows::tests` active-focus & pointer-action cases).
- `npm run tauri dev -- --no-watch`: exited 0 (`VITE v8.3.8 ready in 1168 ms`, Rust compiled in `1.14s`, `SMOKE_OK: desklapse.exe running (PID 28160)`).
- `npm run tauri build`: exited 0 (`5m 59s` release Rust compile), producing `src-tauri/target/release/desklapse.exe` (`7,993,344` bytes), `src-tauri/target/release/bundle/msi/DeskLapse_0.2.0_x64_en-US.msi` (`88,776,704` bytes / `84.66 MiB`), and `src-tauri/target/release/bundle/nsis/DeskLapse_0.2.0_x64-setup.exe` (`60,456,241` bytes / `57.66 MiB`).

## Validation Evidence (Minimize-to-Tray Active-Capture Guard — 2026-11-22)

- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2148 modules transformed`, `dist/` built in 1.09s).
- `npm run test` (`vitest run`): exited 0 (`2 passed (2)` test files, `29 passed (29)` tests across `src/lib/format.test.ts` (4) and `src/App.test.tsx` (25)).
- `cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets -- -D warnings`: exited 0 (`Finished dev profile`, 0 warnings/errors).
- `cargo test --manifest-path src-tauri\Cargo.toml`: exited 0 (`61 passed; 0 failed` in `desklapse_lib` unit tests, including `tray::tests::tray_lifecycle_hides_on_minimize_only_during_active_capture`).
- `npm run tauri dev -- --no-watch`: Vite dev server ready at `http://localhost:1420/` (`4310 ms`), Rust compiled in `8.06s`, and `target\debug\desklapse.exe` launched cleanly (`SMOKE_OK: desklapse.exe running (PID 32156)`).
- `npm run tauri build`: exited 0 (`4m 21s` release Rust compile), producing `src-tauri/target/release/desklapse.exe` (`7,987,712` bytes), `DeskLapse_0.1.0_x64_en-US.msi` (`88,772,608` bytes / `84.66 MiB`), and `DeskLapse_0.1.0_x64-setup.exe` (`60,446,010` bytes / `57.65 MiB`); `ExtractAssociatedIcon` verified `#DCE4EE` logo pixels in the release exe icon.

## Validation Evidence (Logo & Icon Branding Update — 2026-11-22)

- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2148 modules transformed`, `dist/` built in 4.49s with `dist/desklapse_logo.png` and `dist/assets/desklapse_logo-bi19UlrV.png`).
- `npm run test` (`vitest run`): exited 0 (`2 passed (2)` test files, `29 passed (29)` tests across `src/lib/format.test.ts` (4) and `src/App.test.tsx` (25), including the `DeskLapse logo` `TopBar` check).
- `cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets -- -D warnings`: exited 0 (`Finished dev profile`, 0 warnings/errors).
- `cargo test --manifest-path src-tauri\Cargo.toml`: exited 0 (`60 passed; 0 failed` in `desklapse_lib` unit tests).
- `npm run tauri dev -- --no-watch`: Vite dev server ready at `http://localhost:1420/` (`4270 ms`), `desklapse.exe` (freshly rebuilt after `cargo clean -p desklapse`) launched cleanly (`SMOKE_OK: desklapse.exe running (PID 31512)`), and `ExtractAssociatedIcon` verified `#DCE4EE` logo pixels inside the exe icon.

## Validation Evidence (M2 Timelapse Export — 2026-11-22)

- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2147 modules transformed`, `dist/` built in 10.90s).
- `npm run test` (`vitest run`): exited 0 (`2 passed (2)` test files, `29 passed (29)` tests across `src/lib/format.test.ts` (4) and `src/App.test.tsx` (25)).
- `cargo test --manifest-path src-tauri\Cargo.toml`: exited 0 (`60 passed; 0 failed` across `paths`, `ffmpeg`, `settings`, `monitors`, `session`, `capture`, `timing`, `system_state`, `region`, `tray`, `hotkeys`, `preview`, `windows`, and `export` including `real_ffmpeg_compiles_mixed_odd_dimension_frames_into_mp4`).
- `cargo clippy --manifest-path src-tauri\Cargo.toml --all-targets -- -D warnings`: exited 0 (`Finished dev profile`, 0 warnings/errors).
- `npm run tauri dev -- --no-watch`: Vite dev server ready at `http://localhost:1420/` (`848 ms`), Rust compiled in `0.82s`, and `target\debug\desklapse.exe` launched cleanly (`SMOKE_OK: desklapse.exe running (PID 25588)`).

## Validation Evidence (Specific App / Window Source Capture — 2026-11-21)

- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2145 modules transformed`, `dist/` built in 2.90s).
- `npm run test` (`vitest run`): exited 0 (`2 passed (2)` test files, `21 passed (21)` tests across `src/lib/format.test.ts` and `src/App.test.tsx`).
- `cargo test` (in `src-tauri/`): exited 0 (`51 passed; 0 failed` across `paths`, `ffmpeg`, `settings`, `monitors`, `session`, `capture`, `timing`, `system_state`, `region`, `tray`, `hotkeys`, `preview`, and `windows`).
- `cargo clippy --all-targets -- -D warnings` (in `src-tauri/`): exited 0 (no warnings or errors).
- `npm run tauri dev` (`--no-watch`): Vite dev server ready at `http://localhost:1420/`, Rust compiled cleanly, and `target\debug\desklapse.exe` launched and remained healthy (`SMOKE_OK: desklapse.exe running (PID 30340)`).

## Validation Evidence (Real-Time Preview & OBS Studio Layout — 2026-11-21)

- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2145 modules transformed`, `dist/` built in 2.61s).
- `npm run test` (`vitest run`): exited 0 (`2 passed (2)` test files, `18 passed (18)` tests across `src/lib/format.test.ts` and `src/App.test.tsx`).
- `cargo test` (in `src-tauri/`): exited 0 (`42 passed; 0 failed` across `paths`, `ffmpeg`, `settings`, `monitors`, `session`, `capture`, `timing`, `system_state`, `region`, `tray`, `hotkeys`, and `preview`).
- `cargo clippy --all-targets -- -D warnings` (in `src-tauri/`): exited 0 (no warnings or errors).
- `npm run tauri dev`: Vite dev server ready at `http://localhost:1420/`, Rust compiled in 5.20s, and `target\debug\desklapse.exe` launched cleanly (`SMOKE_OK: desklapse.exe running (PID 30820)`).

## Validation Evidence (Idle Hibernate — 2026-11-21)

- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2143 modules transformed`, `dist/` built in 8.43s).
- `npm run test` (`vitest run`): exited 0 (`2 passed (2)` test files, `15 passed (15)` tests across `src/lib/format.test.ts` and `src/App.test.tsx`).
- `cargo test` (in `src-tauri/`): exited 0 (`37 passed; 0 failed` across `paths`, `ffmpeg`, `settings`, `monitors`, `session`, `capture`, `timing`, `system_state`, `region`, `tray`, and `hotkeys`).
- `cargo clippy --all-targets -- -D warnings` (in `src-tauri/`): exited 0 (no warnings or errors).
- `npm run tauri dev`: exited 0 (`SMOKE_OK: desklapse.exe running (PID 25480)`).

## Validation Evidence (M1.3 — 2026-11-20)

- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2143 modules transformed`, `dist/` built in 3.52s).
- `npm run test` (`vitest run`): exited 0 (`2 passed (2)` test files, `13 passed (13)` tests across `src/lib/format.test.ts` and `src/App.test.tsx`).
- `cargo test` (in `src-tauri/`): exited 0 (`32 passed; 0 failed` across `paths`, `ffmpeg`, `settings`, `monitors`, `session`, `capture`, `timing`, `system_state`, `region`, `tray`, and `hotkeys`).
- `cargo clippy --all-targets -- -D warnings` (in `src-tauri/`): exited 0 (no warnings or errors).
- `npm run tauri dev`: Vite dev server ready at `http://localhost:1420/`, Rust compiled in 5.19s, and `target\debug\desklapse.exe` launched and remained healthy (`SMOKE_OK`).

## Validation Evidence (M1.2 — 2026-11-20)

- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2141 modules transformed`, `dist/` built in 3.37s).
- `npm run test` (`vitest run`): exited 0 (`2 passed (2)` test files, `10 passed (10)` tests across `src/lib/format.test.ts` and `src/App.test.tsx`).
- `cargo test` (in `src-tauri/`): exited 0 (`27 passed; 0 failed` across `paths`, `ffmpeg`, `settings`, `monitors`, `session`, `capture`, `timing`, and `system_state`).
- `cargo clippy --all-targets -- -D warnings` (in `src-tauri/`): exited 0 (no warnings or errors).
- `npm run tauri dev`: Vite dev server ready at `http://localhost:1420/`, Rust compiled in 4.70s, and `target\debug\desklapse.exe` launched and remained healthy (`SMOKE_OK`).

## Validation Evidence (M1.1 — 2026-11-20)

- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 2139 modules transformed`, `dist/` built in 7.80s).
- `npm run test` (`vitest run`): exited 0 (`2 passed (2)` test files, `7 passed (7)` tests across `src/lib/format.test.ts` and `src/App.test.tsx`).
- `cargo test` (in `src-tauri/`): exited 0 (`20 passed; 0 failed` across `paths::tests`, `ffmpeg::tests`, `settings::tests`, `monitors::tests`, `session::tests`, and `capture::tests`).
- `cargo clippy --all-targets -- -D warnings` (in `src-tauri/`): exited 0 (no warnings or errors).
- `npm run tauri dev`: Vite dev server ready at `http://localhost:1420/`, Rust compiled in 6.54s, and `target\debug\desklapse.exe` launched and remained healthy (`SMOKE_OK`).

## Validation Evidence (M0 — 2026-11-20)

- `npm run build` (`tsc --noEmit && vite build`): exited 0 (`✓ 19 modules transformed`, `dist/` built in 234ms).
- `npm run test` (`vitest run`): exited 0 (`1 passed (1)` in `src/App.test.tsx`).
- `cargo test` (in `src-tauri/`): exited 0 (`4 passed; 0 failed` across `paths::tests` and `ffmpeg::tests`).
- `cargo clippy --all-targets -- -D warnings` (in `src-tauri/`): exited 0 (no warnings or errors).
- `npm run tauri dev`: Vite dev server ready at `http://localhost:1420/`, Rust compiled in 4.28s, and `target\debug\desklapse.exe` launched and ran cleanly.
