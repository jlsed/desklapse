import type {
  CaptureRegion,
  CaptureTargetMode,
  MonitorInfo,
  MultiMonitorMode,
  ResolutionCap,
  SelectedWindowTarget,
  SessionSummary,
  WindowInfo,
} from "./tauri";

export const WINDOW_BORDER_TOLERANCE_PX = 28;

export interface Dimensions {
  width: number;
  height: number;
}

export interface ResumeSizeMismatch {
  sessionDimensions: Dimensions;
  targetDimensionsLabel: string;
  mismatchedDimensions: Dimensions[];
}

export interface EstimateTargetFrameParams {
  targetMode: CaptureTargetMode;
  monitors: MonitorInfo[];
  selectedMonitors: string[];
  windows: WindowInfo[];
  selectedWindows: SelectedWindowTarget[];
  region: CaptureRegion | null;
  resolutionCap: ResolutionCap;
}

export interface DetectResumeMismatchParams extends EstimateTargetFrameParams {
  session: SessionSummary | null;
  effectiveLayoutMode: MultiMonitorMode;
}

/** Returns `true` when two `CaptureRegion` definitions describe the exact same crop rectangle. */
export function regionsEqual(
  a: CaptureRegion | null,
  b: CaptureRegion | null,
): boolean {
  if (!a || !b) {
    return false;
  }
  return (
    a.monitorDeviceName === b.monitorDeviceName &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height
  );
}

/** AppliesDeskLapse's proportional short-edge `ResolutionCap` without upscaling. */
export function applyResolutionCapDims(
  width: number,
  height: number,
  cap: ResolutionCap,
): Dimensions {
  const maxShortEdge =
    cap === "1440p"
      ? 1440
      : cap === "1080p"
        ? 1080
        : cap === "720p"
          ? 720
          : null;
  const shortEdge = Math.min(width, height);
  if (maxShortEdge === null || shortEdge <= 0 || shortEdge <= maxShortEdge) {
    return { width, height };
  }
  const scale = maxShortEdge / shortEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Resolves whether a session writes to per-source subfolders (`separate`) or root timeline (`stitched`). */
export function getSessionLayoutMode(
  session: SessionSummary,
): MultiMonitorMode {
  if (session.hasSeparateSubfolders === true) {
    return "separate";
  }
  if (session.hasSeparateSubfolders === false) {
    return "stitched";
  }
  return session.multiMonitorMode === "separate" ? "separate" : "stitched";
}

/** Returns the existing reference dimensions for a session (probed frame size or saved crop). */
export function getSessionReferenceDimensions(
  session: SessionSummary | null,
): Dimensions | null {
  if (!session) {
    return null;
  }
  if (
    session.referenceWidth &&
    session.referenceWidth > 0 &&
    session.referenceHeight &&
    session.referenceHeight > 0
  ) {
    return {
      width: session.referenceWidth,
      height: session.referenceHeight,
    };
  }
  if (
    session.captureRegion &&
    session.captureRegion.width > 0 &&
    session.captureRegion.height > 0
  ) {
    return applyResolutionCapDims(
      session.captureRegion.width,
      session.captureRegion.height,
      session.resolutionCap ?? "native",
    );
  }
  return null;
}

/** Estimates the output frame dimensions that the active source configuration will produce. */
export function estimateTargetFrameDimensions(
  params: EstimateTargetFrameParams,
): Dimensions[] {
  const {
    targetMode,
    monitors,
    selectedMonitors,
    windows,
    selectedWindows,
    region,
    resolutionCap,
  } = params;

  if (targetMode === "region") {
    if (!region || region.width <= 0 || region.height <= 0) {
      return [];
    }
    return [applyResolutionCapDims(region.width, region.height, resolutionCap)];
  }

  if (targetMode === "monitors") {
    if (monitors.length === 0) {
      return [];
    }
    const selected = monitors.filter((m) =>
      selectedMonitors.includes(m.deviceName),
    );
    const active =
      selected.length > 0
        ? selected
        : [monitors.find((m) => m.isPrimary) ?? monitors[0]];

    if (active.length === 1) {
      return [
        applyResolutionCapDims(active[0].width, active[0].height, resolutionCap),
      ];
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const mon of active) {
      minX = Math.min(minX, mon.x);
      minY = Math.min(minY, mon.y);
      maxX = Math.max(maxX, mon.x + mon.width);
      maxY = Math.max(maxY, mon.y + mon.height);
    }
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    return [applyResolutionCapDims(width, height, resolutionCap)];
  }

  if (selectedWindows.length === 0 || windows.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const dims: Dimensions[] = [];
  for (const target of selectedWindows) {
    const matched =
      windows.find((w) => w.id === target.windowId) ??
      windows.find(
        (w) =>
          Boolean(target.appName) &&
          w.appName.toLowerCase() === target.appName.toLowerCase() &&
          w.title.toLowerCase() === target.title.toLowerCase(),
      );
    if (!matched || matched.isMinimized || matched.width <= 0 || matched.height <= 0) {
      continue;
    }
    const capped = applyResolutionCapDims(
      matched.width,
      matched.height,
      resolutionCap,
    );
    const key = `${capped.width}x${capped.height}`;
    if (!seen.has(key)) {
      seen.add(key);
      dims.push(capped);
    }
  }
  return dims;
}

function dimensionsMatchWithTolerance(
  a: Dimensions,
  b: Dimensions,
  tolerancePx: number,
): boolean {
  return (
    Math.abs(a.width - b.width) <= tolerancePx &&
    Math.abs(a.height - b.height) <= tolerancePx
  );
}

/**
 * Detects whether resuming `session` with the current target will introduce different frame sizes
 * (causing blank/black padded margins when compiled into a single timelapse video).
 */
export function detectResumeSizeMismatch(
  params: DetectResumeMismatchParams,
): ResumeSizeMismatch | null {
  const { session, effectiveLayoutMode, targetMode, region, resolutionCap } = params;
  if (!session) {
    return null;
  }

  const sessionDimensions = getSessionReferenceDimensions(session);
  if (!sessionDimensions) {
    return null;
  }

  if (effectiveLayoutMode === "separate") {
    if (targetMode === "region" && session.captureRegion && region) {
      const savedRegionDims = applyResolutionCapDims(
        session.captureRegion.width,
        session.captureRegion.height,
        session.resolutionCap ?? "native",
      );
      const targetDims = applyResolutionCapDims(
        region.width,
        region.height,
        resolutionCap,
      );
      if (!dimensionsMatchWithTolerance(savedRegionDims, targetDims, 0)) {
        return {
          sessionDimensions: savedRegionDims,
          targetDimensionsLabel: `${targetDims.width}×${targetDims.height}`,
          mismatchedDimensions: [targetDims],
        };
      }
    }
    return null;
  }

  const targets = estimateTargetFrameDimensions(params);
  if (targets.length === 0) {
    return null;
  }

  const tolerance = targetMode === "windows" ? WINDOW_BORDER_TOLERANCE_PX : 0;
  const mismatchedDimensions = targets.filter(
    (d) => !dimensionsMatchWithTolerance(sessionDimensions, d, tolerance),
  );

  if (mismatchedDimensions.length === 0) {
    return null;
  }

  return {
    sessionDimensions,
    targetDimensionsLabel: targets
      .map((d) => `${d.width}×${d.height}`)
      .join(", "),
    mismatchedDimensions,
  };
}
