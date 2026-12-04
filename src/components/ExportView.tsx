import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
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
  formatTimestampShort,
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
import { ObsDock } from "./ObsDock";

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

const DEFAULT_DOCKS_HEIGHT = 310;
const MIN_DOCKS_HEIGHT = 220;
const MAX_DOCKS_HEIGHT = 480;
const FPS_PRESETS = [24, 30, 60];
const DURATION_PRESETS = [15, 30, 60];
const RESOLUTION_OPTIONS: { id: ExportResolution; label: string; cap: number | null }[] = [
  { id: "original", label: "Original", cap: null },
  { id: "4k", label: "4K", cap: 2160 },
  { id: "1440p", label: "1440p", cap: 1440 },
  { id: "1080p", label: "1080p", cap: 1080 },
  { id: "720p", label: "720p", cap: 720 },
];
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
  const [docksHeight, setDocksHeight] = useState<number>(DEFAULT_DOCKS_HEIGHT);
  const [logsExpanded, setLogsExpanded] = useState<boolean>(false);
  const [startPending, setStartPending] = useState<boolean>(false);

  const dragStateRef = useRef<{ startY: number; startHeight: number } | null>(
    null,
  );
  const prevInspectedDirRef = useRef<string | null>(null);
  const prevCaptureStateRef = useRef<CaptureStats["state"]>(captureStats.state);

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
        if (!preserveTrimAndTrack || prevInspectedDirRef.current !== info.sourceDir) {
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

  // Horizontal splitter drag handler.
  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const deltaY = drag.startY - event.clientY;
      setDocksHeight(
        Math.min(MAX_DOCKS_HEIGHT, Math.max(MIN_DOCKS_HEIGHT, drag.startHeight + deltaY)),
      );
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

  const targetFramesInDurationMode = Math.max(
    1,
    exportSettings.targetDurationSec * exportSettings.fps,
  );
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

  const framePlanSummary =
    selectedFrameCount === 0
      ? "0 frames"
      : exportSettings.timingMode === "fixedFps"
        ? `${selectedFrameCount} frames @ ${exportSettings.fps} FPS`
        : selectedFrameCount > targetFramesInDurationMode
          ? `Subsamples ${targetFramesInDurationMode} of ${selectedFrameCount} frames`
          : `Stretches ${selectedFrameCount} frames across ${exportSettings.targetDurationSec}s`;

  const isRunning =
    exportStatus.state === "preparing" || exportStatus.state === "encoding";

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
    (s) => normalizePathKey(s.sessionDir) === normalizePathKey(selectedSourceDir),
  );
  const crfMeta = EXPORT_CODEC_CRF_META[exportSettings.codec];
  const supportedContainers = EXPORT_CODEC_CONTAINERS[exportSettings.codec];
  const effectiveExportsDirLabel =
    exportSettings.exportDirOverride ??
    defaultExportsDir ??
    "Default OS application exports folder";

  const statusBadgeClass = isRunning
    ? "border-accent/50 bg-accent/15 text-indigo-200"
    : exportStatus.state === "completed"
      ? "border-ok/40 bg-emerald-950/50 text-emerald-300"
      : exportStatus.state === "cancelled"
        ? "border-warn/40 bg-amber-950/40 text-amber-200"
        : exportStatus.state === "failed"
          ? "border-rec/50 bg-rec-soft text-red-200"
          : "border-border-strong bg-canvas text-ink-muted";

  const statusLabel =
    exportStatus.state === "preparing"
      ? "Preparing"
      : exportStatus.state === "encoding"
        ? `${Math.round(exportStatus.percent)}%`
        : exportStatus.state === "completed"
          ? "Complete"
          : exportStatus.state === "cancelled"
            ? "Cancelled"
            : exportStatus.state === "failed"
              ? "Failed"
              : "Ready";

  const sessionsHeaderRight = (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        disabled={sessionsLoading}
        onClick={onRefreshSessions}
        aria-label="Refresh sessions list"
        className="rounded p-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
      >
        <RefreshCw
          className={`h-3 w-3 ${sessionsLoading ? "animate-spin" : ""}`}
          aria-hidden="true"
        />
      </button>
      <button
        type="button"
        disabled={isRunning}
        onClick={() => void handleBrowseSourceFolder()}
        className="inline-flex items-center gap-1 rounded border border-border-strong bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
      >
        <FolderSearch className="h-3 w-3" aria-hidden="true" />
        Browse Folder
      </button>
    </div>
  );

  const controlsHeaderRight = (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClass}`}
    >
      {statusLabel}
    </span>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      {(inspectError || actionError) && (
        <div
          role="alert"
          className="mx-2 mt-2 flex shrink-0 items-start justify-between gap-3 rounded-md border border-rec/40 bg-rec-soft/60 px-3 py-2 text-xs text-red-100"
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

      {/* Frame Scrubber & Preview Canvas */}
      <ExportPreviewStage
        sourceInfo={sourceInfo}
        activeTrack={activeTrack}
        loadingSource={loadingSource}
        currentIndex={currentIndex}
        trimStart={safeTrimStart}
        trimEnd={safeTrimEnd}
        trimLocked={isRunning}
        timestampOverlayEnabled={exportSettings.timestampOverlayEnabled}
        timestampFormat={exportSettings.timestampFormat}
        onChangeIndex={setCurrentIndex}
        onChangeTrim={(s, e) => {
          setTrimStart(s);
          setTrimEnd(e);
        }}
        onBrowseFolder={() => void handleBrowseSourceFolder()}
      />

      {/* Contextual Export Summary Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-y border-border bg-surface px-3 py-1 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <Film className="h-3.5 w-3.5 shrink-0 text-accent-hover" aria-hidden="true" />
          <span className="truncate font-semibold text-ink">
            {sourceInfo ? sourceInfo.name : "No Source"}
          </span>
          {sourceInfo && !sourceInfo.isDesklapseSession && (
            <span className="rounded bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
              External Folder
            </span>
          )}
          {activeTrack && sourceInfo?.isSeparateMode && (
            <span className="truncate text-[11px] text-ink-muted">
              · {batchMode ? `${effectiveTracksToExport.length} tracks (batch)` : activeTrack.label}
            </span>
          )}
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2 font-mono text-[11px] text-ink-muted tabular-nums">
          <span>
            {estimatedDims ? `${estimatedDims.width}×${estimatedDims.height}` : "—"}
          </span>
          <span className="text-border-strong">·</span>
          <span>{selectedFrameCount}f</span>
          <span className="text-border-strong">·</span>
          <span className="text-ink">{formatDurationPrecise(estimatedDurationSec)}</span>
          {speedupLabel !== "—" && (
            <>
              <span className="text-border-strong">·</span>
              <span>{speedupLabel} speed</span>
            </>
          )}
          <span className="text-border-strong">·</span>
          <span className="uppercase">
            {exportSettings.codec} / .{exportSettings.container}
          </span>
        </div>
      </div>

      {/* Draggable Horizontal Splitter */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize export docks"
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

      {/* OBS-Style 4-Dock Studio Grid */}
      <div
        style={{ height: `${docksHeight}px` }}
        className="flex shrink-0 gap-1.5 overflow-x-auto bg-canvas px-1.5 pb-1.5"
      >
        {/* Dock 1: Sessions & Source */}
        <ObsDock
          title="Sessions & Source"
          headerRight={sessionsHeaderRight}
          className="min-w-[240px] flex-[1.15]"
        >
          <div className="space-y-2.5">
            {sourceInfo?.isSeparateMode && sourceInfo.tracks.length > 1 && (
              <div className="space-y-1.5 rounded border border-border bg-canvas/70 p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                    <Layers className="h-3 w-3 text-accent-hover" aria-hidden="true" />
                    Separate Tracks
                  </span>
                  <div
                    role="group"
                    aria-label="Track export mode"
                    className="grid grid-cols-2 gap-0.5 rounded border border-border bg-surface p-0.5"
                  >
                    <button
                      type="button"
                      disabled={isRunning}
                      aria-pressed={!batchMode}
                      onClick={() => setBatchMode(false)}
                      className={`rounded-xs px-1.5 py-0.5 text-[10px] font-medium transition-colors disabled:opacity-50 ${
                        !batchMode
                          ? "bg-accent text-white"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      Single Track
                    </button>
                    <button
                      type="button"
                      disabled={isRunning}
                      aria-pressed={batchMode}
                      onClick={() => setBatchMode(true)}
                      className={`rounded-xs px-1.5 py-0.5 text-[10px] font-medium transition-colors disabled:opacity-50 ${
                        batchMode
                          ? "bg-accent text-white"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      All Tracks (Batch)
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  {sourceInfo.tracks.map((track) => {
                    const isPreviewed = activeTrack?.id === track.id;
                    const checked = batchTrackIds.includes(track.id);
                    return (
                      <div
                        key={track.id}
                        className={`flex items-center justify-between gap-2 rounded border px-2 py-1 transition-colors ${
                          isPreviewed
                            ? "border-accent bg-accent/15"
                            : "border-border bg-surface/60 hover:border-border-strong"
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          {batchMode && (
                            <input
                              type="checkbox"
                              aria-label={`Include track ${track.label}`}
                              disabled={isRunning}
                              checked={checked}
                              onChange={() => handleToggleBatchTrack(track.id)}
                              className="h-3.5 w-3.5 shrink-0 accent-accent"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => handleSelectTrack(track.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className="truncate text-[11px] font-medium text-ink">
                              {track.label}
                            </p>
                          </button>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                          {track.frameCount}f · {track.width}×{track.height}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {selectedSourceDir && !selectedInSessionList && (
              <div className="rounded border border-accent bg-accent/15 px-2 py-1.5">
                <p className="truncate text-[11px] font-semibold text-ink">
                  {sourceInfo?.name ?? "Custom Image Folder"}
                </p>
                <p
                  className="mt-0.5 truncate font-mono text-[10px] text-ink-muted"
                  title={selectedSourceDir}
                >
                  {selectedSourceDir}
                </p>
              </div>
            )}

            {sessions.length === 0 ? (
              <div className="rounded border border-dashed border-border-strong bg-canvas/50 p-3 text-center text-[11px] text-ink-muted">
                No recorded capture sessions found. Use Browse Folder to open any image directory.
              </div>
            ) : (
              <div className="space-y-1">
                {sessions.map((session) => {
                  const selected =
                    normalizePathKey(session.sessionDir) ===
                    normalizePathKey(selectedSourceDir);
                  const recording =
                    Boolean(activeCaptureDirKey) &&
                    normalizePathKey(session.sessionDir) === activeCaptureDirKey;
                  return (
                    <button
                      key={session.sessionDir}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => onSelectSourceDir(session.sessionDir)}
                      className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-1.5 text-left transition-colors ${
                        selected
                          ? "border-accent bg-accent/15"
                          : "border-border bg-canvas/60 hover:border-border-strong hover:bg-surface-elevated"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-[11px] font-semibold text-ink">
                            {session.name}
                          </p>
                          {recording && (
                            <span className="shrink-0 rounded bg-rec-soft px-1 py-0.5 font-mono text-[9px] font-semibold text-red-200 ring-1 ring-rec/40">
                              Recording
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-[10px] text-ink-muted">
                          {session.frameCount}f · {formatInterval(session.intervalMs)} ·{" "}
                          {session.imageFormat.toUpperCase()}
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
          </div>
        </ObsDock>

        {/* Dock 2: Timing & Scale */}
        <ObsDock title="Timing & Scale" className="min-w-[245px] flex-[1.15]">
          <div className="space-y-3">
            <div>
              <p className="text-[11px] font-medium text-ink-muted">
                Speed Mode
              </p>
              <div
                role="group"
                aria-label="Export speed mode"
                className="mt-1 grid grid-cols-2 gap-1 rounded border border-border bg-canvas p-0.5"
              >
                <button
                  type="button"
                  disabled={isRunning}
                  aria-pressed={exportSettings.timingMode === "fixedFps"}
                  onClick={() => updateExportSettings({ timingMode: "fixedFps" })}
                  className={`rounded-xs px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                    exportSettings.timingMode === "fixedFps"
                      ? "bg-accent text-white"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  Fixed FPS
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  aria-pressed={exportSettings.timingMode === "targetDuration"}
                  onClick={() =>
                    updateExportSettings({ timingMode: "targetDuration" })
                  }
                  className={`rounded-xs px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                    exportSettings.timingMode === "targetDuration"
                      ? "bg-accent text-white"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  Fit to Duration
                </button>
              </div>
            </div>

            {exportSettings.timingMode === "targetDuration" && (
              <div>
                <p className="text-[11px] font-medium text-ink-muted">
                  Target Duration
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {DURATION_PRESETS.map((sec) => {
                    const active = exportSettings.targetDurationSec === sec;
                    return (
                      <button
                        key={sec}
                        type="button"
                        disabled={isRunning}
                        aria-pressed={active}
                        onClick={() =>
                          updateExportSettings({ targetDurationSec: sec })
                        }
                        className={`rounded border px-2 py-1 font-mono text-[11px] transition-colors disabled:opacity-50 ${
                          active
                            ? "border-accent bg-accent text-white"
                            : "border-border-strong bg-canvas text-ink-muted hover:text-ink"
                        }`}
                      >
                        {sec}s
                      </button>
                    );
                  })}
                  <label className="ml-auto flex items-center gap-1 text-[11px] text-ink-muted">
                    <input
                      type="number"
                      aria-label="Target duration seconds"
                      min={1}
                      max={3600}
                      disabled={isRunning}
                      value={exportSettings.targetDurationSec}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(val)) {
                          updateExportSettings({
                            targetDurationSec: Math.min(3600, Math.max(1, val)),
                          });
                        }
                      }}
                      className="w-16 rounded border border-border-strong bg-canvas px-2 py-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none disabled:opacity-50"
                    />
                    <span>sec</span>
                  </label>
                </div>
              </div>
            )}

            <div>
              <p className="text-[11px] font-medium text-ink-muted">
                {exportSettings.timingMode === "targetDuration"
                  ? "Playback Frame Rate"
                  : "Output Frame Rate"}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                {FPS_PRESETS.map((fps) => {
                  const active = exportSettings.fps === fps;
                  return (
                    <button
                      key={fps}
                      type="button"
                      disabled={isRunning}
                      aria-pressed={active}
                      onClick={() => updateExportSettings({ fps })}
                      className={`rounded border px-2 py-1 font-mono text-[11px] transition-colors disabled:opacity-50 ${
                        active
                          ? "border-accent bg-accent text-white"
                          : "border-border-strong bg-canvas text-ink-muted hover:text-ink"
                      }`}
                    >
                      {fps} FPS
                    </button>
                  );
                })}
                <label className="ml-auto flex items-center gap-1 text-[11px] text-ink-muted">
                  <input
                    type="number"
                    aria-label="Custom export FPS"
                    min={1}
                    max={120}
                    disabled={isRunning}
                    value={exportSettings.fps}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      if (Number.isFinite(val)) {
                        updateExportSettings({
                          fps: Math.min(120, Math.max(1, val)),
                        });
                      }
                    }}
                    className="w-14 rounded border border-border-strong bg-canvas px-2 py-1 font-mono text-[11px] text-ink focus:border-accent focus:outline-none disabled:opacity-50"
                  />
                  <span>fps</span>
                </label>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-medium text-ink-muted">
                  Output Resolution
                </p>
                {estimatedDims && (
                  <span className="font-mono text-[10px] text-ink-muted">
                    {estimatedDims.width}×{estimatedDims.height}
                  </span>
                )}
              </div>
              <div className="mt-1 grid grid-cols-5 gap-1">
                {RESOLUTION_OPTIONS.map((opt) => {
                  const active = exportSettings.resolution === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isRunning}
                      aria-pressed={active}
                      onClick={() =>
                        updateExportSettings({ resolution: opt.id })
                      }
                      className={`rounded border px-1.5 py-1 text-[10px] font-medium transition-colors disabled:opacity-50 ${
                        active
                          ? "border-accent bg-accent text-white"
                          : "border-border-strong bg-canvas text-ink-muted hover:text-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded border border-border bg-canvas/50 p-2">
              <label
                htmlFor="toggle-export-timestamp"
                className="flex cursor-pointer items-start justify-between gap-2"
              >
                <div>
                  <p className="text-[11px] font-medium text-ink">
                    Timestamp Overlay
                  </p>
                  <p className="text-[10px] text-ink-subtle">
                    Burn each frame&apos;s capture timestamp at bottom-right.
                  </p>
                </div>
                <input
                  id="toggle-export-timestamp"
                  type="checkbox"
                  disabled={isRunning}
                  checked={exportSettings.timestampOverlayEnabled}
                  onChange={(e) =>
                    updateExportSettings({
                      timestampOverlayEnabled: e.target.checked,
                    })
                  }
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-border-strong bg-canvas accent-accent"
                />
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
                        disabled={isRunning}
                        aria-pressed={active}
                        title={opt.sample}
                        onClick={() =>
                          updateExportSettings({ timestampFormat: opt.id })
                        }
                        className={`rounded border px-1.5 py-1 text-[10px] font-medium transition-colors disabled:opacity-50 ${
                          active
                            ? "border-accent bg-accent text-white"
                            : "border-border-strong bg-canvas text-ink-muted hover:text-ink"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded border border-border bg-canvas/70 px-2.5 py-2 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-ink-muted">Resulting Video</span>
                <span className="font-mono font-semibold text-ink">
                  {formatDurationPrecise(estimatedDurationSec)}
                  {speedupLabel !== "—" ? ` (${speedupLabel})` : ""}
                </span>
              </div>
              <p className="mt-0.5 text-[10px] text-ink-subtle">
                {framePlanSummary} · even padding
                {exportSettings.timestampOverlayEnabled ? " · timestamp" : ""}
              </p>
            </div>
          </div>
        </ObsDock>

        {/* Dock 3: Encoding */}
        <ObsDock title="Encoding" className="min-w-[240px] flex-[1.1]">
          <div className="space-y-3">
            <div>
              <label
                htmlFor="export-codec-select"
                className="text-[11px] font-medium text-ink-muted"
              >
                Video Codec
              </label>
              <select
                id="export-codec-select"
                disabled={isRunning}
                value={exportSettings.codec}
                onChange={(e) =>
                  handleCodecChange(e.target.value as ExportCodec)
                }
                className="mt-1 w-full rounded border border-border-strong bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none disabled:opacity-50"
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

            <div>
              <p className="text-[11px] font-medium text-ink-muted">
                Container
              </p>
              <div
                role="group"
                aria-label="Export container format"
                className="mt-1 flex flex-wrap gap-1"
              >
                {supportedContainers.map((container) => {
                  const active = exportSettings.container === container;
                  return (
                    <button
                      key={container}
                      type="button"
                      disabled={isRunning}
                      aria-pressed={active}
                      onClick={() => updateExportSettings({ container })}
                      className={`rounded border px-2.5 py-1 font-mono text-[11px] uppercase transition-colors disabled:opacity-50 ${
                        active
                          ? "border-accent bg-accent text-white"
                          : "border-border-strong bg-canvas text-ink-muted hover:text-ink"
                      }`}
                    >
                      .{container}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-ink-muted">
                  Quality (CRF)
                </span>
                <span className="font-mono font-semibold text-ink">
                  CRF {exportSettings.crf}
                </span>
              </div>

              <div className="mt-1 grid grid-cols-3 gap-1">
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
                      disabled={isRunning}
                      aria-pressed={active}
                      onClick={() =>
                        updateExportSettings({ crf: preset.value })
                      }
                      className={`rounded border px-1.5 py-1 text-[10px] font-medium transition-colors disabled:opacity-50 ${
                        active
                          ? "border-accent bg-accent text-white"
                          : "border-border-strong bg-canvas text-ink-muted hover:text-ink"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <input
                type="range"
                aria-label="Quality CRF slider"
                min={crfMeta.min}
                max={crfMeta.max}
                disabled={isRunning}
                value={exportSettings.crf}
                onChange={(e) =>
                  updateExportSettings({
                    crf: Number.parseInt(e.target.value, 10) || crfMeta.balanced,
                  })
                }
                className="mt-2 w-full cursor-pointer accent-accent disabled:opacity-50"
              />
              <div className="flex justify-between font-mono text-[9px] text-ink-subtle">
                <span>Sharpest ({crfMeta.min})</span>
                <span>Smallest ({crfMeta.max})</span>
              </div>
            </div>

            <div>
              <p className="text-[11px] font-medium text-ink-muted">
                Encoder Speed
              </p>
              <div className="mt-1 grid grid-cols-3 gap-1">
                {(["fast", "medium", "slow"] as ExportSpeedPreset[]).map(
                  (preset) => {
                    const active = exportSettings.speedPreset === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={isRunning}
                        aria-pressed={active}
                        onClick={() =>
                          updateExportSettings({ speedPreset: preset })
                        }
                        className={`rounded border px-2 py-1 text-[11px] capitalize transition-colors disabled:opacity-50 ${
                          active
                            ? "border-accent bg-accent text-white"
                            : "border-border-strong bg-canvas text-ink-muted hover:text-ink"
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
        </ObsDock>

        {/* Dock 4: Output & Controls */}
        <ObsDock
          title="Output & Controls"
          headerRight={controlsHeaderRight}
          className="min-w-[260px] flex-[1.2]"
          bodyClassName="flex flex-col justify-between gap-2.5"
        >
          <div className="space-y-2.5">
            <div>
              <label
                htmlFor="export-filename-input"
                className="text-[11px] font-medium text-ink-muted"
              >
                Output Filename
              </label>
              <div className="mt-1 flex items-center overflow-hidden rounded border border-border-strong bg-canvas focus-within:border-accent">
                <input
                  id="export-filename-input"
                  type="text"
                  disabled={isRunning}
                  value={outputName}
                  onChange={(e) => setOutputName(e.target.value)}
                  placeholder={sourceInfo?.name ?? "timelapse"}
                  className="min-w-0 flex-1 bg-transparent px-2.5 py-1 text-xs text-ink placeholder:text-ink-subtle focus:outline-none disabled:opacity-60"
                />
                <span className="border-l border-border bg-surface-elevated px-2 py-1 font-mono text-[10px] text-ink-muted">
                  .{exportSettings.container}
                </span>
              </div>
            </div>

            <div>
              <p className="text-[11px] font-medium text-ink-muted">
                Exports Folder
              </p>
              <div className="mt-1 rounded border border-border bg-canvas px-2 py-1 font-mono text-[10px] text-ink-muted">
                <p className="truncate" title={effectiveExportsDirLabel}>
                  {effectiveExportsDirLabel}
                </p>
              </div>
              <div className="mt-1.5 flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void handleBrowseExportsDir()}
                  className="flex-1 rounded border border-border-strong bg-surface-elevated px-2 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
                >
                  Choose Folder
                </button>
                {exportSettings.exportDirOverride && (
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() =>
                      updateExportSettings({ exportDirOverride: null })
                    }
                    title="Reset to default OS exports folder"
                    className="shrink-0 rounded border border-border-strong bg-surface-elevated p-1 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {!ffmpegAvailable && (
              <div className="rounded border border-warn/40 bg-amber-950/35 p-2 text-[11px] text-amber-100">
                <p className="font-semibold">FFmpeg unavailable</p>
                <p className="mt-0.5 text-[10px] text-amber-200/90">
                  Verify bundled sidecar or configure a custom binary path in Settings.
                </p>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="mt-1.5 inline-flex items-center gap-1 rounded border border-warn/40 bg-amber-900/50 px-2 py-0.5 text-[10px] font-medium text-amber-100 hover:bg-amber-900/80"
                >
                  <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                  Open Settings
                </button>
              </div>
            )}

            {isSourceActiveCapture && (
              <div className="rounded border border-rec/40 bg-rec-soft/50 p-2 text-[11px] text-red-100">
                This session is actively recording. Stop capture before exporting it.
              </div>
            )}

            {exportStatus.state === "failed" && exportStatus.error && (
              <div
                role="alert"
                className="rounded border border-rec/50 bg-rec-soft/70 p-2 text-[11px] text-red-100"
              >
                <p className="font-semibold">Export failed</p>
                <p className="mt-0.5 break-words font-mono text-[10px]">
                  {exportStatus.error}
                </p>
              </div>
            )}

            {isRunning && (
              <div className="space-y-1.5 rounded border border-accent/40 bg-accent/10 p-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="truncate font-medium text-ink">
                    {exportStatus.trackCount > 1
                      ? `Track ${exportStatus.trackIndex + 1}/${exportStatus.trackCount}: ${exportStatus.currentTrackLabel ?? ""}`
                      : (exportStatus.currentTrackLabel ?? "Encoding...")}
                  </span>
                  <span className="font-mono font-semibold text-indigo-200">
                    {exportStatus.percent.toFixed(1)}%
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-canvas">
                  <div
                    className="h-full bg-accent transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(2, exportStatus.percent))}%`,
                    }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-ink-muted tabular-nums">
                  <span>
                    {exportStatus.encodedFrames} / {exportStatus.totalFrames}f
                  </span>
                  <span>
                    {exportStatus.encodingFps !== null
                      ? `${exportStatus.encodingFps.toFixed(1)} fps`
                      : "—"}
                    {exportStatus.speed ? ` · ${exportStatus.speed}` : ""}
                    {exportStatus.etaSec !== null
                      ? ` · ETA ${exportStatus.etaSec}s`
                      : ""}
                  </span>
                </div>
              </div>
            )}

            {!isRunning && exportStatus.outputs.length > 0 && (
              <div className="space-y-1.5 rounded border border-ok/40 bg-emerald-950/30 p-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Export Complete ({exportStatus.outputs.length} file
                    {exportStatus.outputs.length === 1 ? "" : "s"})
                  </span>
                </div>
                <div className="space-y-1.5">
                  {exportStatus.outputs.map((out) => (
                    <div
                      key={out.outputPath}
                      className="rounded border border-border bg-canvas/75 p-1.5"
                    >
                      <p
                        className="truncate font-mono text-[10px] text-ink"
                        title={out.outputPath}
                      >
                        {out.outputPath.split(/[\\/]/).pop() ?? out.outputPath}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] text-ink-muted">
                        {formatBytes(out.fileBytes)} · {out.width}×{out.height} ·{" "}
                        {formatDurationPrecise(out.durationSec)}
                      </p>
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onPlayOutput(out.outputPath)}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-accent px-2 py-1 text-[10px] font-semibold text-white hover:bg-accent-hover"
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
          </div>

          <div className="space-y-1.5 border-t border-border pt-2">
            {isRunning ? (
              <button
                type="button"
                onClick={() => void onCancelExport()}
                className="flex w-full items-center justify-center gap-1.5 rounded border border-rec/40 bg-rec-soft px-3 py-2 text-xs font-semibold text-red-200 transition-colors hover:bg-red-900/60"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Cancel Export
              </button>
            ) : (
              <button
                type="button"
                disabled={!canExport}
                onClick={() => void handleStart()}
                className="flex w-full items-center justify-center gap-1.5 rounded bg-accent px-3 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Film className="h-3.5 w-3.5" aria-hidden="true" />
                {effectiveTracksToExport.length > 1
                  ? `Export ${effectiveTracksToExport.length} Tracks`
                  : "Export Timelapse"}
              </button>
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
                FFmpeg Console
              </span>
              <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                {exportLogs.length}
              </span>
            </button>
          </div>
        </ObsDock>
      </div>

      {/* Collapsible FFmpeg Console Drawer */}
      {logsExpanded && (
        <section
          aria-label="FFmpeg Console"
          className="flex h-32 shrink-0 flex-col border-t border-border bg-surface"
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

      {/* Bottom Telemetry Status Bar */}
      <footer className="flex h-7 shrink-0 items-center justify-between gap-3 border-t border-border bg-surface px-3 text-[11px] text-ink-muted">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              isRunning
                ? "animate-pulse bg-accent-hover"
                : exportStatus.state === "completed"
                  ? "bg-ok"
                  : exportStatus.state === "failed"
                    ? "bg-rec"
                    : "bg-ink-subtle"
            }`}
          />
          <span className="truncate">
            {isRunning
              ? `Exporting ${exportStatus.currentTrackLabel ?? "..."}`
              : sourceInfo
                ? `Source: ${sourceInfo.name}`
                : "Select a session or image folder to export"}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-3 font-mono tabular-nums">
          <span>
            Range:{" "}
            <strong className="font-semibold text-ink">
              {selectedFrameCount}f
            </strong>
          </span>
          <span className="h-3 w-px bg-border" aria-hidden="true" />
          <span>
            Duration:{" "}
            <strong className="font-semibold text-ink">
              {formatDurationPrecise(estimatedDurationSec)}
            </strong>
          </span>
          <span className="hidden h-3 w-px bg-border sm:inline-block" aria-hidden="true" />
          <span className="hidden sm:inline">
            Profile:{" "}
            <strong className="font-semibold text-ink uppercase">
              {exportSettings.codec} · CRF {exportSettings.crf}
            </strong>
          </span>
        </div>
      </footer>
    </div>
  );
}
