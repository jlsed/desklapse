# ADR 0009: Multi-App Active-Focus & Action Capture (Amends ADR 0007)

- **Status**: Accepted
- **Date**: 2026-11-22

## Context

In ADR 0007, selecting 2 or more application windows (`CaptureTargetMode::Windows`) defaulted to compositing all visible selected windows into one Z-ordered bounding-box canvas (`Stitched Composite`) or recording every selected window simultaneously every tick (`Separate Subfolders`). When users work across two or more selected apps (for example an IDE on one monitor and a browser or reference viewer on another, or overlapping windows), capturing unfocused apps produces idle duplicates or large dark letterboxed composites instead of following whichever selected app the user is actually working in.

## Decision

1. **Single Active App Selection for 2+ Selected Windows (`WindowSelectionMode`)**:
   - Single-window capture (`slots.len() == 1`) retains `WindowSelectionMode::AllVisible` unchanged.
   - When 2 or more windows are selected (`slots.len() >= 2`):
     - **Recording (`CaptureManager`)** uses `WindowSelectionMode::ActiveOnlyStrict`: captures **only** the single selected app where the user is currently focused or actively performing pointer actions.
     - **Live Preview (`PreviewManager`)** uses `WindowSelectionMode::ActiveOrFrontmost`: shows the currently active/focused selected app, falling back to the frontmost visible selected window so preview remains visible while DeskLapse itself has focus.

2. **Cross-Platform Active App Resolution Priority & Privacy Guards**:
   - `resolve_active_window_live_index` resolves the single active selected window in strict priority order:
     1. **Pointer action over an unoccluded selected window**: On Windows, `WindowActivityTracker` tracks cursor position via `GetCursorPos` + mouse buttons via `GetAsyncKeyState` (`VK_LBUTTON`, `VK_RBUTTON`, `VK_MBUTTON`). When cursor displacement meets `CURSOR_ACTION_THRESHOLD_PX` (`6` px Manhattan distance) or a button is pressed, `WindowFromPoint` + `GetAncestor` (`GA_ROOT`, `GA_ROOTOWNER`) resolves the hit chain; if the topmost hit belongs to an unselected or excluded window, pointer matching is skipped so hovering/clicking an occluding unselected app never pierces through to a background selected window.
     2. **Focused / foreground window & owner chain**: Checks `GetForegroundWindow` + `GA_ROOT`/`GA_ROOTOWNER` on Windows (and cross-platform `xcap::Window::is_focused()` ordered top-to-bottom in Z-order on macOS/Linux X11), plus a privacy-safe unique-PID transient popup/dialog fallback that refuses to match whenever `excluded_peer_ids` or any unselected non-minimized sibling window shares that PID.
   - In `ActiveOnlyStrict`, when focus and pointer activity leave all selected windows (e.g., clicking Discord, the Desktop, or DeskLapse), `capture_tracked_windows` returns `WindowCaptureTick::Waiting` (`"Waiting for a selected app to be focused"`), transitioning to `CaptureState::WaitingForWindow`, pausing elapsed duration, and polling at up to `500 ms` (`WINDOW_WAIT_POLL_SLICE`) for fast resume on refocus.

3. **Output Modes & Export Compatibility Without Schema Breakage**:
   - Keep `MultiMonitorMode` (`stitched` / `separate`) in `settings.json` and `session.json` to preserve full backward compatibility:
     - `Single Timeline` (`MultiMonitorMode::Stitched` in UI for 2+ Apps): saves only the active app's frame per tick directly to `<session_dir>/frame_NNNNNN.<ext>`.
     - `Separate Subfolders` (`MultiMonitorMode::Separate`): routes each captured frame into the active app's `<session_dir>/app_<idx>_<sanitized_app_name>/frame_NNNNNN.<ext>`, with `ExportManager::start_export` automatically skipping empty unvisited tracks during batch export rather than aborting.

## Consequences

- Multi-app timelapses track only where the user is actively focused or interacting, eliminating multi-window letterboxing and idle background captures.
- Recording automatically pauses when switching to unselected apps or DeskLapse itself, keeping elapsed time and frame sequences focused solely on selected work.
- Existing `settings.json`, `session.json`, and `Displays` mode (`Stitched Composite` / `Separate Subfolders`) remain 100% compatible.
