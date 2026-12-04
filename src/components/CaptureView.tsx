import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Film,
  FolderOpen,
  History,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  formatBytes,
  formatDuration,
  formatInterval,
  formatTimestampShort,
} from "../lib/format";
import {
  buildEffectiveMonitorKeys,
  buildEffectiveWindowTargets,
  getSessionPinLabels,
  isMonitorPinned,
  sessionHasPins,
} from "../lib/persistentSources";
import {
  detectResumeSizeMismatch,
  getSessionLayoutMode,
  getSessionReferenceDimensions,
  regionsEqual,
} from "../lib/sessionSize";
import {
  pickOutputDirectory,
  type CaptureLogEntry,
  type CaptureRegion,
  type CaptureSettings,
  type CaptureStats,
  type MonitorInfo,
  type PersistentMonitorSource,
  type PersistentSources,
  type PreviewCapabilities,
  type SelectedWindowTarget,
  type SessionSummary,
  type WindowInfo,
} from "../lib/tauri";
import { LivePreviewStage } from "./LivePreviewStage";
import { MonitorSelector } from "./MonitorSelector";
import { ObsDock } from "./ObsDock";
import { OptimizationsPanel } from "./OptimizationsPanel";
import { RegionCropModal } from "./RegionCropModal";
import { TimingPanel } from "./TimingPanel";

interface CaptureViewProps {
  settings: CaptureSettings;
  monitors: MonitorInfo[];
  monitorsLoading: boolean;
  windows: WindowInfo[];
  windowsLoading: boolean;
  windowCaptureSupported: boolean;
  windowCaptureNotice: string | null;
  sessions: SessionSummary[];
  sessionsLoading: boolean;
  defaultSessionsDir: string | null;
  stats: CaptureStats;
  logs: CaptureLogEntry[];
  actionPending: boolean;
  error: string | null;
  regionCropOpen: boolean;
  regionNotice: string | null;
  previewActive: boolean;
  previewCapabilities: PreviewCapabilities;
  pinnedSources: PersistentSources;
  onUpdateSettings: (patch: Partial<CaptureSettings>) => void;
  onRefreshMonitors: () => void;
  onRefreshWindows: () => void;
  onToggleWindow: (window: WindowInfo) => void;
  onClearWindows: () => void;
  onTogglePinApp: (appName: string) => void;
  onTogglePinMonitor: (source: MonitorInfo | PersistentMonitorSource) => void;
  onRestoreSessionPins: (session: SessionSummary) => void;
  onRefreshSessions: () => void;
  onOpenRegionOverlay: () => void;
  onOpenRegionCropModal: () => void;
  onCloseRegionCropModal: () => void;
  onApplyRegion: (region: CaptureRegion) => void;
  onStartCapture: (options: {
    sessionName: string | null;
    resumeSessionDir: string | null;
  }) => void;
  onPauseCapture: () => void;
  onResumeCapture: () => void;
  onStopCapture: () => void;
  onOpenFolder: (path: string) => void;
  onExportSession: (sessionDir: string) => void;
  onOpenSettings: () => void;
  onClearLogs: () => void;
  onDismissError: () => void;
}

const DEFAULT_DOCKS_HEIGHT = 304;
const MIN_DOCKS_HEIGHT = 220;
const MAX_DOCKS_HEIGHT = 480;

export function CaptureView({
  settings,
  monitors,
  monitorsLoading,
  windows,
  windowsLoading,
  windowCaptureSupported,
  windowCaptureNotice,
  sessions,
  sessionsLoading,
  defaultSessionsDir,
  stats,
  logs,
  actionPending,
  error,
  regionCropOpen,
  regionNotice,
  previewActive,
  previewCapabilities,
  pinnedSources,
  onUpdateSettings,
  onRefreshMonitors,
  onRefreshWindows,
  onToggleWindow,
  onClearWindows,
  onTogglePinApp,
  onTogglePinMonitor,
  onRestoreSessionPins,
  onRefreshSessions,
  onOpenRegionOverlay,
  onOpenRegionCropModal,
  onCloseRegionCropModal,
  onApplyRegion,
  onStartCapture,
  onPauseCapture,
  onResumeCapture,
  onStopCapture,
  onOpenFolder,
  onExportSession,
  onOpenSettings,
  onClearLogs,
  onDismissError,
}: CaptureViewProps) {
  const [sessionMode, setSessionMode] = useState<"new" | "resume">("new");
  const [sessionName, setSessionName] = useState<string>("");
  const [selectedResumeDir, setSelectedResumeDir] = useState<string>("");
  const [sizeWarningOpen, setSizeWarningOpen] = useState<boolean>(false);
  const [logsExpanded, setLogsExpanded] = useState<boolean>(false);
  const [liveTickOffsetMs, setLiveTickOffsetMs] = useState<number>(0);
  const [docksHeight, setDocksHeight] = useState<number>(DEFAULT_DOCKS_HEIGHT);
  const [previewMetrics, setPreviewMetrics] = useState<{
    fps: number | null;
    enabled: boolean;
    targetFps: number;
  }>({
    fps: null,
    enabled: previewCapabilities.realTimeSupported,
    targetFps: previewCapabilities.defaultFps,
  });

  const dragStateRef = useRef<{ startY: number; startHeight: number } | null>(
    null,
  );
  const restoredPinsDirRef = useRef<string | null>(null);

  const isIdle = stats.state === "idle";
  const isScheduled = stats.state === "scheduled";
  const isCountdown = stats.state === "countdown";
  const isCapturing = stats.state === "capturing";
  const isPaused = stats.state === "paused";
  const isWaitingDisplay = stats.state === "waitingForDisplay";
  const isWaitingWindow = stats.state === "waitingForWindow";
  const isHibernating = stats.state === "hibernating";
  const configLocked = !isIdle;

  const handleMeasuredFpsChange = useCallback(
    (fps: number | null, enabled: boolean, targetFps: number) => {
      setPreviewMetrics({ fps, enabled, targetFps });
    },
    [],
  );

  // Smoothly advance elapsed time once per second while actively recording.
  useEffect(() => {
    setLiveTickOffsetMs(0);
    if (!isCapturing) {
      return;
    }
    const baseTime = Date.now();
    const timer = window.setInterval(() => {
      setLiveTickOffsetMs(Date.now() - baseTime);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isCapturing, stats.elapsedMs]);

  // Keep a valid resume target selected when viewing recent sessions.
  useEffect(() => {
    if (sessions.length === 0) {
      setSelectedResumeDir("");
      return;
    }
    if (!sessions.some((s) => s.sessionDir === selectedResumeDir)) {
      setSelectedResumeDir(sessions[0].sessionDir);
    }
  }, [sessions, selectedResumeDir]);

  // Handle OBS horizontal dock splitter drag.
  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const deltaY = drag.startY - event.clientY;
      const next = Math.min(
        MAX_DOCKS_HEIGHT,
        Math.max(MIN_DOCKS_HEIGHT, drag.startHeight + deltaY),
      );
      setDocksHeight(next);
    };

    const handlePointerUp = () => {
      dragStateRef.current = null;
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, []);

  useEffect(() => {
    setSizeWarningOpen(false);
  }, [sessionMode, selectedResumeDir, isIdle]);

  const displayedElapsedMs =
    stats.elapsedMs + (isCapturing ? liveTickOffsetMs : 0);
  const effectiveDirLabel =
    settings.outputDirOverride ??
    defaultSessionsDir ??
    "Default OS application sessions folder";

  const selectedResumeSession =
    sessions.find((s) => s.sessionDir === selectedResumeDir) ?? null;

  useEffect(() => {
    if (sessionMode !== "resume") {
      restoredPinsDirRef.current = null;
      return;
    }
    if (!isIdle || !selectedResumeSession) {
      return;
    }
    if (restoredPinsDirRef.current === selectedResumeSession.sessionDir) {
      return;
    }
    restoredPinsDirRef.current = selectedResumeSession.sessionDir;
    if (sessionHasPins(selectedResumeSession)) {
      onRestoreSessionPins(selectedResumeSession);
    }
  }, [sessionMode, isIdle, selectedResumeSession, onRestoreSessionPins]);

  const effectiveSelectedWindows = useMemo(
    () =>
      buildEffectiveWindowTargets(
        settings.selectedWindows,
        pinnedSources.apps,
        windows,
      ),
    [settings.selectedWindows, pinnedSources.apps, windows],
  );

  const effectiveSelectedMonitors = useMemo(
    () =>
      buildEffectiveMonitorKeys(
        settings.selectedMonitors,
        pinnedSources.monitors,
      ),
    [settings.selectedMonitors, pinnedSources.monitors],
  );

  const effectiveMultiMonitorMode =
    sessionMode === "resume" && selectedResumeSession
      ? getSessionLayoutMode(selectedResumeSession)
      : settings.multiMonitorMode;

  const lockedImageFormat =
    sessionMode === "resume"
      ? (selectedResumeSession?.imageFormat ?? null)
      : null;

  const resumeReferenceDims =
    sessionMode === "resume"
      ? getSessionReferenceDimensions(selectedResumeSession)
      : null;

  const resumeSizeMismatch = useMemo(() => {
    if (sessionMode !== "resume" || !selectedResumeSession) {
      return null;
    }
    return detectResumeSizeMismatch({
      session: selectedResumeSession,
      effectiveLayoutMode: effectiveMultiMonitorMode,
      targetMode: settings.targetMode,
      monitors,
      selectedMonitors: effectiveSelectedMonitors,
      windows,
      selectedWindows: effectiveSelectedWindows,
      region: settings.region,
      resolutionCap: settings.resolutionCap,
    });
  }, [
    sessionMode,
    selectedResumeSession,
    effectiveMultiMonitorMode,
    settings.targetMode,
    monitors,
    effectiveSelectedMonitors,
    windows,
    effectiveSelectedWindows,
    settings.region,
    settings.resolutionCap,
  ]);

  const canRestoreSavedArea = Boolean(
    sessionMode === "resume" &&
      selectedResumeSession?.captureRegion &&
      !(
        settings.targetMode === "region" &&
        regionsEqual(settings.region, selectedResumeSession.captureRegion)
      ),
  );

  const handleRestoreSavedArea = () => {
    if (!selectedResumeSession?.captureRegion) return;
    setSizeWarningOpen(false);
    onUpdateSettings({
      targetMode: "region",
      region: selectedResumeSession.captureRegion,
    });
  };

  const scheduleInvalid =
    settings.schedule.enabled &&
    settings.schedule.startTime === settings.schedule.endTime;

  const sourceSummaryText = useMemo(() => {
    if (settings.targetMode === "region") {
      if (!settings.region) {
        return "Source: Region (none selected)";
      }
      return `Source: Area ${settings.region.width}×${settings.region.height} on ${settings.region.monitorFriendlyName}`;
    }
    if (settings.targetMode === "windows") {
      if (effectiveSelectedWindows.length === 0) {
        return "Source: Apps (none selected)";
      }
      if (effectiveSelectedWindows.length === 1) {
        const w: SelectedWindowTarget = effectiveSelectedWindows[0];
        const label =
          w.appName && w.title && w.appName.toLowerCase() !== w.title.toLowerCase()
            ? `${w.appName} — ${w.title}`
            : w.appName || w.title || "Window";
        return `Source: ${label}`;
      }
      const modeLabel =
        effectiveMultiMonitorMode === "stitched"
          ? "Active App"
          : "Active App · Separate";
      return `Source: ${effectiveSelectedWindows.length} Apps (${modeLabel})`;
    }
    const matched = monitors.filter((m) =>
      effectiveSelectedMonitors.includes(m.deviceName),
    );
    if (matched.length === 0) {
      if (pinnedSources.monitors.length > 0) {
        if (effectiveSelectedMonitors.length === 1) {
          return `Source: ${pinnedSources.monitors[0].friendlyName} (disconnected)`;
        }
        const modeLabel =
          effectiveMultiMonitorMode === "stitched" ? "Stitched" : "Separate";
        return `Source: ${effectiveSelectedMonitors.length} Displays (${modeLabel})`;
      }
      return monitors.length === 0
        ? "Source: Detecting displays..."
        : `Source: ${monitors[0].friendlyName} (${monitors[0].width}×${monitors[0].height})`;
    }
    if (matched.length === 1 && effectiveSelectedMonitors.length === 1) {
      return `Source: ${matched[0].friendlyName} (${matched[0].width}×${matched[0].height})`;
    }
    const modeLabel =
      effectiveMultiMonitorMode === "stitched" ? "Stitched" : "Separate";
    return `Source: ${effectiveSelectedMonitors.length} Displays (${modeLabel})`;
  }, [
    monitors,
    effectiveMultiMonitorMode,
    pinnedSources.monitors,
    settings.region,
    effectiveSelectedMonitors,
    effectiveSelectedWindows,
    settings.targetMode,
  ]);

  const handleToggleMonitor = (deviceName: string) => {
    if (isMonitorPinned(pinnedSources, deviceName)) {
      return;
    }
    const exists = settings.selectedMonitors.includes(deviceName);
    if (exists) {
      if (
        settings.selectedMonitors.length <= 1 &&
        pinnedSources.monitors.length === 0
      ) {
        return;
      }
      onUpdateSettings({
        selectedMonitors: settings.selectedMonitors.filter((d) => d !== deviceName),
      });
    } else {
      onUpdateSettings({
        selectedMonitors: [...settings.selectedMonitors, deviceName],
      });
    }
  };

  const handleBrowseOutputDir = async () => {
    try {
      const picked = await pickOutputDirectory(
        settings.outputDirOverride ?? defaultSessionsDir,
      );
      if (picked) {
        onUpdateSettings({ outputDirOverride: picked });
      }
    } catch {
      // Dialog cancelled or unavailable in non-Tauri test environments
    }
  };

  const handleStart = () => {
    if (sessionMode === "resume") {
      if (!selectedResumeDir) return;
      if (resumeSizeMismatch !== null) {
        setSizeWarningOpen(true);
        return;
      }
      onStartCapture({
        sessionName: null,
        resumeSessionDir: selectedResumeDir,
      });
    } else {
      onStartCapture({
        sessionName: sessionName.trim() ? sessionName.trim() : null,
        resumeSessionDir: null,
      });
    }
  };

  const targetValid =
    settings.targetMode === "windows"
      ? windowCaptureSupported && effectiveSelectedWindows.length > 0
      : settings.targetMode === "monitors"
        ? effectiveSelectedMonitors.length > 0 &&
          (monitors.length > 0 || pinnedSources.monitors.length > 0)
        : monitors.length > 0 && Boolean(settings.region);

  const canStart =
    !actionPending &&
    !scheduleInvalid &&
    targetValid &&
    (sessionMode !== "resume" || Boolean(selectedResumeSession));

  const statusBadgeClass = isCapturing
    ? "border-rec/50 bg-rec-soft text-red-200"
    : isPaused || isWaitingDisplay || isWaitingWindow
      ? "border-warn/40 bg-amber-950/40 text-amber-200"
      : isScheduled || isCountdown || isHibernating
        ? "border-accent/50 bg-accent/15 text-indigo-200"
        : "border-border-strong bg-canvas text-ink-muted";

  const statusDotClass = isCapturing
    ? "animate-pulse bg-rec"
    : isPaused || isWaitingDisplay || isWaitingWindow
      ? "bg-warn"
      : isHibernating
        ? "bg-accent-hover"
        : isScheduled || isCountdown
          ? "animate-pulse bg-accent-hover"
          : "bg-ink-subtle";

  const statusBadgeLabel = isCapturing
    ? "Recording"
    : isPaused
      ? "Paused"
      : isWaitingDisplay
        ? "Waiting for display"
        : isWaitingWindow
          ? "Waiting for app"
          : isHibernating
            ? "Hibernating"
            : isCountdown
              ? `Starting in ${stats.countdownRemainingSec ?? 0}s`
              : isScheduled
                ? "Scheduled"
                : "Idle";

  const startButtonLabel = settings.schedule.enabled
    ? "Arm Schedule"
    : sessionMode === "resume"
      ? "Resume Session"
      : "Start Capture";

  const sessionsHeaderRight = (
    <div
      role="group"
      aria-label="Session Mode"
      className="grid grid-cols-2 gap-0.5 rounded border border-border bg-canvas p-0.5"
    >
      <button
        type="button"
        disabled={configLocked}
        aria-pressed={sessionMode === "new"}
        onClick={() => setSessionMode("new")}
        className={`rounded-xs px-1.5 py-0.5 text-[10px] font-medium transition-colors disabled:opacity-60 ${
          sessionMode === "new"
            ? "bg-accent text-white"
            : "text-ink-muted hover:text-ink"
        }`}
      >
        New Session
      </button>
      <button
        type="button"
        disabled={configLocked}
        aria-pressed={sessionMode === "resume"}
        onClick={() => {
          setSessionMode("resume");
          onRefreshSessions();
        }}
        className={`rounded-xs px-1.5 py-0.5 text-[10px] font-medium transition-colors disabled:opacity-60 ${
          sessionMode === "resume"
            ? "bg-accent text-white"
            : "text-ink-muted hover:text-ink"
        }`}
      >
        Resume Existing
      </button>
    </div>
  );

  const controlsHeaderRight = (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
      {statusBadgeLabel}
    </span>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      {error && (
        <div
          role="alert"
          className="mx-2 mt-2 flex shrink-0 items-start justify-between gap-3 rounded-md border border-rec/40 bg-rec-soft/60 px-3 py-2 text-xs text-red-100"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rec"
              aria-hidden="true"
            />
            <p>{error}</p>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            className="text-[11px] font-medium text-red-200 underline hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* OBS Real-Time Preview Stage */}
      <LivePreviewStage
        active={previewActive}
        monitors={monitors}
        monitorsLoading={monitorsLoading}
        windows={windows}
        windowsLoading={windowsLoading}
        windowCaptureSupported={windowCaptureSupported}
        windowCaptureNotice={windowCaptureNotice}
        selectedMonitors={effectiveSelectedMonitors}
        selectedWindows={effectiveSelectedWindows}
        multiMonitorMode={effectiveMultiMonitorMode}
        targetMode={settings.targetMode}
        region={settings.region}
        stats={stats}
        capabilities={previewCapabilities}
        configLocked={configLocked}
        onOpenRegionOverlay={onOpenRegionOverlay}
        onOpenRegionCropModal={onOpenRegionCropModal}
        onRefreshWindows={onRefreshWindows}
        onMeasuredFpsChange={handleMeasuredFpsChange}
      />

      {/* OBS Source Contextual Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-y border-border bg-surface px-3 py-1 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`} />
          <span className="truncate text-ink-muted">{sourceSummaryText}</span>
        </div>

        <div className="flex min-w-0 items-center gap-2 text-[11px]">
          <span className="truncate font-semibold text-ink">
            {stats.sessionName ?? "Ready to Capture"}
          </span>
          <span className="text-border-strong">·</span>
          <span className="truncate text-ink-muted">
            {stats.statusDetail
              ? stats.statusDetail
              : `${formatInterval(stats.intervalMs)} cadence · ${(lockedImageFormat ?? settings.imageFormat).toUpperCase()}`}
          </span>
        </div>
      </div>

      {/* Draggable Horizontal Splitter */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize studio docks"
        onPointerDown={(e) => {
          dragStateRef.current = {
            startY: e.clientY,
            startHeight: docksHeight,
          };
        }}
        className="flex h-1.5 shrink-0 cursor-row-resize items-center justify-center bg-canvas transition-colors hover:bg-accent/35"
      >
        <span className="h-0.5 w-10 rounded-full bg-border-strong" />
      </div>

      {/* OBS 5-Dock Studio Grid */}
      <div
        style={{ height: `${docksHeight}px` }}
        className="flex shrink-0 gap-1.5 overflow-x-auto bg-canvas px-1.5 pb-1.5"
      >
        {/* Dock 1: Sessions */}
        <ObsDock
          title="Sessions"
          headerRight={sessionsHeaderRight}
          className="min-w-[210px] flex-[1.05]"
        >
          {sessionMode === "new" ? (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="session-name-input"
                  className="text-[11px] font-medium text-ink-muted"
                >
                  Session Name (optional)
                </label>
                <input
                  id="session-name-input"
                  type="text"
                  disabled={configLocked}
                  value={sessionName}
                  onChange={(e) => setSessionName(e.target.value)}
                  placeholder="Auto-timestamped"
                  className="mt-1 w-full rounded border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none disabled:opacity-60"
                />
              </div>

              <div>
                <p className="text-[11px] font-medium text-ink-muted">
                  Output Directory
                </p>
                <div className="mt-1 rounded border border-border bg-canvas px-2 py-1.5 font-mono text-[10px] text-ink-muted">
                  <p className="truncate" title={effectiveDirLabel}>
                    {effectiveDirLabel}
                  </p>
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={configLocked}
                    onClick={() => void handleBrowseOutputDir()}
                    className="flex-1 rounded border border-border-strong bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-60"
                  >
                    Choose Folder
                  </button>
                  {settings.outputDirOverride && (
                    <button
                      type="button"
                      disabled={configLocked}
                      onClick={() =>
                        onUpdateSettings({ outputDirOverride: null })
                      }
                      title="Reset to default OS sessions folder"
                      className="shrink-0 rounded border border-border-strong bg-surface-elevated p-1 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-60"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-[11px] font-medium text-ink-muted">
                  <History className="h-3 w-3" aria-hidden="true" />
                  Recent Sessions
                </span>
                <button
                  type="button"
                  disabled={configLocked || sessionsLoading}
                  onClick={onRefreshSessions}
                  className="text-[11px] font-medium text-accent-hover hover:underline disabled:opacity-50"
                >
                  {sessionsLoading ? "Refreshing..." : "Refresh"}
                </button>
              </div>

              {sessions.length === 0 ? (
                <div className="rounded border border-dashed border-border-strong bg-canvas/50 p-3 text-center text-[11px] text-ink-muted">
                  No previous capture sessions found in this directory.
                </div>
              ) : (
                <div className="space-y-1">
                  {sessions.map((session) => {
                    const selected = session.sessionDir === selectedResumeDir;
                    const pinLabels = getSessionPinLabels(session);
                    return (
                      <button
                        key={session.sessionDir}
                        type="button"
                        disabled={configLocked}
                        aria-pressed={selected}
                        onClick={() => setSelectedResumeDir(session.sessionDir)}
                        className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-1.5 text-left transition-colors disabled:opacity-60 ${
                          selected
                            ? "border-accent bg-accent/15"
                            : "border-border bg-canvas/60 hover:border-border-strong hover:bg-surface-elevated"
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[11px] font-semibold text-ink">
                            {session.name}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] text-ink-muted">
                            {session.frameCount}f · next #
                            {String(session.nextFrameIndex).padStart(6, "0")} ·{" "}
                            {session.imageFormat.toUpperCase()}
                            {session.targetMode === "windows" &&
                              session.windowNames &&
                              session.windowNames.length > 0 &&
                              ` · ${session.windowNames.length} app${session.windowNames.length === 1 ? "" : "s"}`}
                            {pinLabels.length > 0 && ` · ${pinLabels.length} pinned`}
                          </p>
                        </div>
                        <div className="shrink-0 text-right font-mono text-[10px] text-ink-subtle">
                          <p>{formatBytes(session.totalBytes)}</p>
                          <p>{formatTimestampShort(session.updatedAt)}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedResumeSession && (
                <div className="space-y-1.5">
                  <p className="text-[10px] text-ink-muted">
                    Appends{" "}
                    <span className="font-mono text-ink">
                      {selectedResumeSession.imageFormat.toUpperCase()}
                    </span>{" "}
                    from{" "}
                    <span className="font-mono text-ink">
                      frame_
                      {String(selectedResumeSession.nextFrameIndex).padStart(
                        6,
                        "0",
                      )}
                    </span>
                    {resumeReferenceDims && (
                      <span className="font-mono text-ink-subtle">
                        {" "}
                        · {resumeReferenceDims.width}×{resumeReferenceDims.height}
                      </span>
                    )}
                    .
                  </p>

                  {getSessionPinLabels(selectedResumeSession).length > 0 && (
                    <p className="text-[10px] text-indigo-200/90">
                      Pinned:{" "}
                      <span className="font-medium text-ink">
                        {getSessionPinLabels(selectedResumeSession).join(", ")}
                      </span>
                    </p>
                  )}

                  {resumeSizeMismatch && (
                    <div
                      role="status"
                      className="rounded border border-warn/40 bg-amber-950/35 px-2 py-1.5 text-[10px] leading-relaxed text-amber-200"
                    >
                      <p className="font-semibold">
                        Frame size changed ({resumeSizeMismatch.sessionDimensions.width}×
                        {resumeSizeMismatch.sessionDimensions.height} →{" "}
                        {resumeSizeMismatch.targetDimensionsLabel})
                      </p>
                      <p className="mt-0.5 text-amber-100/85">
                        Exporting this timelapse will produce blank areas around
                        mismatched frames.
                      </p>
                    </div>
                  )}

                  {canRestoreSavedArea && selectedResumeSession.captureRegion && (
                    <button
                      type="button"
                      disabled={configLocked}
                      onClick={handleRestoreSavedArea}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-accent/40 bg-accent/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200 transition-colors hover:bg-accent/25 disabled:opacity-50"
                    >
                      Restore Saved Area (
                      {selectedResumeSession.captureRegion.width}×
                      {selectedResumeSession.captureRegion.height})
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={
                      !isIdle &&
                      stats.sessionDir === selectedResumeSession.sessionDir
                    }
                    onClick={() =>
                      onExportSession(selectedResumeSession.sessionDir)
                    }
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-border-strong bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
                  >
                    <Film className="h-3 w-3 text-accent-hover" aria-hidden="true" />
                    Export Session
                  </button>
                </div>
              )}
            </div>
          )}
        </ObsDock>

        {/* Dock 2: Sources */}
        <MonitorSelector
          monitors={monitors}
          selectedMonitors={settings.selectedMonitors}
          windows={windows}
          selectedWindows={settings.selectedWindows}
          pinnedSources={pinnedSources}
          windowCaptureSupported={windowCaptureSupported}
          windowCaptureNotice={windowCaptureNotice}
          multiMonitorMode={effectiveMultiMonitorMode}
          targetMode={settings.targetMode}
          region={settings.region}
          regionNotice={regionNotice}
          disabled={configLocked}
          lockOutputLayout={sessionMode === "resume"}
          savedSessionRegion={
            sessionMode === "resume"
              ? (selectedResumeSession?.captureRegion ?? null)
              : null
          }
          refreshing={monitorsLoading}
          windowsRefreshing={windowsLoading}
          className="min-w-[260px] flex-[1.25]"
          onToggleMonitor={handleToggleMonitor}
          onToggleWindow={onToggleWindow}
          onClearWindows={onClearWindows}
          onTogglePinApp={onTogglePinApp}
          onTogglePinMonitor={onTogglePinMonitor}
          onChangeMultiMonitorMode={(mode) =>
            onUpdateSettings({ multiMonitorMode: mode })
          }
          onChangeTargetMode={(targetMode) => onUpdateSettings({ targetMode })}
          onOpenRegionOverlay={onOpenRegionOverlay}
          onOpenRegionCropModal={onOpenRegionCropModal}
          onClearRegion={() => onUpdateSettings({ region: null })}
          onRestoreSessionRegion={handleRestoreSavedArea}
          onRefresh={onRefreshMonitors}
          onRefreshWindows={onRefreshWindows}
        />

        {/* Dock 3: Timing */}
        <TimingPanel
          settings={settings}
          disabled={configLocked}
          className="min-w-[250px] flex-[1.25]"
          onUpdateSettings={onUpdateSettings}
        />

        {/* Dock 4: Output & Guards */}
        <OptimizationsPanel
          settings={settings}
          disabled={configLocked}
          lockedImageFormat={lockedImageFormat}
          className="min-w-[255px] flex-[1.3]"
          onUpdateSettings={onUpdateSettings}
        />

        {/* Dock 5: Controls (OBS right-hand transport column) */}
        <ObsDock
          title="Controls"
          headerRight={controlsHeaderRight}
          className="min-w-[185px] flex-[0.95]"
          bodyClassName="flex flex-col justify-between gap-2"
        >
          <div className="space-y-1.5">
            {isIdle && (
              <button
                type="button"
                onClick={handleStart}
                disabled={!canStart}
                className="flex w-full items-center justify-center gap-1.5 rounded bg-accent px-3 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                {startButtonLabel}
              </button>
            )}

            {isScheduled && (
              <button
                type="button"
                onClick={onStopCapture}
                disabled={actionPending}
                className="flex w-full items-center justify-center gap-1.5 rounded border border-rec/40 bg-rec-soft px-3 py-2 text-xs font-semibold text-red-200 transition-colors hover:bg-red-900/60 disabled:opacity-50"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Disarm
              </button>
            )}

            {isCountdown && (
              <button
                type="button"
                onClick={onStopCapture}
                disabled={actionPending}
                className="flex w-full items-center justify-center gap-1.5 rounded border border-rec/40 bg-rec-soft px-3 py-2 text-xs font-semibold text-red-200 transition-colors hover:bg-red-900/60 disabled:opacity-50"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Cancel
              </button>
            )}

            {(isCapturing ||
              isWaitingDisplay ||
              isWaitingWindow ||
              isHibernating) && (
              <>
                <button
                  type="button"
                  onClick={onPauseCapture}
                  disabled={actionPending}
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-warn/40 bg-amber-950/40 px-3 py-1.5 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-900/50 disabled:opacity-50"
                >
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  Pause
                </button>
                <button
                  type="button"
                  onClick={onStopCapture}
                  disabled={actionPending}
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-rec/40 bg-rec-soft px-3 py-1.5 text-xs font-semibold text-red-200 transition-colors hover:bg-red-900/60 disabled:opacity-50"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Stop
                </button>
              </>
            )}

            {isPaused && (
              <>
                <button
                  type="button"
                  onClick={onResumeCapture}
                  disabled={actionPending}
                  className="flex w-full items-center justify-center gap-1.5 rounded bg-accent px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Resume
                </button>
                <button
                  type="button"
                  onClick={onStopCapture}
                  disabled={actionPending}
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-rec/40 bg-rec-soft px-3 py-1.5 text-xs font-semibold text-red-200 transition-colors hover:bg-red-900/60 disabled:opacity-50"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Stop
                </button>
              </>
            )}
          </div>

          <div className="space-y-1.5 border-t border-border pt-2">
            {stats.sessionDir && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenFolder(stats.sessionDir!)}
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-border-strong bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                  Open Folder
                </button>
                {isIdle && (
                  <button
                    type="button"
                    onClick={() => onExportSession(stats.sessionDir!)}
                    className="flex w-full items-center justify-center gap-1.5 rounded border border-accent/40 bg-accent/15 px-2.5 py-1.5 text-xs font-medium text-indigo-200 transition-colors hover:bg-accent/25"
                  >
                    <Film className="h-3.5 w-3.5 text-accent-hover" aria-hidden="true" />
                    Export Session
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              aria-expanded={logsExpanded}
              onClick={() => setLogsExpanded((prev) => !prev)}
              className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                logsExpanded
                  ? "border-accent/50 bg-accent/15 text-ink"
                  : "border-border-strong bg-surface-elevated text-ink hover:bg-surface-hover"
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                Activity Log
              </span>
              <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                {logs.length}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className="flex w-full items-center justify-center gap-1.5 rounded border border-border-strong bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover"
            >
              <SlidersHorizontal
                className="h-3.5 w-3.5 text-ink-muted"
                aria-hidden="true"
              />
              Settings
            </button>
          </div>
        </ObsDock>
      </div>

      {/* Collapsible Activity Log Console Drawer */}
      {logsExpanded && (
        <section
          aria-label="Activity Log Console"
          className="flex h-32 shrink-0 flex-col border-t border-border bg-surface"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-3 py-1">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-ink">
              <Terminal className="h-3 w-3 text-ink-muted" aria-hidden="true" />
              <span>Activity Log</span>
              <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                {logs.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={onClearLogs}
                  className="inline-flex items-center gap-1 text-[11px] text-ink-muted hover:text-ink"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setLogsExpanded(false)}
                aria-label="Close activity log"
                className="rounded p-0.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/80 px-3 py-2 font-mono text-[11px]">
            {logs.length === 0 ? (
              <p className="text-ink-subtle">
                No capture events recorded in this session yet.
              </p>
            ) : (
              <ul className="space-y-0.5">
                {logs.map((entry, idx) => (
                  <li key={`${entry.timestamp}-${idx}`} className="flex gap-2">
                    <span className="shrink-0 text-ink-subtle">
                      [{entry.timestamp}]
                    </span>
                    <span
                      className={
                        entry.level === "error"
                          ? "text-red-300"
                          : entry.level === "warn"
                            ? "text-amber-300"
                            : "text-ink-muted"
                      }
                    >
                      {entry.message}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* OBS-Style Bottom Telemetry Status Bar */}
      <footer className="flex h-7 shrink-0 items-center justify-between gap-3 border-t border-border bg-surface px-3 text-[11px] text-ink-muted">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`} />
          <span className="truncate">
            {isIdle
              ? `Ready · ${formatInterval(settings.intervalMs)} · ${(lockedImageFormat ?? settings.imageFormat).toUpperCase()}`
              : `${formatInterval(stats.intervalMs)} cadence · ${stats.imageFormat.toUpperCase()}`}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-3 font-mono tabular-nums">
          <span>
            Frames:{" "}
            <strong className="font-semibold text-ink">
              {stats.framesCaptured}
            </strong>
            {stats.resumed && (
              <span className="ml-1 text-ink-subtle">
                ({stats.totalSessionFrames} total)
              </span>
            )}
            {stats.framesSkippedUnchanged > 0 && (
              <span className="ml-1 text-ink-subtle">
                ({stats.framesSkippedUnchanged} skipped)
              </span>
            )}
          </span>

          <span className="h-3 w-px bg-border" aria-hidden="true" />

          <span>
            REC:{" "}
            <strong className="font-semibold text-ink">
              {formatDuration(displayedElapsedMs)}
            </strong>
          </span>

          <span className="h-3 w-px bg-border" aria-hidden="true" />

          <span>
            Size:{" "}
            <strong className="font-semibold text-ink">
              {formatBytes(stats.bytesWritten)}
            </strong>
          </span>

          <span className="hidden h-3 w-px bg-border sm:inline-block" aria-hidden="true" />

          <span className="hidden sm:inline">
            Tick:{" "}
            <strong className="font-semibold text-ink">
              {stats.lastCaptureDurationMs !== null
                ? `${stats.lastCaptureDurationMs} ms`
                : "—"}
            </strong>
            {stats.framesDropped > 0 && (
              <span className="ml-1 text-warn">
                ({stats.framesDropped} dropped)
              </span>
            )}
          </span>

          <span className="hidden h-3 w-px bg-border md:inline-block" aria-hidden="true" />

          <span className="hidden md:inline">
            Preview:{" "}
            <strong className="font-semibold text-ink">
              {previewMetrics.enabled
                ? `${previewMetrics.fps ?? previewMetrics.targetFps}/${previewMetrics.targetFps} FPS`
                : "Paused"}
            </strong>
          </span>
        </div>
      </footer>

      <RegionCropModal
        isOpen={regionCropOpen}
        monitors={monitors}
        initialRegion={settings.region}
        notice={regionNotice}
        onApply={onApplyRegion}
        onClose={onCloseRegionCropModal}
      />

      {sizeWarningOpen && resumeSizeMismatch && selectedResumeSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Frame Size Mismatch Warning"
            className="w-full max-w-md rounded-lg border border-warn/50 bg-surface p-4 shadow-2xl"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-warn"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-ink">
                  Frame Size Differs From Session
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                  This session currently uses{" "}
                  <span className="font-mono font-semibold text-ink">
                    {resumeSizeMismatch.sessionDimensions.width}×
                    {resumeSizeMismatch.sessionDimensions.height}
                  </span>{" "}
                  frames, while your selected source captures at{" "}
                  <span className="font-mono font-semibold text-amber-200">
                    {resumeSizeMismatch.targetDimensionsLabel}
                  </span>
                  .
                </p>
                <p className="mt-2 text-xs leading-relaxed text-amber-100/90">
                  Because these frames no longer match the set size, exporting
                  this session into a timelapse video will produce blank areas
                  around mismatched frames.
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSizeWarningOpen(false)}
                className="rounded border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover"
              >
                Cancel
              </button>
              {selectedResumeSession.captureRegion && (
                <button
                  type="button"
                  onClick={handleRestoreSavedArea}
                  className="rounded border border-accent/50 bg-accent/15 px-3 py-1.5 text-xs font-medium text-indigo-200 transition-colors hover:bg-accent/25"
                >
                  Restore Saved Area (
                  {selectedResumeSession.captureRegion.width}×
                  {selectedResumeSession.captureRegion.height})
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSizeWarningOpen(false);
                  onStartCapture({
                    sessionName: null,
                    resumeSessionDir: selectedResumeDir,
                  });
                }}
                className="rounded bg-warn px-3 py-1.5 text-xs font-semibold text-canvas transition-colors hover:opacity-90"
              >
                Resume Anyway
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
