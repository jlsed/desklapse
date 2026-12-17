import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";

export interface AppPaths {
  configDir: string;
  dataDir: string;
  sessionsDir: string;
  exportsDir: string;
  settingsFile: string;
}

export type FfmpegSource = "custom" | "bundled" | "unavailable";

export interface FfmpegResolution {
  source: FfmpegSource;
  path: string | null;
  available: boolean;
  detail: string;
}

export interface HealthCheckResponse {
  status: string;
  appVersion: string;
  platform: string;
  arch: string;
  paths: AppPaths;
  ffmpeg: FfmpegResolution;
}

export type ImageFormat = "jpeg" | "png";
export type MultiMonitorMode = "stitched" | "separate";
export type CaptureTargetMode = "monitors" | "region" | "windows";
export type ResolutionCap = "native" | "1440p" | "1080p" | "720p";
export type CaptureState =
  | "idle"
  | "scheduled"
  | "countdown"
  | "capturing"
  | "paused"
  | "waitingForDisplay"
  | "waitingForWindow"
  | "hibernating";

export interface SelectedWindowTarget {
  windowId: number;
  appName: string;
  title: string;
}

export interface PersistentAppSource {
  appName: string;
}

export interface PersistentMonitorSource {
  deviceName: string;
  friendlyName: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PersistentSources {
  monitors: PersistentMonitorSource[];
  apps: PersistentAppSource[];
}

export const EMPTY_PERSISTENT_SOURCES: PersistentSources = {
  monitors: [],
  apps: [],
};

export interface WindowInfo {
  id: number;
  pid: number;
  appName: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isMinimized: boolean;
  isFocused: boolean;
}

export interface WindowListResponse {
  supported: boolean;
  notice: string | null;
  windows: WindowInfo[];
}

export interface CaptureRegion {
  monitorDeviceName: string;
  monitorFriendlyName: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RegionOverlayLaunch {
  mode: "desktopOverlay" | "inAppFallback";
  overlayCount: number;
  message: string | null;
}

export interface HotkeyStatus {
  supported: boolean;
  pauseResumeShortcut: string | null;
  stopShortcut: string | null;
  pauseResumeActive: boolean;
  stopActive: boolean;
  warning: string | null;
}

export interface PreviewFrameRequest {
  targetMode: CaptureTargetMode;
  selectedMonitors: string[];
  multiMonitorMode: MultiMonitorMode;
  region: CaptureRegion | null;
  selectedWindows: SelectedWindowTarget[];
  blockedWindows?: SelectedWindowTarget[];
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
}

export interface PreviewCapabilities {
  realTimeSupported: boolean;
  defaultFps: number;
  notice: string | null;
}

export interface ScheduleConfig {
  enabled: boolean;
  startTime: string;
  endTime: string;
  repeatDaily: boolean;
}

export type ExportTimingMode = "fixedFps" | "targetDuration";
export type ExportCodec = "h264" | "h265" | "vp9" | "av1";
export type ExportContainer = "mp4" | "mov" | "mkv" | "webm";
export type ExportSpeedPreset = "fast" | "medium" | "slow";
export type ExportResolution = "original" | "4k" | "1440p" | "1080p" | "720p";
export type ExportTimestampFormat =
  | "dateTime"
  | "timeOnly"
  | "dateTime12h"
  | "time12h";

export interface ExportSettings {
  timingMode: ExportTimingMode;
  fps: number;
  targetDurationSec: number;
  codec: ExportCodec;
  container: ExportContainer;
  crf: number;
  speedPreset: ExportSpeedPreset;
  resolution: ExportResolution;
  exportDirOverride: string | null;
  timestampOverlayEnabled: boolean;
  timestampFormat: ExportTimestampFormat;
}

export interface CaptureSettings {
  intervalMs: number;
  intervalPresetsMs: number[];
  selectedMonitors: string[];
  multiMonitorMode: MultiMonitorMode;
  imageFormat: ImageFormat;
  jpegQuality: number;
  outputDirOverride: string | null;
  customFfmpegPath: string | null;
  startDelaySec: number;
  autoStopDurationMin: number | null;
  autoStopMaxFrames: number | null;
  schedule: ScheduleConfig;
  skipUnchangedFrames: boolean;
  idleHibernateEnabled: boolean;
  idleHibernateTimeoutSec: number;
  autoPauseOnLock: boolean;
  resolutionCap: ResolutionCap;
  targetMode: CaptureTargetMode;
  region: CaptureRegion | null;
  selectedWindows: SelectedWindowTarget[];
  blockedWindows: SelectedWindowTarget[];
  minimizeToTray: boolean;
  hotkeyTogglePause: string | null;
  hotkeyStop: string | null;
  export: ExportSettings;
}

export interface MonitorInfo {
  id: number;
  deviceName: string;
  friendlyName: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  isPrimary: boolean;
  thumbnailDataUrl: string | null;
}

export interface SessionSummary {
  sessionDir: string;
  sessionId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  frameCount: number;
  nextFrameIndex: number;
  totalBytes: number;
  multiMonitorMode: MultiMonitorMode;
  imageFormat: ImageFormat;
  jpegQuality: number;
  intervalMs: number;
  targetMode: CaptureTargetMode;
  captureRegion: CaptureRegion | null;
  monitorNames: string[];
  monitorDeviceNames: string[];
  windowNames?: string[];
  resolutionCap?: ResolutionCap;
  referenceWidth?: number | null;
  referenceHeight?: number | null;
  hasSeparateSubfolders?: boolean;
  persistentSources?: PersistentSources;
}

export interface CaptureStats {
  state: CaptureState;
  sessionId: string | null;
  sessionDir: string | null;
  sessionName: string | null;
  framesCaptured: number;
  totalSessionFrames: number;
  framesDropped: number;
  framesSkippedUnchanged: number;
  bytesWritten: number;
  elapsedMs: number;
  lastCaptureDurationMs: number | null;
  lastFrameAt: string | null;
  intervalMs: number;
  multiMonitorMode: MultiMonitorMode;
  imageFormat: ImageFormat;
  resolutionCap: ResolutionCap;
  targetMode: CaptureTargetMode;
  captureRegion: CaptureRegion | null;
  activeMonitorNames: string[];
  resumed: boolean;
  countdownRemainingSec: number | null;
  nextScheduledStartAt: string | null;
  scheduledEndAt: string | null;
  statusDetail: string | null;
}

export interface CaptureLogEntry {
  timestamp: string;
  level: "info" | "warn" | "error" | string;
  message: string;
}

export interface StartCaptureRequest {
  selectedMonitors: string[];
  multiMonitorMode: MultiMonitorMode;
  intervalMs: number;
  imageFormat: ImageFormat;
  jpegQuality: number;
  sessionName: string | null;
  outputDirOverride: string | null;
  resumeSessionDir: string | null;
  startDelaySec: number;
  autoStopDurationMin: number | null;
  autoStopMaxFrames: number | null;
  schedule: ScheduleConfig;
  skipUnchangedFrames: boolean;
  idleHibernateEnabled: boolean;
  idleHibernateTimeoutSec: number;
  autoPauseOnLock: boolean;
  resolutionCap: ResolutionCap;
  targetMode: CaptureTargetMode;
  region: CaptureRegion | null;
  selectedWindows: SelectedWindowTarget[];
  blockedWindows?: SelectedWindowTarget[];
  persistentSources?: PersistentSources | null;
}

export interface ExportTrackInfo {
  id: string;
  label: string;
  sourceDir: string;
  frameCount: number;
  totalBytes: number;
  width: number;
  height: number;
  hasVariableDimensions: boolean;
  firstFrameNumber: number | null;
  lastFrameNumber: number | null;
}

export interface ExportSourceInfo {
  sourceDir: string;
  name: string;
  isDesklapseSession: boolean;
  isSeparateMode: boolean;
  intervalMs: number | null;
  imageFormat: string | null;
  tracks: ExportTrackInfo[];
  isActiveCapture: boolean;
}

export interface ReadExportFrameRequest {
  sourceDir: string;
  trackId?: string | null;
  frameIndex: number;
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
}

export interface ReadExportFrameTimestampRequest {
  sourceDir: string;
  trackId?: string | null;
  frameIndex: number;
  format: ExportTimestampFormat;
}

export interface StartExportRequest {
  sourceDir: string;
  trackIds: string[];
  referenceTrackId?: string | null;
  trimStart?: number | null;
  trimEnd?: number | null;
  outputName?: string | null;
  outputDirOverride?: string | null;
  customFfmpegPath?: string | null;
  settings: ExportSettings;
}

export type ExportJobState =
  | "idle"
  | "preparing"
  | "encoding"
  | "completed"
  | "cancelled"
  | "failed";

export interface ExportOutputFile {
  trackId: string;
  trackLabel: string;
  outputPath: string;
  fileBytes: number;
  frameCount: number;
  durationSec: number;
  width: number;
  height: number;
}

export interface ExportStatus {
  state: ExportJobState;
  jobId: string | null;
  sourceDir: string | null;
  currentTrackLabel: string | null;
  trackIndex: number;
  trackCount: number;
  encodedFrames: number;
  totalFrames: number;
  percent: number;
  encodingFps: number | null;
  speed: string | null;
  etaSec: number | null;
  elapsedMs: number;
  outputs: ExportOutputFile[];
  error: string | null;
}

export interface ExportLogEntry {
  timestamp: string;
  level: "info" | "warn" | "error" | string;
  message: string;
}

export const EXPORT_CODEC_CONTAINERS: Record<ExportCodec, ExportContainer[]> = {
  h264: ["mp4", "mov", "mkv"],
  h265: ["mp4", "mov", "mkv"],
  vp9: ["webm", "mkv"],
  av1: ["mp4", "mkv", "webm"],
};

export const EXPORT_CODEC_CRF_META: Record<
  ExportCodec,
  {
    min: number;
    max: number;
    high: number;
    balanced: number;
    compact: number;
    label: string;
  }
> = {
  h264: {
    min: 0,
    max: 51,
    high: 16,
    balanced: 20,
    compact: 26,
    label: "H.264 (libx264)",
  },
  h265: {
    min: 0,
    max: 51,
    high: 20,
    balanced: 24,
    compact: 29,
    label: "H.265 / HEVC (libx265)",
  },
  vp9: {
    min: 0,
    max: 63,
    high: 22,
    balanced: 30,
    compact: 36,
    label: "VP9 (libvpx-vp9)",
  },
  av1: {
    min: 0,
    max: 63,
    high: 24,
    balanced: 32,
    compact: 40,
    label: "AV1 (SVT-AV1)",
  },
};

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  timingMode: "fixedFps",
  fps: 30,
  targetDurationSec: 30,
  codec: "h264",
  container: "mp4",
  crf: 20,
  speedPreset: "medium",
  resolution: "original",
  exportDirOverride: null,
  timestampOverlayEnabled: false,
  timestampFormat: "dateTime",
};

export const INITIAL_EXPORT_STATUS: ExportStatus = {
  state: "idle",
  jobId: null,
  sourceDir: null,
  currentTrackLabel: null,
  trackIndex: 0,
  trackCount: 0,
  encodedFrames: 0,
  totalFrames: 0,
  percent: 0,
  encodingFps: null,
  speed: null,
  etaSec: null,
  elapsedMs: 0,
  outputs: [],
  error: null,
};

export const DEFAULT_HOTKEY_TOGGLE_PAUSE = "CmdOrControl+Alt+P";
export const DEFAULT_HOTKEY_STOP = "CmdOrControl+Alt+S";

export const DEFAULT_PREVIEW_CAPABILITIES: PreviewCapabilities = {
  realTimeSupported: true,
  defaultFps: 10,
  notice: null,
};

export const DEFAULT_SCHEDULE_CONFIG: ScheduleConfig = {
  enabled: false,
  startTime: "09:00",
  endTime: "17:00",
  repeatDaily: false,
};

export const DEFAULT_CAPTURE_SETTINGS: CaptureSettings = {
  intervalMs: 2000,
  intervalPresetsMs: [1000, 2000, 5000, 10000, 30000, 60000],
  selectedMonitors: [],
  multiMonitorMode: "stitched",
  imageFormat: "jpeg",
  jpegQuality: 85,
  outputDirOverride: null,
  customFfmpegPath: null,
  startDelaySec: 0,
  autoStopDurationMin: null,
  autoStopMaxFrames: null,
  schedule: { ...DEFAULT_SCHEDULE_CONFIG },
  skipUnchangedFrames: false,
  idleHibernateEnabled: false,
  idleHibernateTimeoutSec: 120,
  autoPauseOnLock: true,
  resolutionCap: "native",
  targetMode: "monitors",
  region: null,
  selectedWindows: [],
  blockedWindows: [],
  minimizeToTray: true,
  hotkeyTogglePause: DEFAULT_HOTKEY_TOGGLE_PAUSE,
  hotkeyStop: DEFAULT_HOTKEY_STOP,
  export: { ...DEFAULT_EXPORT_SETTINGS },
};

export const INITIAL_CAPTURE_STATS: CaptureStats = {
  state: "idle",
  sessionId: null,
  sessionDir: null,
  sessionName: null,
  framesCaptured: 0,
  totalSessionFrames: 0,
  framesDropped: 0,
  framesSkippedUnchanged: 0,
  bytesWritten: 0,
  elapsedMs: 0,
  lastCaptureDurationMs: null,
  lastFrameAt: null,
  intervalMs: 2000,
  multiMonitorMode: "stitched",
  imageFormat: "jpeg",
  resolutionCap: "native",
  targetMode: "monitors",
  captureRegion: null,
  activeMonitorNames: [],
  resumed: false,
  countdownRemainingSec: null,
  nextScheduledStartAt: null,
  scheduledEndAt: null,
  statusDetail: null,
};

/**
 * Invokes the Rust backend `health_check` command to verify IPC connectivity,
 * OS-standard directory resolution, and FFmpeg sidecar availability.
 */
export async function runHealthCheck(
  customFfmpegPath?: string,
): Promise<HealthCheckResponse> {
  return invoke<HealthCheckResponse>("health_check", {
    customFfmpegPath: customFfmpegPath?.trim() ? customFfmpegPath.trim() : null,
  });
}

export async function getSettings(): Promise<CaptureSettings> {
  return invoke<CaptureSettings>("get_settings");
}

export async function saveSettings(
  settings: CaptureSettings,
): Promise<CaptureSettings> {
  return invoke<CaptureSettings>("save_settings", { settings });
}

export async function listMonitors(
  includeThumbnails = true,
): Promise<MonitorInfo[]> {
  return invoke<MonitorInfo[]>("list_monitors", { includeThumbnails });
}

export async function listWindows(): Promise<WindowListResponse> {
  const result = await invoke<WindowListResponse | null | undefined>(
    "list_windows",
  );
  return result ?? { supported: true, notice: null, windows: [] };
}

export async function listSessions(
  outputDirOverride?: string | null,
): Promise<SessionSummary[]> {
  return invoke<SessionSummary[]>("list_sessions", {
    outputDirOverride: outputDirOverride?.trim() ? outputDirOverride.trim() : null,
  });
}

export async function startCapture(
  request: StartCaptureRequest,
): Promise<CaptureStats> {
  return invoke<CaptureStats>("start_capture", { request });
}

export async function pauseCapture(): Promise<CaptureStats> {
  return invoke<CaptureStats>("pause_capture");
}

export async function resumeCapture(): Promise<CaptureStats> {
  return invoke<CaptureStats>("resume_capture");
}

export async function stopCapture(): Promise<CaptureStats> {
  return invoke<CaptureStats>("stop_capture");
}

export async function getCaptureStatus(): Promise<CaptureStats> {
  return invoke<CaptureStats>("get_capture_status");
}

export async function openFolderInExplorer(path: string): Promise<void> {
  return invoke<void>("open_folder_in_explorer", { path });
}

export async function pickOutputDirectory(
  defaultPath?: string | null,
): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Select Capture Output Directory",
    defaultPath: defaultPath ?? undefined,
  });
  return typeof selected === "string" && selected.trim() ? selected : null;
}

export async function onCaptureStatus(
  callback: (stats: CaptureStats) => void,
): Promise<UnlistenFn> {
  return listen<CaptureStats>("capture:status", (event) => {
    callback(event.payload);
  });
}

export async function onCaptureLog(
  callback: (entry: CaptureLogEntry) => void,
): Promise<UnlistenFn> {
  return listen<CaptureLogEntry>("capture:log", (event) => {
    callback(event.payload);
  });
}

export async function openRegionOverlay(): Promise<RegionOverlayLaunch> {
  return invoke<RegionOverlayLaunch>("open_region_overlay");
}

export async function getOverlayMonitor(index: number): Promise<MonitorInfo> {
  return invoke<MonitorInfo>("get_overlay_monitor", { index });
}

export async function confirmRegionSelection(
  region: CaptureRegion,
): Promise<CaptureRegion> {
  return invoke<CaptureRegion>("confirm_region_selection", { region });
}

export async function cancelRegionSelection(): Promise<void> {
  return invoke<void>("cancel_region_selection");
}

export async function getHotkeyStatus(): Promise<HotkeyStatus> {
  return invoke<HotkeyStatus>("get_hotkey_status");
}

export async function getPreviewCapabilities(): Promise<PreviewCapabilities> {
  const result = await invoke<PreviewCapabilities | null | undefined>(
    "get_preview_capabilities",
  );
  return result ?? { ...DEFAULT_PREVIEW_CAPABILITIES };
}

function toArrayBufferOrNull(result: unknown): ArrayBuffer | null {
  if (result instanceof ArrayBuffer) {
    return result.byteLength > 0 ? result : null;
  }
  if (ArrayBuffer.isView(result) && result.byteLength > 0) {
    const view = new Uint8Array(
      result.buffer,
      result.byteOffset,
      result.byteLength,
    );
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    return copy.buffer;
  }
  return null;
}

export async function capturePreviewFrame(
  request: PreviewFrameRequest,
): Promise<ArrayBuffer | null> {
  const result = await invoke<unknown>("capture_preview_frame", { request });
  return toArrayBufferOrNull(result);
}

export async function inspectExportSource(
  sourceDir: string,
): Promise<ExportSourceInfo> {
  return invoke<ExportSourceInfo>("inspect_export_source", { sourceDir });
}

export async function readExportFrame(
  request: ReadExportFrameRequest,
): Promise<ArrayBuffer | null> {
  const result = await invoke<unknown>("read_export_frame", { request });
  return toArrayBufferOrNull(result);
}

export async function getExportFrameTimestamp(
  request: ReadExportFrameTimestampRequest,
): Promise<string | null> {
  const result = await invoke<string | null | undefined>(
    "get_export_frame_timestamp",
    { request },
  );
  return typeof result === "string" && result.trim() ? result : null;
}

export async function startExport(
  request: StartExportRequest,
): Promise<ExportStatus> {
  return invoke<ExportStatus>("start_export", { request });
}

export async function cancelExport(): Promise<ExportStatus> {
  return invoke<ExportStatus>("cancel_export");
}

export async function getExportStatus(): Promise<ExportStatus> {
  const result = await invoke<ExportStatus | null | undefined>(
    "get_export_status",
  );
  return result ?? { ...INITIAL_EXPORT_STATUS };
}

export async function revealFileInFolder(path: string): Promise<void> {
  return invoke<void>("reveal_file_in_folder", { path });
}

export async function openFileDefault(path: string): Promise<void> {
  return invoke<void>("open_file_default", { path });
}

export async function pickExportSourceDirectory(
  defaultPath?: string | null,
): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Select Frames or Session Folder",
    defaultPath: defaultPath ?? undefined,
  });
  return typeof selected === "string" && selected.trim() ? selected : null;
}

export async function pickExportOutputDirectory(
  defaultPath?: string | null,
): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Select Export Output Directory",
    defaultPath: defaultPath ?? undefined,
  });
  return typeof selected === "string" && selected.trim() ? selected : null;
}

export async function onExportProgress(
  callback: (status: ExportStatus) => void,
): Promise<UnlistenFn> {
  return listen<ExportStatus>("export:progress", (event) => {
    callback(event.payload);
  });
}

export async function onExportLog(
  callback: (entry: ExportLogEntry) => void,
): Promise<UnlistenFn> {
  return listen<ExportLogEntry>("export:log", (event) => {
    callback(event.payload);
  });
}

export async function quitApp(): Promise<void> {
  return invoke<void>("quit_app");
}

export async function onRegionSelected(
  callback: (region: CaptureRegion) => void,
): Promise<UnlistenFn> {
  return listen<CaptureRegion>("region:selected", (event) => {
    callback(event.payload);
  });
}

export async function onRegionCancelled(
  callback: () => void,
): Promise<UnlistenFn> {
  return listen<void>("region:cancelled", () => {
    callback();
  });
}
