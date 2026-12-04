/**
 * Formats an elapsed millisecond value as `MM:SS` or `HH:MM:SS`.
 */
export function formatDuration(ms: number): string {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Formats byte counts cleanly (`0 B`, `420 KB`, `12.4 MB`, `1.20 GB`).
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) {
    return `${Math.round(value)} B`;
  }
  const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

/**
 * Formats an interval in milliseconds as compact human label (`0.5s`, `2s`, `1m`, `1m 30s`).
 */
export function formatInterval(ms: number): string {
  const safeMs = Math.max(500, Math.round(ms));
  if (safeMs < 60_000) {
    const seconds = safeMs / 1000;
    return Number.isInteger(seconds) ? `${seconds}s` : `${seconds.toFixed(1)}s`;
  }
  const totalSeconds = Math.round(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const remSeconds = totalSeconds % 60;
  if (remSeconds === 0) {
    return `${minutes}m`;
  }
  return `${minutes}m ${remSeconds}s`;
}

/**
 * Formats an ISO-8601 timestamp into a concise local date/time string.
 */
export function formatTimestampShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Formats seconds with sub-minute decimal precision (`12.5s`) or `MM:SS` / `HH:MM:SS`.
 */
export function formatDurationPrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "0.0s";
  }
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  const rounded = Math.round(seconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(secs)}`;
  }
  return `${pad(minutes)}:${pad(secs)}`;
}

/**
 * Formats timelapse speedup factor relative to real time (`60×`, `1.5×`).
 */
export function formatSpeedup(intervalMs: number, effectiveFps: number): string {
  if (
    !Number.isFinite(intervalMs) ||
    intervalMs <= 0 ||
    !Number.isFinite(effectiveFps) ||
    effectiveFps <= 0
  ) {
    return "—";
  }
  const factor = (intervalMs / 1000) * effectiveFps;
  if (factor >= 10) {
    return `${Math.round(factor)}×`;
  }
  if (factor >= 1) {
    return `${factor.toFixed(1).replace(/\.0$/, "")}×`;
  }
  return `${factor.toFixed(2)}×`;
}
