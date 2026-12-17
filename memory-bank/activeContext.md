# DeskLapse - Active Context

## Current Phase

- **v0.8.0 Released — Per-Window Blocklist for Pinned Apps** (on top of M0, M1, M2 Timelapse Export, Multi-App Active-Focus Capture, Dynamic Session Resume, Export Timestamp Overlay, Persistent Session Sources, Monochrome Atelier & Canvas-First Capture UI, Hybrid E2/E4 Export Redesign, DeskLapse branding, and minimize-to-tray guard). Ready to begin **M3 (GIF Converter)** or further source/capture enhancements.

## Recently Completed (v0.8.0 — Per-Window Blocklist for Pinned Apps)

- **Settings-Scoped Blocklist & Rust Planner/Binding Guard (`src-tauri/src/settings.rs`, `windows.rs`, `capture.rs`, `preview.rs`)**:
  - Added `#[serde(default)] pub blocked_windows: Vec<SelectedWindowTarget>` to `CaptureSettings` (extracted `sanitize_window_targets` shared by `selected_windows` and `blocked_windows`), kept strictly in `settings.json` (never written to `session.json`).
  - Added `resolve_blocked_window_ids` (handle-first, exact case-insensitive `app_name` + `title` fallback) and updated `plan_window_capture` to drop blocked one-off selections, seed `binding_reserved` with `blocked_ids` during pinned-app binding (leaving a pinned slot unbound `window_id: 0` if every live window is blocked), and place all `blocked_ids` into `excluded_peer_ids` (amending ADR 0012 §3).
  - Updated `capture_tracked_windows` to seed per-tick `reserved_ids` from `excluded_peer_ids` and emit `"Waiting for an unblocked window of pinned app(s): ..."` (`blocked_pinned_apps`) when a pinned app is running with all live windows blocked. Because blocked IDs reside in `excluded_peer_ids`, `resolve_active_window_live_index` enforces Active-Focus privacy automatically (`ActiveOnlyStrict` waits; `ActiveOrFrontmost` falls back).
  - Added `blocked_windows` to `StartCaptureRequest` and `PreviewFrameRequest` (`capture_preview_jpeg` excludes blocked handle IDs).
- **Frontend Blocklist State & Sources Dock UX (`src/lib/tauri.ts`, `persistentSources.ts`, `App.tsx`, `CaptureView.tsx`, `LivePreviewStage.tsx`, `MonitorSelector.tsx`, `NavRail.tsx`)**:
  - Added `isWindowBlocked`, `toggleBlockedWindow`, and `pruneBlockedWindows` in `src/lib/persistentSources.ts`, updated `buildEffectiveWindowTargets` to skip blocked windows, and updated `togglePinnedApp` to prune an app's blocks on unpin.
  - Wired `reconcileSelectedWindows` for `blockedWindows` on hydration and `Refresh Apps` in `App.tsx`; clicking a pinned app's window row toggles blocking instead of being disabled; `Clear` remains selections-only; `start_capture` and `LivePreviewStage` receive `pruneBlockedWindows(...)`.
  - Updated `MonitorSelector.tsx` so pinned-app window rows stay enabled while idle, flip `Eye` ↔ `EyeOff`, render a monochrome `Blocked` badge next to `Pinned`, and show `· N blocked` in the summary.
- **Tests, ADR & SemVer `0.8.0`**:
  - Added 6 Rust unit tests across `settings.rs` and `windows.rs` (`93/93` passing), 1 `persistentSources.test.ts` suite case, and 1 `App.test.tsx` integration test (`51/51` Vitest tests across 4 files), documented `docs/adr/0015-pinned-app-window-blocklist.md`, updated `NavRail.tsx` (`v0.8`), synchronized SemVer `0.7.0` → `0.8.0` across all 5 manifests (`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`), passed `npm run build`, `npm run test`, `cargo clippy --all-targets -- -D warnings`, and `cargo test`, and built the `0.8.0` release executable & MSI/NSIS installers (`npm run tauri build`).

## Recently Completed (v0.7.0 — Hybrid E2/E4 Monochrome Export Redesign)

- **Monochrome Scrubber & Dual-Mode Preview Stage (`src/components/ExportPreviewStage.tsx`)**:
  - Updated `ExportPreviewStage.tsx` with `encodingMode` props (`encodingHeaderLeft`, `encodingHeaderRight`, `encodingProgressPct`), a visual monochrome trim range track (`bg-surface-elevated` with masked excluded ends, bright `border-ink` active window, and glowing white playhead + accessible invisible range input), inline `In`/`Out` frame inputs, `Fit <pct>%` / manual scale selector, and locked trim progress mode during active exports while retaining flipbook playback and WYSIWYG timestamp overlay preview.
- **Step-Flow Workbench (Idle) & Active Render Deck (Encoding) (`src/components/ExportView.tsx`, `src/components/NavRail.tsx`)**:
  - Rebuilt `ExportView.tsx` without `ObsDock` or draggable splitters. When idle (`!isRunning`), renders the `46px` top **Export Pipeline** command bar (source breadcrumb, live summary pill, `FFmpeg Log` drawer toggle, stark-white primary CTA) and a 2-row Bento grid (`ExportPreviewStage` + Card `1 · Source & Tracks` on top; Cards `2 · Timing, Scale & Overlay`, `3 · Encoding`, `4 · Output & Summary` across the bottom).
  - When `preparing` or `encoding` (`isRunning`), transitions into a 2×2 **Active Render Deck** (`Encoding` track preview + locked trim bar, `Active Render` hero percentage/FPS/speed/ETA/KPIs/Cancel button, `Batch Track Queue` with per-track Done/Encoding/Queued rows + locked profile strip, and live-scrolling `FFmpeg Console` / `Profile` tabbed panel). Zero Rust backend or IPC changes required.
- **Tests, ADR & SemVer `0.7.0`**:
  - Updated `NavRail.tsx` (`v0.7`), expanded `src/App.test.tsx` with an E2 → E4 transition integration test (`49/49` Vitest tests across 4 files), documented `docs/adr/0014-bento-export-pipeline-and-render-deck.md`, updated `memory-bank/systemPatterns.md`, and synchronized SemVer `0.6.0` → `0.7.0` across all 5 manifests (`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`).
  - Passed all 5 verification gates (`npm run build`, `npm run test` 49/49, `cargo clippy --all-targets -- -D warnings` 0 warnings, `cargo test` 87/87, and `npm run tauri dev -- --no-watch` smoke launch `SMOKE_OK`) and built the `0.7.0` release executable & MSI/NSIS installers (`npm run tauri build`).

## Recently Completed (v0.6.0 — Monochrome Atelier & Canvas-First Capture Redesign)

- **Monochrome Atelier design tokens & contrast parity (`src/styles/tokens.css`, `src/components/ExportView.tsx`, `src/components/RegionCropModal.tsx`)**:
  - Updated `@theme` tokens in `src/styles/tokens.css` to Monochrome Atelier (`--color-canvas: #09090b`, `--color-surface: #111113`, `--color-surface-elevated: #18181b`, `--color-surface-hover: #27272a`, `--color-border: #27272a`, `--color-border-strong: #3f3f46`, `--color-ink: #fafafa`, `--color-ink-muted: #a1a1aa`, `--color-ink-subtle: #71717a`, `--color-accent: #fafafa`, `--color-accent-hover: #e4e4e7`, `--color-accent-ink: #09090b`, `--color-rec: #ff3b30`, `--color-rec-soft: #2e1111`, `--color-warn: #f59e0b`, `--color-ok: #22c55e`).
  - Updated `ExportView.tsx` and `RegionCropModal.tsx` (`bg-accent text-accent-ink`, `text-ink`) so active controls retain full monochrome contrast on `#fafafa`.
- **56px Left Icon Rail (`src/components/NavRail.tsx`, `src/App.tsx`, removed `src/components/TopBar.tsx`)**:
  - Replaced `TopBar` with a `56px` (`w-14`) vertical icon rail containing the DeskLapse brand mark, primary routes (`Cap`, `Exp`, `GIF`, `Join`, `Cfg` with full `aria-label`s), clickable live export progress badge, and bottom capture status dot + mono state label (`REC`/`PAUSE`/`WAIT`/`HIB`/`ARM`/`v0.6`).
- **Canvas-First Live Preview & Adaptive Capture Workspace (`src/components/LivePreviewStage.tsx`, `CaptureView.tsx`, `MonitorSelector.tsx`, `TimingPanel.tsx`, `OptimizationsPanel.tsx`)**:
  - Rebuilt `LivePreviewStage.tsx` with a radial studio canvas backdrop, floating top-left Live/REC/elapsed/source HUD pill, floating top-right Zoom/FPS/Snapshot/Pause Preview glass pill, vermilion active recording border, and bottom `floatingDock` overlay slot.
  - Rebuilt `CaptureView.tsx` with a centered floating bottom command pill (clickable quick-jump chips, floating `Activity Log Console` popover when idle, stark white primary CTA / active Pause+Stop/Resume/Disarm/Cancel transport) and an adaptive right sheet switching between a `336px` `Setup | Timing | Output & Guards` tabbed drawer (`role="tablist"`/`role="tab"`/`role="tabpanel"` with `embedded` `MonitorSelector`, `TimingPanel`, and `OptimizationsPanel`) when idle and a `280px` `Live Telemetry` sheet (4 KPI cards, status detail banner, locked `Active Profile`, live `Activity Log`) when active. Zero Rust backend or IPC changes required.
- **Tests, ADR & SemVer `0.6.0`**:
  - Updated `src/App.test.tsx` (32 tests in `App.test.tsx`, 48/48 total across 4 files), documented architectural rationale in `docs/adr/0013-monochrome-atelier-capture-ui.md`, updated `memory-bank/systemPatterns.md`, and synchronized SemVer `0.5.0` → `0.6.0` across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`.
  - Passed all 5 verification gates (`npm run build`, `npm run test` 48/48, `cargo clippy --all-targets -- -D warnings` 0 warnings, `cargo test` 87/87, and `npm run tauri dev -- --no-watch` smoke launch `SMOKE_OK`).

## Recently Completed (v0.5.0 — Persistent Session Sources)

- **Backend data model & session persistence (`src-tauri/src/settings.rs`, `session.rs`)**:
  - Added `MAX_PERSISTENT_SOURCES` (`32`), `PersistentAppSource`, `PersistentMonitorSource`, and `PersistentSources` (`sanitized`, `has_app`, `has_monitor`, `is_empty`) in `settings.rs` with unit test `persistent_sources_sanitize_trims_dedupes_caps_and_defaults_when_missing`.
  - Added `#[serde(default)] persistent_sources: PersistentSources` to `SessionMetadata` and `SessionSummary` in `session.rs`, preserved non-empty existing titles when reusing a `Separate`-mode `app_*` subfolder for an unopened pinned app, and added unit tests `legacy_session_json_defaults_persistent_sources_and_roundtrips_pins` and `apply_resume_target_reuses_pinned_app_subfolder_when_app_not_running`.
- **Planners & per-tick live pick-up (`src-tauri/src/windows.rs`, `monitors.rs`, `capture.rs`, `preview.rs`)**:
  - Added `TrackedWindowSlot.persistent`, `PersistentBindingCandidate`, `resolve_persistent_app_binding` (priority: pointer-action/foreground -> focused non-minimized -> current non-minimized -> Z-order non-minimized -> current/first minimized -> `None`), `plan_window_capture` (subsumes one-off selections for pinned apps, relaxes `excluded_peer_ids` per pinned app, allows starting with unopened pins), and per-tick persistent slot re-binding + pinned-app `WaitingForWindow` messages (`"Waiting for pinned app(s) to open: ..."`), plus 5 unit tests in `windows.rs`.
  - Added `MonitorCapturePlan` and `plan_monitor_capture` in `monitors.rs` (synthesizing placeholder `MonitorInfo` entries from last-known geometry for disconnected pinned displays) plus 2 unit tests.
  - Updated `CaptureManager::start` and `run_capture_loop` in `capture.rs` to accept/fallback/save `persistent_sources`, wait in `WaitingForDisplay` (`"Waiting for a pinned display to connect"`) even when `auto_pause_on_lock` is off, and emit Activity Log events when pinned displays connect/disconnect or pinned apps open/close. Updated `preview.rs` `TrackedWindowSlot` initialization (`persistent: false`).
- **Frontend pin state, auto-restore on resume & UI (`src/lib/tauri.ts`, `src/lib/persistentSources.ts`, `App.tsx`, `CaptureView.tsx`, `MonitorSelector.tsx`, `src/lib/persistentSources.test.ts`, `src/App.test.tsx`)**:
  - Added `PersistentSources` types and `persistentSources` on `SessionSummary` / `StartCaptureRequest` in `src/lib/tauri.ts`, plus pure helpers (`togglePinnedApp`, `togglePinnedMonitor`, `buildEffectiveWindowTargets`, `buildEffectiveMonitorKeys`, `pinnedAppsNotRunning`, `pinnedMonitorsDisconnected`, `sessionHasPins`, `getSessionPinLabels`) and 6 unit tests in `src/lib/persistentSources.test.ts`.
  - Kept draft pins session-scoped in `App.tsx` memory, prevented primary-display fallback when pinned monitors exist, automatically restored `persistentSources` + `targetMode` on `Resume Existing` selection in `CaptureView.tsx` (with `· N pinned` and `Pinned: ...` indicators), and added sibling pin toggle buttons (`Pin`/`PinOff`), `Pinned` badges, `Not running` / `Disconnected` rows, and 3 integration tests in `src/App.test.tsx`.
- **ADR, SemVer `0.5.0` & Release Build**:
  - Documented architectural decisions in `docs/adr/0012-persistent-session-sources.md` and updated `memory-bank/systemPatterns.md`.
  - Bumped synchronized version `0.4.0` → `0.5.0` across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`.
  - Passed all 5 verification gates (`npm run build`, `npm run test` 47/47 across 4 files, `cargo clippy --all-targets -- -D warnings` 0 warnings, `cargo test` 87/87, and `npm run tauri dev -- --no-watch` smoke launch `SMOKE_OK`) and built `0.5.0` release executable & MSI/NSIS installers (`npm run tauri build`).

## Recently Completed (v0.4.0 — Export Bottom-Right Timestamp Overlay Toggle)

- **Capture per-frame timestamp sidecar (`src-tauri/src/session.rs`, `capture.rs`)**:
  - Added `FRAME_TIMESTAMPS_FILE` (`timestamps.tsv`), `append_frame_timestamp`, `load_frame_timestamps`, and unit test `frame_timestamps_sidecar_appends_loads_and_ignores_malformed_lines` in `session.rs`.
  - Updated `process_frame_job` and `run_encoder_loop` in `capture.rs` to record `<frame_index>\t<rfc3339_iso>` for every saved tick on the background encoder thread with non-fatal warning logging, preserving accurate per-frame wall-clock instants across pause/resume, skip-unchanged, hibernation, and multi-day resumes.
- **Export ASS burn-in pipeline & cached timestamp IPC (`src-tauri/src/settings.rs`, `export.rs`, `lib.rs`)**:
  - Added `ExportTimestampFormat` (`dateTime`, `timeOnly`, `dateTime12h`, `time12h`) plus `timestampOverlayEnabled` (default `false`) and `timestampFormat` (default `dateTime`) to `ExportSettings` (`#[serde(default)]`).
  - Added `load_timestamps_for_source` (checking parent session dir for `Separate` subfolders), `resolve_frame_datetime` (`timestamps.tsv` first, OS file `mtime` fallback for pre-`0.4.0` sessions & external folders), `write_timestamp_ass` (bottom-right `Alignment=3`, `BorderStyle=3` translucent dark pill, coalesced `Dialogue` spans, extended sentinel span), `escape_ffmpeg_filter_path`, `TimestampOverlayArgs` (`ass=filename='...'`, `settb=1/1000000`, `setpts=expr='round(PTS*{25*dur})':strip_fps=1`, `-frames:v` over a virtual `0.04s` concat timeline), RAII `TempFileGuard` cleanup, custom-FFmpeg `libass` error hint, and `get_export_frame_timestamp` Tauri IPC command sharing `ExportManager::frame_cache`.
  - Added unit tests and real bundled FFmpeg integration test `real_ffmpeg_burns_distinct_bottom_right_timestamps_across_mixed_dims` (verifying decoded pixels across identical red inputs + mixed-dimension frame at 60 FPS).
- **Frontend Export toggle & WYSIWYG scrubber preview (`src/lib/tauri.ts`, `ExportView.tsx`, `ExportPreviewStage.tsx`, `src/App.test.tsx`)**:
  - Added `Timestamp Overlay` toggle and 4-format selector in `ExportView.tsx` (`Timing & Scale` dock) plus live bottom-right preview pill in `ExportPreviewStage.tsx` synced with scrubbed frame index and format selection, and added Vitest coverage in `src/App.test.tsx`.
- **ADR, SemVer `0.4.0` & Release Build**:
  - Documented architectural decisions in `docs/adr/0011-export-timestamp-overlay.md` and updated `memory-bank/systemPatterns.md`.
  - Bumped synchronized version `0.3.0` → `0.4.0` across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`.
  - Passed all 5 verification gates (`npm run build`, `npm run test` 38/38, `cargo clippy --all-targets -- -D warnings`, `cargo test` 77/77, `npm run tauri dev -- --no-watch` smoke launch) and built `0.4.0` release executable & MSI/NSIS installers (`npm run tauri build`).

## Recently Completed (v0.3.0 — Dynamic Session Resume, Saved Area Preservation & Frame Size Guard)

- **Backend dynamic resume & metadata invariants (`src-tauri/src/session.rs`, `capture.rs`, `export.rs`)**:
  - Unified `CaptureManager::start` target resolution (`Windows`, `Region`, `Monitors`) across **New** and **Resume** sessions so resuming an existing session dynamically applies newly chosen target mode, selected displays/apps/region, `intervalMs`, `jpegQuality`, and `resolutionCap` (plus `excluded_peer_ids` privacy protection in `Apps` mode) while falling back to `session.json` targets only if omitted.
  - Added `is_session_subfolder_name`, `cap_dimensions_for_resolution`, `session_uses_separate_subfolders`, `probe_session_reference_dimensions`, and `apply_resume_target_to_session` in `session.rs`, plus `resolution_cap`, `reference_width`, `reference_height`, and `has_separate_subfolders` on `SessionSummary`.
  - Locked disk layout (`Single Timeline` root frames vs `Separate Subfolders`) and `ImageFormat` (`JPEG`/`PNG`) per session, normalized single-source `create_session` sessions to `MultiMonitorMode::Stitched`, preserved any saved `capture_region` across cross-mode resumes, and created collision-safe `app_*`/`monitor_*`/`region_*` tracks when adding sources to `Separate` sessions (`export.rs` updated via `is_session_subfolder_name`).
  - Added 3 unit tests in `session.rs` (`create_session_normalizes_single_source_separate_mode_to_stitched`, `apply_resume_target_updates_single_timeline_from_one_window_to_two_windows_and_cross_modes`, `apply_resume_target_preserves_separate_subfolders_and_appends_new_tracks`).
- **Frontend dynamic resume UI, saved-area restore & blank-area warning (`src/lib/tauri.ts`, `src/lib/sessionSize.ts`, `MonitorSelector.tsx`, `OptimizationsPanel.tsx`, `CaptureView.tsx`, `src/lib/sessionSize.test.ts`, `src/App.test.tsx`)**:
  - Unlocked `Sources`, `JPEG Quality`, and `Resolution Cap` during `Resume Existing` while locking `Image Format` (`lockedImageFormat`) and folder layout (`lockOutputLayout`).
  - Added `src/lib/sessionSize.ts` (`regionsEqual`, `applyResolutionCapDims`, `getSessionLayoutMode`, `getSessionReferenceDimensions`, `estimateTargetFrameDimensions`, `detectResumeSizeMismatch` with `WINDOW_BORDER_TOLERANCE_PX = 28` for Win32 window shadow variance) + 6 unit tests in `src/lib/sessionSize.test.ts`.
  - Added inline blank-area mismatch alert, **`Frame Size Mismatch Warning`** confirmation dialog (`Cancel`, `Restore Saved Area (W×H)`, `Resume Anyway`), and one-click **`Restore Saved Area (W×H)`** in `CaptureView.tsx` & `MonitorSelector.tsx`, plus 2 new tests in `src/App.test.tsx`.
- **ADR, SemVer `0.3.0` & Verification**:
  - Documented design decisions in `docs/adr/0010-dynamic-session-resume-and-size-guard.md`.
  - Bumped synchronized version `0.2.0` → `0.3.0` across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`.
  - Passed all 5 verification gates: `npm run build`, `npm run test` (37/37), `cargo clippy --all-targets -- -D warnings` (0 warnings), `cargo test` (73/73), and `npm run tauri dev -- --no-watch` smoke check (`SMOKE_OK` with isolated `WEBVIEW2_USER_DATA_FOLDER`).

## Recently Completed (v0.2.0 — Multi-App Active-Focus Capture & Versioning Rule)

- **Multi-app active-focus & pointer-action capture (`src-tauri/src/windows.rs`, `capture.rs`, `preview.rs`, `export.rs`, `src-tauri/Cargo.toml`)**:
  - When 2+ windows are selected (`CaptureTargetMode::Windows`), recording uses `WindowSelectionMode::ActiveOnlyStrict` so only the single selected app currently focused or receiving pointer actions is captured (single-window sessions keep `WindowSelectionMode::AllVisible` unchanged).
  - Added `WindowActivityTracker` (`CURSOR_ACTION_THRESHOLD_PX = 6` Manhattan px + mouse buttons `VK_LBUTTON`/`VK_RBUTTON`/`VK_MBUTTON` via `Win32_UI_WindowsAndMessaging` `GetForegroundWindow`, `GetAncestor` `GA_ROOT`/`GA_ROOTOWNER`, `GetCursorPos`, `WindowFromPoint`, `GetWindowThreadProcessId`), `resolve_active_window_live_index` (priority: unoccluded pointer action → foreground/owner chain → cross-platform `xcap` `is_focused` Z-order check → privacy-safe unique-PID transient popup fallback), and `WindowCaptureTick::Captured { frames, active_label, active_key }`.
  - Recording strictly transitions to `CaptureState::WaitingForWindow` (`"Waiting for a selected app to be focused"`, polling at `WINDOW_WAIT_POLL_SLICE = 500 ms`) whenever focus leaves all selected apps, and resumes/logs switches (`"Active app: ..."` / `"Switched active app to ..."`).
  - Live Preview (`preview.rs`) uses `WindowSelectionMode::ActiveOrFrontmost` so preview stays visible while DeskLapse has focus; batch export (`export.rs`) skips empty unvisited tracks in `Separate`-mode sessions rather than failing.
  - Added 9 unit tests in `windows.rs` and documented decisions in `docs/adr/0009-multi-app-active-focus-capture.md`.
- **Frontend UI & tests (`MonitorSelector.tsx`, `CaptureView.tsx`, `LivePreviewStage.tsx`, `App.test.tsx`)**:
  - Updated 2+ Apps output toggle to `"Single Timeline"` / `"Separate Subfolders"` with active-focus helper text (keeping `"Stitched Composite"` untouched for `Displays`), updated `CaptureView` summary (`"Source: N Apps (Active App)"` / `"Active App · Separate"`), updated `LivePreviewStage` dimensions & `"Active App"` badge, and updated Vitest assertions.
- **Semantic Versioning rule & v0.2.0 release (`AGENTS.md`, `.agents/skills/verification-and-slices/SKILL.md`)**:
  - Added **Rule 6: Semantic Versioning & Release Parity** to `AGENTS.md` and `## Versioning Gate` to `verification-and-slices/SKILL.md`.
  - Bumped synchronized version `0.1.0` → `0.2.0` across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`.
  - Built release executable & installers (`npm run tauri build` → `desklapse.exe`, `DeskLapse_0.2.0_x64_en-US.msi`, `DeskLapse_0.2.0_x64-setup.exe`) and passed all 5 verification gates (`npm run build`, `npm run test` 29/29, `cargo clippy --all-targets -- -D warnings`, `cargo test` 70/70, `npm run tauri dev -- --no-watch`).

## Recently Completed (Minimize-to-Tray Active-Capture Guard)

- **Tray lifecycle & window minimize guard (`src-tauri/src/tray.rs`, `src-tauri/src/lib.rs`, `src/components/DiagnosticsView.tsx`)**:
  - Added `TrayLifecycleState::should_hide_on_minimize(capture_state)` (`should_hide_to_tray() && capture_state != CaptureState::Idle`) with unit test `tray_lifecycle_hides_on_minimize_only_during_active_capture`.
  - Updated `WindowEvent::Resized` in `lib.rs` so minimizing keeps the app in the Windows taskbar while `CaptureState::Idle` and hides to the system tray when a capture session is active (`CloseRequested` still hides to the tray whenever `minimizeToTray` is enabled).
  - Updated the helper description under `"Close / Minimize to System Tray"` in `DiagnosticsView.tsx`.

## Recently Completed (Logo & Desktop Icon Branding Update)

- **Source asset integration & cleanup**: Copied `E:\DeskLapse\assets\desklapse_logo.png` (`636×536` RGBA) to `src/assets/desklapse_logo.png` and `public/desklapse_logo.png`, and removed unused starter template SVGs (`public/tauri.svg`, `public/vite.svg`, `src/assets/react.svg`).
- **Tauri desktop, tray & bundle icons (`src-tauri/icons/`)**: Regenerated all desktop/bundle icon assets (`32x32.png`, `64x64.png`, `128x128.png`, `128x128@2x.png`, `icon.png`, multi-res `icon.ico`, `icon.icns`, and Windows Store PNGs) using `npx tauri icon --fit contain`, and ran `cargo clean -p desklapse` + `cargo build` so `tauri-build` recompiled the embedded Windows executable icon resource (`resource.lib`). System tray (`src-tauri/src/tray.rs`) inherits the updated `app.default_window_icon()`.
- **Frontend branding & test (`src/components/TopBar.tsx`, `index.html`, `src/App.test.tsx`)**: Replaced the placeholder `Camera` icon badge in `TopBar` with the imported `desklapse_logo.png` brand mark, added `<link rel="icon" type="image/png" href="/desklapse_logo.png" />` in `index.html`, and added a `TopBar` logo rendering assertion in `src/App.test.tsx`.
- **Verification**: All 5 gates passed (`npm run build`, `npm run test` 29/29, `cargo clippy --all-targets -- -D warnings`, `cargo test` 60/60, and `npm run tauri dev -- --no-watch` smoke check).

## Recently Completed (M2 Timelapse Export)

- **Backend Export Pipeline & IPC (`src-tauri/src/paths.rs`, `settings.rs`, `ffmpeg.rs`, `export.rs`, `lib.rs`, `tray.rs`)**:
  - Added OS-standard `AppPaths.exports_dir` (`<app_data_dir>/exports`), `effective_exports_dir`, persisted `ExportSettings` under `CaptureSettings.export` (timing mode, FPS, target duration, codec, container, CRF, speed preset, resolution, export dir override), and `resolve_ffmpeg_executable`.
  - Implemented `ExportManager` in `src-tauri/src/export.rs`: inspects DeskLapse sessions (including `Separate`-mode `monitor_*`/`app_*` multi-track sessions) and arbitrary external image folders (`natural_cmp` fallback), caches sorted track frames for fast binary IPC scrubbing (`read_export_frame` with JPEG zero-reencode pass-through), computes `FixedFps` or `TargetDuration` (uniform subsampling or stretch) frame plans, normalizes mixed/odd dimensions via `min(W,iw)`/`pad=W:H` centered letterboxing (`Original`, `4K`, `1440p`, `1080p`, `720p`), writes `ffconcat version 1.0` manifests, runs curated software codecs (`libx264`, `libx265` with `hvc1`, `libvpx-vp9` with `-b:v 0`, `libsvtav1`), streams `export:progress` & `export:log`, blocks exporting an actively capturing session (`paths_match_or_nested`), writes atomically via `.tmp.<ext>`, and guarantees race-free `cancel_export` and app-exit shutdown cleanup (`RunEvent::Exit` and `request_graceful_quit`).
  - Added `inspect_export_source`, `read_export_frame`, `start_export`, `cancel_export`, `get_export_status`, `reveal_file_in_folder`, and `open_file_default` Tauri commands.
- **Studio Export Frontend (`src/components/ExportPreviewStage.tsx`, `ExportView.tsx`, `TopBar.tsx`, `CaptureView.tsx`, `DiagnosticsView.tsx`, `App.tsx`, `src/lib/tauri.ts`, `src/lib/format.ts`)**:
  - Built OBS-matched `ExportView` + hardware-accelerated `<canvas>` `ExportPreviewStage` with frame scrubbing, flipbook play/pause, In/Out trim handles, `Single Track` / `All Tracks (Batch)` for `Separate` sessions, live duration/speedup/resolution calculations, codec/container reconciliation, live FFmpeg progress & console drawer, `Play Video`, and `Reveal in Folder`.
  - Added live `TopBar` export progress pill, one-click `Export Session` handoff from `CaptureView`, and `Exports Dir` in `DiagnosticsView`.
- **Tests, ADR & Verification**:
  - Documented architectural decisions in `docs/adr/0008-ffmpeg-timelapse-export-pipeline.md`.
  - Added unit tests + real bundled FFmpeg 8.1 integration test in `src-tauri/src/export.rs` and 7 Export UI/IPC tests in `src/App.test.tsx`.
  - Verified all 5 gates: `npm run build`, `npm run test` (29/29), `cargo test` (60/60), `cargo clippy --all-targets -- -D warnings`, and `npm run tauri dev -- --no-watch` smoke launch.

## Recently Completed (Specific App / Window Source Capture)

- Extended capture sources with a third target mode **`Apps`** (`CaptureTargetMode::Windows` + `SelectedWindowTarget[]` in `src-tauri/src/settings.rs`, `src-tauri/src/windows.rs`, `src-tauri/src/session.rs`, `src-tauri/src/capture.rs`, `src-tauri/src/preview.rs`, `src-tauri/src/tray.rs`, `src-tauri/src/lib.rs`) so users can select one or more specific open application windows and capture only those windows without desktop icons or unselected apps:
  - **Handle-first tracking & privacy guard**: `match_window_targets` tracks selected windows by OS `windowId` across tab/file title changes, records all unselected peer windows at session start in `excluded_peer_ids` so closing a selected window never leaks an unselected sibling window of the same app, and skips DeskLapse's own PID, untitled/shell helpers, and tiny popups via `is_selectable_window`.
  - **Multi-window output & alpha normalization**: Supports **Stitched Composite** (sorted bottom-to-top in Z-order onto a dark canvas) and **Separate Subfolders** (`app_<idx>_<sanitized_app_name>/frame_NNNNNN.<ext>`), plus `normalize_window_alpha` for opaque PNG encoding on Windows GDI `PrintWindow` frames.
  - **Auto-pause on minimize/close**: Added `CaptureState::WaitingForWindow` (`"Waiting for app"`) so minimizing or closing all selected windows pauses elapsed time, skips blank frames, and resumes automatically when visible again; gracefully returns `supported: false` with a notice on Linux Wayland.
  - **Frontend UI & tests**: Added `listWindows` IPC (`src/lib/tauri.ts`), `Displays | Apps | Specific Area` mode selector with live window search filter and minimized badges (`MonitorSelector.tsx`), window-aware `LivePreviewStage.tsx`, `CaptureView.tsx`, `TopBar.tsx`, `App.tsx`, and Vitest coverage in `src/App.test.tsx`.
  - Documented architectural decisions in `docs/adr/0007-window-and-app-source-capture.md` and verified all 5 gates (`npm run build`, `npm run test` 21/21, `cargo test` 51/51, `cargo clippy --all-targets -- -D warnings`, `npm run tauri dev` smoke launch).

## Recently Completed (Real-Time Display Preview & OBS-Style Studio Layout)

- Replaced the one-time static monitor thumbnail preview with a **pull-based binary IPC real-time preview pipeline** (`src-tauri/src/preview.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/tray.rs`, `src-tauri/src/capture.rs`):
  - `capture_preview_frame` streams the selected monitor(s) (stitched composite) or selected region as clamped downscaled JPEG bytes (`tauri::ipc::Response` -> `ArrayBuffer`) using single-pass 2×2 box-averaged `downscale_rgba_to_rgb`, `PreviewManager` RAII single-flight guard, and main-window visibility tracking (pausing capture when hidden/minimized to tray).
  - `get_preview_capabilities` adapts automatically on Linux Wayland (`realTimeSupported: false`, `defaultFps: 1` with notice) vs Windows/macOS/X11 (`defaultFps: 10`).
- Re-arranged the DeskLapse UI into an **OBS Studio-inspired single-viewport studio layout** (`src/components/TopBar.tsx`, `src/components/ObsDock.tsx`, `src/components/LivePreviewStage.tsx`, `src/components/CaptureView.tsx`, `src/components/MonitorSelector.tsx`, `src/components/TimingPanel.tsx`, `src/components/OptimizationsPanel.tsx`, `src/App.tsx`, `src-tauri/tauri.conf.json`):
  - Replaced the left `Sidebar` with a compact `TopBar` (`h-10`) keeping all navigation tabs and live capture status pill.
  - Centered a hardware-accelerated `<canvas>` `LivePreviewStage` (`createImageBitmap` + `URL.createObjectURL` fallback) with OBS zoom controls (`-`, `+`, `Scale to Window`, `25%–200%`), FPS selector (`1–20 FPS`), `Snapshot`, and `Pause Preview`/`Enable Preview`.
  - Added a contextual source toolbar, pointer-draggable horizontal splitter (`220–480px`), 5 side-by-side `ObsDock` panels (`Sessions`, `Sources`, `Timing`, `Output & Guards`, `Controls`), collapsible `Activity Log` console drawer, and bottom telemetry status bar (`Frames`, `REC`, `Size`, `Tick`, `Preview FPS`).
- Recorded architectural rationale in `docs/adr/0006-realtime-preview-ipc-and-obs-studio-layout.md` and verified all 5 gates (`npm run build`, `npm run test` 18/18, `cargo test` 42/42, `cargo clippy --all-targets -- -D warnings`, and `npm run tauri dev` smoke launch).

## Recently Completed (Post-M1 Capture Enhancement: Idle Hibernate)

- Added **Hibernate on inactivity** (`idleHibernateEnabled` + configurable `idleHibernateTimeoutSec` clamped to `5..=7200` seconds, default `120s`) alongside the existing exact pixel-fingerprint **Skip unchanged frames** option.
- Extended `src-tauri/Cargo.toml` (`Win32_System_SystemInformation`, `Win32_UI_Input_KeyboardAndMouse`) and `src-tauri/src/system_state.rs` with cross-platform `IdleStateChecker` (Win32 `GetLastInputInfo` + `GetTickCount`, macOS `ioreg -c IOHIDSystem -d 4` `HIDIdleTime`, Linux `xprintidle` / GNOME `gdbus` `Mutter.IdleMonitor` / KDE `qdbus` `ScreenSaver` fallback) and unit tests.
- Extended `src-tauri/src/settings.rs`, `src-tauri/src/capture.rs`, and `src-tauri/src/tray.rs` with `CaptureState::Hibernating`: pauses elapsed time and skips `capture_matching_monitors` completely after the inactivity threshold (even if on-screen clocks/animations change), polls wake activity at 1s intervals, and automatically resumes capturing on user input.
- Extended `src/lib/tauri.ts`, `src/App.tsx`, `src/components/OptimizationsPanel.tsx`, `src/components/CaptureView.tsx`, `src/components/Sidebar.tsx`, and `src/App.test.tsx` with preset chips (`30s`, `1m`, `2m`, `5m`, `10m`), custom `sec`/`min` input, and live `Hibernating` status badge/transport controls.
- Verified all 5 gates: `npm run build`, `npm run test` (15/15), `cargo test` (37/37), `cargo clippy --all-targets -- -D warnings`, and `npm run tauri dev` smoke launch.

## Recently Completed (M1.3)

- Enabled Tauri `tray-icon` and `macos-private-api` features (`src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`), added `tauri-plugin-global-shortcut` v2, and created `src-tauri/capabilities/overlay.json` (`region-overlay-*`).
- Implemented `src-tauri/src/region.rs`: per-monitor native-DPI transparent snipping overlay windows destroyed immediately on select/cancel, `clamp_region_to_monitor`, and automatic Linux Wayland detection (`inAppFallback`).
- Implemented `src-tauri/src/tray.rs`: system tray (`desklapse-tray`) with dynamic tooltip/menu sync (`Show`, `Pause`/`Resume`, `Stop`/`Disarm`, `Quit` with clean capture flush) and Close/Minimize-to-tray lifecycle handling.
- Implemented `src-tauri/src/hotkeys.rs`: configurable global keyboard shortcuts (`CmdOrControl+Alt+P`, `CmdOrControl+Alt+S` defaults) applied off the main thread with graceful Wayland/conflict fallback.
- Extended `settings.rs`, `session.rs`, `capture.rs`, and `lib.rs` to persist region/tray/hotkey settings and execute single-monitor crop captures via `xcap::Monitor::capture_region`.
- Built frontend region selection UI (`RegionOverlayApp.tsx`, `RegionCropModal.tsx`, `MonitorSelector.tsx`), tray & global shortcut controls (`DiagnosticsView.tsx`), and event/IPC wiring (`src/main.tsx`, `src/lib/tauri.ts`, `src/App.tsx`, `src/App.test.tsx`).
- Verified all 5 M1.3 gates: `npm run build`, `npm run test` (13/13), `cargo test` (32/32), `cargo clippy --all-targets -- -D warnings`, and `npm run tauri dev` smoke launch.

## Current State Snapshot

- All M0, M1 (M1.1–M1.3), and M2 checklist items in `memory-bank/progress.md` are checked off with validation evidence.
- Capture supports single display, multi-monitor (`Stitched` or `Separate`), specific open application window(s) (`Apps`: single window directly, or 2+ apps capturing only the active/focused/interacted app into `Single Timeline` or `Separate` `app_*` subfolders + auto-pause `WaitingForWindow` when unfocused/minimized/closed), **persistent session sources** (per-row pin toggles on Displays/Apps saved in `session.json`, auto-restored on `Resume Existing`, start-and-wait when unopened/disconnected, per-tick pinned-app re-binding across any window of that app, and live connect/disconnect tracking), single-monitor `Specific Area` (live desktop overlay or preview crop), customizable 0.5s+ intervals & presets, delay countdown, auto-stop limits, armed daily schedule, unchanged-frame skip, user-input inactivity hibernate (`IdleStateChecker`), lock/disconnect auto-pause, resolution caps, system tray background execution, global hotkeys, and crash-safe resume.
- Application version is **`0.7.0`** (synchronized across all manifests per `AGENTS.md` Rule 6), featuring the **Monochrome Atelier** theme, `56px` left `NavRail`, **Canvas-First Floating Studio** Capture workspace, and **Hybrid Step-Flow Workbench / Active Render Deck** Export workspace.
- Timelapse Export compiles DeskLapse sessions (single, stitched, or `Separate`-mode per-track/batch) and external image folders via the bundled FFmpeg sidecar (or custom override) with interactive scrubbing/trimming, `Fixed FPS` / `Fit to Duration` timing, `Original`–`720p` even-dimension padding, optional bottom-right per-frame **Timestamp Overlay** (`timestamps.tsv` sidecar + `mtime` fallback, 24h/12h presets, live scrubber preview, `libass` burn-in), H.264/H.265/VP9/AV1 encoding across MP4/MOV/MKV/WebM, real-time progress/ETA, and cancellation.

## Next Step

- Plan and implement **Milestone 3 (GIF Converter)** — `ffprobe` video inspection, palettegen/paletteuse GIF encoding, target file-size auto-fit loop, cancellation, and reveal-in-folder.

## Learnings

- `tauri-plugin-global-shortcut` dispatches `register`/`unregister` onto the main thread and blocks on an internal channel (`rx.recv()`), so `apply_hotkeys` must always run off the main thread (`spawn_blocking` or `std::thread::spawn`) during both `.setup()` and `save_settings`.
- On Windows/Linux `xcap` monitor bounds (`x`, `y`, `width`, `height`) map to Tauri `PhysicalPosition` / `PhysicalSize`, whereas macOS `CGDisplayBounds` maps to `LogicalPosition` / `LogicalSize`.
