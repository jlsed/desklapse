# ADR 0012: Persistent Session Sources (Amends ADR 0007, 0009, 0010)

- **Status**: Accepted
- **Date**: 2026-12-04

## Context

In ADR 0007, 0009, and 0010, DeskLapse stored only concrete open window handles (`SelectedWindowTarget { windowId, appName, title }`) and connected display keys inside `session.json`, while requiring at least one currently open window or connected display before starting capture. Users who record multi-day or multi-app workflows (for example, pixel art in Aseprite plus 3D modeling in Blender, or a secondary drawing tablet display that is plugged in intermittently) had to re-select sources on resume and could not start recording when a target app was not yet open or a display was temporarily disconnected.

## Decision

1. **Per-Source Pin Toggle & Session-Scoped Persistence (`PersistentSources`)**:
   - Each display and application row in the `Sources` dock (`MonitorSelector.tsx`) exposes a sibling pin toggle button (`Pin` / `PinOff`, distinct from the row selection button) storing `PersistentSources { monitors: PersistentMonitorSource[], apps: PersistentAppSource[] }` in `session.json` (`#[serde(default)]` for full backward compatibility).
   - Draft pins for a new session stay in React memory (`App.tsx`) rather than global `settings.json`, keeping pins scoped per session; selecting a session in **Resume Existing** automatically restores its `persistentSources` and switches `targetMode` when pins exist for that mode.
   - Pins follow the session's active `targetMode` (`windows` or `monitors`) rather than mixing displays and apps in a single session.

2. **App-Level Identity & Per-Tick Re-Binding (`resolve_persistent_app_binding`)**:
   - Pinned apps are matched case-insensitively by `app_name` rather than a specific window handle or title. Each pinned app maps to a single capture slot (`TrackedWindowSlot { persistent: true, .. }`) and a single `app_*` track in `Separate` mode.
   - On every tick (`capture_tracked_windows`), persistent slots re-resolve dynamically across all live windows of that app in strict priority: unoccluded pointer-action / foreground owner-chain windows -> focused non-minimized -> currently bound non-minimized -> first non-minimized in Z-order -> currently bound minimized -> first minimized -> unbound (`window_id = 0`, preventing stale handle collisions).
   - Starting a session with unopened pinned apps or disconnected pinned displays is allowed (`plan_window_capture`, `plan_monitor_capture`): capture starts and waits in `WaitingForWindow` (`"Waiting for pinned app(s) to open: ..."`) or `WaitingForDisplay` (`"Waiting for a pinned display to connect"`, even when `auto_pause_on_lock` is off), automatically resuming and logging when pinned apps open/close or pinned displays connect/disconnect.

3. **Targeted Privacy Guard Relaxation & Disconnected Display Placeholders**:
   - Pinning an app intentionally opts into capturing **any** window of that app (including newly opened sibling windows), so `plan_window_capture` omits windows belonging to pinned apps from `excluded_peer_ids`. Unpinned one-off window selections retain full ADR 0007 same-app peer privacy protection.
   - Disconnected pinned displays synthesize placeholder `MonitorInfo` entries from last-known geometry (`id: 0`) so `session.json` and `Separate`-mode `monitor_*` subfolders are provisioned deterministically.

## Consequences

- Resuming a session with pinned sources restores capture targets without manual reconfiguration, including apps or displays that are not yet active at resume time.
- Opening or focusing new windows of a pinned app mid-recording is captured seamlessly within the app's single timeline/track.
- Legacy `session.json` files deserialize with empty `PersistentSources` and behave identically to prior versions.
