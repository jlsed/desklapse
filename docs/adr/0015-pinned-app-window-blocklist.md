# ADR 0015: Per-Window Blocklist for Pinned Apps (Amends ADR 0012)

- **Status**: Accepted
- **Date**: 2026-12-17

## Context

Under ADR 0012, pinning an application (`PersistentAppSource`) intentionally opts into capturing **any** window of that application (omitting all windows of the pinned app from `excluded_peer_ids` and dynamically binding per tick via `resolve_persistent_app_binding`). In practice, users frequently run two or more windows of the same pinned application (for example, a Work Chrome window and a Personal Chrome window) and want to block a specific sensitive window from capture without giving up app-level pinning or automatically binding to sibling windows when reopening the app.

## Decision

1. **Apps-Mode Per-Window Blocklist (`CaptureSettings.blocked_windows`)**:
   - Store `blocked_windows: Vec<SelectedWindowTarget>` (`#[serde(default)]`) in `settings.json` alongside `selected_windows`, keeping blocklist entries scoped to local setup/settings rather than persisting them into `session.json`.
   - Reconcile `blocked_windows` against live windows on startup hydration and `Refresh Apps` (`reconcileSelectedWindows`) so closed windows drop automatically; on app restart, reconciliation falls back to exact `appName + title` matching, erring on the side of privacy if a new window shares the exact title.
   - Scope strictly to **Apps** mode (`CaptureTargetMode::Windows`); full-display masking in `Displays` mode is out of scope.

2. **Planner, Per-Tick Binding, Preview & Active-Focus Privacy (`windows.rs`, `preview.rs`)**:
   - `resolve_blocked_window_ids` resolves blocked targets to live window IDs (handle first, then exact case-insensitive `app_name` + `title`).
   - `plan_window_capture` drops blocked one-off selections, seeds `binding_reserved` with `blocked_ids` so pinned slots never bind a blocked window (falling back to unbound `window_id: 0` and reporting `"Waiting for an unblocked window of pinned app(s): ..."` when all live windows are blocked), and inserts all `blocked_ids` into `excluded_peer_ids` — explicitly amending ADR 0012 §3 for blocked windows of pinned apps.
   - `capture_tracked_windows` seeds per-tick `reserved_ids` with `excluded_peer_ids` so blocked windows remain excluded even when focused or receiving pointer actions.
   - Because blocked IDs live in `excluded_peer_ids`, `resolve_active_window_live_index` automatically treats a focused blocked window as an unselected foreground peer (`ActiveOnlyStrict` pauses into `WaitingForWindow`; `ActiveOrFrontmost` falls back to another eligible window; unique-PID transient popup fallback is suppressed).
   - `PreviewFrameRequest` carries `blockedWindows` so `capture_preview_jpeg` excludes blocked IDs on the live preview canvas as well.

3. **Sources Dock UX (`MonitorSelector.tsx`)**:
   - Window rows belonging to a pinned app remain enabled while idle (`disabled={configLocked}`) and reuse the row's `Eye` / `EyeOff` toggle to block or unblock that window, displaying a monochrome `Blocked` badge next to `Pinned` and a `· N blocked` count in the summary line.
   - The `Clear` action remains selections-only (`selectedWindows`) so one click cannot silently unblock a private window; unblocking requires clicking the row again or unpinning the app (which prunes that app's blocked entries via `togglePinnedApp`).

## Consequences

- Users can safely pin multi-window apps (browsers, IDEs, editors) while excluding private or off-task windows in one click without saving ephemeral window handles into `session.json`.
- Blocked windows behave identically to unselected peer windows under ADR 0009 Active-Focus privacy rules.
- Legacy `settings.json` and `session.json` files remain 100% backward compatible.
