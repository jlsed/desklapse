import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Film,
  FolderOpen,
  FolderSearch,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  formatBytes,
  formatDurationPrecise,
  formatInterval,
  formatSpeedup,
} from "../lib/format";
import {
  EXPORT_CODEC_CONTAINERS,
  EXPORT_CODEC_CRF_META,
  inspectExportSource,
  pickExportOutputDirectory,
  pickExportSourceDirectory,
  type CaptureSettings,
  type CaptureStats,
  type ExportCodec,
  type ExportLogEntry,
  type ExportResolution,
  type ExportSettings,
  type ExportSourceInfo,
  type ExportSpeedPreset,
  type ExportStatus,
  type ExportTimestampFormat,
  type SessionSummary,
  type StartExportRequest,
} from "../lib/tauri";
import { ExportPreviewStage } from "./ExportPreviewStage";

interface ExportViewProps {
  settings: CaptureSettings;
  sessions: SessionSummary[];
  sessionsLoading: boolean;
  captureStats: CaptureStats;
  selectedSourceDir: string | null;
  defaultExportsDir: string | null;
  ffmpegAvailable: boolean;
  exportStatus: ExportStatus;
  exportLogs: ExportLogEntry[];
  onUpdateSettings: (patch: Partial<CaptureSettings>) => void;
  onSelectSourceDir: (dir: string) => void;
  onRefreshSessions: () => void;
  onStartExport: (request: StartExportRequest) => Promise<void>;
  onCancelExport: () => Promise<void>;
  onPlayOutput: (path: string) => void;
  onRevealOutput: (path: string) => void;
  onOpenSettings: () => void;
  onClearExportLogs: () => void;
}

const FPS_PRESETS = [24, 30, 60];
const DURATION_PRESETS = [15, 30, 60];
const RESOLUTION_OPTIONS: {
  id: ExportResolution;
  label: string;
  shortLabel: string;
  cap: number | null;
}[] = [
  { id: "original", label: "Original", shortLabel: "Orig", cap: null },
  { id: "4k", label: "4K", shortLabel: "4K", cap: 2160 },
  { id: "1440p", label: "1440p", shortLabel: "1440p", cap: 1440 },
  { id: "1080p", label: "1080p", shortLabel: "1080p", cap: 1080 },
  { id: "720p", label: "720p", shortLabel: "720p", cap: 720 },
];
const CODEC_SHORT_LABEL: Record<ExportCodec, string> = {
  h264: "H.264",
  h265: "H.265",
  vp9: "VP9",
  av1: "AV1",
};
const TIMESTAMP_FORMAT_OPTIONS: {
  id: ExportTimestampFormat;
  label: string;
  sample: string;
}[] = [
  { id: "dateTime", label: "24h Date & Time", sample: "2026-11-23 14:05:12" },
  { id: "timeOnly", label: "24h Time", sample: "14:05:12" },
  { id: "dateTime12h", label: "12h Date & Time", sample: "Nov 23, 2026 02:05:12 PM" },
  { id: "time12h", label: "12h Time", sample: "02:05:12 PM" },
];

function computeEvenTargetEstimate(
  width: number,
  height: number,
  resolution: ExportResolution,
): { width: number; height: number } | null {
  if (width <= 0 || height <= 0) return null;
  const roundUpEven = (d: number) => Math.max(2, d + (d % 2));
  const cap = RESOLUTION_OPTIONS.find((r) => r.id === resolution)?.cap ?? null;
  if (!cap) {
    return { width: roundUpEven(width), height: roundUpEven(height) };
  }
  const shortEdge = Math.min(width, height);
  if (shortEdge <= cap) {
    return { width: roundUpEven(width), height: roundUpEven(height) };
  }
  const scale = cap / shortEdge;
  const roundNearestEven = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  return {
    width: roundNearestEven(width * scale),
    height: roundNearestEven(height * scale),
  };
}

function normalizePathKey(path: string | null | undefined): string {
  if (!path) return "";
  return path.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function isPathSameOrNested(
  parentPath: string | null | undefined,
  candidatePath: string | null | undefined,
): boolean {
  const parent = normalizePathKey(parentPath);
  const candidate = normalizePathKey(candidatePath);
  if (!parent || !candidate) return false;
  return candidate === parent || candidate.startsWith(`${parent}/`);
}

export function ExportView({
  settings,
  sessions,
  sessionsLoading,
  captureStats,
  selectedSourceDir,
  defaultExportsDir,
  ffmpegAvailable,
  exportStatus,
  exportLogs,
  onUpdateSettings,
  onSelectSourceDir,
  onRefreshSessions,
  onStartExport,
  onCancelExport,
  onPlayOutput,
  onRevealOutput,
  onOpenSettings,
  onClearExportLogs,
}: ExportViewProps) {
  const [sourceInfo, setSourceInfo] = useState<ExportSourceInfo | null>(null);
  const [loadingSource, setLoadingSource] = useState<boolean>(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [activeTrackId, setActiveTrackId] = useState<string>("");
  const [batchMode, setBatchMode] = useState<boolean>(false);
  const [batchTrackIds, setBatchTrackIds] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(0);
  const [outputName, setOutputName] = useState<string>("");
  const [logsExpanded, setLogsExpanded] = useState<boolean>(false);
  const [renderRightTab, setRenderRightTab] = useState<"console" | "profile">(
    "console",
  );
  const [startPending, setStartPending] = useState<boolean>(false);

  const prevInspectedDirRef = useRef<string | null>(null);
  const prevCaptureStateRef = useRef<CaptureStats["state"]>(captureStats.state);
  const liveConsoleRef = useRef<HTMLDivElement | null>(null);

  const exportSettings = settings.export;

  // Auto-select latest session on initial open if none selected yet.
  useEffect(() => {
    if (!selectedSourceDir && sessions.length > 0) {
      onSelectSourceDir(sessions[0].sessionDir);
    }
  }, [selectedSourceDir, sessions, onSelectSourceDir]);

  const loadSourceDetails = useCallback(
    async (dir: string, preserveTrimAndTrack: boolean) => {
      setLoadingSource(true);
      setInspectError(null);
      try {
        const info = await inspectExportSource(dir);
        setSourceInfo(info);

        const tracks = info.tracks;
        const firstTrack = tracks[0] ?? null;
        if (
          !preserveTrimAndTrack ||
          prevInspectedDirRef.current !== info.sourceDir
        ) {
          prevInspectedDirRef.current = info.sourceDir;
          setActiveTrackId(firstTrack?.id ?? "");
          setBatchMode(false);
          setBatchTrackIds(tracks.map((t) => t.id));
          setCurrentIndex(0);
          setTrimStart(0);
          setTrimEnd(firstTrack ? Math.max(0, firstTrack.frameCount - 1) : 0);
          setOutputName(info.name);
        } else {
          const matched =
            tracks.find((t) => t.id === activeTrackId) ?? firstTrack;
          if (matched) {
            const maxIdx = Math.max(0, matched.frameCount - 1);
            setActiveTrackId(matched.id);
            setCurrentIndex((prev) => Math.min(prev, maxIdx));
            setTrimStart((prev) => Math.min(prev, maxIdx));
            setTrimEnd((prev) => Math.min(Math.max(prev, 0), maxIdx));
          }
        }
      } catch (err) {
        setSourceInfo(null);
        setInspectError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingSource(false);
      }
    },
    [activeTrackId],
  );

  useEffect(() => {
    if (!selectedSourceDir) {
      setSourceInfo(null);
      prevInspectedDirRef.current = null;
      return;
    }
    const sameDir =
      normalizePathKey(prevInspectedDirRef.current) ===
      normalizePathKey(selectedSourceDir);
    void loadSourceDetails(selectedSourceDir, sameDir);
    // Intentionally triggers when selectedSourceDir changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSourceDir]);

  // Re-inspect selected source if capture state changes (e.g., active recording stops).
  useEffect(() => {
    const prev = prevCaptureStateRef.current;
    prevCaptureStateRef.current = captureStats.state;
    if (prev !== captureStats.state && selectedSourceDir) {
      void loadSourceDetails(selectedSourceDir, true);
    }
  }, [captureStats.state, selectedSourceDir, loadSourceDetails]);

  const isRunning =
    exportStatus.state === "preparing" || exportStatus.state === "encoding";

  // Keep live console scrolled to latest log entry during active renders.
  useEffect(() => {
    if (isRunning && renderRightTab === "console" && liveConsoleRef.current) {
      liveConsoleRef.current.scrollTop = liveConsoleRef.current.scrollHeight;
    }
  }, [exportLogs.length, isRunning, renderRightTab]);

  const updateExportSettings = useCallback(
    (patch: Partial<ExportSettings>) => {
      onUpdateSettings({
        export: {
          ...exportSettings,
          ...patch,
        },
      });
    },
    [exportSettings, onUpdateSettings],
  );

  const activeTrack = useMemo(() => {
    if (!sourceInfo || sourceInfo.tracks.length === 0) return null;
    return (
      sourceInfo.tracks.find((t) => t.id === activeTrackId) ??
      sourceInfo.tracks[0]
    );
  }, [sourceInfo, activeTrackId]);

  const handleSelectTrack = (trackId: string) => {
    if (!sourceInfo) return;
    const target = sourceInfo.tracks.find((t) => t.id === trackId);
    if (!target) return;
    const maxIdx = Math.max(0, target.frameCount - 1);
    setActiveTrackId(trackId);
    setCurrentIndex(0);
    setTrimStart(0);
    setTrimEnd(maxIdx);
  };

  const handleToggleBatchTrack = (trackId: string) => {
    setBatchTrackIds((prev) => {
      if (prev.includes(trackId)) {
        return prev.length > 1 ? prev.filter((id) => id !== trackId) : prev;
      }
      return [...prev, trackId];
    });
  };

  const handleBrowseSourceFolder = async () => {
    try {
      const picked = await pickExportSourceDirectory(selectedSourceDir);
      if (picked) {
        onSelectSourceDir(picked);
      }
    } catch {
      // Dialog cancelled or unavailable in non-Tauri test environments
    }
  };

  const handleBrowseExportsDir = async () => {
    try {
      const picked = await pickExportOutputDirectory(
        exportSettings.exportDirOverride ?? defaultExportsDir,
      );
      if (picked) {
        updateExportSettings({ exportDirOverride: picked });
      }
    } catch {
      // Dialog cancelled or unavailable in non-Tauri test environments
    }
  };

  const handleCodecChange = (codec: ExportCodec) => {
    const validContainers = EXPORT_CODEC_CONTAINERS[codec];
    const nextContainer = validContainers.includes(exportSettings.container)
      ? exportSettings.container
      : validContainers[0];
    const oldMeta = EXPORT_CODEC_CRF_META[exportSettings.codec];
    const newMeta = EXPORT_CODEC_CRF_META[codec];
    let nextCrf = exportSettings.crf;
    if (exportSettings.crf === oldMeta.high) {
      nextCrf = newMeta.high;
    } else if (exportSettings.crf === oldMeta.balanced) {
      nextCrf = newMeta.balanced;
    } else if (exportSettings.crf === oldMeta.compact) {
      nextCrf = newMeta.compact;
    } else {
      nextCrf = Math.min(newMeta.max, Math.max(newMeta.min, exportSettings.crf));
    }
    updateExportSettings({
      codec,
      container: nextContainer,
      crf: nextCrf,
    });
  };

  const frameCount = activeTrack?.frameCount ?? 0;
  const maxIndex = Math.max(0, frameCount - 1);
  const safeTrimStart = Math.min(Math.max(0, trimStart), maxIndex);
  const safeTrimEnd = Math.min(Math.max(safeTrimStart, trimEnd), maxIndex);
  const selectedFrameCount =
    frameCount > 0 ? safeTrimEnd - safeTrimStart + 1 : 0;

  const estimatedDims = activeTrack
    ? computeEvenTargetEstimate(
        activeTrack.width,
        activeTrack.height,
        exportSettings.resolution,
      )
    : null;

  const estimatedDurationSec =
    selectedFrameCount === 0
      ? 0
      : exportSettings.timingMode === "fixedFps"
        ? selectedFrameCount / Math.max(1, exportSettings.fps)
        : exportSettings.targetDurationSec;

  const effectiveFpsForSpeedup =
    exportSettings.timingMode === "fixedFps"
      ? exportSettings.fps
      : selectedFrameCount > 0
        ? selectedFrameCount / Math.max(1, exportSettings.targetDurationSec)
        : exportSettings.fps;

  const speedupLabel = sourceInfo?.intervalMs
    ? formatSpeedup(sourceInfo.intervalMs, effectiveFpsForSpeedup)
    : "—";

  const activeCaptureDirKey =
    captureStats.state !== "idle"
      ? normalizePathKey(captureStats.sessionDir)
      : "";
  const isSourceActiveCapture =
    Boolean(sourceInfo?.isActiveCapture) ||
    (Boolean(activeCaptureDirKey) &&
      (isPathSameOrNested(captureStats.sessionDir, selectedSourceDir) ||
        isPathSameOrNested(selectedSourceDir, captureStats.sessionDir)));

  const effectiveTracksToExport = useMemo(() => {
    if (!sourceInfo || sourceInfo.tracks.length === 0) return [];
    if (sourceInfo.isSeparateMode && batchMode) {
      return batchTrackIds.filter((id) =>
        sourceInfo.tracks.some((t) => t.id === id && t.frameCount > 0),
      );
    }
    return activeTrack && activeTrack.frameCount > 0 ? [activeTrack.id] : [];
  }, [sourceInfo, batchMode, batchTrackIds, activeTrack]);

  const queueTracks = useMemo(() => {
    if (sourceInfo && effectiveTracksToExport.length > 0) {
      return effectiveTracksToExport
        .map((id) => sourceInfo.tracks.find((t) => t.id === id))
        .filter((t): t is NonNullable<typeof t> => Boolean(t));
    }
    if (activeTrack) {
      return [activeTrack];
    }
    return [];
  }, [sourceInfo, effectiveTracksToExport, activeTrack]);

  const encodingPreviewTrack = useMemo(() => {
    if (!sourceInfo || sourceInfo.tracks.length === 0) return activeTrack;
    if (exportStatus.currentTrackLabel) {
      const matched = sourceInfo.tracks.find(
        (t) => t.label === exportStatus.currentTrackLabel,
      );
      if (matched) return matched;
    }
    return queueTracks[exportStatus.trackIndex] ?? activeTrack;
  }, [
    sourceInfo,
    exportStatus.currentTrackLabel,
    exportStatus.trackIndex,
    queueTracks,
    activeTrack,
  ]);

  const canExport =
    !isRunning &&
    !startPending &&
    ffmpegAvailable &&
    !isSourceActiveCapture &&
    Boolean(sourceInfo) &&
    effectiveTracksToExport.length > 0;

  const handleStart = async () => {
    if (!sourceInfo || !canExport) return;
    setStartPending(true);
    setActionError(null);
    setRenderRightTab("console");
    try {
      await onStartExport({
        sourceDir: sourceInfo.sourceDir,
        trackIds: effectiveTracksToExport,
        referenceTrackId: activeTrack?.id ?? null,
        trimStart: safeTrimStart,
        trimEnd: safeTrimEnd,
        outputName: outputName.trim() ? outputName.trim() : sourceInfo.name,
        outputDirOverride: exportSettings.exportDirOverride,
        customFfmpegPath: settings.customFfmpegPath,
        settings: exportSettings,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setStartPending(false);
    }
  };

  const selectedInSessionList = sessions.some(
    (s) =>
      normalizePathKey(s.sessionDir) === normalizePathKey(selectedSourceDir),
  );
  const crfMeta = EXPORT_CODEC_CRF_META[exportSettings.codec];
  const supportedContainers = EXPORT_CODEC_CONTAINERS[exportSettings.codec];
  const effectiveExportsDirLabel =
    exportSettings.exportDirOverride ??
    defaultExportsDir ??
    "Default OS application exports folder";
  const targetOutputFilename = `${
    outputName.trim() || sourceInfo?.name || "timelapse"
  }.${exportSettings.container}`;

  const activeTimestampMeta =
    TIMESTAMP_FORMAT_OPTIONS.find(
      (opt) => opt.id === exportSettings.timestampFormat,
    ) ?? TIMESTAMP_FORMAT_OPTIONS[0];
  const activeResolutionMeta =
    RESOLUTION_OPTIONS.find((opt) => opt.id === exportSettings.resolution) ??
    RESOLUTION_OPTIONS[0];

  const outputStatusBadge = !ffmpegAvailable || isSourceActiveCapture
    ? { label: "BLOCKED", cls: "text-red-300" }
    : exportStatus.state === "completed"
      ? { label: "COMPLETE", cls: "text-ok" }
      : exportStatus.state === "cancelled"
        ? { label: "CANCELLED", cls: "text-amber-300" }
        : exportStatus.state === "failed"
          ? { label: "FAILED", cls: "text-red-300" }
          : { label: "READY", cls: "text-ok" };

  const renderHeaderLeft =
    exportStatus.trackCount > 1
      ? `Encoding Track ${exportStatus.trackIndex + 1}/${exportStatus.trackCount} · ${
          encodingPreviewTrack?.label ?? exportStatus.currentTrackLabel ?? ""
        }`
      : `Encoding · ${
          encodingPreviewTrack?.label ??
          exportStatus.currentTrackLabel ??
          sourceInfo?.name ??
          "Timelapse"
        }`;
  const renderHeaderRight =
    exportStatus.totalFrames > 0
      ? `${exportStatus.encodedFrames.toLocaleString()} / ${exportStatus.totalFrames.toLocaleString()}f`
      : exportStatus.state === "preparing"
        ? "Preparing"
        : "—";

  const profileCompactSummary = [
    exportSettings.timingMode === "fixedFps"
      ? `${exportSettings.fps} FPS`
      : `${exportSettings.targetDurationSec}s @ ${exportSettings.fps} FPS`,
    activeResolutionMeta.shortLabel,
    `${CODEC_SHORT_LABEL[exportSettings.codec]} .${exportSettings.container}`,
    `CRF ${exportSettings.crf}`,
    `Timestamp ${exportSettings.timestampOverlayEnabled ? "ON" : "OFF"}`,
  ].join(" · ");

  // ============================================================================
  // MODE B: E4 ACTIVE RENDER QUEUE & BATCH STUDIO
  // ============================================================================
  if (isRunning) {
    const queueDisplayCount = Math.max(
      queueTracks.length,
      exportStatus.trackCount || 1,
    );

    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden p-2.5">
          {/* Top Row: Live Preview Card + Active Render Card */}
          <div className="flex min-h-0 flex-[1.08] gap-2.5">
            <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface">
              <ExportPreviewStage
                sourceInfo={sourceInfo}
                activeTrack={encodingPreviewTrack}
                loadingSource={loadingSource}
                currentIndex={currentIndex}
                trimStart={safeTrimStart}
                trimEnd={safeTrimEnd}
                trimLocked={true}
                timestampOverlayEnabled={exportSettings.timestampOverlayEnabled}
                timestampFormat={exportSettings.timestampFormat}
                encodingMode={true}
                encodingHeaderLeft={renderHeaderLeft}
                encodingHeaderRight={renderHeaderRight}
                encodingProgressPct={exportStatus.percent}
                onChangeIndex={setCurrentIndex}
                onChangeTrim={(s, e) => {
                  setTrimStart(s);
                  setTrimEnd(e);
                }}
                onBrowseFolder={() => void handleBrowseSourceFolder()}
              />
            </section>

            {/* Top-Right: Active Render Hero Card */}
            <section className="flex w-[360px] shrink-0 flex-col overflow-hidden rounded-lg border border-border-strong bg-surface xl:w-[392px]">
              <header className="flex h-[34px] shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-3 text-[10.5px] font-bold tracking-[0.05em] uppercase">
                <span className="text-ink">Active Render</span>
                <span className="font-mono text-ink tabular-nums">
                  {exportStatus.etaSec !== null
                    ? `ETA ${exportStatus.etaSec}s`
                    : exportStatus.state === "preparing"
                      ? "Preparing"
                      : "Encoding"}
                </span>
              </header>

              <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[10px] font-bold tracking-[0.05em] text-ink-subtle uppercase">
                      {exportStatus.trackCount > 1
                        ? `Track ${exportStatus.trackIndex + 1} of ${exportStatus.trackCount} · ${
                            exportStatus.currentTrackLabel ?? ""
                          }`
                        : (exportStatus.currentTrackLabel ??
                          sourceInfo?.name ??
                          "Preparing job...")}
                    </p>
                    <p className="mt-0.5 font-mono text-[32px] leading-[1.1] font-extrabold text-ink tabular-nums">
                      {exportStatus.percent.toFixed(1)}%
                    </p>
                  </div>

                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <p className="text-[13px] font-bold text-ink">
                      {exportStatus.encodingFps !== null
                        ? `${exportStatus.encodingFps.toFixed(1)} fps`
                        : "— fps"}
                    </p>
                    <p className="text-[10.5px] text-ink-muted">
                      {exportStatus.speed ? `${exportStatus.speed} speed` : "—"}
                    </p>
                  </div>
                </div>

                <div className="h-2 overflow-hidden rounded-full border border-border bg-canvas">
                  <div
                    className="h-full bg-accent transition-all duration-150"
                    style={{
                      width: `${Math.min(100, Math.max(2, exportStatus.percent))}%`,
                    }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div className="rounded-[5px] border border-border bg-canvas px-2.5 py-2">
                    <p className="text-[9px] font-semibold tracking-[0.06em] text-ink-subtle uppercase">
                      Encoded
                    </p>
                    <p className="mt-0.5 font-mono text-[14px] font-bold text-ink tabular-nums">
                      {exportStatus.encodedFrames.toLocaleString()} /{" "}
                      {exportStatus.totalFrames.toLocaleString()}f
                    </p>
                  </div>

                  <div className="min-w-0 rounded-[5px] border border-border bg-canvas px-2.5 py-2">
                    <p className="text-[9px] font-semibold tracking-[0.06em] text-ink-subtle uppercase">
                      Target Output
                    </p>
                    <p
                      className="mt-1 truncate font-mono text-[11.5px] font-bold text-ink"
                      title={targetOutputFilename}
                    >
                      {targetOutputFilename}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void onCancelExport()}
                  className="mt-auto flex w-full items-center justify-center gap-1.5 rounded-md border border-rec/55 bg-rec-soft px-3.5 py-2 text-[11.5px] font-bold text-[#ff8a80] transition-colors hover:bg-red-900/50"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Cancel Export
                </button>
              </div>
            </section>
          </div>

          {/* Bottom Row: Batch Track Queue + FFmpeg Console/Profile */}
          <div className="grid min-h-[200px] flex-[0.92] grid-cols-[0.9fr_1.15fr] gap-2.5">
            {/* Bottom-Left: Batch Track Queue */}
            <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-surface">
              <header className="flex h-[34px] shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-3 text-[10.5px] font-bold tracking-[0.05em] uppercase">
                <span className="text-ink">Batch Track Queue</span>
                <span className="font-mono text-ink-muted tabular-nums">
                  {queueDisplayCount} {queueDisplayCount === 1 ? "TRACK" : "TRACKS"}
                </span>
              </header>

              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2.5">
                <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
                  {queueTracks.length > 0 ? (
                    queueTracks.map((track, idx) => {
                      const isDone = idx < exportStatus.trackIndex;
                      const isCurrent = idx === exportStatus.trackIndex;
                      const targetDims = computeEvenTargetEstimate(
                        track.width,
                        track.height,
                        exportSettings.resolution,
                      );
                      const dimsText =
                        targetDims &&
                        (targetDims.width !== track.width ||
                          targetDims.height !== track.height)
                          ? `${track.width}×${track.height} → ${targetDims.width}×${targetDims.height}`
                          : `${track.width}×${track.height}`;

                      return (
                        <div
                          key={track.id}
                          className={`grid grid-cols-[18px_1fr_auto_auto] items-center gap-2 rounded-[5px] border px-2.5 py-1.5 text-[11px] ${
                            isCurrent
                              ? "border-accent bg-surface-elevated"
                              : "border-border bg-canvas"
                          }`}
                        >
                          <span
                            className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] font-mono text-[9px] font-extrabold ${
                              isCurrent
                                ? "bg-accent text-accent-ink"
                                : isDone
                                  ? "bg-emerald-950 text-ok ring-1 ring-ok/40"
                                  : "bg-surface-elevated text-ink-muted"
                            }`}
                          >
                            {isDone ? (
                              <Check className="h-2.5 w-2.5" aria-hidden="true" />
                            ) : isCurrent ? (
                              "▶"
                            ) : (
                              idx + 1
                            )}
                          </span>

                          <div className="min-w-0">
                            <p
                              className={`truncate font-semibold ${
                                isCurrent || isDone ? "text-ink" : "text-ink-muted"
                              }`}
                            >
                              {idx + 1}. {track.label}
                            </p>
                            <p className="truncate font-mono text-[9.5px] text-ink-subtle tabular-nums">
                              {dimsText} · {track.frameCount.toLocaleString()}f
                            </p>
                          </div>

                          <span
                            className={`font-mono text-[10.5px] font-bold tabular-nums ${
                              isCurrent ? "text-ink" : "text-ink-subtle"
                            }`}
                          >
                            {isDone
                              ? "100%"
                              : isCurrent
                                ? `${exportStatus.percent.toFixed(1)}%`
                                : "0%"}
                          </span>

                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                              isCurrent
                                ? "border-accent bg-accent text-accent-ink font-bold"
                                : isDone
                                  ? "border-ok/40 bg-emerald-950/35 text-ok"
                                  : "border-border-strong bg-surface-elevated text-ink-muted"
                            }`}
                          >
                            {isDone ? "Done" : isCurrent ? "Encoding" : "Queued"}
                          </span>
                        </div>
                      );
                    })
                  ) : (
                    <div className="grid grid-cols-[18px_1fr_auto_auto] items-center gap-2 rounded-[5px] border border-accent bg-surface-elevated px-2.5 py-1.5 text-[11px]">
                      <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] bg-accent font-mono text-[9px] font-extrabold text-accent-ink">
                        ▶
                      </span>
                      <span className="truncate font-semibold text-ink">
                        {exportStatus.currentTrackLabel ?? "Active Export"}
                      </span>
                      <span className="font-mono text-[10.5px] font-bold text-ink tabular-nums">
                        {exportStatus.percent.toFixed(1)}%
                      </span>
                      <span className="rounded border border-accent bg-accent px-1.5 py-0.5 font-mono text-[9px] font-bold text-accent-ink">
                        Encoding
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center justify-between gap-2 rounded-[5px] border border-border bg-canvas px-2.5 py-1.5 text-[10.5px]">
                  <span className="shrink-0 text-ink-muted">Profile</span>
                  <span
                    className="truncate font-mono font-semibold text-ink tabular-nums"
                    title={profileCompactSummary}
                  >
                    {profileCompactSummary}
                  </span>
                </div>
              </div>
            </section>

            {/* Bottom-Right: FFmpeg Console / Profile Card */}
            <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-surface">
              <header className="flex h-[34px] shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-3 text-[10.5px] font-bold tracking-[0.05em] uppercase">
                <span className="text-ink">
                  {renderRightTab === "console"
                    ? "FFmpeg Console"
                    : "Export Profile"}
                </span>

                <div
                  role="tablist"
                  aria-label="Render details view"
                  className="inline-grid grid-flow-col gap-0.5 rounded-[5px] border border-border bg-canvas p-0.5 font-sans tracking-normal normal-case"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={renderRightTab === "profile"}
                    onClick={() => setRenderRightTab("profile")}
                    className={`rounded-[3px] px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                      renderRightTab === "profile"
                        ? "bg-accent text-accent-ink"
                        : "text-ink-muted hover:text-ink"
                    }`}
                  >
                    Profile
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={renderRightTab === "console"}
                    onClick={() => setRenderRightTab("console")}
                    className={`rounded-[3px] px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                      renderRightTab === "console"
                        ? "bg-accent text-accent-ink"
                        : "text-ink-muted hover:text-ink"
                    }`}
                  >
                    FFmpeg Console ({exportLogs.length})
                  </button>
                </div>
              </header>

              {renderRightTab === "console" ? (
                <div
                  ref={liveConsoleRef}
                  role="tabpanel"
                  aria-label="FFmpeg Console"
                  className="min-h-0 flex-1 overflow-y-auto bg-canvas p-2.5 font-mono text-[10.5px] leading-[1.55] text-ink-muted"
                >
                  {exportLogs.length === 0 ? (
                    <p className="text-ink-subtle">
                      Waiting for FFmpeg output...
                    </p>
                  ) : (
                    <ul className="space-y-0.5">
                      {exportLogs.map((entry, idx) => (
                        <li
                          key={`${entry.timestamp}-${idx}`}
                          className="flex gap-2"
                        >
                          <span className="shrink-0 text-ink-subtle">
                            [{entry.timestamp}]
                          </span>
                          <span
                            className={
                              entry.level === "error"
                                ? "break-all text-red-300"
                                : entry.level === "warn"
                                  ? "break-all text-amber-300"
                                  : "break-all text-ink-muted"
                            }
                          >
                            {entry.message}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <div
                  role="tabpanel"
                  aria-label="Export Profile"
                  className="grid min-h-0 flex-1 grid-cols-2 content-start gap-2 overflow-y-auto bg-canvas p-3 text-[11px]"
                >
                  <div className="rounded-[5px] border border-border bg-surface px-2.5 py-2">
                    <p className="text-[9.5px] text-ink-subtle uppercase">
                      Timing &amp; Rate
                    </p>
                    <p className="mt-0.5 font-mono font-semibold text-ink">
                      {exportSettings.timingMode === "fixedFps"
                        ? `Fixed ${exportSettings.fps} FPS`
                        : `Fit ${exportSettings.targetDurationSec}s @ ${exportSettings.fps} FPS`}
                    </p>
                  </div>
                  <div className="rounded-[5px] border border-border bg-surface px-2.5 py-2">
                    <p className="text-[9.5px] text-ink-subtle uppercase">
                      Resolution
                    </p>
                    <p className="mt-0.5 font-mono font-semibold text-ink">
                      {activeResolutionMeta.label}
                      {estimatedDims
                        ? ` (${estimatedDims.width}×${estimatedDims.height})`
                        : ""}
                    </p>
                  </div>
                  <div className="rounded-[5px] border border-border bg-surface px-2.5 py-2">
                    <p className="text-[9.5px] text-ink-subtle uppercase">
                      Codec &amp; Quality
                    </p>
                    <p className="mt-0.5 font-mono font-semibold text-ink">
                      {CODEC_SHORT_LABEL[exportSettings.codec]} .
                      {exportSettings.container} · CRF {exportSettings.crf} ·{" "}
                      {exportSettings.speedPreset}
                    </p>
                  </div>
                  <div className="rounded-[5px] border border-border bg-surface px-2.5 py-2">
                    <p className="text-[9.5px] text-ink-subtle uppercase">
                      Timestamp Overlay
                    </p>
                    <p className="mt-0.5 font-mono font-semibold text-ink">
                      {exportSettings.timestampOverlayEnabled
                        ? activeTimestampMeta.label
                        : "Disabled"}
                    </p>
                  </div>
                  <div className="col-span-2 rounded-[5px] border border-border bg-surface px-2.5 py-2">
                    <p className="text-[9.5px] text-ink-subtle uppercase">
                      Exports Folder
                    </p>
                    <p
                      className="mt-0.5 truncate font-mono text-[10px] text-ink-muted"
                      title={effectiveExportsDirLabel}
                    >
                      {effectiveExportsDirLabel}
                    </p>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // MODE A: E2 STEP-FLOW WORKBENCH (READY / SCRUBBING / COMPLETED / ERROR)
  // ============================================================================
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      {/* Slim Top Pipeline Command Bar */}
      <header className="flex h-[46px] shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-[12.5px] font-bold text-ink">
            Export Pipeline
          </span>
          <span className="text-border-strong">/</span>
          <span className="truncate font-mono text-[11.5px] text-ink-muted">
            {sourceInfo ? sourceInfo.name : "No Source"}
            {activeTrack && sourceInfo?.isSeparateMode
              ? ` · ${
                  batchMode
                    ? `${effectiveTracksToExport.length} tracks (batch)`
                    : activeTrack.label
                }`
              : ""}
          </span>
          {sourceInfo && !sourceInfo.isDesklapseSession && (
            <span className="shrink-0 rounded border border-border-strong bg-surface-elevated px-1.5 py-0.5 font-mono text-[9.5px] text-ink-muted">
              External
            </span>
          )}
        </div>

        <div className="hidden items-center gap-2 rounded-full border border-border-strong bg-canvas px-3 py-1 font-mono text-[10.5px] text-ink-muted tabular-nums lg:flex">
          <span>
            {estimatedDims
              ? `${estimatedDims.width}×${estimatedDims.height}`
              : "—"}
          </span>
          <span className="text-border-strong">·</span>
          <span>{selectedFrameCount.toLocaleString()}f</span>
          <span className="text-border-strong">·</span>
          <strong className="font-bold text-ink">
            {formatDurationPrecise(estimatedDurationSec)}
            {speedupLabel !== "—" ? ` (${speedupLabel})` : ""}
          </strong>
          <span className="text-border-strong">·</span>
          <span>
            {CODEC_SHORT_LABEL[exportSettings.codec]} .{exportSettings.container}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            aria-expanded={logsExpanded}
            onClick={() => setLogsExpanded((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-[5px] border px-2.5 py-1 text-[10.5px] font-semibold transition-colors ${
              logsExpanded
                ? "border-accent bg-accent text-accent-ink"
                : "border-border-strong bg-surface-elevated text-ink hover:bg-surface-hover"
            }`}
          >
            <Terminal className="h-3 w-3" aria-hidden="true" />
            FFmpeg Log ({exportLogs.length})
          </button>

          <button
            type="button"
            disabled={!canExport}
            onClick={() => void handleStart()}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-[11.5px] font-bold text-accent-ink shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Film className="h-3.5 w-3.5" aria-hidden="true" />
            {effectiveTracksToExport.length > 1
              ? `Export ${effectiveTracksToExport.length} Tracks`
              : "Export Timelapse"}
          </button>
        </div>
      </header>

      {(inspectError || actionError) && (
        <div
          role="alert"
          className="mx-2.5 mt-2 flex shrink-0 items-start justify-between gap-3 rounded-md border border-rec/40 bg-rec-soft px-3 py-2 text-xs text-red-100"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rec"
              aria-hidden="true"
            />
            <p>{actionError ?? inspectError}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setActionError(null);
              setInspectError(null);
            }}
            className="text-[11px] font-medium text-red-200 underline hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 2-Row Workbench Bento Grid */}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden p-2.5">
        {/* Top Row: Preview Stage + Card 1 (Source & Tracks) */}
        <div className="flex min-h-0 flex-[1.12] gap-2.5">
          <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface">
            <ExportPreviewStage
              sourceInfo={sourceInfo}
              activeTrack={activeTrack}
              loadingSource={loadingSource}
              currentIndex={currentIndex}
              trimStart={safeTrimStart}
              trimEnd={safeTrimEnd}
              trimLocked={false}
              timestampOverlayEnabled={exportSettings.timestampOverlayEnabled}
              timestampFormat={exportSettings.timestampFormat}
              encodingMode={false}
              onChangeIndex={setCurrentIndex}
              onChangeTrim={(s, e) => {
                setTrimStart(s);
                setTrimEnd(e);
              }}
              onBrowseFolder={() => void handleBrowseSourceFolder()}
            />
          </section>

          {/* Card 1: Source & Tracks */}
          <section className="flex w-[312px] shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-surface">
            <header className="flex h-8 shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-2.5 text-[10.5px] font-bold tracking-[0.05em] uppercase">
              <span className="flex items-center gap-1.5 text-ink">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-accent font-mono text-[9.5px] font-extrabold text-accent-ink">
                  1
                </span>
                Source &amp; Tracks
              </span>

              <div className="flex items-center gap-1 font-sans tracking-normal normal-case">
                <button
                  type="button"
                  disabled={sessionsLoading}
                  onClick={onRefreshSessions}
                  aria-label="Refresh sessions list"
                  className="rounded p-1 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${sessionsLoading ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => void handleBrowseSourceFolder()}
                  className="inline-flex items-center gap-1 rounded border border-border-strong bg-canvas px-1.5 py-0.5 text-[10px] font-semibold text-ink transition-colors hover:bg-surface-hover"
                >
                  <FolderSearch className="h-3 w-3" aria-hidden="true" />
                  Browse Folder
                </button>
              </div>
            </header>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5">
              {sourceInfo?.isSeparateMode && sourceInfo.tracks.length > 1 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1 text-[10.5px] font-medium text-ink-muted">
                      <Layers className="h-3 w-3 text-ink-subtle" aria-hidden="true" />
                      Separate Tracks
                    </span>
                    <div
                      role="group"
                      aria-label="Track export mode"
                      className="inline-grid grid-flow-col gap-0.5 rounded-[5px] border border-border bg-canvas p-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={!batchMode}
                        onClick={() => setBatchMode(false)}
                        className={`rounded-[3px] px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                          !batchMode
                            ? "bg-accent text-accent-ink"
                            : "text-ink-muted hover:text-ink"
                        }`}
                      >
                        Single Track
                      </button>
                      <button
                        type="button"
                        aria-label="All Tracks (Batch)"
                        aria-pressed={batchMode}
                        onClick={() => setBatchMode(true)}
                        className={`rounded-[3px] px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                          batchMode
                            ? "bg-accent text-accent-ink"
                            : "text-ink-muted hover:text-ink"
                        }`}
                      >
                        All (Batch)
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {sourceInfo.tracks.map((track) => {
                      const isPreviewed = activeTrack?.id === track.id;
                      const checked = batchTrackIds.includes(track.id);
                      return (
                        <div
                          key={track.id}
                          className={`flex items-center justify-between gap-1.5 rounded-[5px] border px-2 py-1.5 transition-colors ${
                            isPreviewed
                              ? "border-accent bg-surface-elevated"
                              : "border-border bg-canvas hover:border-border-strong"
                          }`}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            {batchMode && (
                              <input
                                type="checkbox"
                                aria-label={`Include track ${track.label}`}
                                checked={checked}
                                onChange={() => handleToggleBatchTrack(track.id)}
                                className="h-3 w-3 shrink-0 accent-accent"
                              />
                            )}
                            <button
                              type="button"
                              onClick={() => handleSelectTrack(track.id)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <p
                                className={`truncate text-[10.5px] font-bold ${
                                  isPreviewed ? "text-ink" : "text-ink-muted"
                                }`}
                              >
                                {track.label}
                              </p>
                            </button>
                          </div>
                          <span className="shrink-0 font-mono text-[9.5px] text-ink-subtle tabular-nums">
                            {track.frameCount}f
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {selectedSourceDir && !selectedInSessionList && (
                <div className="rounded-[5px] border border-accent bg-surface-elevated px-2.5 py-1.5">
                  <p className="truncate text-[11px] font-bold text-ink">
                    {sourceInfo?.name ?? "Custom Image Folder"}
                  </p>
                  <p
                    className="mt-0.5 truncate font-mono text-[9.5px] text-ink-muted"
                    title={selectedSourceDir}
                  >
                    {selectedSourceDir}
                  </p>
                </div>
              )}

              <p className="text-[10px] font-bold tracking-[0.04em] text-ink-subtle uppercase">
                Recent Sessions
              </p>

              {sessions.length === 0 ? (
                <div className="rounded-[5px] border border-dashed border-border-strong bg-canvas px-3 py-4 text-center text-[11px] text-ink-muted">
                  No recorded capture sessions found. Use Browse Folder to open any image directory.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {sessions.map((session) => {
                    const selected =
                      normalizePathKey(session.sessionDir) ===
                      normalizePathKey(selectedSourceDir);
                    const recording =
                      Boolean(activeCaptureDirKey) &&
                      normalizePathKey(session.sessionDir) ===
                        activeCaptureDirKey;
                    return (
                      <button
                        key={session.sessionDir}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onSelectSourceDir(session.sessionDir)}
                        className={`flex w-full items-center justify-between gap-2 rounded-[5px] border px-2.5 py-1.5 text-left transition-colors ${
                          selected
                            ? "border-accent bg-surface-elevated"
                            : "border-border bg-canvas hover:border-border-strong"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p
                              className={`truncate text-[11px] font-semibold ${
                                selected ? "text-ink" : "text-ink-muted"
                              }`}
                            >
                              {session.name}
                            </p>
                            {recording && (
                              <span className="shrink-0 rounded bg-rec-soft px-1 py-0.5 font-mono text-[9px] font-semibold text-red-200 ring-1 ring-rec/40">
                                Recording
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 font-mono text-[9.5px] text-ink-subtle tabular-nums">
                            {session.frameCount}f ·{" "}
                            {formatInterval(session.intervalMs)} ·{" "}
                            {session.imageFormat.toUpperCase()}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-[9.5px] text-ink-muted tabular-nums">
                          {formatBytes(session.totalBytes)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Bottom Row: Step 2 (Timing, Scale & Overlay), Step 3 (Encoding), Step 4 (Output & Summary) */}
        <div className="grid min-h-[224px] flex-[0.94] grid-cols-3 gap-2.5">
          {/* Card 2: Timing, Scale & Overlay */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-surface">
            <header className="flex h-8 shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-2.5 text-[10.5px] font-bold tracking-[0.05em] uppercase">
              <span className="flex items-center gap-1.5 text-ink">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-accent font-mono text-[9.5px] font-extrabold text-accent-ink">
                  2
                </span>
                Timing, Scale &amp; Overlay
              </span>
              <span className="font-mono text-[10px] font-medium text-ink-muted tabular-nums">
                {estimatedDims
                  ? `${estimatedDims.width}×${estimatedDims.height}`
                  : "—"}
              </span>
            </header>

            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5">
              <div
                role="group"
                aria-label="Export speed mode"
                className="grid w-full grid-cols-2 gap-0.5 rounded-[5px] border border-border bg-canvas p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={exportSettings.timingMode === "fixedFps"}
                  onClick={() =>
                    updateExportSettings({ timingMode: "fixedFps" })
                  }
                  className={`rounded-[3px] px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                    exportSettings.timingMode === "fixedFps"
                      ? "bg-accent text-accent-ink"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  Fixed FPS
                </button>
                <button
                  type="button"
                  aria-pressed={exportSettings.timingMode === "targetDuration"}
                  onClick={() =>
                    updateExportSettings({ timingMode: "targetDuration" })
                  }
                  className={`rounded-[3px] px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                    exportSettings.timingMode === "targetDuration"
                      ? "bg-accent text-accent-ink"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  Fit to Duration
                </button>
              </div>

              {exportSettings.timingMode === "targetDuration" && (
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] text-ink-muted">Duration</span>
                  <div className="flex items-center gap-1">
                    {DURATION_PRESETS.map((sec) => {
                      const active = exportSettings.targetDurationSec === sec;
                      return (
                        <button
                          key={sec}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            updateExportSettings({ targetDurationSec: sec })
                          }
                          className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                            active
                              ? "border-accent bg-accent font-bold text-accent-ink"
                              : "border-border-strong bg-surface-elevated text-ink-muted hover:text-ink"
                          }`}
                        >
                          {sec}s
                        </button>
                      );
                    })}
                    <input
                      type="number"
                      aria-label="Target duration seconds"
                      min={1}
                      max={3600}
                      value={exportSettings.targetDurationSec}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(val)) {
                          updateExportSettings({
                            targetDurationSec: Math.min(3600, Math.max(1, val)),
                          });
                        }
                      }}
                      className="w-12 rounded border border-border-strong bg-surface-elevated px-1.5 py-0.5 text-center font-mono text-[10px] text-ink tabular-nums focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] text-ink-muted">
                  {exportSettings.timingMode === "targetDuration"
                    ? "Playback FPS"
                    : "Output FPS"}
                </span>
                <div className="flex items-center gap-1">
                  {FPS_PRESETS.map((fps) => {
                    const active = exportSettings.fps === fps;
                    return (
                      <button
                        key={fps}
                        type="button"
                        aria-pressed={active}
                        onClick={() => updateExportSettings({ fps })}
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                          active
                            ? "border-accent bg-accent font-bold text-accent-ink"
                            : "border-border-strong bg-surface-elevated text-ink-muted hover:text-ink"
                        }`}
                      >
                        {fps} FPS
                      </button>
                    );
                  })}
                  <input
                    type="number"
                    aria-label="Custom export FPS"
                    min={1}
                    max={120}
                    value={exportSettings.fps}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      if (Number.isFinite(val)) {
                        updateExportSettings({
                          fps: Math.min(120, Math.max(1, val)),
                        });
                      }
                    }}
                    className="w-11 rounded border border-border-strong bg-surface-elevated px-1 py-0.5 text-center font-mono text-[10px] text-ink tabular-nums focus:border-accent focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-5 gap-1">
                {RESOLUTION_OPTIONS.map((opt) => {
                  const active = exportSettings.resolution === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-label={opt.label}
                      aria-pressed={active}
                      onClick={() =>
                        updateExportSettings({ resolution: opt.id })
                      }
                      className={`rounded border px-1 py-1 font-mono text-[10px] transition-colors ${
                        active
                          ? "border-accent bg-accent font-bold text-accent-ink"
                          : "border-border-strong bg-surface-elevated text-ink-muted hover:text-ink"
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>

              <div className="mt-auto rounded-[5px] border border-border bg-canvas px-2.5 py-2">
                <label
                  htmlFor="toggle-export-timestamp"
                  className="flex cursor-pointer items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-ink">
                      Timestamp Overlay
                    </p>
                    <p className="truncate font-mono text-[9.5px] text-ink-muted">
                      {exportSettings.timestampOverlayEnabled
                        ? `${activeTimestampMeta.label} · Bottom-Right`
                        : "Off · Bottom-Right"}
                    </p>
                  </div>
                  <div className="relative inline-flex shrink-0 items-center">
                    <input
                      id="toggle-export-timestamp"
                      type="checkbox"
                      checked={exportSettings.timestampOverlayEnabled}
                      onChange={(e) =>
                        updateExportSettings({
                          timestampOverlayEnabled: e.target.checked,
                        })
                      }
                      className="peer sr-only"
                    />
                    <span className="h-4 w-7 rounded-full bg-border-strong transition-colors peer-checked:bg-accent" />
                    <span className="pointer-events-none absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-ink transition-transform peer-checked:translate-x-3 peer-checked:bg-accent-ink" />
                  </div>
                </label>

                {exportSettings.timestampOverlayEnabled && (
                  <div
                    role="group"
                    aria-label="Timestamp format"
                    className="mt-2 grid grid-cols-2 gap-1 border-t border-border pt-2"
                  >
                    {TIMESTAMP_FORMAT_OPTIONS.map((opt) => {
                      const active = exportSettings.timestampFormat === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          title={opt.sample}
                          onClick={() =>
                            updateExportSettings({ timestampFormat: opt.id })
                          }
                          className={`rounded border px-1.5 py-1 text-[10px] font-medium transition-colors ${
                            active
                              ? "border-accent bg-accent font-semibold text-accent-ink"
                              : "border-border-strong bg-surface-elevated text-ink-muted hover:text-ink"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Card 3: Encoding */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-surface">
            <header className="flex h-8 shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-2.5 text-[10.5px] font-bold tracking-[0.05em] uppercase">
              <span className="flex items-center gap-1.5 text-ink">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-accent font-mono text-[9.5px] font-extrabold text-accent-ink">
                  3
                </span>
                Encoding
              </span>
              <span className="font-mono text-[10px] font-medium text-ink-muted tabular-nums">
                CRF {exportSettings.crf}
              </span>
            </header>

            <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-2.5">
              <div className="grid grid-cols-[1fr_auto] items-center gap-1.5">
                <div>
                  <label htmlFor="export-codec-select" className="sr-only">
                    Video Codec
                  </label>
                  <select
                    id="export-codec-select"
                    value={exportSettings.codec}
                    onChange={(e) =>
                      handleCodecChange(e.target.value as ExportCodec)
                    }
                    className="w-full rounded border border-border-strong bg-canvas px-2 py-1 text-[11px] text-ink focus:border-accent focus:outline-none"
                  >
                    {(Object.keys(EXPORT_CODEC_CRF_META) as ExportCodec[]).map(
                      (codec) => (
                        <option key={codec} value={codec}>
                          {EXPORT_CODEC_CRF_META[codec].label}
                        </option>
                      ),
                    )}
                  </select>
                </div>

                <div
                  role="group"
                  aria-label="Export container format"
                  className="inline-grid grid-flow-col gap-0.5 rounded-[5px] border border-border bg-canvas p-0.5"
                >
                  {supportedContainers.map((container) => {
                    const active = exportSettings.container === container;
                    return (
                      <button
                        key={container}
                        type="button"
                        aria-pressed={active}
                        onClick={() => updateExportSettings({ container })}
                        className={`rounded-[3px] px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                          active
                            ? "bg-accent text-accent-ink"
                            : "text-ink-muted hover:text-ink"
                        }`}
                      >
                        .{container}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { label: "High", value: crfMeta.high },
                    { label: "Balanced", value: crfMeta.balanced },
                    { label: "Compact", value: crfMeta.compact },
                  ] as const
                ).map((preset) => {
                  const active = exportSettings.crf === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      aria-label={preset.label}
                      aria-pressed={active}
                      onClick={() =>
                        updateExportSettings({ crf: preset.value })
                      }
                      className={`rounded border px-1.5 py-1 text-[10px] font-medium transition-colors ${
                        active
                          ? "border-accent bg-accent font-bold text-accent-ink"
                          : "border-border-strong bg-surface-elevated text-ink-muted hover:text-ink"
                      }`}
                    >
                      {preset.label} ({preset.value})
                    </button>
                  );
                })}
              </div>

              <div>
                <input
                  type="range"
                  aria-label="Quality CRF slider"
                  min={crfMeta.min}
                  max={crfMeta.max}
                  value={exportSettings.crf}
                  onChange={(e) =>
                    updateExportSettings({
                      crf: Number.parseInt(e.target.value, 10) || crfMeta.balanced,
                    })
                  }
                  className="w-full cursor-pointer accent-accent"
                />
                <div className="flex justify-between font-mono text-[9px] text-ink-subtle">
                  <span>Sharpest ({crfMeta.min})</span>
                  <span>Smallest ({crfMeta.max})</span>
                </div>
              </div>

              <div className="mt-auto flex items-center justify-between gap-2">
                <span className="text-[11px] text-ink-muted">
                  Encoder Speed
                </span>
                <div className="inline-grid grid-flow-col gap-0.5 rounded-[5px] border border-border bg-canvas p-0.5">
                  {(["fast", "medium", "slow"] as ExportSpeedPreset[]).map(
                    (preset) => {
                      const active = exportSettings.speedPreset === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            updateExportSettings({ speedPreset: preset })
                          }
                          className={`rounded-[3px] px-2.5 py-0.5 text-[10.5px] font-semibold capitalize transition-colors ${
                            active
                              ? "bg-accent text-accent-ink"
                              : "text-ink-muted hover:text-ink"
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    },
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Card 4: Output & Summary */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-surface">
            <header className="flex h-8 shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-2.5 text-[10.5px] font-bold tracking-[0.05em] uppercase">
              <span className="flex items-center gap-1.5 text-ink">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-accent font-mono text-[9.5px] font-extrabold text-accent-ink">
                  4
                </span>
                Output &amp; Summary
              </span>
              <span className={`font-mono text-[10px] font-bold ${outputStatusBadge.cls}`}>
                {outputStatusBadge.label}
              </span>
            </header>

            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5">
              <div>
                <label
                  htmlFor="export-filename-input"
                  className="text-[10px] font-medium text-ink-muted"
                >
                  Filename
                </label>
                <div className="mt-0.5 flex items-center overflow-hidden rounded border border-border-strong bg-canvas focus-within:border-accent">
                  <input
                    id="export-filename-input"
                    type="text"
                    aria-label="Output Filename"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder={sourceInfo?.name ?? "timelapse"}
                    className="min-w-0 flex-1 bg-transparent px-2 py-1 font-mono text-[11px] text-ink placeholder:text-ink-subtle focus:outline-none"
                  />
                  <span className="border-l border-border bg-surface-elevated px-2 py-1 font-mono text-[10px] text-ink-muted">
                    .{exportSettings.container}
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 text-[10px] text-ink-muted">
                  <span>Exports Folder</span>
                  <div className="flex items-center gap-1.5">
                    {exportSettings.exportDirOverride && (
                      <button
                        type="button"
                        onClick={() =>
                          updateExportSettings({ exportDirOverride: null })
                        }
                        title="Reset to default OS exports folder"
                        className="rounded p-0.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleBrowseExportsDir()}
                      className="font-semibold text-ink underline hover:text-accent-hover"
                    >
                      Choose
                    </button>
                  </div>
                </div>
                <div className="mt-0.5 rounded border border-border bg-canvas px-2 py-1 font-mono text-[10px] text-ink-subtle">
                  <p className="truncate" title={effectiveExportsDirLabel}>
                    {effectiveExportsDirLabel}
                  </p>
                </div>
              </div>

              {!ffmpegAvailable && (
                <div className="rounded border border-warn/40 bg-amber-950/35 p-2 text-[10.5px] text-amber-100">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">FFmpeg unavailable</span>
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="inline-flex items-center gap-1 rounded border border-warn/40 bg-amber-900/50 px-1.5 py-0.5 text-[10px] font-medium text-amber-100 hover:bg-amber-900/80"
                    >
                      <SlidersHorizontal className="h-2.5 w-2.5" aria-hidden="true" />
                      Settings
                    </button>
                  </div>
                </div>
              )}

              {isSourceActiveCapture && (
                <div className="rounded border border-rec/40 bg-rec-soft p-2 text-[10.5px] text-red-100">
                  This session is actively recording. Stop capture before exporting it.
                </div>
              )}

              {exportStatus.state === "failed" && exportStatus.error && (
                <div
                  role="alert"
                  className="rounded border border-rec/50 bg-rec-soft p-2 text-[10.5px] text-red-100"
                >
                  <p className="font-semibold">Export failed</p>
                  <p className="mt-0.5 break-words font-mono text-[9.5px]">
                    {exportStatus.error}
                  </p>
                </div>
              )}

              {exportStatus.outputs.length > 0 && (
                <div className="space-y-1.5 rounded border border-ok/40 bg-emerald-950/30 p-2">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Export Complete ({exportStatus.outputs.length} file
                      {exportStatus.outputs.length === 1 ? "" : "s"})
                    </span>
                  </div>
                  <div className="space-y-1">
                    {exportStatus.outputs.map((out) => (
                      <div
                        key={out.outputPath}
                        className="rounded border border-border bg-canvas/85 p-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p
                            className="truncate font-mono text-[10px] text-ink"
                            title={out.outputPath}
                          >
                            {out.outputPath.split(/[\\/]/).pop() ??
                              out.outputPath}
                          </p>
                          <span className="shrink-0 font-mono text-[9.5px] text-ink-muted tabular-nums">
                            {formatBytes(out.fileBytes)}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onPlayOutput(out.outputPath)}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-accent px-2 py-1 text-[10px] font-bold text-accent-ink hover:bg-accent-hover"
                          >
                            <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                            Play Video
                          </button>
                          <button
                            type="button"
                            onClick={() => onRevealOutput(out.outputPath)}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-border-strong bg-surface-elevated px-2 py-1 text-[10px] font-medium text-ink hover:bg-surface-hover"
                          >
                            <FolderOpen className="h-3 w-3" aria-hidden="true" />
                            Reveal in Folder
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-auto flex items-center justify-between gap-2 rounded-[5px] border border-border bg-canvas px-2.5 py-1.5 text-[10.5px]">
                <span className="text-ink-muted">Resulting Video</span>
                <span className="font-mono font-bold text-ink tabular-nums">
                  {formatDurationPrecise(estimatedDurationSec)}
                  {speedupLabel !== "—" ? ` · ${speedupLabel}` : ""} ·{" "}
                  {selectedFrameCount.toLocaleString()}f
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Collapsible FFmpeg Console Drawer */}
      {logsExpanded && (
        <section
          aria-label="FFmpeg Console"
          className="flex h-36 shrink-0 flex-col border-t border-border bg-surface"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-border bg-surface-elevated px-3 py-1">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-ink">
              <Terminal className="h-3 w-3 text-ink-muted" aria-hidden="true" />
              <span>FFmpeg Console</span>
              <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                {exportLogs.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {exportLogs.length > 0 && (
                <button
                  type="button"
                  onClick={onClearExportLogs}
                  className="inline-flex items-center gap-1 text-[11px] text-ink-muted hover:text-ink"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setLogsExpanded(false)}
                aria-label="Close FFmpeg console"
                className="rounded p-0.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/80 px-3 py-2 font-mono text-[11px]">
            {exportLogs.length === 0 ? (
              <p className="text-ink-subtle">
                No FFmpeg export logs recorded yet.
              </p>
            ) : (
              <ul className="space-y-0.5">
                {exportLogs.map((entry, idx) => (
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
  );
}
