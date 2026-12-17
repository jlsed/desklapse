import { useMemo, useState } from "react";
import {
  AppWindow,
  Crop,
  Eye,
  EyeOff,
  Layers,
  Monitor,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  buildEffectiveMonitorKeys,
  buildEffectiveWindowTargets,
  isAppPinned,
  isMonitorPinned,
  isWindowBlocked,
  pinnedAppsNotRunning,
  pinnedMonitorsDisconnected,
} from "../lib/persistentSources";
import { regionsEqual } from "../lib/sessionSize";
import type {
  CaptureRegion,
  CaptureTargetMode,
  MonitorInfo,
  MultiMonitorMode,
  PersistentMonitorSource,
  PersistentSources,
  SelectedWindowTarget,
  WindowInfo,
} from "../lib/tauri";
import { ObsDock } from "./ObsDock";

interface MonitorSelectorProps {
  monitors: MonitorInfo[];
  selectedMonitors: string[];
  windows: WindowInfo[];
  selectedWindows: SelectedWindowTarget[];
  blockedWindows?: SelectedWindowTarget[];
  pinnedSources: PersistentSources;
  windowCaptureSupported: boolean;
  windowCaptureNotice: string | null;
  multiMonitorMode: MultiMonitorMode;
  targetMode: CaptureTargetMode;
  region: CaptureRegion | null;
  regionNotice: string | null;
  disabled: boolean;
  lockOutputLayout?: boolean;
  savedSessionRegion?: CaptureRegion | null;
  refreshing: boolean;
  windowsRefreshing: boolean;
  embedded?: boolean;
  className?: string;
  onToggleMonitor: (deviceName: string) => void;
  onToggleWindow: (window: WindowInfo) => void;
  onClearWindows: () => void;
  onTogglePinApp: (appName: string) => void;
  onTogglePinMonitor: (source: MonitorInfo | PersistentMonitorSource) => void;
  onChangeMultiMonitorMode: (mode: MultiMonitorMode) => void;
  onChangeTargetMode: (mode: CaptureTargetMode) => void;
  onOpenRegionOverlay: () => void;
  onOpenRegionCropModal: () => void;
  onClearRegion: () => void;
  onRestoreSessionRegion?: () => void;
  onRefresh: () => void;
  onRefreshWindows: () => void;
}

function isWindowSelected(
  win: WindowInfo,
  selectedWindows: SelectedWindowTarget[],
): boolean {
  return selectedWindows.some(
    (s) =>
      s.windowId === win.id ||
      (s.windowId === 0 &&
        s.appName.toLowerCase() === win.appName.toLowerCase() &&
        s.title.toLowerCase() === win.title.toLowerCase()),
  );
}

export function MonitorSelector({
  monitors,
  selectedMonitors,
  windows,
  selectedWindows,
  blockedWindows = [],
  pinnedSources,
  windowCaptureSupported,
  windowCaptureNotice,
  multiMonitorMode,
  targetMode,
  region,
  regionNotice,
  disabled,
  lockOutputLayout = false,
  savedSessionRegion = null,
  refreshing,
  windowsRefreshing,
  embedded = false,
  className = "",
  onToggleMonitor,
  onToggleWindow,
  onClearWindows,
  onTogglePinApp,
  onTogglePinMonitor,
  onChangeMultiMonitorMode,
  onChangeTargetMode,
  onOpenRegionOverlay,
  onOpenRegionCropModal,
  onClearRegion,
  onRestoreSessionRegion,
  onRefresh,
  onRefreshWindows,
}: MonitorSelectorProps) {
  const [windowFilter, setWindowFilter] = useState<string>("");

  const effectiveSelectedMonitors = useMemo(
    () =>
      buildEffectiveMonitorKeys(selectedMonitors, pinnedSources.monitors),
    [selectedMonitors, pinnedSources.monitors],
  );

  const effectiveSelectedWindows = useMemo(
    () =>
      buildEffectiveWindowTargets(
        selectedWindows,
        pinnedSources.apps,
        windows,
        blockedWindows,
      ),
    [selectedWindows, pinnedSources.apps, windows, blockedWindows],
  );

  const activeBlockedCount = useMemo(
    () =>
      windows.filter(
        (win) =>
          isAppPinned(pinnedSources, win.appName) &&
          isWindowBlocked(win, blockedWindows),
      ).length,
    [windows, pinnedSources, blockedWindows],
  );

  const offlinePinnedApps = useMemo(
    () => pinnedAppsNotRunning(pinnedSources, windows),
    [pinnedSources, windows],
  );

  const disconnectedPinnedMonitors = useMemo(
    () => pinnedMonitorsDisconnected(pinnedSources, monitors),
    [pinnedSources, monitors],
  );

  const showMultiMonitorMode =
    targetMode === "monitors" && effectiveSelectedMonitors.length > 1;
  const showMultiWindowMode =
    targetMode === "windows" && effectiveSelectedWindows.length > 1;
  const showMultiOutputMode = showMultiMonitorMode || showMultiWindowMode;

  const regionMonitor = region
    ? monitors.find((m) => m.deviceName === region.monitorDeviceName) ?? null
    : null;

  const filteredOfflinePinnedApps = useMemo(() => {
    const query = windowFilter.trim().toLowerCase();
    if (!query) return offlinePinnedApps;
    return offlinePinnedApps.filter((app) =>
      app.appName.toLowerCase().includes(query),
    );
  }, [offlinePinnedApps, windowFilter]);

  const filteredWindows = useMemo(() => {
    const query = windowFilter.trim().toLowerCase();
    if (!query) return windows;
    return windows.filter(
      (win) =>
        win.appName.toLowerCase().includes(query) ||
        win.title.toLowerCase().includes(query),
    );
  }, [windows, windowFilter]);

  const totalWindowsCount = windows.length + offlinePinnedApps.length;
  const totalMonitorsCount =
    monitors.length + disconnectedPinnedMonitors.length;

  const badgeText =
    targetMode === "region"
      ? region
        ? `${region.width}×${region.height}`
        : "Area"
      : targetMode === "windows"
        ? windowCaptureSupported
          ? `${effectiveSelectedWindows.length}/${totalWindowsCount}`
          : "N/A"
        : `${effectiveSelectedMonitors.length}/${totalMonitorsCount}`;

  const hasActivePinsInMode =
    (targetMode === "windows" && pinnedSources.apps.length > 0) ||
    (targetMode === "monitors" && pinnedSources.monitors.length > 0);

  const isWindowsMode = targetMode === "windows";
  const activeRefreshSpin = isWindowsMode ? windowsRefreshing : refreshing;

  const modeSwitcher = (
    <div
      role="group"
      aria-label="Capture Target Mode"
      className={
        embedded
          ? "grid grid-cols-3 gap-0.5 rounded-[5px] border border-border bg-surface p-0.5"
          : "flex items-center gap-0.5 rounded border border-border bg-canvas p-0.5"
      }
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={targetMode === "monitors"}
        onClick={() => onChangeTargetMode("monitors")}
        className={`rounded-xs px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
          targetMode === "monitors"
            ? "bg-accent text-accent-ink font-bold"
            : "text-ink-muted hover:text-ink"
        }`}
      >
        Displays
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={targetMode === "windows"}
        onClick={() => onChangeTargetMode("windows")}
        className={`rounded-xs px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
          targetMode === "windows"
            ? "bg-accent text-accent-ink font-bold"
            : "text-ink-muted hover:text-ink"
        }`}
      >
        Apps
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={targetMode === "region"}
        onClick={() => onChangeTargetMode("region")}
        className={`rounded-xs px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
          targetMode === "region"
            ? "bg-accent text-accent-ink font-bold"
            : "text-ink-muted hover:text-ink"
        }`}
      >
        Specific Area
      </button>
    </div>
  );

  const refreshButton = (
    <button
      type="button"
      onClick={isWindowsMode ? onRefreshWindows : onRefresh}
      disabled={disabled || activeRefreshSpin}
      aria-label={isWindowsMode ? "Refresh Apps" : "Refresh Displays"}
      title={isWindowsMode ? "Refresh Apps" : "Refresh Displays"}
      className="inline-flex shrink-0 items-center gap-1 rounded border border-border-strong bg-surface-elevated px-2 py-0.5 text-[10px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
    >
      <RefreshCw
        className={`h-3 w-3 ${activeRefreshSpin ? "animate-spin" : ""}`}
        aria-hidden="true"
      />
      <span>Refresh</span>
    </button>
  );

  const footer = (
    <>
      {modeSwitcher}
      {refreshButton}
    </>
  );

  const bodyContent = (
    <>
      {embedded && (
        <>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold tracking-wider text-ink-muted uppercase">
              Capture Sources
            </span>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[10.5px] text-ink">
                {badgeText}
              </span>
              {refreshButton}
            </div>
          </div>
          <div className="mb-2">{modeSwitcher}</div>
        </>
      )}

      <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-ink-muted">
        <p className="min-w-0 truncate">
          {targetMode === "region"
            ? region
              ? `Area on ${region.monitorFriendlyName}: ${region.width}×${region.height} at (${region.x}, ${region.y})`
              : "Select a specific screen area to capture."
            : targetMode === "windows"
              ? !windowCaptureSupported
                ? "Application window capture unavailable"
                : totalWindowsCount === 0
                  ? windowsRefreshing
                    ? "Scanning open windows..."
                    : "No open application windows detected."
                  : `${effectiveSelectedWindows.length} of ${totalWindowsCount} window${totalWindowsCount === 1 ? "" : "s"} selected${activeBlockedCount > 0 ? ` · ${activeBlockedCount} blocked` : ""}`
              : totalMonitorsCount === 0
                ? "Detecting connected displays..."
                : `${effectiveSelectedMonitors.length} of ${totalMonitorsCount} display${totalMonitorsCount === 1 ? "" : "s"} selected`}
        </p>

        {targetMode === "windows" &&
          windowCaptureSupported &&
          selectedWindows.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={onClearWindows}
              className="shrink-0 text-[10px] font-medium text-ink-subtle underline hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              Clear
            </button>
          )}
      </div>

      {targetMode === "region" ? (
        <div className="space-y-2.5">
          {regionNotice && (
            <p className="rounded border border-border-strong bg-surface-elevated px-2.5 py-1.5 text-[11px] text-ink">
              {regionNotice}
            </p>
          )}

          <div className="space-y-2.5 rounded-md border border-border bg-canvas/60 p-2.5">
            <div className="flex items-start gap-2.5">
              <div className="relative aspect-video w-20 shrink-0 overflow-hidden rounded border border-border-strong bg-surface-elevated">
                {regionMonitor?.thumbnailDataUrl ? (
                  <img
                    src={regionMonitor.thumbnailDataUrl}
                    alt={`${regionMonitor.friendlyName} region preview`}
                    className="h-full w-full object-fill opacity-70"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-ink-subtle">
                    <Crop className="h-4 w-4" aria-hidden="true" />
                  </div>
                )}

                {region && regionMonitor && (
                  <div
                    style={{
                      left: `${(region.x / Math.max(1, regionMonitor.width)) * 100}%`,
                      top: `${(region.y / Math.max(1, regionMonitor.height)) * 100}%`,
                      width: `${(region.width / Math.max(1, regionMonitor.width)) * 100}%`,
                      height: `${(region.height / Math.max(1, regionMonitor.height)) * 100}%`,
                    }}
                    className="pointer-events-none absolute border border-ink bg-accent/25"
                  />
                )}
              </div>

              <div className="min-w-0 flex-1">
                {region ? (
                  <>
                    <p className="truncate text-xs font-medium text-ink">
                      {region.monitorFriendlyName}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                      {region.width} × {region.height} px · origin ({region.x},{" "}
                      {region.y})
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-ink-subtle">
                      {region.monitorDeviceName}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-xs font-medium text-ink">
                      No Area Selected
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-muted">
                      Drag directly over your desktop or crop on preview.
                    </p>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={disabled || monitors.length === 0}
                onClick={onOpenRegionOverlay}
                className="inline-flex items-center gap-1 rounded bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Crop className="h-3 w-3" aria-hidden="true" />
                Pick Area on Screen
              </button>
              <button
                type="button"
                disabled={disabled || monitors.length === 0}
                onClick={onOpenRegionCropModal}
                className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                Crop on Preview
              </button>
              {region && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onClearRegion}
                  aria-label="Clear selected area"
                  className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface-elevated px-2 py-1 text-[11px] text-ink-muted hover:bg-surface-hover hover:text-ink disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  Clear
                </button>
              )}
              {savedSessionRegion &&
                onRestoreSessionRegion &&
                !regionsEqual(region, savedSessionRegion) && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={onRestoreSessionRegion}
                    className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Crop className="h-3 w-3" aria-hidden="true" />
                    Restore Saved Area ({savedSessionRegion.width}×{savedSessionRegion.height})
                  </button>
                )}
            </div>
          </div>
        </div>
      ) : targetMode === "windows" ? (
        !windowCaptureSupported ? (
          <div className="rounded-md border border-warn/40 bg-amber-950/30 px-3 py-2.5 text-[11px] text-amber-200">
            <p className="font-semibold">App Window Capture Unavailable</p>
            <p className="mt-1 leading-relaxed text-amber-100/90">
              {windowCaptureNotice ??
                "Application window enumeration is unsupported in this display session. Switch to Displays or Specific Area."}
            </p>
          </div>
        ) : windows.length === 0 && offlinePinnedApps.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded border border-dashed border-border-strong bg-canvas/50 py-6 text-center">
            <AppWindow className="h-6 w-6 text-ink-subtle" aria-hidden="true" />
            <p className="mt-1.5 text-xs text-ink-muted">
              {windowsRefreshing
                ? "Scanning open windows..."
                : "No open application windows detected."}
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {windows.length > 0 && (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-ink-subtle"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  aria-label="Filter open apps"
                  value={windowFilter}
                  onChange={(e) => setWindowFilter(e.target.value)}
                  placeholder="Filter open apps..."
                  className="w-full rounded border border-border-strong bg-canvas py-1 pr-6 pl-6 text-[11px] text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
                />
                {windowFilter && (
                  <button
                    type="button"
                    aria-label="Clear app filter"
                    onClick={() => setWindowFilter("")}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-ink-subtle hover:text-ink"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {filteredOfflinePinnedApps.length === 0 &&
            filteredWindows.length === 0 ? (
              <p className="rounded border border-dashed border-border bg-canvas/50 py-4 text-center text-[11px] text-ink-muted">
                No windows match your filter.
              </p>
            ) : (
              <div className="space-y-1">
                {filteredOfflinePinnedApps.map((app) => (
                  <div
                    key={`pinned-app-${app.appName.toLowerCase()}`}
                    className="flex items-center gap-1 rounded border border-ink/70 bg-surface-elevated pr-1 text-ink"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5">
                      <AppWindow
                        className="h-3.5 w-3.5 shrink-0 text-ink"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-ink">
                            {app.appName}
                          </span>
                          <span className="shrink-0 rounded bg-accent px-1 py-0.5 text-[9px] font-bold tracking-wide text-accent-ink uppercase">
                            Not running
                          </span>
                        </div>
                        <p className="truncate text-[10px] text-ink-subtle">
                          Will capture automatically when opened
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={true}
                      aria-label="Unpin source"
                      title={`Unpin ${app.appName}`}
                      onClick={() => onTogglePinApp(app.appName)}
                      className="shrink-0 rounded p-1.5 text-ink transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Pin
                        className="h-3.5 w-3.5 fill-current"
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                ))}

                {filteredWindows.map((win) => {
                  const pinned = isAppPinned(pinnedSources, win.appName);
                  const blocked = pinned && isWindowBlocked(win, blockedWindows);
                  const selected = pinned
                    ? !blocked
                    : isWindowSelected(win, selectedWindows);
                  return (
                    <div
                      key={win.id}
                      className={`flex items-center gap-1 rounded border pr-1 transition-colors ${
                        selected
                          ? "border-ink bg-surface-elevated text-ink"
                          : "border-border bg-surface text-ink-muted hover:border-border-strong hover:bg-surface-hover hover:text-ink"
                      }`}
                    >
                      <button
                        type="button"
                        disabled={disabled}
                        aria-pressed={selected}
                        title={
                          blocked
                            ? `Unblock this window (pinned ${win.appName} may capture it)`
                            : pinned
                              ? `Block this ${win.appName} window from capture`
                              : `${win.appName} — ${win.title}`
                        }
                        onClick={() => onToggleWindow(win)}
                        className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2 py-1.5 text-left disabled:cursor-not-allowed disabled:opacity-80"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <AppWindow
                            className={`h-3.5 w-3.5 shrink-0 ${
                              selected ? "text-ink" : "text-ink-subtle"
                            }`}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-medium text-ink">
                                {win.appName}
                              </span>
                              {pinned && (
                                <span className="shrink-0 rounded bg-accent px-1 py-0.5 text-[9px] font-bold tracking-wide text-accent-ink uppercase">
                                  Pinned
                                </span>
                              )}
                              {blocked && (
                                <span className="shrink-0 rounded border border-border-strong bg-canvas px-1 py-0.5 text-[9px] font-semibold tracking-wide text-ink-muted uppercase">
                                  Blocked
                                </span>
                              )}
                              {win.isMinimized && (
                                <span className="shrink-0 rounded bg-amber-950/60 px-1 py-0.5 text-[9px] font-semibold tracking-wide text-amber-200 uppercase">
                                  Minimized
                                </span>
                              )}
                            </div>
                            <p className="truncate text-[10px] text-ink-subtle">
                              {win.title}
                              {!win.isMinimized && (
                                <span className="font-mono">
                                  {" "}
                                  · {win.width}×{win.height}
                                </span>
                              )}
                            </p>
                          </div>
                        </div>

                        {selected ? (
                          <Eye
                            className="h-3.5 w-3.5 shrink-0 text-ink"
                            aria-hidden="true"
                          />
                        ) : (
                          <EyeOff
                            className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                            aria-hidden="true"
                          />
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={disabled}
                        aria-pressed={pinned}
                        aria-label={pinned ? "Unpin source" : "Pin source"}
                        title={
                          pinned
                            ? `Unpin ${win.appName}`
                            : `Pin ${win.appName} (captures any window of this app across sessions)`
                        }
                        onClick={() => onTogglePinApp(win.appName)}
                        className={`shrink-0 rounded p-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                          pinned
                            ? "text-ink hover:bg-surface-hover"
                            : "text-ink-subtle hover:bg-surface-hover hover:text-ink"
                        }`}
                      >
                        {pinned ? (
                          <Pin
                            className="h-3.5 w-3.5 fill-current"
                            aria-hidden="true"
                          />
                        ) : (
                          <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )
      ) : monitors.length === 0 && disconnectedPinnedMonitors.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded border border-dashed border-border-strong bg-canvas/50 py-6 text-center">
          <Monitor className="h-6 w-6 text-ink-subtle" aria-hidden="true" />
          <p className="mt-1.5 text-xs text-ink-muted">
            {refreshing ? "Scanning displays..." : "No monitors detected yet."}
          </p>
        </div>
      ) : (
        <div className="space-y-1">
          {disconnectedPinnedMonitors.map((mon) => (
            <div
              key={`pinned-mon-${mon.deviceName}`}
              className="flex items-center gap-1 rounded border border-ink/70 bg-surface-elevated pr-1 text-ink"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5">
                <Monitor
                  className="h-3.5 w-3.5 shrink-0 text-ink"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-ink">
                      {mon.friendlyName}
                    </span>
                    <span className="shrink-0 rounded bg-accent px-1 py-0.5 text-[9px] font-bold tracking-wide text-accent-ink uppercase">
                      Disconnected
                    </span>
                  </div>
                  <p className="font-mono text-[10px] text-ink-subtle">
                    {mon.width > 0 && mon.height > 0
                      ? `${mon.width}×${mon.height} · `
                      : ""}
                    {mon.deviceName}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={disabled}
                aria-pressed={true}
                aria-label="Unpin source"
                title={`Unpin ${mon.friendlyName}`}
                onClick={() => onTogglePinMonitor(mon)}
                className="shrink-0 rounded p-1.5 text-ink transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Pin className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              </button>
            </div>
          ))}

          {monitors.map((monitor) => {
            const pinned = isMonitorPinned(pinnedSources, monitor.deviceName);
            const selected =
              pinned || selectedMonitors.includes(monitor.deviceName);
            const scalePercent = Math.round(monitor.scaleFactor * 100);
            return (
              <div
                key={monitor.deviceName}
                className={`flex items-center gap-1 rounded border pr-1 transition-colors ${
                  selected
                    ? "border-ink bg-surface-elevated text-ink"
                    : "border-border bg-surface text-ink-muted hover:border-border-strong hover:bg-surface-hover hover:text-ink"
                }`}
              >
                <button
                  type="button"
                  disabled={disabled || pinned}
                  aria-pressed={selected}
                  title={
                    pinned
                      ? `${monitor.friendlyName} is pinned to this session. Unpin to deselect.`
                      : monitor.friendlyName
                  }
                  onClick={() => onToggleMonitor(monitor.deviceName)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2 py-1.5 text-left disabled:cursor-not-allowed disabled:opacity-80"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Monitor
                      className={`h-3.5 w-3.5 shrink-0 ${
                        selected ? "text-ink" : "text-ink-subtle"
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-ink">
                          {monitor.friendlyName}
                        </span>
                        {pinned && (
                          <span className="shrink-0 rounded bg-accent px-1 py-0.5 text-[9px] font-bold tracking-wide text-accent-ink uppercase">
                            Pinned
                          </span>
                        )}
                        {monitor.isPrimary && (
                          <span className="shrink-0 rounded bg-surface-elevated px-1 py-0.5 text-[9px] font-semibold tracking-wide text-ink-muted uppercase">
                            Primary
                          </span>
                        )}
                      </div>
                      <p className="font-mono text-[10px] text-ink-subtle">
                        {monitor.width}×{monitor.height} · {scalePercent}%
                      </p>
                    </div>
                  </div>

                  {selected ? (
                    <Eye
                      className="h-3.5 w-3.5 shrink-0 text-ink"
                      aria-hidden="true"
                    />
                  ) : (
                    <EyeOff
                      className="h-3.5 w-3.5 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                  )}
                </button>

                <button
                  type="button"
                  disabled={disabled}
                  aria-pressed={pinned}
                  aria-label={pinned ? "Unpin source" : "Pin source"}
                  title={
                    pinned
                      ? `Unpin ${monitor.friendlyName}`
                      : `Pin ${monitor.friendlyName} to this session`
                  }
                  onClick={() => onTogglePinMonitor(monitor)}
                  className={`shrink-0 rounded p-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    pinned
                      ? "text-ink hover:bg-surface-hover"
                      : "text-ink-subtle hover:bg-surface-hover hover:text-ink"
                  }`}
                >
                  {pinned ? (
                    <Pin
                      className="h-3.5 w-3.5 fill-current"
                      aria-hidden="true"
                    />
                  ) : (
                    <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {hasActivePinsInMode && (
        <p className="mt-2 text-[10px] leading-snug text-ink-subtle">
          {targetMode === "windows"
            ? "Pinned sources are saved with this session and picked up automatically when they open or connect. Click a pinned app's window to block it — blocks apply to this setup only and are not saved with the session."
            : "Pinned sources are saved with this session and picked up automatically when they open or connect."}
        </p>
      )}

      {showMultiOutputMode && (
        <div className="mt-2.5 border-t border-border pt-2.5">
          <div className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 text-ink" aria-hidden="true" />
            <p className="text-[11px] font-semibold text-ink">
              {showMultiWindowMode
                ? "Multi-Window Output"
                : "Multi-Monitor Output"}
            </p>
          </div>

          {showMultiWindowMode && (
            <p className="mt-1 text-[10px] text-ink-subtle">
              Captures only the currently focused or active app; pauses while another app is in use.
            </p>
          )}
          {lockOutputLayout && (
            <p className="mt-1 text-[10px] text-ink-subtle">
              Folder layout stays locked to the resumed session.
            </p>
          )}

          <div
            role="group"
            aria-label={
              showMultiWindowMode
                ? "Multi-Window Output Mode"
                : "Multi-Monitor Output Mode"
            }
            className="mt-1.5 grid grid-cols-2 gap-1 rounded border border-border bg-canvas p-0.5"
          >
            <button
              type="button"
              disabled={disabled || lockOutputLayout}
              aria-pressed={multiMonitorMode === "stitched"}
              onClick={() => onChangeMultiMonitorMode("stitched")}
              className={`rounded-xs px-2 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                multiMonitorMode === "stitched"
                  ? "bg-accent text-accent-ink font-bold"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              {showMultiWindowMode ? "Single Timeline" : "Stitched Composite"}
            </button>
            <button
              type="button"
              disabled={disabled || lockOutputLayout}
              aria-pressed={multiMonitorMode === "separate"}
              onClick={() => onChangeMultiMonitorMode("separate")}
              className={`rounded-xs px-2 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                multiMonitorMode === "separate"
                  ? "bg-accent text-accent-ink font-bold"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              Separate Subfolders
            </button>
          </div>
        </div>
      )}
    </>
  );

  if (embedded) {
    return (
      <div className={`rounded-[7px] border border-border bg-canvas p-2.5 ${className}`}>
        {bodyContent}
      </div>
    );
  }

  return (
    <ObsDock
      title="Sources"
      headerRight={
        <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
          {badgeText}
        </span>
      }
      footer={footer}
      className={className}
    >
      {bodyContent}
    </ObsDock>
  );
}
