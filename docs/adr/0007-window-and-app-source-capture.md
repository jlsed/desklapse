# ADR 0007: Specific Application Window Source Capture

- **Status**: Accepted
- **Date**: 2026-11-21

## Context

Users often want to record a timelapse of only specific open applications (e.g., an IDE, browser profile, or 3D editor) without revealing desktop icons, notifications, chat apps, or unrelated windows on the rest of their monitor(s).

## Decision

1. **Third Source Target Mode (`CaptureTargetMode::Windows`)**:
   - Added `CaptureTargetMode::Windows` (`"windows"`) alongside `Monitors` and `Region` across settings (`CaptureSettings.selectedWindows`), session metadata (`SessionMetadata.windows`), live preview (`PreviewFrameRequest.selectedWindows`), and capture engine (`CaptureManager`).
   - Uses `xcap::Window::all()` and `xcap::Window::capture_image()` on Windows (`PrintWindow`), macOS (`CGWindowListCreateImage`), and Linux X11 to capture window contents directly even when other unselected windows overlap them.

2. **Handle-First Tracking with Privacy-Safe Peer Exclusion**:
   - Windows are selected as exact open window instances (`SelectedWindowTarget { windowId, appName, title }`).
   - During capture, `match_window_targets` matches first by exact OS `window_id` so normal title edits (tab switches, open filenames) continue tracking the exact window.
   - At session start, all currently open unselected window IDs are recorded in `excluded_peer_ids`. If a selected window closes and reopens, Pass 2 fallback may rebind to a newly created window of the same app, but will never capture an unselected sibling window that was open when recording started (e.g., Personal Chrome vs Work Chrome).

3. **Z-Order Compositing vs Separate Subfolders**:
   - When 2+ windows are selected, users choose between:
     - **Stitched Composite**: Captures are sorted by `live_index` descending (bottom-to-top Z-order) and composited onto a solid black canvas via `stitch_frames`, hiding the desktop and all unselected apps.
     - **Separate Subfolders**: Each tracked window writes into `<session_dir>/app_<idx>_<sanitized_app_name>/frame_NNNNNN.<ext>`.
   - Captured RGBA buffers pass through `normalize_window_alpha` so non-layered Win32 windows whose `PrintWindow` output leaves all alpha bytes `0` encode opaquely in PNG.

4. **Auto-Pause While Minimized or Closed (`CaptureState::WaitingForWindow`)**:
   - DeskLapse skips `capture_image()` on minimized or zero-sized windows.
   - When all selected windows are minimized or closed, the capture ticker pauses elapsed recording time, transitions to `CaptureState::WaitingForWindow` (`"Waiting for app"`), polls at up to `1s` slices, and automatically resumes capturing when any selected window becomes visible again.

5. **Linux Wayland Capability Guard**:
   - Wayland compositors disallow cross-app window enumeration/capture via X11/wlr protocols; `list_windows` and `CaptureManager::start` detect Wayland via `region::is_wayland_session()`, return `supported: false` with an explicit notice, and guide users to `Displays`, `Specific Area`, or X11.

## Consequences

- Window capture requires no new OS dependencies beyond the existing `xcap 0.9` crate.
- Legacy `settings.json` and `session.json` files remain 100% compatible via `#[serde(default)]`.
- Previewing minimized windows pauses cleanly without blank frames and resumes automatically on restore.
