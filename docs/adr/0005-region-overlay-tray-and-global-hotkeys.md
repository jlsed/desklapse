# ADR-0005: Live Region Overlay, System Tray, and Global Hotkeys

- **Status**: Accepted
- **Date**: 2026-11-20

## Context

Users need to select a specific screen area directly on their desktop, leave DeskLapse running silently in the background via a system tray without WebView rendering overhead, and trigger Pause/Resume or Stop via system-wide shortcuts — all across Windows, macOS, and Linux (X11 and Wayland) where display server capabilities differ significantly.

## Decision

1. **Per-monitor native-DPI region overlay (with Wayland fallback)**:
   - Spawn per-monitor borderless transparent overlay window(s) for drag-selecting a region directly over the live desktop, and destroy the overlay window(s) immediately upon selection or cancellation so idle overhead remains zero.
   - Constrain a region selection to a single monitor so capture ticks call `xcap::Monitor::capture_region(...)` directly without mixed-DPI cross-monitor stitching overhead.
   - On Linux Wayland (where apps cannot freely position fullscreen transparent overlays across monitors), automatically fall back to an in-app preview crop selector.

2. **System tray with Close/Minimize-to-tray**:
   - Provide a persistent system tray icon with menu controls (`Show`, `Pause`/`Resume`, `Stop`, `Quit`).
   - Closing or minimizing the main window hides the WebView and halts preview thumbnail refreshes while the Rust capture pipeline runs silently in the background; `Quit` stops capture cleanly and flushes pending frames and `session.json` before exit.

3. **Global keyboard shortcuts with graceful Wayland fallback**:
   - Register configurable global hotkeys (`Pause/Resume`, `Stop`) via `tauri-plugin-global-shortcut` on Windows, macOS, and Linux X11, degrading gracefully to a non-fatal no-op with clear UI status on Linux Wayland.

## Consequences

- **Positive**: Fast, crisp HiDPI region selection, near-zero background CPU/RAM usage when hidden to tray, and consistent cross-platform behavior respecting Wayland security boundaries.
- **Trade-off**: Single-monitor region constraint trades cross-bezel region spans for native-DPI simplicity and fast pixel-region capture; Wayland users rely on in-app crop and tray/UI controls instead of global overlays and system-wide hotkeys.
