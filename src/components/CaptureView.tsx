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
  pruneBlockedWindows,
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

type SheetTab = "setup" | "timing" | "output";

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
  const [activeSheetTab, setActiveSheetTab] = useState<SheetTab>("setup");
  const [sizeWarningOpen, setSizeWarningOpen] = useState<boolean>(false);
  const [logsExpanded, setLogsExpanded] = useState<boolean>(false);
  const [liveTickOffsetMs, setLiveTickOffsetMs] = useState<number>(0);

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

  const handleMeasuredFpsChange = useCallback(() => {
    // LivePreviewStage reports measured FPS internally via its floating HUD pill.
  }, []);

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

  const activeBlockedWindows = useMemo(
    () =>
      pruneBlockedWindows(settings.blockedWindows ?? [], pinnedSources),
    [settings.blockedWindows, pinnedSources],
  );

  const effectiveSelectedWindows = useMemo(
    () =>
      buildEffectiveWindowTargets(
        settings.selectedWindows,
        pinnedSources.apps,
        windows,
        activeBlockedWindows,
      ),
    [settings.selectedWindows, pinnedSources.apps, windows, activeBlockedWindows],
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

  const effectiveImageFormat = lockedImageFormat ?? settings.imageFormat;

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

  const statusDotClass = isCapturing
    ? "animate-pulse bg-rec shadow-[0_0_8px_rgba(255,59,48,0.85)]"
    : isPaused || isWaitingDisplay || isWaitingWindow
      ? "bg-warn"
      : isHibernating
        ? "bg-ink-muted"
        : isScheduled || isCountdown
          ? "animate-pulse bg-ink"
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

  const statusBadgeTextClass = isCapturing
    ? "text-red-300"
    : isPaused || isWaitingDisplay || isWaitingWindow
      ? "text-amber-300"
      : isScheduled || isCountdown || isHibernating
        ? "text-ink"
        : "text-ink-muted";

  const startButtonLabel = settings.schedule.enabled
    ? "Arm Schedule"
    : sessionMode === "resume"
      ? "Resume Session"
      : "Start Capture";

  const activeGuardsList: string[] = [];
  if (settings.skipUnchangedFrames) activeGuardsList.push("Dedupe");
  if (settings.idleHibernateEnabled) activeGuardsList.push("Hibernate");
  if (settings.autoPauseOnLock) activeGuardsList.push("Lock");

  const activeGuardsSummary =
    activeGuardsList.length > 0 ? activeGuardsList.join(" · ") : "None";

  const quickFormatSummary =
    effectiveImageFormat === "jpeg"
      ? `JPEG ${settings.jpegQuality}% · ${settings.resolutionCap}`
      : `PNG · ${settings.resolutionCap}`;

  const delayScheduleSummary = `${
    settings.startDelaySec === 0 ? "Off" : `${settings.startDelaySec}s`
  } · ${
    settings.schedule.enabled
      ? `${settings.schedule.startTime}–${settings.schedule.endTime}`
      : "Unscheduled"
  }`;

  const exportTargetDir = stats.sessionDir ?? sessions[0]?.sessionDir ?? null;
  const folderTargetDir =
    stats.sessionDir ?? settings.outputDirOverride ?? defaultSessionsDir;

  const floatingCommandDock = (
    <div
      className={`pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-[14px] border bg-surface/95 px-2.5 py-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.72)] backdrop-blur-sm ${
        isCapturing ? "border-rec/50" : "border-border-strong"
      }`}
    >
      {isIdle ? (
        <>
          <button
            type="button"
            onClick={() => setActiveSheetTab("setup")}
            title={sourceSummaryText}
            className="inline-flex max-w-[215px] items-center gap-1.5 rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11px] text-ink-muted transition-colors hover:border-border-strong hover:text-ink"
          >
            <span className="truncate font-medium text-ink">
              {sourceSummaryText}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSheetTab("timing")}
            className="inline-flex items-center rounded-lg border border-border bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink-muted transition-colors hover:border-border-strong hover:text-ink"
          >
            {formatInterval(settings.intervalMs)}
          </button>

          <button
            type="button"
            onClick={() => setActiveSheetTab("output")}
            className="hidden items-center rounded-lg border border-border bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink-muted transition-colors hover:border-border-strong hover:text-ink md:inline-flex"
          >
            {quickFormatSummary}
          </button>

          <button
            type="button"
            onClick={() => setActiveSheetTab("output")}
            className="hidden items-center rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11px] text-ink-muted transition-colors hover:border-border-strong hover:text-ink lg:inline-flex"
          >
            {activeGuardsList.length} Guard
            {activeGuardsList.length === 1 ? "" : "s"}
          </button>

          <button
            type="button"
            aria-expanded={logsExpanded}
            aria-label="Activity Log"
            onClick={() => setLogsExpanded((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition-colors ${
              logsExpanded
                ? "border-ink bg-surface-elevated text-ink"
                : "border-border bg-canvas text-ink-muted hover:border-border-strong hover:text-ink"
            }`}
          >
            <span>Log</span>
            <strong className="font-mono text-ink">{logs.length}</strong>
          </button>

          <button
            type="button"
            onClick={handleStart}
            disabled={!canStart}
            className="inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-accent px-4 py-1.5 text-xs font-bold text-accent-ink shadow-[0_4px_18px_rgba(250,250,250,0.14)] transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            {startButtonLabel}
          </button>
        </>
      ) : (
        <>
          <span
            title={sourceSummaryText}
            className="hidden max-w-[180px] truncate rounded-lg border border-border bg-canvas px-2.5 py-1 text-[11px] text-ink-muted sm:inline-block"
          >
            {sourceSummaryText}
          </span>

          <span className="rounded-lg border border-border bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink-muted">
            {formatInterval(stats.intervalMs)} ·{" "}
            {stats.imageFormat.toUpperCase()} · {settings.resolutionCap}
          </span>

          <span className="rounded-lg border border-border bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink-muted tabular-nums">
            Tick{" "}
            <strong className="text-ink">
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

          {isScheduled && (
            <button
              type="button"
              onClick={onStopCapture}
              disabled={actionPending}
              className="inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-rec px-3.5 py-1.5 text-[11.5px] font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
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
              className="inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-rec px-3.5 py-1.5 text-[11.5px] font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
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
                className="inline-flex items-center justify-center gap-1.5 rounded-[9px] border border-warn/45 bg-amber-950/50 px-3 py-1.5 text-[11.5px] font-semibold text-amber-200 transition-colors hover:bg-amber-900/60 disabled:opacity-50"
              >
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                Pause
              </button>
              <button
                type="button"
                onClick={onStopCapture}
                disabled={actionPending}
                className="inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-rec px-3.5 py-1.5 text-[11.5px] font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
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
                className="inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-accent px-3.5 py-1.5 text-[11.5px] font-bold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Resume
              </button>
              <button
                type="button"
                onClick={onStopCapture}
                disabled={actionPending}
                className="inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-rec px-3.5 py-1.5 text-[11.5px] font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Stop
              </button>
            </>
          )}
        </>
      )}
    </div>
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-row overflow-hidden bg-canvas">
      {/* Left/Center Main Stage */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {error && (
          <div
            role="alert"
            className="absolute top-14 right-4 left-4 z-30 flex items-start justify-between gap-3 rounded-lg border border-rec/50 bg-rec-soft/95 px-3 py-2 text-xs text-red-100 shadow-xl backdrop-blur-xs"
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
          blockedWindows={activeBlockedWindows}
          multiMonitorMode={effectiveMultiMonitorMode}
          targetMode={settings.targetMode}
          region={settings.region}
          stats={stats}
          capabilities={previewCapabilities}
          configLocked={configLocked}
          sourceSummaryText={sourceSummaryText}
          elapsedText={formatDuration(displayedElapsedMs)}
          floatingDock={floatingCommandDock}
          onOpenRegionOverlay={onOpenRegionOverlay}
          onOpenRegionCropModal={onOpenRegionCropModal}
          onRefreshWindows={onRefreshWindows}
          onMeasuredFpsChange={handleMeasuredFpsChange}
        />

        {/* Floating Activity Log Console Drawer (when toggled in Idle) */}
        {isIdle && logsExpanded && (
          <section
            aria-label="Activity Log Console"
            className="absolute right-6 bottom-[74px] left-6 z-30 flex h-44 flex-col overflow-hidden rounded-xl border border-border-strong bg-surface/96 shadow-2xl backdrop-blur-sm"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-3 py-1.5">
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

            <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/85 px-3 py-2 font-mono text-[11px]">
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
      </div>

      {/* Right Configuration Sheet (Idle) OR Live Telemetry Sheet (Active) */}
      {isIdle ? (
        <aside className="flex w-[336px] shrink-0 flex-col border-l border-border bg-surface min-h-0">
          {/* 3-Tab Segmented Header */}
          <div
            role="tablist"
            aria-label="Capture Configuration Sections"
            className="grid shrink-0 grid-cols-3 gap-1 border-b border-border bg-surface-elevated px-3 py-2.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSheetTab === "setup"}
              onClick={() => setActiveSheetTab("setup")}
              className={`rounded-[5px] px-1 py-1 text-[11px] font-semibold transition-colors ${
                activeSheetTab === "setup"
                  ? "bg-accent text-accent-ink"
                  : "text-ink-muted hover:bg-surface-hover hover:text-ink"
              }`}
            >
              Setup
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSheetTab === "timing"}
              onClick={() => setActiveSheetTab("timing")}
              className={`rounded-[5px] px-1 py-1 text-[11px] font-semibold transition-colors ${
                activeSheetTab === "timing"
                  ? "bg-accent text-accent-ink"
                  : "text-ink-muted hover:bg-surface-hover hover:text-ink"
              }`}
            >
              Timing
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSheetTab === "output"}
              onClick={() => setActiveSheetTab("output")}
              className={`rounded-[5px] px-1 py-1 text-[11px] font-semibold transition-colors ${
                activeSheetTab === "output"
                  ? "bg-accent text-accent-ink"
                  : "text-ink-muted hover:bg-surface-hover hover:text-ink"
              }`}
            >
              Output &amp; Guards
            </button>
          </div>

          {/* Scrollable Sheet Body */}
          <div
            role="tabpanel"
            aria-label={
              activeSheetTab === "setup"
                ? "Setup"
                : activeSheetTab === "timing"
                  ? "Timing"
                  : "Output & Guards"
            }
            className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3"
          >
            {activeSheetTab === "setup" ? (
              <>
                {/* Card 1: Session */}
                <section className="rounded-[7px] border border-border bg-canvas p-2.5">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[10.5px] font-semibold tracking-wider text-ink-muted uppercase">
                      Session
                    </span>
                    <span className="text-[10px] text-ink-subtle">
                      New / Resume
                    </span>
                  </div>

                  <div
                    role="group"
                    aria-label="Session Mode"
                    className="mb-2 grid grid-cols-2 gap-1.5"
                  >
                    <button
                      type="button"
                      disabled={configLocked}
                      aria-pressed={sessionMode === "new"}
                      onClick={() => setSessionMode("new")}
                      className={`rounded border py-1 text-[10.5px] font-semibold transition-colors disabled:opacity-60 ${
                        sessionMode === "new"
                          ? "border-accent bg-accent text-accent-ink font-bold"
                          : "border-border bg-surface-elevated text-ink-muted hover:text-ink"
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
                      className={`rounded border py-1 text-[10.5px] font-semibold transition-colors disabled:opacity-60 ${
                        sessionMode === "resume"
                          ? "border-accent bg-accent text-accent-ink font-bold"
                          : "border-border bg-surface-elevated text-ink-muted hover:text-ink"
                      }`}
                    >
                      Resume Existing
                    </button>
                  </div>

                  {sessionMode === "new" ? (
                    <div className="space-y-2">
                      <div>
                        <label
                          htmlFor="session-name-input"
                          className="sr-only"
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
                          className="w-full rounded border border-border-strong bg-surface px-2.5 py-1.5 text-[11px] text-ink placeholder:text-ink-subtle focus:border-ink focus:outline-none disabled:opacity-60"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span
                          className="min-w-0 truncate font-mono text-ink-muted"
                          title={effectiveDirLabel}
                        >
                          {effectiveDirLabel}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={configLocked}
                            onClick={() => void handleBrowseOutputDir()}
                            className="font-semibold text-ink underline hover:text-ink-muted disabled:opacity-60"
                          >
                            Choose
                          </button>
                          {settings.outputDirOverride && (
                            <button
                              type="button"
                              disabled={configLocked}
                              onClick={() =>
                                onUpdateSettings({ outputDirOverride: null })
                              }
                              title="Reset to default OS sessions folder"
                              aria-label="Reset output directory"
                              className="rounded p-0.5 text-ink-muted hover:bg-surface-hover hover:text-ink disabled:opacity-60"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1 text-[10.5px] font-medium text-ink-muted">
                          <History className="h-3 w-3" aria-hidden="true" />
                          Recent Sessions
                        </span>
                        <button
                          type="button"
                          disabled={configLocked || sessionsLoading}
                          onClick={onRefreshSessions}
                          className="text-[10.5px] font-medium text-ink underline hover:text-ink-muted disabled:opacity-50"
                        >
                          {sessionsLoading ? "Refreshing..." : "Refresh"}
                        </button>
                      </div>

                      {sessions.length === 0 ? (
                        <div className="rounded border border-dashed border-border-strong bg-surface/60 p-3 text-center text-[11px] text-ink-muted">
                          No previous capture sessions found in this directory.
                        </div>
                      ) : (
                        <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                          {sessions.map((session) => {
                            const selected =
                              session.sessionDir === selectedResumeDir;
                            const pinLabels = getSessionPinLabels(session);
                            return (
                              <button
                                key={session.sessionDir}
                                type="button"
                                disabled={configLocked}
                                aria-pressed={selected}
                                onClick={() =>
                                  setSelectedResumeDir(session.sessionDir)
                                }
                                className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-1.5 text-left transition-colors disabled:opacity-60 ${
                                  selected
                                    ? "border-ink bg-surface-elevated"
                                    : "border-border bg-surface hover:border-border-strong hover:bg-surface-hover"
                                }`}
                              >
                                <div className="min-w-0">
                                  <p className="truncate text-[11px] font-semibold text-ink">
                                    {session.name}
                                  </p>
                                  <p className="mt-0.5 font-mono text-[10px] text-ink-muted">
                                    {session.frameCount}f · next #
                                    {String(session.nextFrameIndex).padStart(
                                      6,
                                      "0",
                                    )}{" "}
                                    · {session.imageFormat.toUpperCase()}
                                    {session.targetMode === "windows" &&
                                      session.windowNames &&
                                      session.windowNames.length > 0 &&
                                      ` · ${session.windowNames.length} app${session.windowNames.length === 1 ? "" : "s"}`}
                                    {pinLabels.length > 0 &&
                                      ` · ${pinLabels.length} pinned`}
                                  </p>
                                </div>
                                <div className="shrink-0 text-right font-mono text-[10px] text-ink-subtle">
                                  <p>{formatBytes(session.totalBytes)}</p>
                                  <p>
                                    {formatTimestampShort(session.updatedAt)}
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {selectedResumeSession && (
                        <div className="space-y-1.5 pt-0.5">
                          <p className="text-[10px] text-ink-muted">
                            Appends{" "}
                            <span className="font-mono text-ink">
                              {selectedResumeSession.imageFormat.toUpperCase()}
                            </span>{" "}
                            from{" "}
                            <span className="font-mono text-ink">
                              frame_
                              {String(
                                selectedResumeSession.nextFrameIndex,
                              ).padStart(6, "0")}
                            </span>
                            {resumeReferenceDims && (
                              <span className="font-mono text-ink-subtle">
                                {" "}
                                · {resumeReferenceDims.width}×
                                {resumeReferenceDims.height}
                              </span>
                            )}
                            .
                          </p>

                          {getSessionPinLabels(selectedResumeSession).length >
                            0 && (
                            <p className="text-[10px] text-ink-muted">
                              Pinned:{" "}
                              <span className="font-medium text-ink">
                                {getSessionPinLabels(
                                  selectedResumeSession,
                                ).join(", ")}
                              </span>
                            </p>
                          )}

                          {resumeSizeMismatch && (
                            <div
                              role="status"
                              className="rounded border border-warn/40 bg-amber-950/35 px-2 py-1.5 text-[10px] leading-relaxed text-amber-200"
                            >
                              <p className="font-semibold">
                                Frame size changed (
                                {resumeSizeMismatch.sessionDimensions.width}×
                                {resumeSizeMismatch.sessionDimensions.height} →{" "}
                                {resumeSizeMismatch.targetDimensionsLabel})
                              </p>
                              <p className="mt-0.5 text-amber-100/85">
                                Exporting this timelapse will produce blank areas
                                around mismatched frames.
                              </p>
                            </div>
                          )}

                          {canRestoreSavedArea &&
                            selectedResumeSession.captureRegion && (
                              <button
                                type="button"
                                disabled={configLocked}
                                onClick={handleRestoreSavedArea}
                                className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-border-strong bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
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
                              stats.sessionDir ===
                                selectedResumeSession.sessionDir
                            }
                            onClick={() =>
                              onExportSession(selectedResumeSession.sessionDir)
                            }
                            className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-border-strong bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
                          >
                            <Film
                              className="h-3 w-3 text-ink"
                              aria-hidden="true"
                            />
                            Export Session
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Card 2: Capture Sources */}
                <MonitorSelector
                  embedded
                  monitors={monitors}
                  selectedMonitors={settings.selectedMonitors}
                  windows={windows}
                  selectedWindows={settings.selectedWindows}
                  blockedWindows={activeBlockedWindows}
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
                  onToggleMonitor={handleToggleMonitor}
                  onToggleWindow={onToggleWindow}
                  onClearWindows={onClearWindows}
                  onTogglePinApp={onTogglePinApp}
                  onTogglePinMonitor={onTogglePinMonitor}
                  onChangeMultiMonitorMode={(mode) =>
                    onUpdateSettings({ multiMonitorMode: mode })
                  }
                  onChangeTargetMode={(targetMode) =>
                    onUpdateSettings({ targetMode })
                  }
                  onOpenRegionOverlay={onOpenRegionOverlay}
                  onOpenRegionCropModal={onOpenRegionCropModal}
                  onClearRegion={() => onUpdateSettings({ region: null })}
                  onRestoreSessionRegion={handleRestoreSavedArea}
                  onRefresh={onRefreshMonitors}
                  onRefreshWindows={onRefreshWindows}
                />

                {/* Card 3: Quick Timing & Output */}
                <section className="rounded-[7px] border border-border bg-canvas p-2.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold tracking-wider text-ink-muted uppercase">
                      Quick Timing &amp; Output
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveSheetTab("timing")}
                      className="text-[10.5px] font-semibold text-ink underline hover:text-ink-muted"
                    >
                      All options
                    </button>
                  </div>

                  <div className="mb-2 flex flex-wrap gap-1">
                    {settings.intervalPresetsMs.slice(0, 6).map((presetMs) => {
                      const active = settings.intervalMs === presetMs;
                      return (
                        <button
                          key={presetMs}
                          type="button"
                          disabled={configLocked}
                          aria-pressed={active}
                          onClick={() =>
                            onUpdateSettings({ intervalMs: presetMs })
                          }
                          className={`rounded border px-2 py-0.5 font-mono text-[10.5px] transition-colors disabled:opacity-60 ${
                            active
                              ? "border-accent bg-accent text-accent-ink font-bold"
                              : "border-border-strong bg-surface-elevated text-ink-muted hover:bg-surface-hover hover:text-ink"
                          }`}
                        >
                          {formatInterval(presetMs)}
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-1 text-[10.5px]">
                    <button
                      type="button"
                      onClick={() => setActiveSheetTab("output")}
                      className="flex w-full items-center justify-between rounded py-0.5 text-left text-ink-muted transition-colors hover:text-ink"
                    >
                      <span>Format &amp; Cap</span>
                      <span className="font-mono text-ink">
                        {quickFormatSummary}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSheetTab("timing")}
                      className="flex w-full items-center justify-between rounded py-0.5 text-left text-ink-muted transition-colors hover:text-ink"
                    >
                      <span>Delay / Schedule</span>
                      <span className="font-mono text-ink">
                        {delayScheduleSummary}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSheetTab("output")}
                      className="flex w-full items-center justify-between rounded py-0.5 text-left text-ink-muted transition-colors hover:text-ink"
                    >
                      <span>Smart Guards</span>
                      <span
                        className={`font-semibold ${
                          activeGuardsList.length > 0
                            ? "text-ok"
                            : "text-ink-subtle"
                        }`}
                      >
                        {activeGuardsSummary}
                      </span>
                    </button>
                  </div>
                </section>
              </>
            ) : activeSheetTab === "timing" ? (
              <TimingPanel
                embedded
                settings={settings}
                disabled={configLocked}
                onUpdateSettings={onUpdateSettings}
              />
            ) : (
              <OptimizationsPanel
                embedded
                settings={settings}
                disabled={configLocked}
                lockedImageFormat={lockedImageFormat}
                onUpdateSettings={onUpdateSettings}
              />
            )}
          </div>

          {/* Bottom Sheet Footer */}
          <div className="grid shrink-0 grid-cols-3 gap-1.5 border-t border-border p-3">
            <button
              type="button"
              disabled={!folderTargetDir}
              onClick={() => folderTargetDir && onOpenFolder(folderTargetDir)}
              className="inline-flex items-center justify-center gap-1 rounded-[5px] border border-border-strong bg-surface-elevated px-2 py-1.5 text-[11px] font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-45"
            >
              <FolderOpen
                className="h-3 w-3 text-ink-muted"
                aria-hidden="true"
              />
              <span>Folder</span>
            </button>
            <button
              type="button"
              disabled={!exportTargetDir}
              onClick={() =>
                exportTargetDir && onExportSession(exportTargetDir)
              }
              className="inline-flex items-center justify-center gap-1 rounded-[5px] border border-border-strong bg-surface-elevated px-2 py-1.5 text-[11px] font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-45"
            >
              <Film className="h-3 w-3 text-ink-muted" aria-hidden="true" />
              <span>Export Last</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center justify-center gap-1 rounded-[5px] border border-border-strong bg-surface-elevated px-2 py-1.5 text-[11px] font-semibold text-ink transition-colors hover:bg-surface-hover"
            >
              <SlidersHorizontal
                className="h-3 w-3 text-ink-muted"
                aria-hidden="true"
              />
              <span>Settings</span>
            </button>
          </div>
        </aside>
      ) : (
        /* Slim Live Telemetry & Activity Sheet during Active Session */
        <aside className="flex w-[280px] shrink-0 flex-col border-l border-border bg-surface min-h-0">
          <div className="flex shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-3 py-2.5">
            <span className="text-[11px] font-bold tracking-wider text-ink uppercase">
              Live Telemetry
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-mono text-[10px] font-bold ${statusBadgeTextClass}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
              {statusBadgeLabel}
            </span>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
            {/* 4-Tile KPI Grid */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-[7px] border border-border bg-canvas px-2.5 py-2">
                <p className="text-[9.5px] tracking-wider text-ink-subtle uppercase">
                  Frames
                </p>
                <p className="mt-0.5 font-mono text-[15px] font-bold text-ink tabular-nums">
                  {stats.framesCaptured}
                </p>
                {stats.resumed && (
                  <p className="font-mono text-[9.5px] text-ink-subtle">
                    ({stats.totalSessionFrames} total)
                  </p>
                )}
              </div>

              <div className="rounded-[7px] border border-border bg-canvas px-2.5 py-2">
                <p className="text-[9.5px] tracking-wider text-ink-subtle uppercase">
                  Elapsed
                </p>
                <p className="mt-0.5 font-mono text-[15px] font-bold text-ink tabular-nums">
                  {formatDuration(displayedElapsedMs)}
                </p>
              </div>

              <div className="rounded-[7px] border border-border bg-canvas px-2.5 py-2">
                <p className="text-[9.5px] tracking-wider text-ink-subtle uppercase">
                  Disk Size
                </p>
                <p className="mt-0.5 font-mono text-[15px] font-bold text-ink tabular-nums">
                  {formatBytes(stats.bytesWritten)}
                </p>
              </div>

              <div className="rounded-[7px] border border-border bg-canvas px-2.5 py-2">
                <p className="text-[9.5px] tracking-wider text-ink-subtle uppercase">
                  Skipped
                </p>
                <p className="mt-0.5 font-mono text-[15px] font-bold text-ok tabular-nums">
                  {stats.framesSkippedUnchanged}
                </p>
                {stats.framesSkippedUnchanged > 0 && (
                  <p className="font-mono text-[9.5px] text-ink-subtle">
                    ({stats.framesSkippedUnchanged} skipped)
                  </p>
                )}
              </div>
            </div>

            {stats.statusDetail && (
              <div className="rounded-[7px] border border-border bg-canvas px-2.5 py-2 text-[10.5px] leading-snug text-ink-muted">
                {stats.statusDetail}
              </div>
            )}

            {/* Active Profile (Locked) */}
            <section className="rounded-[7px] border border-border bg-canvas p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold tracking-wider text-ink-muted uppercase">
                <span>Active Profile</span>
                <span className="text-ink-subtle">Locked</span>
              </div>
              <div className="space-y-1 text-[11px] text-ink-muted">
                <div className="flex justify-between">
                  <span>Cadence</span>
                  <strong className="font-mono text-ink">
                    {formatInterval(stats.intervalMs)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>Encoding</span>
                  <strong className="font-mono text-ink">
                    {stats.imageFormat.toUpperCase()}
                    {stats.imageFormat === "jpeg"
                      ? ` ${settings.jpegQuality}%`
                      : ""}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>Resolution</span>
                  <strong className="font-mono text-ink">
                    {settings.resolutionCap}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>Guards</span>
                  <strong className="text-ok">
                    {activeGuardsList.length} Armed
                  </strong>
                </div>
              </div>
            </section>

            {/* Live Activity Log */}
            <section
              aria-label="Activity Log Console"
              className="flex min-h-[120px] flex-1 flex-col rounded-[7px] border border-border bg-canvas p-2.5"
            >
              <div className="mb-1.5 flex shrink-0 items-center justify-between text-[10px] font-semibold tracking-wider text-ink-muted uppercase">
                <span>Activity Log</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-ink">{logs.length}</span>
                  {logs.length > 0 && (
                    <button
                      type="button"
                      onClick={onClearLogs}
                      className="text-[10px] font-normal text-ink-subtle normal-case hover:text-ink"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto font-mono text-[9.5px] leading-relaxed text-ink-muted">
                {logs.length === 0 ? (
                  <p className="text-ink-subtle">
                    No capture events recorded yet.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {logs.map((entry, idx) => (
                      <li key={`${entry.timestamp}-${idx}`}>
                        <span className="text-ink-subtle">
                          {entry.timestamp}
                        </span>{" "}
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
          </div>

          <div className="grid shrink-0 grid-cols-2 gap-1.5 border-t border-border p-3">
            <button
              type="button"
              disabled={!folderTargetDir}
              onClick={() => folderTargetDir && onOpenFolder(folderTargetDir)}
              className="inline-flex items-center justify-center gap-1 rounded-[5px] border border-border-strong bg-surface-elevated px-2 py-1.5 text-[11px] font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-45"
            >
              <FolderOpen
                className="h-3 w-3 text-ink-muted"
                aria-hidden="true"
              />
              <span>Open Folder</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center justify-center gap-1 rounded-[5px] border border-border-strong bg-surface-elevated px-2 py-1.5 text-[11px] font-semibold text-ink transition-colors hover:bg-surface-hover"
            >
              <SlidersHorizontal
                className="h-3 w-3 text-ink-muted"
                aria-hidden="true"
              />
              <span>Settings</span>
            </button>
          </div>
        </aside>
      )}

      <RegionCropModal
        isOpen={regionCropOpen}
        monitors={monitors}
        initialRegion={settings.region}
        notice={regionNotice}
        onApply={onApplyRegion}
        onClose={onCloseRegionCropModal}
      />

      {sizeWarningOpen && resumeSizeMismatch && selectedResumeSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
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
                  className="rounded border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover"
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
