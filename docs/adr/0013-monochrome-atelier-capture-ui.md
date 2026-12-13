# ADR 0013: Monochrome Atelier Theme & Canvas-First Capture Redesign

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Following M2 (`0.2.0`–`0.5.0`), the initial Capture workspace used an indigo-accented Dark Studio palette (`#0b0d10` canvas, `#6366f1` accent), a `40px` horizontal `TopBar`, and five side-by-side bottom OBS docks (`Sessions`, `Sources`, `Timing`, `Output & Guards`, `Controls`) beneath a relatively compact preview stage. While functional, the horizontal dock strip competed vertically with the live preview and hid full-height controls on `1280×800` screens.

Using the `html-mockup-lab` workflow, the owner evaluated five layout and palette directions and selected the **B-mono ("Canvas-First Floating Studio × Monochrome Atelier")** direction for Capture and the shared application navigation rail.

## Decisions

1. **Monochrome Atelier Design Tokens (`src/styles/tokens.css`)**:
   - Replaced the indigo accent system with a strict high-contrast monochrome palette: `#09090b` canvas, `#111113` surface, `#18181b` elevated surface, `#27272a`/`#3f3f46` borders, `#fafafa` ink & primary accent (`--color-accent`), and `#09090b` inverted ink on active fills (`--color-accent-ink`).
   - Reserved saturated semantic colors strictly for runtime meaning: Signal Vermilion (`#ff3b30` / `#2e1111`) for active recording tally/stop/cancel/errors, Emerald (`#22c55e`) for live/ready/dedupe status, and Amber (`#f59e0b`) for pause/wait warnings.
   - Updated secondary views (`ExportView`, `RegionCropModal`) to pair `bg-accent` with `text-accent-ink` so active controls maintain crisp contrast across the app.

2. **`56px` Left Icon Rail (`src/components/NavRail.tsx`)**:
   - Replaced the horizontal `TopBar` with a compact `56px` (`w-14`) vertical navigation rail (`Cap`, `Exp`, `GIF`, `Join`, `Cfg`), freeing full vertical viewport height for the Capture stage and right configuration sheet while keeping live export progress and capture state (`REC`, `PAUSE`, `WAIT`, `HIB`, `ARM`, `v0.6`) anchored at the bottom.

3. **Canvas-First Live Preview Stage & Floating Studio Command Pill (`LivePreviewStage.tsx`, `CaptureView.tsx`)**:
   - Maximized the `LivePreviewStage` canvas with floating top-left status/elapsed/source and top-right zoom/FPS/snapshot/preview-toggle glass pills, plus a centered floating bottom command dock containing clickable quick-summary chips (`Source`, `Interval`, `Format & Cap`, `Guards`, `Activity Log` popover) and primary transport CTAs (`Start Capture` / `Resume Session` / `Arm Schedule` when idle; `Pause`/`Stop`/`Resume`/`Disarm`/`Cancel` when active).

4. **Adaptive Right Sheet (`Setup | Timing | Output & Guards` -> `Live Telemetry`)**:
   - When `idle`, a `336px` right sheet provides `Setup` (`Session`, embedded `MonitorSelector`, and `Quick Timing & Output` summary card), `Timing` (embedded `TimingPanel`), and `Output & Guards` (embedded `OptimizationsPanel`) tabs plus a `Folder | Export Last | Settings` footer.
   - When active (`!isIdle`), the sheet slims to `280px` and switches to `Live Telemetry` (4-tile `Frames` / `Elapsed` / `Disk Size` / `Skipped` KPI grid, status detail banner, locked `Active Profile`, and always-visible live `Activity Log`).

## Consequences

- Zero Rust backend or Tauri IPC signature changes; all existing capture engines, persistent session sources, region overlays, system tray, and hotkeys work unchanged.
- `ExportView` retains its M2 4-dock workspace layout under the Monochrome Atelier token palette until its dedicated layout promotion is requested.
