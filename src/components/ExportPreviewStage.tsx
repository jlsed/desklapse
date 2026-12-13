import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Film,
  FolderOpen,
  Pause,
  Play,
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
  encodingMode?: boolean;
  encodingHeaderLeft?: string;
  encodingHeaderRight?: string;
  encodingProgressPct?: number;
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
  encodingMode = false,
  encodingHeaderLeft,
  encodingHeaderRight,
  encodingProgressPct = 0,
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

  // Reset flipbook playback when switching source/track or entering active encoding mode.
  useEffect(() => {
    setPlaying(false);
    setHasFrame(false);
    setDecodedDims(null);
    setPreviewError(null);
  }, [sourceInfo?.sourceDir, activeTrack?.id]);

  useEffect(() => {
    if (encodingMode) {
      setPlaying(false);
    }
  }, [encodingMode]);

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

  // Compute dynamic fit zoom percentage.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !displayDimensions) {
      setFitZoomPct(null);
      return;
    }

    const computeFit = () => {
      const rect = el.getBoundingClientRect();
      const availW = Math.max(1, rect.width - 20);
      const availH = Math.max(1, rect.height - 20);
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

  const canvasStyle =
    !encodingMode && scaleMode === "manual" && displayDimensions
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
  const clampedEncodeRatio = Math.min(1, Math.max(0, (encodingProgressPct ?? 0) / 100));
  const playheadPct = encodingMode
    ? trimStartPct + (trimEndPct - trimStartPct) * clampedEncodeRatio
    : maxIndex > 0
      ? (safeIndex / maxIndex) * 100
      : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#060608]">
      {encodingMode && (
        <header className="flex h-[34px] shrink-0 items-center justify-between gap-2 border-b border-border bg-surface-elevated px-3 text-[10.5px] font-bold tracking-[0.05em] uppercase">
          <span className="truncate text-ink">
            {encodingHeaderLeft ?? "Encoding Preview"}
          </span>
          {encodingHeaderRight && (
            <span className="shrink-0 font-mono text-ink tabular-nums">
              {encodingHeaderRight}
            </span>
          )}
        </header>
      )}

      {/* Preview Viewport */}
      <div
        ref={viewportRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[#060608] p-2.5"
      >
        {!encodingMode && activeTrack && frameCount > 0 && (
          <div className="pointer-events-none absolute top-2 left-2.5 z-10 flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded bg-canvas/85 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-ink-muted uppercase ring-1 ring-border/80 backdrop-blur-xs">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  playing ? "animate-pulse bg-accent" : "bg-ok"
                }`}
              />
              {playing ? "Flipbook" : "Scrub"} · {safeIndex + 1}/{frameCount}
            </span>
          </div>
        )}

        {activeTrack && activeTrack.hasVariableDimensions && (
          <div className="pointer-events-none absolute top-2 right-2.5 z-10 flex items-center gap-1.5">
            <span className="rounded bg-amber-950/85 px-2 py-0.5 font-mono text-[10px] text-amber-200 ring-1 ring-warn/40 backdrop-blur-xs">
              Mixed sizes · auto-padded
            </span>
          </div>
        )}

        {loadingSource ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border bg-surface/60 px-6 py-8 text-center">
            <Film className="h-7 w-7 animate-pulse text-ink" aria-hidden="true" />
            <p className="text-xs font-medium text-ink-muted">
              Scanning captured frames...
            </p>
          </div>
        ) : !sourceInfo ? (
          <div className="flex max-w-sm flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border-strong bg-surface/70 px-6 py-6 text-center">
            <Film className="h-7 w-7 text-ink" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-ink">
                No capture source selected
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                Pick a recorded session from Source &amp; Tracks or browse any folder of JPG/PNG frames.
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
            className={`relative flex items-center justify-center overflow-hidden rounded-[5px] border border-border-strong bg-black shadow-2xl ${
              encodingMode || scaleMode === "fit"
                ? "max-h-full max-w-full"
                : "shrink-0"
            }`}
            style={canvasStyle}
          >
            <canvas
              ref={canvasRef}
              data-testid="export-preview-canvas"
              aria-label="Export frame preview"
              className={
                hasFrame && !fallbackImgUrl
                  ? encodingMode || scaleMode === "fit"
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
                  encodingMode || scaleMode === "fit"
                    ? "block max-h-full max-w-full object-contain"
                    : "block h-full w-full object-contain"
                }
              />
            )}

            {hasFrame && timestampOverlayEnabled && previewTimestamp && (
              <div
                data-testid="export-preview-timestamp"
                className="pointer-events-none absolute right-2.5 bottom-2.5 z-10 rounded-[3px] border border-white/15 bg-black/75 px-2 py-0.5 font-mono text-[10.5px] font-semibold tracking-tight text-white shadow-sm"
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
          <div className="pointer-events-none absolute right-3 bottom-2.5 z-10 rounded bg-rec-soft px-2.5 py-1 text-[11px] text-red-200 ring-1 ring-rec/40">
            Preview error: {previewError}
          </div>
        )}
      </div>

      {/* Bottom Scrubber / Trim Bar */}
      {encodingMode ? (
        <div className="flex h-[38px] shrink-0 items-center gap-2.5 border-t border-border bg-canvas px-2.5">
          <span className="shrink-0 font-mono text-[10px] text-ink-muted tabular-nums">
            Trim Locked:{" "}
            {frameCount > 0
              ? `${(safeTrimStart + 1).toLocaleString()} → ${(safeTrimEnd + 1).toLocaleString()}`
              : "—"}
          </span>

          <div className="relative h-[18px] min-w-[100px] flex-1 overflow-hidden rounded border border-border bg-surface-elevated">
            <div
              className="pointer-events-none absolute top-0 bottom-0 left-0 bg-canvas/75"
              style={{ width: `${trimStartPct}%` }}
            />
            <div
              className="pointer-events-none absolute top-0 right-0 bottom-0 bg-canvas/75"
              style={{ width: `${Math.max(0, 100 - trimEndPct)}%` }}
            />
            {frameCount > 0 && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 border-x-2 border-ink bg-white/12"
                style={{
                  left: `${trimStartPct}%`,
                  width: `${Math.max(0.5, trimEndPct - trimStartPct)}%`,
                }}
              />
            )}
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.85)]"
              style={{ left: `calc(${playheadPct}% - 1px)` }}
            >
              <span className="absolute top-0 -left-[3px] h-[5px] w-2 rounded-[1px] bg-ink" />
            </div>
          </div>

          <span className="shrink-0 font-mono text-[10px] font-semibold text-ink tabular-nums">
            {selectedFrameCount.toLocaleString()}f
          </span>
        </div>
      ) : (
        <div className="flex min-h-[40px] shrink-0 flex-wrap items-center gap-1.5 border-t border-border bg-canvas px-2.5 py-1.5 text-[10.5px]">
          <button
            type="button"
            disabled={frameCount <= 1}
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause flipbook preview" : "Play flipbook preview"}
            className="inline-flex h-[26px] items-center gap-1 rounded-[5px] border border-border-strong bg-surface-elevated px-2 font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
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
            className="flex h-[26px] w-[26px] items-center justify-center rounded-[5px] border border-border-strong bg-surface-elevated text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {/* Visual Monochrome Trim Track + Accessible Range Scrubber */}
          <div className="relative h-[18px] min-w-[120px] flex-1 overflow-hidden rounded border border-border bg-surface-elevated">
            <div
              className="pointer-events-none absolute top-0 bottom-0 left-0 bg-canvas/75"
              style={{ width: `${trimStartPct}%` }}
            />
            <div
              className="pointer-events-none absolute top-0 right-0 bottom-0 bg-canvas/75"
              style={{ width: `${Math.max(0, 100 - trimEndPct)}%` }}
            />
            {frameCount > 0 && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 border-x-2 border-ink bg-white/12"
                style={{
                  left: `${trimStartPct}%`,
                  width: `${Math.max(0.5, trimEndPct - trimStartPct)}%`,
                }}
              />
            )}
            {frameCount > 0 && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.85)]"
                style={{ left: `calc(${playheadPct}% - 1px)` }}
              >
                <span className="absolute top-0 -left-[3px] h-[5px] w-2 rounded-[1px] bg-ink" />
              </div>
            )}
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
              className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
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
            className="flex h-[26px] w-[26px] items-center justify-center rounded-[5px] border border-border-strong bg-surface-elevated text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={trimLocked || frameCount === 0}
            onClick={() => {
              const nextStart = safeIndex;
              const nextEnd = Math.max(nextStart, safeTrimEnd);
              onChangeTrim(nextStart, nextEnd);
            }}
            className="h-[26px] rounded-[5px] border border-border-strong bg-surface-elevated px-2 font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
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
            className="h-[26px] rounded-[5px] border border-border-strong bg-surface-elevated px-2 font-semibold text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
          >
            Set Out
          </button>

          <div className="flex items-center gap-1 font-mono text-[10px] text-ink-muted">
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
              className="h-[26px] w-12 rounded-[5px] border border-border-strong bg-surface-elevated px-1.5 text-center font-mono text-[10px] text-ink tabular-nums focus:border-accent focus:outline-none disabled:opacity-40"
            />
            <span>·</span>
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
              className="h-[26px] w-12 rounded-[5px] border border-border-strong bg-surface-elevated px-1.5 text-center font-mono text-[10px] text-ink tabular-nums focus:border-accent focus:outline-none disabled:opacity-40"
            />
          </div>

          {isTrimmed && (
            <button
              type="button"
              disabled={trimLocked}
              onClick={() => onChangeTrim(0, maxIndex)}
              title="Reset trim range"
              aria-label="Reset trim range"
              className="inline-flex h-[26px] items-center gap-1 rounded-[5px] border border-border-strong bg-surface-elevated px-1.5 text-[10px] text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset
            </button>
          )}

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
            className="h-[26px] rounded-[5px] border border-border-strong bg-surface-elevated px-2 font-mono text-[10px] font-semibold text-ink focus:border-accent focus:outline-none"
          >
            <option value="fit">Fit {displayedZoomPct}%</option>
            {ZOOM_STEPS.map((pct) => (
              <option key={pct} value={String(pct)}>
                {pct}%
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
