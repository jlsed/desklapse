# ADR 0014: Hybrid Step-Flow Workbench & Active Render Deck Export Layout

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

In `v0.6.0` (ADR 0013), DeskLapse adopted the Monochrome Atelier palette, the `56px` left `NavRail`, and the Canvas-First Capture redesign, while `ExportView` still used the M2 4-column OBS dock layout (`ObsDock` row + draggable horizontal splitter + bottom status bar). Because Export requires scrubbing/trimming frames, picking sources/tracks, configuring timing/encoding/output parameters, and monitoring live batch FFmpeg renders, a Capture-style floating dock would obscure controls that need simultaneous comparison.

Using the `html-mockup-lab` workflow across five Monochrome Export directions (`E1`–`E5`), the owner selected a hybrid of **Direction 2 (Step-Flow Workbench)** for idle configuration and **Direction 4 (Render Queue & Batch Studio)** during active encoding.

## Decisions

1. **Idle Configuration — Step-Flow Workbench (`E2`)**:
   - Replaced the horizontal `ObsDock` splitter grid and bottom telemetry footer with a slim `46px` top **Export Pipeline** command bar containing the source/track breadcrumb, a centered live summary pill (`dimensions · frame count · resulting duration (speedup) · codec .container`), an `FFmpeg Log (N)` toggle, and the primary stark-white CTA (`Export Timelapse` / `Export N Tracks`).
   - Organized the workspace into a 2-row Bento grid tailored for `1280×800` viewports without horizontal overflow:
     - **Top row**: Scrubber preview canvas with a monochrome visual trim range track + accessible range scrubber and compact inline `In`/`Out`/zoom controls (`ExportPreviewStage.tsx`), paired beside a fixed `312px` **1 · Source & Tracks** card (single/batch track switcher, 2-column track grid, `Browse Folder`, and recent recorded sessions).
     - **Bottom row**: Three equal-width step cards (**2 · Timing, Scale & Overlay** including WYSIWYG timestamp toggle, **3 · Encoding** codec/container/CRF/speed, and **4 · Output & Summary** filename/directory/alerts/completion `Play Video` & `Reveal in Folder` actions).

2. **Active Encoding — Render Queue & Batch Studio (`E4`)**:
   - When `exportStatus.state` transitions to `preparing` or `encoding`, `ExportView` automatically switches to a locked 2×2 Bento render deck:
     - **Top-left**: `ExportPreviewStage` in `encodingMode` displaying the active track header (`Encoding Track X/Y · <Label>`), frame counter, framed preview with optional timestamp burn-in, and locked trim progress track.
     - **Top-right (`Active Render`)**: Hero progress percentage, `encodingFps` / speed rate, monochrome progress bar, `Encoded` / `Target Output` KPIs, `ETA`, and a full-width Signal Vermilion **Cancel Export** action.
     - **Bottom-left (`Batch Track Queue`)**: Multi-track status rows (`Done` / `Encoding` / `Queued` with source → target resolution arrows) plus a compact locked `Profile` strip.
     - **Bottom-right (`FFmpeg Console` / `Export Profile`)**: Live auto-scrolling monochrome `exportLogs` stream with a segmented `Profile` tab to inspect locked job parameters without interrupting the render.

## Consequences

- `ExportPreviewStage.tsx` supports both interactive scrubbing (`encodingMode={false}`) and locked render monitoring (`encodingMode={true}`) while retaining WYSIWYG timestamp overlay fetching, flipbook playback, and multi-track support.
- `ExportView.tsx` no longer imports `ObsDock` or relies on a draggable vertical splitter; all configuration cards stay visible within the viewport and automatically transition into dedicated render telemetry once an export starts.
- Zero Rust backend or Tauri IPC changes were required (`inspect_export_source`, `read_export_frame`, `get_export_frame_timestamp`, `start_export`, `cancel_export`, and `export:progress`/`export:log` events operate identically).
