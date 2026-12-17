import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AppWindow,
  Camera,
  Crop,
  Eye,
  EyeOff,
  Minus,
  Monitor,
  Plus,
  RefreshCw,
} from "lucide-react";
import { isWindowBlocked } from "../lib/persistentSources";
import {
  capturePreviewFrame,
  type CaptureRegion,
  type CaptureStats,
  type CaptureTargetMode,
  type MonitorInfo,
  type MultiMonitorMode,
  type PreviewCapabilities,
  type SelectedWindowTarget,
  type WindowInfo,
} from "../lib/tauri";

interface LivePreviewStageProps {
  active: boolean;
  monitors: MonitorInfo[];
  monitorsLoading: boolean;
  windows: WindowInfo[];
  windowsLoading: boolean;
  windowCaptureSupported: boolean;
  windowCaptureNotice: string | null;
  selectedMonitors: string[];
  selectedWindows: SelectedWindowTarget[];
  blockedWindows?: SelectedWindowTarget[];
  multiMonitorMode: MultiMonitorMode;
  targetMode: CaptureTargetMode;
  region: CaptureRegion | null;
  stats: CaptureStats;
  capabilities: PreviewCapabilities;
  configLocked: boolean;
  sourceSummaryText?: string;
  elapsedText?: string;
  floatingDock?: ReactNode;
  onOpenRegionOverlay: () => void;
  onOpenRegionCropModal: () => void;
  onRefreshWindows: () => void;
  onMeasuredFpsChange?: (
    fps: number | null,
    enabled: boolean,
    targetFps: number,
  ) => void;
}

const FPS_OPTIONS = [1, 5, 10, 15, 20];
const ZOOM_STEPS = [25, 50, 75, 100, 125, 150, 175, 200];
const PREVIEW_MAX_WIDTH = 1280;
const PREVIEW_MAX_HEIGHT = 720;
const PREVIEW_QUALITY = 70;

export function LivePreviewStage({
  active,
  monitors,
  monitorsLoading,
  windows,
  windowsLoading,
  windowCaptureSupported,
  windowCaptureNotice,
  selectedMonitors,
  selectedWindows,
  blockedWindows = [],
  multiMonitorMode,
  targetMode,
  region,
  stats,
  capabilities,
  configLocked,
  sourceSummaryText,
  elapsedText,
  floatingDock,
  onOpenRegionOverlay,
  onOpenRegionCropModal,
  onRefreshWindows,
  onMeasuredFpsChange,
}: LivePreviewStageProps) {
  const [previewEnabled, setPreviewEnabled] = useState<boolean>(
    capabilities.realTimeSupported,
  );
  const [targetFps, setTargetFps] = useState<number>(
    capabilities.defaultFps > 0 ? capabilities.defaultFps : 10,
  );
  const [scaleMode, setScaleMode] = useState<"fit" | "manual">("fit");
  const [manualZoomPct, setManualZoomPct] = useState<number>(100);
  const [fitZoomPct, setFitZoomPct] = useState<number | null>(null);
  const [sourceDimensions, setSourceDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [hasLiveFrame, setHasLiveFrame] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [measuredFps, setMeasuredFps] = useState<number>(0);
  const [fallbackImgUrl, setFallbackImgUrl] = useState<string | null>(null);
  const [manualRefreshNonce, setManualRefreshNonce] = useState<number>(0);
  const [docHidden, setDocHidden] = useState<boolean>(() =>
    typeof document !== "undefined" ? document.hidden : false,
  );

  const userToggledRef = useRef<boolean>(false);
  const userChangedFpsRef = useRef<boolean>(false);
  const lastHandledRefreshRef = useRef<number>(0);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackUrlRef = useRef<string | null>(null);
  const fpsWindowRef = useRef<{ count: number; startedAt: number }>({
    count: 0,
    startedAt: 0,
  });

  useEffect(() => {
    if (!userToggledRef.current) {
      setPreviewEnabled(capabilities.realTimeSupported);
    }
    if (!userChangedFpsRef.current && capabilities.defaultFps > 0) {
      setTargetFps(capabilities.defaultFps);
    }
  }, [capabilities]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibility = () => {
      setDocHidden(document.hidden);
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    onMeasuredFpsChange?.(
      previewEnabled ? measuredFps : null,
      previewEnabled,
      targetFps,
    );
  }, [measuredFps, previewEnabled, targetFps, onMeasuredFpsChange]);

  const activeMonitorList = useMemo(() => {
    if (monitors.length === 0) return [];
    const selected = monitors.filter((m) =>
      selectedMonitors.includes(m.deviceName),
    );
    if (selected.length > 0) return selected;
    const primary = monitors.find((m) => m.isPrimary) ?? monitors[0];
    return primary ? [primary] : [];
  }, [monitors, selectedMonitors]);

  const selectedLiveWindows = useMemo(() => {
    if (selectedWindows.length === 0) return [];
    return selectedWindows
      .map(
        (target) =>
          windows.find(
            (w) =>
              w.id === target.windowId && !isWindowBlocked(w, blockedWindows),
          ) ??
          windows.find(
            (w) =>
              target.appName &&
              !isWindowBlocked(w, blockedWindows) &&
              w.appName.toLowerCase() === target.appName.toLowerCase() &&
              (target.title === "" ||
                w.title.toLowerCase() === target.title.toLowerCase()),
          ),
      )
      .filter((w): w is WindowInfo => Boolean(w));
  }, [windows, selectedWindows, blockedWindows]);

  const visibleSelectedWindows = useMemo(
    () =>
      selectedLiveWindows.filter(
        (w) => !w.isMinimized && w.width > 0 && w.height > 0,
      ),
    [selectedLiveWindows],
  );

  const allSelectedMinimizedOrMissing =
    targetMode === "windows" &&
    selectedWindows.length > 0 &&
    visibleSelectedWindows.length === 0;

  const estimatedSourceDimensions = useMemo(() => {
    if (targetMode === "region") {
      return region ? { width: region.width, height: region.height } : null;
    }
    if (targetMode === "windows") {
      if (visibleSelectedWindows.length === 0) {
        return null;
      }
      const activeWin =
        visibleSelectedWindows.find((w) => w.isFocused) ??
        visibleSelectedWindows[0];
      return {
        width: activeWin.width,
        height: activeWin.height,
      };
    }
    if (activeMonitorList.length === 0) {
      return null;
    }
    if (activeMonitorList.length === 1) {
      return {
        width: activeMonitorList[0].width,
        height: activeMonitorList[0].height,
      };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const m of activeMonitorList) {
      minX = Math.min(minX, m.x);
      minY = Math.min(minY, m.y);
      maxX = Math.max(maxX, m.x + m.width);
      maxY = Math.max(maxY, m.y + m.height);
    }
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    return { width, height };
  }, [targetMode, region, visibleSelectedWindows, activeMonitorList]);

  const displayDimensions = estimatedSourceDimensions ?? sourceDimensions;

  const initialThumbnailUrl = useMemo(() => {
    if (targetMode === "windows") {
      return null;
    }
    if (targetMode === "region") {
      if (!region) return null;
      return (
        monitors.find((m) => m.deviceName === region.monitorDeviceName)
          ?.thumbnailDataUrl ?? null
      );
    }
    if (activeMonitorList.length === 1) {
      return activeMonitorList[0].thumbnailDataUrl;
    }
    return null;
  }, [targetMode, region, monitors, activeMonitorList]);

  // Clear live-frame flag if region or window target is unavailable.
  useEffect(() => {
    if (
      (targetMode === "region" && !region) ||
      (targetMode === "windows" &&
        (selectedWindows.length === 0 || allSelectedMinimizedOrMissing))
    ) {
      setHasLiveFrame(false);
      setSourceDimensions(null);
      setMeasuredFps(0);
    }
  }, [targetMode, region, selectedWindows.length, allSelectedMinimizedOrMissing]);

  // Compute dynamic fit zoom percentage like OBS ("33% Scale to Window").
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !displayDimensions) {
      setFitZoomPct(null);
      return;
    }

    const computeFit = () => {
      const rect = el.getBoundingClientRect();
      const availW = Math.max(1, rect.width - 24);
      const availH = Math.max(1, rect.height - 24);
      const ratio = Math.min(
        availW / Math.max(1, displayDimensions.width),
        availH / Math.max(1, displayDimensions.height),
      );
      const pct = Math.max(5, Math.min(200, Math.round(ratio * 100)));
      setFitZoomPct(pct);
    };

    computeFit();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(computeFit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [displayDimensions]);

  const targetReady =
    targetMode === "windows"
      ? windowCaptureSupported &&
        selectedWindows.length > 0 &&
        !allSelectedMinimizedOrMissing
      : monitors.length > 0 && (targetMode === "monitors" || Boolean(region));

  const selectedMonitorsKey = selectedMonitors.join("|");
  const selectedWindowsKey = selectedWindows
    .map((w) => `${w.windowId}:${w.appName}:${w.title}`)
    .join("|");
  const blockedWindowsKey = blockedWindows
    .map((w) => `${w.windowId}:${w.appName}:${w.title}`)
    .join("|");
  const regionKey = region
    ? `${region.monitorDeviceName}:${region.x},${region.y},${region.width}x${region.height}`
    : "";

  useEffect(() => {
    const isManualTrigger =
      manualRefreshNonce !== lastHandledRefreshRef.current;
    if (isManualTrigger) {
      lastHandledRefreshRef.current = manualRefreshNonce;
    }

    const shouldStream = active && previewEnabled && !docHidden && targetReady;
    const shouldRunOnce = active && !docHidden && targetReady && isManualTrigger;

    if (!shouldStream && !shouldRunOnce) {
      if (!previewEnabled) {
        setMeasuredFps(0);
      }
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;

    fpsWindowRef.current = { count: 0, startedAt: performance.now() };

    const scheduleNext = (delayMs: number) => {
      if (cancelled || !shouldStream) return;
      timerId = window.setTimeout(() => {
        void pullFrame();
      }, delayMs);
    };

    const paintBuffer = async (buf: ArrayBuffer) => {
      const blob = new Blob([buf], { type: "image/jpeg" });
      const canvas = canvasRef.current;

      if (typeof createImageBitmap === "function" && canvas) {
        const bitmap = await createImageBitmap(blob);
        if (cancelled) {
          bitmap.close();
          return;
        }
        if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0);
        }
        setSourceDimensions((prev) =>
          prev && prev.width === bitmap.width && prev.height === bitmap.height
            ? prev
            : { width: bitmap.width, height: bitmap.height },
        );
        bitmap.close();
      } else if (
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function"
      ) {
        const nextUrl = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(nextUrl);
          return;
        }
        const prevUrl = fallbackUrlRef.current;
        fallbackUrlRef.current = nextUrl;
        setFallbackImgUrl(nextUrl);
        if (prevUrl) {
          URL.revokeObjectURL(prevUrl);
        }
      }

      if (cancelled) return;
      setHasLiveFrame(true);
      setPreviewError(null);

      const now = performance.now();
      const win = fpsWindowRef.current;
      win.count += 1;
      const elapsed = now - win.startedAt;
      if (elapsed >= 800) {
        setMeasuredFps(Math.round((win.count * 1000) / elapsed));
        win.count = 0;
        win.startedAt = now;
      }
    };

    const pullFrame = async () => {
      if (cancelled) return;
      const frameStart = performance.now();

      try {
        const buf = await capturePreviewFrame({
          targetMode,
          selectedMonitors,
          multiMonitorMode,
          region,
          selectedWindows,
          blockedWindows,
          maxWidth: PREVIEW_MAX_WIDTH,
          maxHeight: PREVIEW_MAX_HEIGHT,
          quality: PREVIEW_QUALITY,
        });

        if (cancelled) return;

        if (buf && buf.byteLength > 0) {
          await paintBuffer(buf);
          const spent = performance.now() - frameStart;
          const budget = 1000 / Math.max(1, targetFps);
          scheduleNext(Math.max(8, Math.round(budget - spent)));
        } else {
          scheduleNext(400);
        }
      } catch (err) {
        if (cancelled) return;
        setPreviewError(err instanceof Error ? err.message : String(err));
        scheduleNext(1000);
      }
    };

    void pullFrame();

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
    // Primitive dependency keys keep the stream stable across parent re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    active,
    previewEnabled,
    docHidden,
    targetReady,
    targetMode,
    selectedMonitorsKey,
    selectedWindowsKey,
    blockedWindowsKey,
    windowCaptureSupported,
    multiMonitorMode,
    regionKey,
    targetFps,
    monitors.length,
    manualRefreshNonce,
  ]);

  useEffect(() => {
    return () => {
      if (
        fallbackUrlRef.current &&
        typeof URL !== "undefined" &&
        typeof URL.revokeObjectURL === "function"
      ) {
        URL.revokeObjectURL(fallbackUrlRef.current);
        fallbackUrlRef.current = null;
      }
    };
  }, []);

  const displayedZoomPct =
    scaleMode === "fit" ? (fitZoomPct ?? 100) : manualZoomPct;

  const handleZoomStep = (direction: -1 | 1) => {
    const base = scaleMode === "fit" ? (fitZoomPct ?? 100) : manualZoomPct;
    const next =
      direction < 0
        ? Math.max(25, Math.floor((base - 1) / 25) * 25)
        : Math.min(200, Math.ceil((base + 1) / 25) * 25);
    setScaleMode("manual");
    setManualZoomPct(next);
  };

  const handleTogglePreview = () => {
    userToggledRef.current = true;
    setPreviewEnabled((prev) => !prev);
  };

  const isCapturing = stats.state === "capturing";
  const isPaused = stats.state === "paused";
  const isCountdown = stats.state === "countdown";
  const isScheduled = stats.state === "scheduled";
  const isWaiting =
    stats.state === "waitingForDisplay" || stats.state === "waitingForWindow";
  const isHibernating = stats.state === "hibernating";

  const stageBadgeLabel = isCapturing
    ? "REC"
    : isPaused
      ? "PAUSED"
      : isCountdown
        ? `STARTING IN ${stats.countdownRemainingSec ?? 0}S`
        : isScheduled
          ? "SCHEDULED"
          : isWaiting
            ? "WAITING"
            : isHibernating
              ? "HIBERNATING"
              : previewEnabled
                ? "LIVE"
                : "PREVIEW OFF";

  const stageBadgeDot = isCapturing
    ? "animate-pulse bg-rec shadow-[0_0_8px_rgba(255,59,48,0.85)]"
    : isPaused || isWaiting
      ? "bg-warn"
      : isCountdown || isScheduled
        ? "animate-pulse bg-ink"
        : isHibernating
          ? "bg-ink-muted"
          : previewEnabled
            ? "bg-ok"
            : "bg-ink-subtle";

  const leftPillClass = isCapturing
    ? "border-rec/65 bg-[#1e0a0a]/92 text-red-200"
    : isPaused || isWaiting
      ? "border-warn/45 bg-amber-950/80 text-amber-100"
      : "border-border-strong bg-surface/92 text-ink";

  const sourceDimensionText = displayDimensions
    ? `${displayDimensions.width}×${displayDimensions.height}`
    : null;

  const modeTag =
    targetMode === "region"
      ? "Area"
      : targetMode === "windows"
        ? selectedWindows.length > 1
          ? "Active App"
          : "App Window"
        : activeMonitorList.length > 1
          ? multiMonitorMode === "stitched"
            ? "Stitched"
            : "Composite"
          : "Display";

  const cleanSourceLabel = sourceSummaryText
    ? sourceSummaryText.replace(/^Source:\s*/i, "")
    : sourceDimensionText
      ? `${modeTag} · ${sourceDimensionText}`
      : modeTag;

  const canvasStyle =
    scaleMode === "manual" && displayDimensions
      ? {
          width: `${Math.max(1, Math.round((displayDimensions.width * manualZoomPct) / 100))}px`,
          height: `${Math.max(1, Math.round((displayDimensions.height * manualZoomPct) / 100))}px`,
        }
      : displayDimensions
        ? {
            aspectRatio: `${displayDimensions.width} / ${displayDimensions.height}`,
          }
        : undefined;

  const frameBorderClass = isCapturing
    ? "border-2 border-rec shadow-[0_24px_60px_rgba(255,59,48,0.16)]"
    : "border border-border-strong shadow-[0_24px_60px_rgba(0,0,0,0.78)]";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[radial-gradient(circle_at_50%_45%,#141418_0%,#050507_75%)]">
      {/* Top Floating HUD Bar */}
      <div className="pointer-events-none absolute top-3.5 right-4.5 left-4.5 z-10 flex items-center justify-between gap-3">
        <div
          className={`pointer-events-auto inline-flex min-w-0 max-w-[55%] items-center gap-2 rounded-full border px-3 py-1 text-[11px] shadow-[0_8px_20px_rgba(0,0,0,0.45)] backdrop-blur-xs ${leftPillClass}`}
        >
          <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${stageBadgeDot}`} />
          <span className="font-mono font-bold tracking-wide">
            {stageBadgeLabel}
          </span>
          {isCapturing && elapsedText && (
            <span className="font-mono font-bold text-ink tabular-nums">
              {elapsedText}
            </span>
          )}
          <span
            className={`truncate ${
              isCapturing ? "text-red-200/85" : "text-ink-muted"
            }`}
          >
            {isCapturing && stats.sessionName
              ? `· ${stats.sessionName}`
              : cleanSourceLabel}
          </span>
          {!isCapturing && sourceDimensionText && !cleanSourceLabel.includes("×") && (
            <span className="hidden shrink-0 font-mono text-[10px] text-ink-subtle sm:inline">
              · {sourceDimensionText}
            </span>
          )}
        </div>

        <div className="pointer-events-auto inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border-strong bg-surface/92 px-2.5 py-1 font-mono text-[10.5px] text-ink shadow-[0_8px_20px_rgba(0,0,0,0.45)] backdrop-blur-xs">
          <button
            type="button"
            aria-label="Zoom out preview"
            onClick={() => handleZoomStep(-1)}
            disabled={!displayDimensions}
            className="flex h-4 w-4 items-center justify-center rounded text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
          >
            <Minus className="h-3 w-3" aria-hidden="true" />
          </button>

          <select
            aria-label="Preview scale mode"
            value={scaleMode === "fit" ? "fit" : String(manualZoomPct)}
            onChange={(e) => {
              const val = e.target.value;
              if (val === "fit") {
                setScaleMode("fit");
              } else {
                setScaleMode("manual");
                setManualZoomPct(Number.parseInt(val, 10) || 100);
              }
            }}
            className="cursor-pointer bg-transparent text-ink-muted focus:text-ink focus:outline-none"
          >
            <option value="fit" className="bg-surface text-ink">
              Scale: Fit ({displayedZoomPct}%)
            </option>
            {ZOOM_STEPS.map((pct) => (
              <option key={pct} value={String(pct)} className="bg-surface text-ink">
                {pct}%
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-label="Zoom in preview"
            onClick={() => handleZoomStep(1)}
            disabled={!displayDimensions}
            className="flex h-4 w-4 items-center justify-center rounded text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
          </button>

          <span className="h-3 w-px bg-border-strong" aria-hidden="true" />

          <label htmlFor="preview-fps-select" className="sr-only">
            Preview frame rate
          </label>
          <select
            id="preview-fps-select"
            aria-label="Preview frame rate"
            value={targetFps}
            onChange={(e) => {
              userChangedFpsRef.current = true;
              setTargetFps(Number.parseInt(e.target.value, 10) || 10);
            }}
            title={
              previewEnabled && hasLiveFrame && measuredFps > 0
                ? `Measured ${measuredFps} FPS (target ${targetFps} FPS)`
                : `Target ${targetFps} FPS`
            }
            className="cursor-pointer bg-transparent text-ink focus:outline-none"
          >
            {FPS_OPTIONS.map((fps) => (
              <option key={fps} value={fps} className="bg-surface text-ink">
                {fps} FPS
              </option>
            ))}
          </select>

          <span className="h-3 w-px bg-border-strong" aria-hidden="true" />

          <button
            type="button"
            aria-label="Refresh preview snapshot"
            title="Refresh preview snapshot"
            disabled={!targetReady}
            onClick={() => setManualRefreshNonce((n) => n + 1)}
            className="inline-flex items-center gap-1 rounded px-1 font-sans text-[10.5px] font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
          >
            <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
            <span>Snapshot</span>
          </button>

          <span className="h-3 w-px bg-border-strong" aria-hidden="true" />

          <button
            type="button"
            onClick={handleTogglePreview}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[10.5px] font-medium transition-colors ${
              previewEnabled
                ? "text-ink-muted hover:bg-surface-hover hover:text-ink"
                : "bg-accent text-accent-ink font-semibold hover:bg-accent-hover"
            }`}
          >
            {previewEnabled ? (
              <>
                <EyeOff className="h-3 w-3" aria-hidden="true" />
                <span>Pause Preview</span>
              </>
            ) : (
              <>
                <Camera className="h-3 w-3" aria-hidden="true" />
                <span>Enable Preview</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Preview Viewport */}
      <div
        ref={viewportRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto px-6 pt-14 pb-[84px]"
      >
        {/* Viewport Stage Content */}
        {targetMode === "windows" && !windowCaptureSupported ? (
          <div className="flex max-w-sm flex-col items-center justify-center gap-2 rounded-lg border border-warn/40 bg-amber-950/30 px-6 py-6 text-center text-amber-100">
            <AppWindow className="h-7 w-7 text-warn" aria-hidden="true" />
            <p className="text-xs font-semibold">
              App Window Capture Unavailable
            </p>
            <p className="text-[11px] leading-relaxed text-amber-200/90">
              {windowCaptureNotice ??
                "Application window enumeration is unsupported in this display session."}
            </p>
          </div>
        ) : targetMode === "windows" && selectedWindows.length === 0 ? (
          <div className="flex max-w-sm flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface/80 px-6 py-6 text-center">
            <AppWindow className="h-7 w-7 text-ink" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-ink">
                No app windows selected
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                Pick one or more open apps from Sources to preview only those windows.
              </p>
            </div>
            <button
              type="button"
              disabled={configLocked || windowsLoading}
              onClick={onRefreshWindows}
              className="inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${windowsLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh Apps
            </button>
          </div>
        ) : targetMode === "windows" && allSelectedMinimizedOrMissing ? (
          <div className="flex max-w-sm flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface/80 px-6 py-6 text-center">
            <AppWindow className="h-7 w-7 text-warn" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-ink">
                {windowsLoading && windows.length === 0
                  ? "Scanning open windows..."
                  : "Selected app window is minimized or closed"}
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                Restore the window or refresh open apps to resume live preview.
              </p>
            </div>
            <button
              type="button"
              disabled={configLocked || windowsLoading}
              onClick={onRefreshWindows}
              className="inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${windowsLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh Apps
            </button>
          </div>
        ) : targetMode !== "windows" && monitors.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong bg-surface/60 px-6 py-8 text-center">
            <Monitor className="h-8 w-8 text-ink-subtle" aria-hidden="true" />
            <p className="text-xs font-medium text-ink-muted">
              {monitorsLoading
                ? "Scanning connected displays..."
                : "No displays detected yet."}
            </p>
          </div>
        ) : targetMode === "region" && !region ? (
          <div className="flex max-w-sm flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface/80 px-6 py-6 text-center">
            <Crop className="h-7 w-7 text-ink" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-ink">
                No capture area selected
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                Select a screen region to begin live previewing your crop.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={configLocked}
                onClick={onOpenRegionOverlay}
                className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-50"
              >
                Select Screen Area
              </button>
              <button
                type="button"
                disabled={configLocked}
                onClick={onOpenRegionCropModal}
                className="rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
              >
                Adjust Crop
              </button>
            </div>
          </div>
        ) : !previewEnabled && !hasLiveFrame && !initialThumbnailUrl ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-border bg-surface/80 px-6 py-6 text-center">
            <EyeOff className="h-7 w-7 text-ink-subtle" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-ink">
                Preview is disabled
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                Enable real-time preview or take a single snapshot.
              </p>
            </div>
            <button
              type="button"
              onClick={handleTogglePreview}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-hover"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Enable Preview
            </button>
          </div>
        ) : (
          <div
            className={`relative flex items-center justify-center overflow-hidden rounded-lg bg-black ${
              scaleMode === "fit" ? "max-h-full max-w-full" : "shrink-0"
            } ${frameBorderClass}`}
            style={canvasStyle}
          >
            <canvas
              ref={canvasRef}
              data-testid="live-preview-canvas"
              aria-label="Real-time display preview"
              className={
                hasLiveFrame && !fallbackImgUrl
                  ? scaleMode === "fit"
                    ? "block max-h-full max-w-full object-contain"
                    : "block h-full w-full object-contain"
                  : "hidden"
              }
            />

            {hasLiveFrame && fallbackImgUrl && (
              <img
                src={fallbackImgUrl}
                alt="Real-time display preview"
                className={
                  scaleMode === "fit"
                    ? "block max-h-full max-w-full object-contain"
                    : "block h-full w-full object-contain"
                }
              />
            )}

            {!hasLiveFrame && initialThumbnailUrl && (
              <img
                src={initialThumbnailUrl}
                alt="Initial display preview"
                className={
                  scaleMode === "fit"
                    ? "block max-h-full max-w-full object-contain"
                    : "block h-full w-full object-contain"
                }
              />
            )}

            {!hasLiveFrame && !initialThumbnailUrl && (
              <div className="flex h-full min-h-[140px] min-w-[240px] flex-col items-center justify-center gap-2 bg-surface/50 px-6 text-center">
                <Monitor className="h-7 w-7 text-ink-subtle" aria-hidden="true" />
                <p className="text-xs text-ink-muted">
                  Connecting live preview...
                </p>
              </div>
            )}

            {targetMode === "region" && region && !hasLiveFrame && initialThumbnailUrl && (
              <div className="pointer-events-none absolute inset-0 flex items-end justify-center bg-gradient-to-t from-canvas/80 via-transparent to-transparent p-2">
                <span className="rounded bg-canvas/90 px-2 py-0.5 font-mono text-[10px] text-ink-muted">
                  Cropping {region.width}×{region.height}
                </span>
              </div>
            )}

            {!previewEnabled && (hasLiveFrame || initialThumbnailUrl) && (
              <div className="absolute right-2 bottom-2 flex items-center gap-1.5 rounded bg-canvas/90 px-2 py-1 text-[11px] text-ink-muted ring-1 ring-border">
                <span>Preview paused</span>
              </div>
            )}
          </div>
        )}

        {capabilities.notice && (
          <div className="pointer-events-none absolute bottom-[88px] left-4 z-10 rounded bg-canvas/90 px-2.5 py-1 text-[11px] text-amber-200 ring-1 ring-warn/40">
            {capabilities.notice}
          </div>
        )}

        {previewError && (
          <div className="pointer-events-none absolute right-4 bottom-[88px] z-10 rounded bg-rec-soft/90 px-2.5 py-1 text-[11px] text-red-200 ring-1 ring-rec/40">
            Preview error: {previewError}
          </div>
        )}
      </div>

      {floatingDock && (
        <div className="pointer-events-none absolute right-4 bottom-4 left-4 z-20 flex justify-center">
          {floatingDock}
        </div>
      )}
    </div>
  );
}
