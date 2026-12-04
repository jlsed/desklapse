import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Film,
  FolderOpen,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
} from "lucide-react";
import {
  getExportFrameTimestamp,
  readExportFrame,
  type ExportSourceInfo,
  type ExportTimestampFormat,
  type ExportTrackInfo,
} from "../lib/tauri";

interface ExportPreviewStageProps {
  sourceInfo: ExportSourceInfo | null;
  activeTrack: ExportTrackInfo | null;
  loadingSource: boolean;
  currentIndex: number;
  trimStart: number;
  trimEnd: number;
  trimLocked: boolean;
  timestampOverlayEnabled?: boolean;
  timestampFormat?: ExportTimestampFormat;
  onChangeIndex: (nextIndex: number) => void;
  onChangeTrim: (nextStart: number, nextEnd: number) => void;
  onBrowseFolder: () => void;
}

const ZOOM_STEPS = [25, 50, 75, 100, 125, 150, 175, 200];
const PREVIEW_MAX_WIDTH = 1280;
const PREVIEW_MAX_HEIGHT = 720;
const PREVIEW_QUALITY = 75;
const FLIPBOOK_STEP_MS = 100;

export function ExportPreviewStage({
  sourceInfo,
  activeTrack,
  loadingSource,
  currentIndex,
  trimStart,
  trimEnd,
  trimLocked,
  timestampOverlayEnabled = false,
  timestampFormat = "dateTime",
  onChangeIndex,
  onChangeTrim,
  onBrowseFolder,
}: ExportPreviewStageProps) {
  const [scaleMode, setScaleMode] = useState<"fit" | "manual">("fit");
  const [manualZoomPct, setManualZoomPct] = useState<number>(100);
  const [fitZoomPct, setFitZoomPct] = useState<number | null>(null);
  const [decodedDims, setDecodedDims] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [hasFrame, setHasFrame] = useState<boolean>(false);
  const [fallbackImgUrl, setFallbackImgUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewTimestamp, setPreviewTimestamp] = useState<string | null>(null);
  const [playing, setPlaying] = useState<boolean>(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackUrlRef = useRef<string | null>(null);
  const requestSeqRef = useRef<number>(0);
  const tsSeqRef = useRef<number>(0);

  const frameCount = activeTrack?.frameCount ?? 0;
  const maxIndex = Math.max(0, frameCount - 1);
  const safeIndex = Math.min(Math.max(0, currentIndex), maxIndex);
  const safeTrimStart = Math.min(Math.max(0, trimStart), maxIndex);
  const safeTrimEnd = Math.min(Math.max(safeTrimStart, trimEnd), maxIndex);
  const selectedFrameCount =
    frameCount > 0 ? safeTrimEnd - safeTrimStart + 1 : 0;

  // Reset flipbook playback when switching source/track or when track has <= 1 frame.
  useEffect(() => {
    setPlaying(false);
    setHasFrame(false);
    setDecodedDims(null);
    setPreviewError(null);
  }, [sourceInfo?.sourceDir, activeTrack?.id]);

  // Fetch & render the scrubbed frame using monotonic sequence cancellation.
  useEffect(() => {
    if (!sourceInfo || !activeTrack || activeTrack.frameCount === 0) {
      setHasFrame(false);
      return;
    }

    const seq = ++requestSeqRef.current;
    let cancelled = false;

    const loadFrame = async () => {
      try {
        const buf = await readExportFrame({
          sourceDir: sourceInfo.sourceDir,
          trackId: activeTrack.id,
          frameIndex: safeIndex,
          maxWidth: PREVIEW_MAX_WIDTH,
          maxHeight: PREVIEW_MAX_HEIGHT,
          quality: PREVIEW_QUALITY,
        });

        if (cancelled || seq !== requestSeqRef.current) return;
        if (!buf || buf.byteLength === 0) return;

        const blob = new Blob([buf], { type: "image/jpeg" });
        const canvas = canvasRef.current;

        if (typeof createImageBitmap === "function" && canvas) {
          const bitmap = await createImageBitmap(blob);
          if (cancelled || seq !== requestSeqRef.current) {
            bitmap.close();
            return;
          }
          if (
            canvas.width !== bitmap.width ||
            canvas.height !== bitmap.height
          ) {
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
          }
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(bitmap, 0, 0);
          }
          setDecodedDims({ width: bitmap.width, height: bitmap.height });
          bitmap.close();
        } else if (
          typeof URL !== "undefined" &&
          typeof URL.createObjectURL === "function"
        ) {
          const nextUrl = URL.createObjectURL(blob);
          if (cancelled || seq !== requestSeqRef.current) {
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

        if (cancelled || seq !== requestSeqRef.current) return;
        setHasFrame(true);
        setPreviewError(null);
      } catch (err) {
        if (cancelled || seq !== requestSeqRef.current) return;
        setPreviewError(err instanceof Error ? err.message : String(err));
      }
    };

    void loadFrame();

    return () => {
      cancelled = true;
    };
  }, [sourceInfo, activeTrack, safeIndex]);

  useEffect(() => {
    if (
      !timestampOverlayEnabled ||
      !sourceInfo ||
      !activeTrack ||
      activeTrack.frameCount === 0
    ) {
      tsSeqRef.current += 1;
      setPreviewTimestamp(null);
      return;
    }

    const seq = ++tsSeqRef.current;
    let cancelled = false;

    const loadTimestamp = async () => {
      try {
        const formatted = await getExportFrameTimestamp({
          sourceDir: sourceInfo.sourceDir,
          trackId: activeTrack.id,
          frameIndex: safeIndex,
          format: timestampFormat,
        });
        if (cancelled || seq !== tsSeqRef.current) return;
        setPreviewTimestamp(formatted);
      } catch {
        if (cancelled || seq !== tsSeqRef.current) return;
        setPreviewTimestamp(null);
      }
    };

    void loadTimestamp();

    return () => {
      cancelled = true;
    };
  }, [timestampOverlayEnabled, timestampFormat, sourceInfo, activeTrack, safeIndex]);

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

  // Flipbook playback loop across [safeTrimStart..safeTrimEnd].
  useEffect(() => {
    if (!playing || frameCount <= 1) {
      return;
    }
    const timer = window.setInterval(() => {
      const next =
        safeIndex < safeTrimStart || safeIndex >= safeTrimEnd
          ? safeTrimStart
          : safeIndex + 1;
      onChangeIndex(next);
    }, FLIPBOOK_STEP_MS);
    return () => window.clearInterval(timer);
  }, [playing, frameCount, safeIndex, safeTrimStart, safeTrimEnd, onChangeIndex]);

  const displayDimensions = useMemo(() => {
    if (decodedDims && decodedDims.width > 0 && decodedDims.height > 0) {
      return decodedDims;
    }
    if (activeTrack && activeTrack.width > 0 && activeTrack.height > 0) {
      return { width: activeTrack.width, height: activeTrack.height };
    }
    return null;
  }, [decodedDims, activeTrack]);

  // Compute dynamic fit zoom percentage matching OBS studio behavior.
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

  const trimStartPct = maxIndex > 0 ? (safeTrimStart / maxIndex) * 100 : 0;
  const trimEndPct = maxIndex > 0 ? (safeTrimEnd / maxIndex) * 100 : 100;
  const isTrimmed = frameCount > 0 && (safeTrimStart > 0 || safeTrimEnd < maxIndex);

  return (
    <div className="flex min-h-[180px] flex-1 flex-col overflow-hidden bg-[#07090c]">
      {/* Preview Viewport */}
      <div
        ref={viewportRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-3"
      >
        {/* Top-Left Frame HUD */}
        {activeTrack && frameCount > 0 && (
          <div className="pointer-events-none absolute top-2.5 left-3 z-10 flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded bg-canvas/85 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-ink uppercase ring-1 ring-border/80 backdrop-blur-xs">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  playing ? "animate-pulse bg-accent-hover" : "bg-ok"
                }`}
              />
              {playing ? "Flipbook" : "Scrub"} · {safeIndex + 1}/{frameCount}
            </span>
          </div>
        )}

        {/* Top-Right Resolution & Mixed Size HUD */}
        {activeTrack && activeTrack.width > 0 && activeTrack.height > 0 && (
          <div className="pointer-events-none absolute top-2.5 right-3 z-10 flex items-center gap-1.5">
            {activeTrack.hasVariableDimensions && (
              <span className="rounded bg-amber-950/85 px-2 py-0.5 font-mono text-[10px] text-amber-200 ring-1 ring-warn/40 backdrop-blur-xs">
                Mixed sizes · auto-padded
              </span>
            )}
            <span className="rounded bg-canvas/85 px-2 py-0.5 font-mono text-[10px] text-ink-muted ring-1 ring-border/80 backdrop-blur-xs">
              {activeTrack.width}×{activeTrack.height}
            </span>
          </div>
        )}

        {loadingSource ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border bg-surface/60 px-6 py-8 text-center">
            <Film className="h-7 w-7 animate-pulse text-accent-hover" aria-hidden="true" />
            <p className="text-xs font-medium text-ink-muted">
              Scanning captured frames...
            </p>
          </div>
        ) : !sourceInfo ? (
          <div className="flex max-w-sm flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface/70 px-6 py-6 text-center">
            <Film className="h-7 w-7 text-accent-hover" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-ink">
                No capture source selected
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                Pick a recorded session from Sessions &amp; Source or browse any folder of JPG/PNG frames.
              </p>
            </div>
            <button
              type="button"
              onClick={onBrowseFolder}
              className="inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-surface-elevated px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Browse Folder
            </button>
          </div>
        ) : !activeTrack || frameCount === 0 ? (
          <div className="flex max-w-sm flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong bg-surface/70 px-6 py-6 text-center">
            <Film className="h-7 w-7 text-warn" aria-hidden="true" />
            <p className="text-xs font-semibold text-ink">
              No image frames found
            </p>
            <p className="text-[11px] text-ink-muted">
              This track contains zero JPG or PNG frames to preview or export.
            </p>
          </div>
        ) : (
          <div
            className={`relative flex items-center justify-center overflow-hidden rounded-sm border border-border-strong bg-black shadow-xl ${
              scaleMode === "fit" ? "max-h-full max-w-full" : "shrink-0"
            }`}
            style={canvasStyle}
          >
            <canvas
              ref={canvasRef}
              data-testid="export-preview-canvas"
              aria-label="Export frame preview"
              className={
                hasFrame && !fallbackImgUrl
                  ? scaleMode === "fit"
                    ? "block max-h-full max-w-full object-contain"
                    : "block h-full w-full object-contain"
                  : "hidden"
              }
            />

            {hasFrame && fallbackImgUrl && (
              <img
                src={fallbackImgUrl}
                alt="Export frame preview"
                className={
                  scaleMode === "fit"
                    ? "block max-h-full max-w-full object-contain"
                    : "block h-full w-full object-contain"
                }
              />
            )}

            {hasFrame && timestampOverlayEnabled && previewTimestamp && (
              <div
                data-testid="export-preview-timestamp"
                className="pointer-events-none absolute right-2 bottom-2 z-10 rounded-xs bg-black/65 px-2 py-0.5 font-mono text-[11px] font-medium tracking-tight text-white shadow-sm ring-1 ring-white/10"
              >
                {previewTimestamp}
              </div>
            )}

            {!hasFrame && (
              <div className="flex h-full min-h-[140px] min-w-[240px] flex-col items-center justify-center gap-2 bg-surface/50 px-6 text-center">
                <Film className="h-7 w-7 text-ink-subtle" aria-hidden="true" />
                <p className="text-xs text-ink-muted">
                  Loading frame {safeIndex + 1}...
                </p>
              </div>
            )}
          </div>
        )}

        {previewError && (
          <div className="pointer-events-none absolute right-3 bottom-2.5 z-10 rounded bg-rec-soft/90 px-2.5 py-1 text-[11px] text-red-200 ring-1 ring-rec/40">
            Preview error: {previewError}
          </div>
        )}
      </div>

      {/* Frame Scrubber & In/Out Trim Bar */}
      <div className="flex shrink-0 flex-col gap-1.5 border-t border-border/80 bg-canvas px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={frameCount <= 1}
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause flipbook preview" : "Play flipbook preview"}
            className="inline-flex h-6 items-center gap-1 rounded border border-border-strong bg-surface-elevated px-2 text-[11px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
          >
            {playing ? (
              <Pause className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
            )}
            <span>{playing ? "Pause" : "Play"}</span>
          </button>

          <button
            type="button"
            disabled={frameCount === 0 || safeIndex <= 0}
            onClick={() => {
              setPlaying(false);
              onChangeIndex(Math.max(0, safeIndex - 1));
            }}
            aria-label="Previous frame"
            className="flex h-6 w-6 items-center justify-center rounded border border-border-strong bg-surface-elevated text-ink-muted hover:bg-surface-hover hover:text-ink disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {/* Scrubber Track with Highlighted Trim Range */}
          <div className="relative flex flex-1 items-center">
            <div className="pointer-events-none absolute inset-x-0 h-1.5 rounded-full bg-surface-elevated">
              {frameCount > 0 && (
                <div
                  className="absolute top-0 bottom-0 rounded-full bg-accent/60"
                  style={{
                    left: `${trimStartPct}%`,
                    width: `${Math.max(0.5, trimEndPct - trimStartPct)}%`,
                  }}
                />
              )}
            </div>
            <input
              type="range"
              aria-label="Frame scrubber"
              min={0}
              max={maxIndex}
              value={safeIndex}
              disabled={frameCount <= 1}
              onChange={(e) => {
                setPlaying(false);
                onChangeIndex(Number.parseInt(e.target.value, 10) || 0);
              }}
              className="relative z-10 w-full cursor-pointer accent-accent disabled:cursor-default disabled:opacity-40"
            />
          </div>

          <button
            type="button"
            disabled={frameCount === 0 || safeIndex >= maxIndex}
            onClick={() => {
              setPlaying(false);
              onChangeIndex(Math.min(maxIndex, safeIndex + 1));
            }}
            aria-label="Next frame"
            className="flex h-6 w-6 items-center justify-center rounded border border-border-strong bg-surface-elevated text-ink-muted hover:bg-surface-hover hover:text-ink disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <span className="min-w-[8ch] text-right font-mono text-[10px] tabular-nums text-ink-muted">
            {frameCount > 0 ? `${safeIndex + 1} / ${frameCount}` : "0 / 0"}
          </span>
        </div>

        {/* Zoom & In/Out Trim Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Zoom out export preview"
              onClick={() => handleZoomStep(-1)}
              disabled={!displayDimensions}
              className="flex h-5 w-5 items-center justify-center rounded border border-border-strong bg-surface-elevated text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
            >
              <Minus className="h-3 w-3" aria-hidden="true" />
            </button>

            <span className="min-w-[3ch] text-center font-mono text-[10px] tabular-nums text-ink-muted">
              {displayedZoomPct}%
            </span>

            <button
              type="button"
              aria-label="Zoom in export preview"
              onClick={() => handleZoomStep(1)}
              disabled={!displayDimensions}
              className="flex h-5 w-5 items-center justify-center rounded border border-border-strong bg-surface-elevated text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
            </button>

            <select
              aria-label="Export preview scale mode"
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
              className="rounded border border-border-strong bg-surface-elevated px-1.5 py-0.5 text-[10px] text-ink focus:border-accent focus:outline-none"
            >
              <option value="fit">Scale to Window</option>
              {ZOOM_STEPS.map((pct) => (
                <option key={pct} value={String(pct)}>
                  {pct}%
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={trimLocked || frameCount === 0}
              onClick={() => {
                const nextStart = safeIndex;
                const nextEnd = Math.max(nextStart, safeTrimEnd);
                onChangeTrim(nextStart, nextEnd);
              }}
              className="rounded border border-border-strong bg-surface-elevated px-2 py-0.5 text-[10px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
            >
              Set In
            </button>

            <button
              type="button"
              disabled={trimLocked || frameCount === 0}
              onClick={() => {
                const nextEnd = safeIndex;
                const nextStart = Math.min(safeTrimStart, nextEnd);
                onChangeTrim(nextStart, nextEnd);
              }}
              className="rounded border border-border-strong bg-surface-elevated px-2 py-0.5 text-[10px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
            >
              Set Out
            </button>

            <label className="flex items-center gap-1 text-[10px] text-ink-muted">
              <span>In</span>
              <input
                type="number"
                aria-label="Trim start frame"
                min={1}
                max={Math.max(1, safeTrimEnd + 1)}
                disabled={trimLocked || frameCount === 0}
                value={frameCount > 0 ? safeTrimStart + 1 : 0}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  if (!Number.isFinite(parsed)) return;
                  const zeroBased = Math.min(
                    safeTrimEnd,
                    Math.max(0, parsed - 1),
                  );
                  onChangeTrim(zeroBased, safeTrimEnd);
                }}
                className="w-14 rounded border border-border-strong bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink focus:border-accent focus:outline-none disabled:opacity-40"
              />
            </label>

            <label className="flex items-center gap-1 text-[10px] text-ink-muted">
              <span>Out</span>
              <input
                type="number"
                aria-label="Trim end frame"
                min={frameCount > 0 ? safeTrimStart + 1 : 0}
                max={Math.max(1, frameCount)}
                disabled={trimLocked || frameCount === 0}
                value={frameCount > 0 ? safeTrimEnd + 1 : 0}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  if (!Number.isFinite(parsed)) return;
                  const zeroBased = Math.max(
                    safeTrimStart,
                    Math.min(maxIndex, parsed - 1),
                  );
                  onChangeTrim(safeTrimStart, zeroBased);
                }}
                className="w-14 rounded border border-border-strong bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink focus:border-accent focus:outline-none disabled:opacity-40"
              />
            </label>

            {isTrimmed && (
              <button
                type="button"
                disabled={trimLocked}
                onClick={() => onChangeTrim(0, maxIndex)}
                title="Reset trim range"
                className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface-elevated px-1.5 py-0.5 text-[10px] text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
              >
                <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                Reset
              </button>
            )}

            <span className="ml-1 font-mono text-[10px] tabular-nums text-ink-muted">
              Selected:{" "}
              <strong className="font-semibold text-ink">
                {selectedFrameCount}
              </strong>
              {frameCount > 0 ? ` / ${frameCount}` : ""}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
