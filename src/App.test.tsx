import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import App from "./App";
import {
  DEFAULT_CAPTURE_SETTINGS,
  INITIAL_CAPTURE_STATS,
  INITIAL_EXPORT_STATUS,
  type CaptureRegion,
  type CaptureStats,
  type ExportSourceInfo,
  type ExportStatus,
  type HealthCheckResponse,
  type HotkeyStatus,
  type MonitorInfo,
  type PreviewCapabilities,
  type SessionSummary,
  type WindowInfo,
  type WindowListResponse,
} from "./lib/tauri";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

const MOCK_MONITORS: MonitorInfo[] = [
  {
    id: 1,
    deviceName: "\\\\.\\DISPLAY1",
    friendlyName: "Primary Studio Display",
    x: 0,
    y: 0,
    width: 2560,
    height: 1440,
    scaleFactor: 1.0,
    isPrimary: true,
    thumbnailDataUrl: "data:image/jpeg;base64,ZmFrZQ==",
  },
  {
    id: 2,
    deviceName: "\\\\.\\DISPLAY2",
    friendlyName: "Side Monitor",
    x: 2560,
    y: 0,
    width: 1920,
    height: 1080,
    scaleFactor: 1.0,
    isPrimary: false,
    thumbnailDataUrl: null,
  },
];

const MOCK_WINDOWS: WindowInfo[] = [
  {
    id: 1001,
    pid: 4100,
    appName: "VS Code",
    title: "App.tsx — DeskLapse",
    x: 100,
    y: 80,
    width: 1400,
    height: 900,
    isMinimized: false,
    isFocused: true,
  },
  {
    id: 1002,
    pid: 5200,
    appName: "Google Chrome",
    title: "Work Chrome — Docs",
    x: 300,
    y: 120,
    width: 1280,
    height: 840,
    isMinimized: false,
    isFocused: false,
  },
  {
    id: 1003,
    pid: 5200,
    appName: "Google Chrome",
    title: "Personal Chrome",
    x: 500,
    y: 140,
    width: 1200,
    height: 800,
    isMinimized: false,
    isFocused: false,
  },
  {
    id: 1004,
    pid: 6300,
    appName: "Blender",
    title: "scene.blend",
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    isMinimized: true,
    isFocused: false,
  },
];

const MOCK_SESSIONS: SessionSummary[] = [
  {
    sessionDir: "C:\\Users\\test\\AppData\\Local\\com.desklapse.app\\sessions\\session_prev",
    sessionId: "session_prev",
    name: "Coding Session",
    createdAt: "2026-11-20T09:00:00+08:00",
    updatedAt: "2026-11-20T11:30:00+08:00",
    frameCount: 42,
    nextFrameIndex: 43,
    totalBytes: 2_097_152,
    multiMonitorMode: "stitched",
    imageFormat: "jpeg",
    jpegQuality: 85,
    intervalMs: 2000,
    targetMode: "monitors",
    captureRegion: null,
    monitorNames: ["Primary Studio Display"],
    monitorDeviceNames: ["\\\\.\\DISPLAY1"],
    resolutionCap: "native",
    referenceWidth: 2560,
    referenceHeight: 1440,
    hasSeparateSubfolders: false,
  },
];

const MOCK_HEALTH: HealthCheckResponse = {
  status: "ok",
  appVersion: "0.8.0",
  platform: "windows",
  arch: "x86_64",
  paths: {
    configDir: "C:\\Users\\test\\AppData\\Roaming\\com.desklapse.app",
    dataDir: "C:\\Users\\test\\AppData\\Local\\com.desklapse.app",
    sessionsDir: "C:\\Users\\test\\AppData\\Local\\com.desklapse.app\\sessions",
    exportsDir: "C:\\Users\\test\\AppData\\Local\\com.desklapse.app\\exports",
    settingsFile: "C:\\Users\\test\\AppData\\Roaming\\com.desklapse.app\\settings.json",
  },
  ffmpeg: {
    source: "bundled",
    path: "C:\\app\\ffmpeg.exe",
    available: true,
    detail: "Using bundled FFmpeg sidecar.",
  },
};

const MOCK_EXPORT_SOURCE_SINGLE: ExportSourceInfo = {
  sourceDir: MOCK_SESSIONS[0].sessionDir,
  name: "Coding Session",
  isDesklapseSession: true,
  isSeparateMode: false,
  intervalMs: 2000,
  imageFormat: "JPG",
  isActiveCapture: false,
  tracks: [
    {
      id: "root",
      label: "Coding Session",
      sourceDir: MOCK_SESSIONS[0].sessionDir,
      frameCount: 42,
      totalBytes: 2_097_152,
      width: 2560,
      height: 1440,
      hasVariableDimensions: false,
      firstFrameNumber: 1,
      lastFrameNumber: 42,
    },
  ],
};

const MOCK_EXPORT_SOURCE_SEPARATE: ExportSourceInfo = {
  sourceDir: "C:\\Users\\test\\AppData\\Local\\com.desklapse.app\\sessions\\session_dual",
  name: "Dual Display Session",
  isDesklapseSession: true,
  isSeparateMode: true,
  intervalMs: 2000,
  imageFormat: "PNG",
  isActiveCapture: false,
  tracks: [
    {
      id: "monitor_1_DISPLAY1",
      label: "Primary Studio Display",
      sourceDir:
        "C:\\Users\\test\\AppData\\Local\\com.desklapse.app\\sessions\\session_dual\\monitor_1_DISPLAY1",
      frameCount: 60,
      totalBytes: 4_194_304,
      width: 2560,
      height: 1440,
      hasVariableDimensions: false,
      firstFrameNumber: 1,
      lastFrameNumber: 60,
    },
    {
      id: "monitor_2_DISPLAY2",
      label: "Side Monitor",
      sourceDir:
        "C:\\Users\\test\\AppData\\Local\\com.desklapse.app\\sessions\\session_dual\\monitor_2_DISPLAY2",
      frameCount: 58,
      totalBytes: 2_097_152,
      width: 1920,
      height: 1080,
      hasVariableDimensions: true,
      firstFrameNumber: 1,
      lastFrameNumber: 60,
    },
  ],
};

type EventCallback<T> = (event: { payload: T }) => void;

describe("DeskLapse M1.1 Dark Studio Capture UI", () => {
  let eventHandlers: Record<string, EventCallback<unknown>>;

  beforeEach(() => {
    eventHandlers = {};
    vi.mocked(listen).mockImplementation(async (eventName, cb) => {
      eventHandlers[eventName] = cb as EventCallback<unknown>;
      return () => {
        delete eventHandlers[eventName];
      };
    });

    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      switch (cmd) {
        case "get_settings":
          return {
            ...DEFAULT_CAPTURE_SETTINGS,
            intervalPresetsMs: [...DEFAULT_CAPTURE_SETTINGS.intervalPresetsMs],
            selectedMonitors: [...DEFAULT_CAPTURE_SETTINGS.selectedMonitors],
            selectedWindows: [...DEFAULT_CAPTURE_SETTINGS.selectedWindows],
            schedule: { ...DEFAULT_CAPTURE_SETTINGS.schedule },
            export: { ...DEFAULT_CAPTURE_SETTINGS.export },
          };
        case "save_settings":
          return (args as { settings: unknown }).settings;
        case "get_capture_status":
          return { ...INITIAL_CAPTURE_STATS };
        case "get_export_status":
          return { ...INITIAL_EXPORT_STATUS };
        case "inspect_export_source": {
          const dir = (args as { sourceDir: string }).sourceDir;
          if (dir === MOCK_EXPORT_SOURCE_SEPARATE.sourceDir) {
            return MOCK_EXPORT_SOURCE_SEPARATE;
          }
          return {
            ...MOCK_EXPORT_SOURCE_SINGLE,
            sourceDir: dir,
          } satisfies ExportSourceInfo;
        }
        case "read_export_frame":
          return new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
        case "get_export_frame_timestamp": {
          const req = (
            args as {
              request: {
                format: "dateTime" | "timeOnly" | "dateTime12h" | "time12h";
              };
            }
          ).request;
          switch (req.format) {
            case "timeOnly":
              return "09:00:00";
            case "dateTime12h":
              return "Nov 20, 2026 09:00:00 AM";
            case "time12h":
              return "09:00:00 AM";
            default:
              return "2026-11-20 09:00:00";
          }
        }
        case "start_export": {
          const req = (args as { request: { sourceDir: string; trackIds: string[] } })
            .request;
          return {
            ...INITIAL_EXPORT_STATUS,
            state: "encoding",
            jobId: "export_job_1",
            sourceDir: req.sourceDir,
            currentTrackLabel: "Coding Session",
            trackIndex: 0,
            trackCount: Math.max(1, req.trackIds.length),
            encodedFrames: 0,
            totalFrames: 42,
            percent: 0,
          } satisfies ExportStatus;
        }
        case "cancel_export":
          return {
            ...INITIAL_EXPORT_STATUS,
            state: "cancelled",
          } satisfies ExportStatus;
        case "open_file_default":
        case "reveal_file_in_folder":
          return null;
        case "list_monitors":
          return MOCK_MONITORS;
        case "list_windows":
          return {
            supported: true,
            notice: null,
            windows: MOCK_WINDOWS,
          } satisfies WindowListResponse;
        case "list_sessions":
          return MOCK_SESSIONS;
        case "health_check":
          return MOCK_HEALTH;
        case "get_hotkey_status":
          return {
            supported: true,
            pauseResumeShortcut: "CmdOrControl+Alt+P",
            stopShortcut: "CmdOrControl+Alt+S",
            pauseResumeActive: true,
            stopActive: true,
            warning: null,
          } satisfies HotkeyStatus;
        case "get_preview_capabilities":
          return {
            realTimeSupported: true,
            defaultFps: 10,
            notice: null,
          } satisfies PreviewCapabilities;
        case "capture_preview_frame":
          return new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
        case "open_region_overlay":
          return {
            mode: "desktopOverlay",
            overlayCount: 2,
            message: null,
          };
        case "start_capture": {
          const req = (args as { request: { sessionName: string | null } }).request;
          return {
            ...INITIAL_CAPTURE_STATS,
            state: "capturing",
            sessionId: "session_live",
            sessionDir: "C:\\sessions\\session_live",
            sessionName: req.sessionName ?? "session_live",
            activeMonitorNames: ["Primary Studio Display"],
          } satisfies CaptureStats;
        }
        default:
          return null;
      }
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders Capture view, reveals multi-monitor mode when 2 displays are selected, and sends start_capture", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });
    const logo = screen.getByRole("img", { name: "DeskLapse logo" });
    expect(logo).toBeInTheDocument();
    expect(logo.getAttribute("src")).toMatch(/desklapse_logo\.png|data:image\/png/);
    expect(screen.getByText("Side Monitor")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 displays selected")).toBeInTheDocument();

    // Multi-monitor toggle appears only when 2+ monitors are selected.
    expect(screen.queryByText("Multi-Monitor Output")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Side Monitor/i }));
    expect(screen.getByText("2 of 2 displays selected")).toBeInTheDocument();
    expect(screen.getByText("Multi-Monitor Output")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Separate Subfolders" }));
    fireEvent.click(screen.getByRole("button", { name: "Start Capture" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          selectedMonitors: ["\\\\.\\DISPLAY1", "\\\\.\\DISPLAY2"],
          multiMonitorMode: "separate",
          intervalMs: 2000,
          imageFormat: "jpeg",
          jpegQuality: 85,
          resumeSessionDir: null,
        }),
      });
    });
  });

  it("switches to Resume Existing session and passes resumeSessionDir on Start Capture", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Resume Existing" }));

    await waitFor(() => {
      expect(screen.getByText("Coding Session")).toBeInTheDocument();
    });
    expect(screen.getByText(/next #000043/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resume Session" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          resumeSessionDir: MOCK_SESSIONS[0].sessionDir,
          sessionName: null,
        }),
      });
    });
  });

  it("navigates to Settings & Diagnostics and displays M0 IPC health check info", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Settings & Diagnostics/i }),
    );

    await waitFor(() => {
      expect(screen.getByText("IPC OK")).toBeInTheDocument();
    });
    expect(screen.getByText("0.8.0")).toBeInTheDocument();
    expect(screen.getByText("windows (x86_64)")).toBeInTheDocument();
    expect(screen.getByText("bundled (ready)")).toBeInTheDocument();
    expect(
      screen.getByText("C:\\Users\\test\\AppData\\Roaming\\com.desklapse.app"),
    ).toBeInTheDocument();
  });

  it("updates transport controls and live stats on capture:status events", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    expect(eventHandlers["capture:status"]).toBeTypeOf("function");

    act(() => {
      eventHandlers["capture:status"]({
        payload: {
          ...INITIAL_CAPTURE_STATS,
          state: "capturing",
          sessionId: "session_abc",
          sessionDir: "C:\\sessions\\session_abc",
          sessionName: "Live Demo",
          framesCaptured: 7,
          totalSessionFrames: 7,
          bytesWritten: 1_572_864,
          elapsedMs: 14_000,
          lastCaptureDurationMs: 38,
          intervalMs: 2000,
          multiMonitorMode: "stitched",
          imageFormat: "jpeg",
          activeMonitorNames: ["Primary Studio Display"],
          resumed: false,
        } satisfies CaptureStats,
      });
    });

    expect(screen.getByText("· Live Demo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.getAllByText("00:14").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("1.50 MB")).toBeInTheDocument();
    expect(screen.getByText("38 ms")).toBeInTheDocument();
    expect(screen.getByText("Live Telemetry")).toBeInTheDocument();
    expect(screen.getByText("Active Profile")).toBeInTheDocument();
  });

  it("supports editing interval presets including 0.5s and custom min/sec units", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("tab", { name: "Timing" }));
    fireEvent.click(screen.getByRole("button", { name: /Edit Presets/i }));

    // Default New preset value is "0.5" sec
    fireEvent.click(screen.getByRole("button", { name: /Add Preset/i }));
    const halfSecBtn = screen.getByRole("button", { name: "0.5s" });
    expect(halfSecBtn).toBeInTheDocument();

    fireEvent.click(halfSecBtn);
    expect(halfSecBtn).toHaveAttribute("aria-pressed", "true");

    // Add a 2m preset using min unit
    fireEvent.change(screen.getByLabelText("New preset value"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("New preset unit"), {
      target: { value: "min" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add Preset/i }));
    expect(screen.getByRole("button", { name: "2m" })).toBeInTheDocument();

    // Remove the 0.5s preset
    fireEvent.click(screen.getByRole("button", { name: "Remove 0.5s preset" }));
    const timingPanel = screen.getByRole("tabpanel", { name: "Timing" });
    expect(
      within(timingPanel).queryByRole("button", { name: "0.5s" }),
    ).not.toBeInTheDocument();
  });

  it("sends M1.2 timing suite and smart optimization fields in start_capture", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    // Configure start delay, auto-stop limits, and schedule in Timing tab
    fireEvent.click(screen.getByRole("tab", { name: "Timing" }));
    fireEvent.change(screen.getByLabelText("Custom start delay seconds"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText(/Auto-Stop Duration/i), {
      target: { value: "30" },
    });
    fireEvent.change(screen.getByLabelText(/Auto-Stop Max Frames/i), {
      target: { value: "500" },
    });

    // Enable schedule and repeat daily
    fireEvent.click(screen.getByLabelText(/Scheduled Time Window/i));
    fireEvent.change(screen.getByLabelText("Start Time"), {
      target: { value: "09:00" },
    });
    fireEvent.change(screen.getByLabelText("End Time"), {
      target: { value: "17:00" },
    });
    fireEvent.click(screen.getByLabelText(/Repeat daily while running/i));

    // Configure resolution cap and skip unchanged frames in Output & Guards tab
    fireEvent.click(screen.getByRole("tab", { name: "Output & Guards" }));
    fireEvent.click(screen.getByRole("button", { name: "1080p" }));
    fireEvent.click(screen.getByLabelText(/Skip unchanged frames/i));

    const armButton = screen.getByRole("button", { name: "Arm Schedule" });
    fireEvent.click(armButton);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          startDelaySec: 5,
          autoStopDurationMin: 30,
          autoStopMaxFrames: 500,
          resolutionCap: "1080p",
          skipUnchangedFrames: true,
          autoPauseOnLock: true,
          schedule: {
            enabled: true,
            startTime: "09:00",
            endTime: "17:00",
            repeatDaily: true,
          },
        }),
      });
    });
  });

  it("renders scheduled, countdown, and waitingForDisplay live states", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    act(() => {
      eventHandlers["capture:status"]({
        payload: {
          ...INITIAL_CAPTURE_STATS,
          state: "scheduled",
          sessionName: "Workday",
          nextScheduledStartAt: "09:00",
          scheduledEndAt: "17:00",
          statusDetail: "Armed for 09:00–17:00",
        } satisfies CaptureStats,
      });
    });

    expect(screen.getByRole("button", { name: "Disarm" })).toBeInTheDocument();
    expect(screen.getByText("Armed for 09:00–17:00")).toBeInTheDocument();

    act(() => {
      eventHandlers["capture:status"]({
        payload: {
          ...INITIAL_CAPTURE_STATS,
          state: "countdown",
          sessionName: "Workday",
          countdownRemainingSec: 3,
          statusDetail: "Starting in 3s...",
        } satisfies CaptureStats,
      });
    });

    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getAllByText("Starting in 3s").length).toBeGreaterThan(0);

    act(() => {
      eventHandlers["capture:status"]({
        payload: {
          ...INITIAL_CAPTURE_STATS,
          state: "waitingForDisplay",
          sessionName: "Workday",
          framesCaptured: 10,
          framesSkippedUnchanged: 3,
          statusDetail: "Screen locked — waiting to resume",
        } satisfies CaptureStats,
      });
    });

    expect(screen.getAllByText("Waiting for display").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Screen locked — waiting to resume")).toBeInTheDocument();
    expect(screen.getByText("(3 skipped)")).toBeInTheDocument();
  });

  it("supports Specific Area with Wayland fallback preview crop modal", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "open_region_overlay") {
        return {
          mode: "inAppFallback",
          overlayCount: 0,
          message:
            "Linux Wayland restricts fullscreen desktop overlays — using in-app preview crop.",
        };
      }
      if (cmd === "get_settings") {
        return {
          ...DEFAULT_CAPTURE_SETTINGS,
          intervalPresetsMs: [...DEFAULT_CAPTURE_SETTINGS.intervalPresetsMs],
          selectedMonitors: [...DEFAULT_CAPTURE_SETTINGS.selectedMonitors],
          schedule: { ...DEFAULT_CAPTURE_SETTINGS.schedule },
          export: { ...DEFAULT_CAPTURE_SETTINGS.export },
        };
      }
      if (cmd === "save_settings") {
        return (args as { settings: unknown }).settings;
      }
      if (cmd === "get_capture_status") return { ...INITIAL_CAPTURE_STATS };
      if (cmd === "list_monitors") return MOCK_MONITORS;
      if (cmd === "list_sessions") return MOCK_SESSIONS;
      if (cmd === "health_check") return MOCK_HEALTH;
      if (cmd === "get_hotkey_status") {
        return {
          supported: true,
          pauseResumeShortcut: "CmdOrControl+Alt+P",
          stopShortcut: "CmdOrControl+Alt+S",
          pauseResumeActive: true,
          stopActive: true,
          warning: null,
        } satisfies HotkeyStatus;
      }
      if (cmd === "get_preview_capabilities") {
        return {
          realTimeSupported: true,
          defaultFps: 10,
          notice: null,
        } satisfies PreviewCapabilities;
      }
      if (cmd === "capture_preview_frame") {
        return new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
      }
      if (cmd === "start_capture") {
        return {
          ...INITIAL_CAPTURE_STATS,
          state: "capturing",
          targetMode: "region",
        } satisfies CaptureStats;
      }
      return null;
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Specific Area" }));
    expect(screen.getByRole("button", { name: "Start Capture" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Pick Area on Screen/i }));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "In-App Region Crop" })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("X (px)"), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Y (px)"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("Width (px)"), { target: { value: "800" } });
    fireEvent.change(screen.getByLabelText("Height (px)"), { target: { value: "600" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply Area" }));

    expect(screen.getByText(/800 × 600 px · origin \(100, 50\)/)).toBeInTheDocument();

    const startBtn = screen.getByRole("button", { name: "Start Capture" });
    expect(startBtn).toBeEnabled();
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          targetMode: "region",
          region: {
            monitorDeviceName: "\\\\.\\DISPLAY1",
            monitorFriendlyName: "Primary Studio Display",
            x: 100,
            y: 50,
            width: 800,
            height: 600,
          } satisfies CaptureRegion,
        }),
      });
    });
  });

  it("updates Capture target area when region:selected arrives from desktop overlay", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    expect(eventHandlers["region:selected"]).toBeTypeOf("function");

    act(() => {
      eventHandlers["region:selected"]({
        payload: {
          monitorDeviceName: "\\\\.\\DISPLAY2",
          monitorFriendlyName: "Side Monitor",
          x: 20,
          y: 40,
          width: 640,
          height: 480,
        } satisfies CaptureRegion,
      });
    });

    expect(screen.getByText("640 × 480 px · origin (20, 40)")).toBeInTheDocument();
    expect(
      screen.getByText("Area on Side Monitor: 640×480 at (20, 40)"),
    ).toBeInTheDocument();
  });

  it("renders tray toggle, quit action, and global shortcuts with Wayland fallback notice", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "get_hotkey_status") {
        return {
          supported: false,
          pauseResumeShortcut: "CmdOrControl+Alt+P",
          stopShortcut: "CmdOrControl+Alt+S",
          pauseResumeActive: false,
          stopActive: false,
          warning:
            "Global shortcuts are unavailable on Linux Wayland; use the System Tray or in-app controls.",
        } satisfies HotkeyStatus;
      }
      if (cmd === "get_settings") {
        return {
          ...DEFAULT_CAPTURE_SETTINGS,
          intervalPresetsMs: [...DEFAULT_CAPTURE_SETTINGS.intervalPresetsMs],
          selectedMonitors: [...DEFAULT_CAPTURE_SETTINGS.selectedMonitors],
          schedule: { ...DEFAULT_CAPTURE_SETTINGS.schedule },
          export: { ...DEFAULT_CAPTURE_SETTINGS.export },
        };
      }
      if (cmd === "save_settings") {
        return (args as { settings: unknown }).settings;
      }
      if (cmd === "get_capture_status") return { ...INITIAL_CAPTURE_STATS };
      if (cmd === "list_monitors") return MOCK_MONITORS;
      if (cmd === "list_sessions") return MOCK_SESSIONS;
      if (cmd === "health_check") return MOCK_HEALTH;
      if (cmd === "get_preview_capabilities") {
        return {
          realTimeSupported: true,
          defaultFps: 10,
          notice: null,
        } satisfies PreviewCapabilities;
      }
      if (cmd === "capture_preview_frame") {
        return new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
      }
      return null;
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole("button", { name: /Settings & Diagnostics/i }),
    );

    await waitFor(() => {
      expect(screen.getByText("Unavailable on Wayland")).toBeInTheDocument();
    });
    expect(
      screen.getByText(/Global shortcuts are unavailable on Linux Wayland/i),
    ).toBeInTheDocument();

    const pauseInput = screen.getByLabelText("Pause / Resume Capture");
    fireEvent.keyDown(pauseInput, {
      key: "r",
      code: "KeyR",
      ctrlKey: true,
      altKey: true,
    });
    expect(pauseInput).toHaveValue("CmdOrControl+Alt+R");

    const trayToggle = screen.getByLabelText(/Close \/ Minimize to System Tray/i);
    expect(trayToggle).toBeChecked();
    fireEvent.click(trayToggle);
    expect(trayToggle).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /Quit DeskLapse/i }));
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("quit_app");
    });
  });

  it("configures hibernate on inactivity presets/custom timeout and passes fields in start_capture", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("tab", { name: "Output & Guards" }));
    const hibernateToggle = screen.getByLabelText(/Hibernate on inactivity/i);
    expect(hibernateToggle).not.toBeChecked();
    fireEvent.click(hibernateToggle);
    expect(hibernateToggle).toBeChecked();

    const presetGroup = screen.getByRole("group", {
      name: "Idle hibernate timeout presets",
    });
    const fiveMinBtn = within(presetGroup).getByRole("button", { name: "5m" });
    fireEvent.click(fiveMinBtn);
    expect(fiveMinBtn).toHaveAttribute("aria-pressed", "true");

    const timeoutInput = screen.getByLabelText("Idle hibernate timeout value");
    const timeoutUnit = screen.getByLabelText("Idle hibernate timeout unit");
    expect(timeoutInput).toHaveValue(5);
    expect(timeoutUnit).toHaveValue("min");

    // Switch to seconds and verify clamping at minimum (5s)
    fireEvent.change(timeoutUnit, { target: { value: "sec" } });
    fireEvent.change(timeoutInput, { target: { value: "45" } });
    fireEvent.blur(timeoutInput);

    fireEvent.click(screen.getByRole("button", { name: "Start Capture" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          idleHibernateEnabled: true,
          idleHibernateTimeoutSec: 45,
        }),
      });
    });
  });

  it("renders hibernating live state with statusDetail and Pause/Stop controls", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    act(() => {
      eventHandlers["capture:status"]({
        payload: {
          ...INITIAL_CAPTURE_STATS,
          state: "hibernating",
          sessionName: "All-Day Work",
          framesCaptured: 24,
          statusDetail: "Hibernating — no input for 2m",
        } satisfies CaptureStats,
      });
    });

    expect(screen.getAllByText("Hibernating").length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getByText("Hibernating — no input for 2m"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
  });

  it("streams real-time preview frames and updates target payload on source changes", async () => {
    render(<App />);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("capture_preview_frame", {
        request: expect.objectContaining({
          targetMode: "monitors",
          selectedMonitors: ["\\\\.\\DISPLAY1"],
        }),
      });
    });

    fireEvent.click(screen.getByRole("button", { name: /Side Monitor/i }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("capture_preview_frame", {
        request: expect.objectContaining({
          targetMode: "monitors",
          selectedMonitors: ["\\\\.\\DISPLAY1", "\\\\.\\DISPLAY2"],
        }),
      });
    });

    act(() => {
      eventHandlers["region:selected"]({
        payload: {
          monitorDeviceName: "\\\\.\\DISPLAY2",
          monitorFriendlyName: "Side Monitor",
          x: 20,
          y: 40,
          width: 640,
          height: 480,
        } satisfies CaptureRegion,
      });
    });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("capture_preview_frame", {
        request: expect.objectContaining({
          targetMode: "region",
          region: expect.objectContaining({
            monitorDeviceName: "\\\\.\\DISPLAY2",
            width: 640,
            height: 480,
          }),
        }),
      });
    });
  });

  it("pauses and resumes real-time preview streaming via Preview toggle", async () => {
    render(<App />);

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(
        "capture_preview_frame",
        expect.anything(),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /Pause Preview/i }));
    expect(
      screen.getByRole("button", { name: /Enable Preview/i }),
    ).toBeInTheDocument();

    const callsBeforeResume = vi
      .mocked(invoke)
      .mock.calls.filter(([cmd]) => cmd === "capture_preview_frame").length;

    fireEvent.click(screen.getByRole("button", { name: /Enable Preview/i }));

    await waitFor(() => {
      const callsAfterResume = vi
        .mocked(invoke)
        .mock.calls.filter(([cmd]) => cmd === "capture_preview_frame").length;
      expect(callsAfterResume).toBeGreaterThan(callsBeforeResume);
    });
  });

  it("supports OBS zoom controls, Activity Log drawer toggle, and Controls dock Settings button", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    const scaleSelect = screen.getByLabelText("Preview scale mode");
    expect(scaleSelect).toHaveValue("fit");

    fireEvent.change(scaleSelect, { target: { value: "50" } });
    expect(scaleSelect).toHaveValue("50");

    fireEvent.click(screen.getByRole("button", { name: "Zoom in preview" }));
    expect(scaleSelect).toHaveValue("75");

    fireEvent.click(screen.getByRole("button", { name: "Zoom out preview" }));
    expect(scaleSelect).toHaveValue("50");

    const fpsSelect = screen.getByLabelText("Preview frame rate");
    fireEvent.change(fpsSelect, { target: { value: "15" } });
    expect(fpsSelect).toHaveValue("15");

    expect(
      screen.queryByRole("region", { name: "Activity Log Console" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Activity Log/i }));
    expect(
      screen.getByRole("region", { name: "Activity Log Console" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => {
      expect(screen.getByText("IPC OK")).toBeInTheDocument();
    });
  });

  it("supports Apps mode filtering, multi-window output mode, preview streaming, and start_capture", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Apps" }));

    await waitFor(() => {
      expect(screen.getByText("VS Code")).toBeInTheDocument();
    });
    expect(screen.getByText("Work Chrome — Docs")).toBeInTheDocument();
    expect(screen.getByText("Personal Chrome")).toBeInTheDocument();
    expect(screen.getByText("Minimized")).toBeInTheDocument();

    // Start Capture disabled until at least 1 window is chosen.
    expect(screen.getByRole("button", { name: "Start Capture" })).toBeDisabled();

    // Filter open apps to narrow down Chrome windows.
    const filterInput = screen.getByLabelText("Filter open apps");
    fireEvent.change(filterInput, { target: { value: "Work Chrome" } });
    expect(screen.getByText("Work Chrome — Docs")).toBeInTheDocument();
    expect(screen.queryByText("Personal Chrome")).not.toBeInTheDocument();

    // Select Work Chrome, then clear filter and select VS Code.
    fireEvent.click(screen.getByRole("button", { name: /Work Chrome — Docs/i }));
    expect(screen.queryByText("Multi-Window Output")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Capture" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Clear app filter" }));
    fireEvent.click(screen.getByRole("button", { name: /VS Code/i }));

    expect(screen.getByText("2 of 4 windows selected")).toBeInTheDocument();
    expect(screen.getByText("Multi-Window Output")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Single Timeline" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Stitched Composite" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Captures only the currently focused or active app; pauses while another app is in use.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Source: 2 Apps (Active App)"),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("capture_preview_frame", {
        request: expect.objectContaining({
          targetMode: "windows",
          selectedWindows: [
            {
              windowId: 1002,
              appName: "Google Chrome",
              title: "Work Chrome — Docs",
            },
            {
              windowId: 1001,
              appName: "VS Code",
              title: "App.tsx — DeskLapse",
            },
          ],
        }),
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Separate Subfolders" }));
    expect(
      screen.getByText("Source: 2 Apps (Active App · Separate)"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start Capture" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          targetMode: "windows",
          multiMonitorMode: "separate",
          selectedWindows: [
            {
              windowId: 1002,
              appName: "Google Chrome",
              title: "Work Chrome — Docs",
            },
            {
              windowId: 1001,
              appName: "VS Code",
              title: "App.tsx — DeskLapse",
            },
          ],
        }),
      });
    });
  });

  it("renders waitingForWindow live state with statusDetail and Pause/Stop controls", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    act(() => {
      eventHandlers["capture:status"]({
        payload: {
          ...INITIAL_CAPTURE_STATS,
          state: "waitingForWindow",
          targetMode: "windows",
          sessionName: "Focused Coding",
          framesCaptured: 18,
          statusDetail: "Selected app minimized — waiting to restore",
        } satisfies CaptureStats,
      });
    });

    expect(screen.getByText("Waiting for app")).toBeInTheDocument();
    expect(
      screen.getByText("Selected app minimized — waiting to restore"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
  });

  it("shows Wayland notice and disables Start Capture when list_windows is unsupported", async () => {
    const waylandNotice =
      "Linux Wayland restricts per-window enumeration and capture across apps; use Displays or Specific Area, or switch to an X11 session.";

    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "list_windows") {
        return {
          supported: false,
          notice: waylandNotice,
          windows: [],
        } satisfies WindowListResponse;
      }
      if (cmd === "get_settings") {
        return {
          ...DEFAULT_CAPTURE_SETTINGS,
          targetMode: "windows",
          intervalPresetsMs: [...DEFAULT_CAPTURE_SETTINGS.intervalPresetsMs],
          selectedMonitors: [...DEFAULT_CAPTURE_SETTINGS.selectedMonitors],
          selectedWindows: [...DEFAULT_CAPTURE_SETTINGS.selectedWindows],
          schedule: { ...DEFAULT_CAPTURE_SETTINGS.schedule },
        };
      }
      if (cmd === "save_settings") {
        return (args as { settings: unknown }).settings;
      }
      if (cmd === "get_capture_status") return { ...INITIAL_CAPTURE_STATS };
      if (cmd === "list_monitors") return MOCK_MONITORS;
      if (cmd === "list_sessions") return MOCK_SESSIONS;
      if (cmd === "health_check") return MOCK_HEALTH;
      if (cmd === "get_hotkey_status") {
        return {
          supported: true,
          pauseResumeShortcut: "CmdOrControl+Alt+P",
          stopShortcut: "CmdOrControl+Alt+S",
          pauseResumeActive: true,
          stopActive: true,
          warning: null,
        } satisfies HotkeyStatus;
      }
      if (cmd === "get_preview_capabilities") {
        return {
          realTimeSupported: true,
          defaultFps: 10,
          notice: null,
        } satisfies PreviewCapabilities;
      }
      return null;
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getAllByText(waylandNotice).length).toBeGreaterThanOrEqual(
        1,
      );
    });

    expect(
      screen.getAllByText("App Window Capture Unavailable").length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "Start Capture" })).toBeDisabled();
  });

  it("auto-selects latest session in Export tab and renders scrubber and trim controls", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Export$/i }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("inspect_export_source", {
        sourceDir: MOCK_SESSIONS[0].sessionDir,
      });
    });

    expect(screen.getByLabelText("Frame scrubber")).toBeInTheDocument();
    expect(screen.getByLabelText("Trim start frame")).toHaveValue(1);
    expect(screen.getByLabelText("Trim end frame")).toHaveValue(42);
    expect(screen.getByDisplayValue("Coding Session")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export Timelapse" })).toBeEnabled();
  });

  it("constrains container options when switching codec to VP9 and saves settings.export", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Export$/i }));

    await waitFor(() => {
      expect(screen.getByLabelText("Video Codec")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Video Codec"), {
      target: { value: "vp9" },
    });

    const containerGroup = screen.getByRole("group", {
      name: "Export container format",
    });
    expect(within(containerGroup).getByRole("button", { name: ".webm" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(containerGroup).getByRole("button", { name: ".mkv" })).toBeInTheDocument();
    expect(within(containerGroup).queryByRole("button", { name: ".mp4" })).not.toBeInTheDocument();

    await waitFor(
      () => {
        expect(invoke).toHaveBeenCalledWith("save_settings", {
          settings: expect.objectContaining({
            export: expect.objectContaining({
              codec: "vp9",
              container: "webm",
            }),
          }),
        });
      },
      { timeout: 1500 },
    );
  });

  it("sends Fit-to-Duration settings and trim range to start_export", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Export$/i }));

    await waitFor(() => {
      expect(screen.getByLabelText("Trim start frame")).toHaveValue(1);
    });

    fireEvent.change(screen.getByLabelText("Trim start frame"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("Trim end frame"), {
      target: { value: "30" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Fit to Duration" }));
    fireEvent.click(screen.getByRole("button", { name: "15s" }));
    fireEvent.click(screen.getByRole("button", { name: "60 FPS" }));
    fireEvent.click(screen.getByRole("button", { name: "1080p" }));

    fireEvent.click(screen.getByRole("button", { name: "Export Timelapse" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_export", {
        request: expect.objectContaining({
          sourceDir: MOCK_SESSIONS[0].sessionDir,
          trimStart: 4,
          trimEnd: 29,
          settings: expect.objectContaining({
            timingMode: "targetDuration",
            targetDurationSec: 15,
            fps: 60,
            resolution: "1080p",
          }),
        }),
      });
    });
  });

  it("supports Separate-mode track switching and All Tracks batch export", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "list_sessions") {
        return [
          {
            ...MOCK_SESSIONS[0],
            sessionDir: MOCK_EXPORT_SOURCE_SEPARATE.sourceDir,
            sessionId: "session_dual",
            name: "Dual Display Session",
            frameCount: 60,
            multiMonitorMode: "separate",
            imageFormat: "png",
          },
        ] satisfies SessionSummary[];
      }
      if (cmd === "get_settings") {
        return {
          ...DEFAULT_CAPTURE_SETTINGS,
          intervalPresetsMs: [...DEFAULT_CAPTURE_SETTINGS.intervalPresetsMs],
          selectedMonitors: [...DEFAULT_CAPTURE_SETTINGS.selectedMonitors],
          selectedWindows: [...DEFAULT_CAPTURE_SETTINGS.selectedWindows],
          schedule: { ...DEFAULT_CAPTURE_SETTINGS.schedule },
          export: { ...DEFAULT_CAPTURE_SETTINGS.export },
        };
      }
      if (cmd === "save_settings") return (args as { settings: unknown }).settings;
      if (cmd === "get_capture_status") return { ...INITIAL_CAPTURE_STATS };
      if (cmd === "get_export_status") return { ...INITIAL_EXPORT_STATUS };
      if (cmd === "list_monitors") return MOCK_MONITORS;
      if (cmd === "list_windows") {
        return { supported: true, notice: null, windows: MOCK_WINDOWS };
      }
      if (cmd === "health_check") return MOCK_HEALTH;
      if (cmd === "get_hotkey_status") {
        return {
          supported: true,
          pauseResumeShortcut: "CmdOrControl+Alt+P",
          stopShortcut: "CmdOrControl+Alt+S",
          pauseResumeActive: true,
          stopActive: true,
          warning: null,
        } satisfies HotkeyStatus;
      }
      if (cmd === "get_preview_capabilities") {
        return { realTimeSupported: true, defaultFps: 10, notice: null };
      }
      if (cmd === "inspect_export_source") return MOCK_EXPORT_SOURCE_SEPARATE;
      if (cmd === "read_export_frame") {
        return new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
      }
      if (cmd === "start_export") {
        const req = (args as { request: { sourceDir: string; trackIds: string[] } })
          .request;
        return {
          ...INITIAL_EXPORT_STATUS,
          state: "encoding",
          sourceDir: req.sourceDir,
          trackCount: req.trackIds.length,
        } satisfies ExportStatus;
      }
      return null;
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Export$/i }));

    await waitFor(() => {
      expect(screen.getByText("Separate Tracks")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Side Monitor" }));
    expect(screen.getByText("Mixed sizes · auto-padded")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "All Tracks (Batch)" }));
    fireEvent.click(screen.getByRole("button", { name: "Export 2 Tracks" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_export", {
        request: expect.objectContaining({
          sourceDir: MOCK_EXPORT_SOURCE_SEPARATE.sourceDir,
          trackIds: ["monitor_1_DISPLAY1", "monitor_2_DISPLAY2"],
          referenceTrackId: "monitor_2_DISPLAY2",
        }),
      });
    });
  });

  it("guards active capture session in Export with Recording badge and disabled Export button", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    act(() => {
      eventHandlers["capture:status"]({
        payload: {
          ...INITIAL_CAPTURE_STATS,
          state: "capturing",
          sessionId: "session_prev",
          sessionDir: MOCK_SESSIONS[0].sessionDir,
          sessionName: "Coding Session",
          framesCaptured: 5,
        } satisfies CaptureStats,
      });
    });

    fireEvent.click(screen.getByRole("button", { name: /^Export$/i }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "This session is actively recording. Stop capture before exporting it.",
        ),
      ).toBeInTheDocument();
    });

    expect(screen.getAllByText("Recording").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("button", { name: "Export Timelapse" })).toBeDisabled();
  });

  it("streams live export progress into Export view and TopBar pill, supports Cancel, and shows Play/Reveal on completion", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Export$/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Export Timelapse" })).toBeEnabled();
    });

    fireEvent.click(screen.getByRole("button", { name: "Export Timelapse" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Cancel Export" })).toBeInTheDocument();
    });

    act(() => {
      eventHandlers["export:progress"]({
        payload: {
          ...INITIAL_EXPORT_STATUS,
          state: "encoding",
          jobId: "export_job_1",
          sourceDir: MOCK_SESSIONS[0].sessionDir,
          currentTrackLabel: "Coding Session",
          trackIndex: 0,
          trackCount: 1,
          encodedFrames: 21,
          totalFrames: 42,
          percent: 50,
          encodingFps: 48.5,
          speed: "1.62x",
          etaSec: 2,
          elapsedMs: 1200,
        } satisfies ExportStatus,
      });
    });

    expect(screen.getByText("Exporting 50%")).toBeInTheDocument();
    expect(screen.getAllByText("50.0%").length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel Export" }));
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("cancel_export");
    });

    const outPath =
      "C:\\Users\\test\\AppData\\Local\\com.desklapse.app\\exports\\Coding Session.mp4";
    act(() => {
      eventHandlers["export:progress"]({
        payload: {
          ...INITIAL_EXPORT_STATUS,
          state: "completed",
          jobId: "export_job_1",
          sourceDir: MOCK_SESSIONS[0].sessionDir,
          currentTrackLabel: "Coding Session",
          trackIndex: 0,
          trackCount: 1,
          encodedFrames: 42,
          totalFrames: 42,
          percent: 100,
          elapsedMs: 2100,
          outputs: [
            {
              trackId: "root",
              trackLabel: "Coding Session",
              outputPath: outPath,
              fileBytes: 3_145_728,
              frameCount: 42,
              durationSec: 1.4,
              width: 2560,
              height: 1440,
            },
          ],
        } satisfies ExportStatus,
      });
    });

    expect(screen.getByText("Export Complete (1 file)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Play Video" }));
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("open_file_default", { path: outPath });
    });

    fireEvent.click(screen.getByRole("button", { name: "Reveal in Folder" }));
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("reveal_file_in_folder", { path: outPath });
    });
  });

  it("supports one-click Capture to Export handoff from Resume Existing session", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Resume Existing" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Export Session" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Export Session" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("inspect_export_source", {
        sourceDir: MOCK_SESSIONS[0].sessionDir,
      });
    });
    expect(screen.getByLabelText("Frame scrubber")).toBeInTheDocument();
  });

  it("allows dynamic source switching on Resume Existing while locking format and folder layout", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Resume Existing" }));
    await waitFor(() => {
      expect(screen.getByText("Coding Session")).toBeInTheDocument();
    });

    // Image format is locked on resume, while quality, resolution cap, and Sources remain unlocked.
    fireEvent.click(screen.getByRole("tab", { name: "Output & Guards" }));
    expect(screen.getByRole("button", { name: "JPEG" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "PNG" })).toBeDisabled();
    expect(screen.getByLabelText("JPEG Quality")).toBeEnabled();
    expect(screen.getByRole("button", { name: "1080p" })).toBeEnabled();
    fireEvent.click(screen.getByRole("tab", { name: "Setup" }));
    expect(screen.getByRole("button", { name: "Apps" })).toBeEnabled();

    // Switch to Apps and pick 2 windows while resuming the Monitors session.
    fireEvent.click(screen.getByRole("button", { name: "Apps" }));
    await waitFor(() => {
      expect(screen.getByText("VS Code")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Work Chrome — Docs/i }));
    fireEvent.click(screen.getByRole("button", { name: /VS Code/i }));

    // Folder layout stays locked to the resumed session.
    expect(
      screen.getByText("Folder layout stays locked to the resumed session."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Single Timeline" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Separate Subfolders" }),
    ).toBeDisabled();

    // Size mismatch warning warns about blank areas (2560x1440 vs 1280x840, 1400x900).
    expect(
      screen.getByText(/2560×1440 → 1280×840, 1400×900/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resume Session" }));

    expect(
      screen.getByRole("dialog", { name: "Frame Size Mismatch Warning" }),
    ).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith("start_capture", expect.anything());

    fireEvent.click(screen.getByRole("button", { name: "Resume Anyway" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          resumeSessionDir: MOCK_SESSIONS[0].sessionDir,
          targetMode: "windows",
          selectedWindows: [
            {
              windowId: 1002,
              appName: "Google Chrome",
              title: "Work Chrome — Docs",
            },
            {
              windowId: 1001,
              appName: "VS Code",
              title: "App.tsx — DeskLapse",
            },
          ],
        }),
      });
    });
  });

  it("preserves Specific Area crop on resume, warns on mismatch, and restores saved area cleanly", async () => {
    const savedRegion: CaptureRegion = {
      monitorDeviceName: "\\\\.\\DISPLAY1",
      monitorFriendlyName: "Primary Studio Display",
      x: 100,
      y: 80,
      width: 800,
      height: 600,
    };
    const regionSession: SessionSummary = {
      ...MOCK_SESSIONS[0],
      sessionDir: "C:\\Users\\test\\AppData\\Local\\com.desklapse.app\\sessions\\session_area",
      sessionId: "session_area",
      name: "Pixel Crop Session",
      targetMode: "region",
      captureRegion: savedRegion,
      referenceWidth: 800,
      referenceHeight: 600,
      hasSeparateSubfolders: false,
    };

    const defaultImpl = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "list_sessions") {
        return [regionSession];
      }
      return defaultImpl ? defaultImpl(cmd, args) : null;
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Resume Existing" }));

    await waitFor(() => {
      expect(screen.getByText("Pixel Crop Session")).toBeInTheDocument();
    });

    // Currently targeting full 2560x1440 monitor while session uses 800x600 area.
    expect(screen.getByText(/800×600 → 2560×1440/)).toBeInTheDocument();
    expect(
      screen.getByText(/will produce blank areas around mismatched frames/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resume Session" }));

    const dialog = screen.getByRole("dialog", {
      name: "Frame Size Mismatch Warning",
    });
    expect(dialog).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith("start_capture", expect.anything());

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Restore Saved Area (800×600)" }),
    );

    expect(
      screen.queryByRole("dialog", { name: "Frame Size Mismatch Warning" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/800 × 600 px · origin \(100, 80\)/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Frame size changed/i),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resume Session" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          resumeSessionDir: regionSession.sessionDir,
          targetMode: "region",
          region: savedRegion,
        }),
      });
    });
  });

  it("toggles Export Timestamp Overlay, renders bottom-right preview pill, and sends format in start_export", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Export$/i }));

    const toggle = await screen.findByLabelText(/Timestamp Overlay/i);
    expect(toggle).not.toBeChecked();
    expect(
      screen.queryByTestId("export-preview-timestamp"),
    ).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toBeChecked();

    await waitFor(() => {
      expect(
        screen.getByTestId("export-preview-timestamp"),
      ).toHaveTextContent("2026-11-20 09:00:00");
    });

    const formatGroup = screen.getByRole("group", { name: "Timestamp format" });
    fireEvent.click(within(formatGroup).getByRole("button", { name: "24h Time" }));

    await waitFor(() => {
      expect(
        screen.getByTestId("export-preview-timestamp"),
      ).toHaveTextContent("09:00:00");
    });

    await waitFor(
      () => {
        expect(invoke).toHaveBeenCalledWith("save_settings", {
          settings: expect.objectContaining({
            export: expect.objectContaining({
              timestampOverlayEnabled: true,
              timestampFormat: "timeOnly",
            }),
          }),
        });
      },
      { timeout: 1500 },
    );

    fireEvent.click(screen.getByRole("button", { name: "Export Timelapse" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_export", {
        request: expect.objectContaining({
          settings: expect.objectContaining({
            timestampOverlayEnabled: true,
            timestampFormat: "timeOnly",
          }),
        }),
      });
    });
  });

  it("supports pinning apps, excludes pinned app from selectedWindows, and keeps Not running row ready to start", async () => {
    let currentWindows = [...MOCK_WINDOWS];
    const defaultImpl = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "list_windows") {
        return {
          supported: true,
          notice: null,
          windows: currentWindows,
        };
      }
      return defaultImpl ? defaultImpl(cmd, args) : undefined;
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Apps" }));
    await waitFor(() => {
      expect(screen.getByText("VS Code")).toBeInTheDocument();
    });

    // Select VS Code as one-off first, then pin it; pinning replaces the one-off window entry.
    fireEvent.click(screen.getByRole("button", { name: /VS Code/i }));
    fireEvent.click(screen.getByTitle(/Pin VS Code/i));

    expect(screen.getByText("Pinned")).toBeInTheDocument();
    const setupPanel = screen.getByRole("tabpanel", { name: "Setup" });
    const pinnedRowBtn = within(setupPanel).getByRole("button", {
      name: /VS Code/i,
    });
    expect(pinnedRowBtn).toBeEnabled();
    expect(pinnedRowBtn).toHaveAttribute("aria-pressed", "true");

    // Close VS Code and refresh windows while idle -> Not running row appears and Start remains enabled.
    currentWindows = MOCK_WINDOWS.filter((w) => w.appName !== "VS Code");
    fireEvent.click(screen.getByRole("button", { name: "Refresh Apps" }));

    expect(await screen.findByText("Not running")).toBeInTheDocument();
    expect(within(setupPanel).getByText("VS Code")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Capture" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Start Capture" }));
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          targetMode: "windows",
          selectedWindows: [],
          persistentSources: {
            monitors: [],
            apps: [{ appName: "VS Code" }],
          },
        }),
      });
    });
  });

  it("restores persistent app pins automatically when selecting a Resume Existing session", async () => {
    const pinnedSession: SessionSummary = {
      ...MOCK_SESSIONS[0],
      sessionDir:
        "C:\\Users\\test\\AppData\\Local\\com.desklapse.app\\sessions\\session_pinned_apps",
      sessionId: "session_pinned_apps",
      name: "Pixel Art Session",
      targetMode: "windows",
      monitorNames: [],
      monitorDeviceNames: [],
      windowNames: ["Aseprite"],
      persistentSources: {
        monitors: [],
        apps: [{ appName: "Aseprite" }],
      },
    };

    const defaultImpl = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "list_sessions") {
        return [pinnedSession];
      }
      return defaultImpl ? defaultImpl(cmd, args) : undefined;
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Resume Existing" }));

    expect(await screen.findByText("Not running")).toBeInTheDocument();
    expect(screen.getByText("1 pinned", { exact: false })).toBeInTheDocument();
    expect(screen.getByTitle("Unpin Aseprite")).toBeInTheDocument();
    expect(screen.getAllByText(/Aseprite/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("button", { name: "Resume Session" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Resume Session" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          resumeSessionDir: pinnedSession.sessionDir,
          targetMode: "windows",
          persistentSources: {
            monitors: [],
            apps: [{ appName: "Aseprite" }],
          },
        }),
      });
    });
  });

  it("supports pinning displays and keeps Disconnected pinned display ready to start", async () => {
    let currentMonitors = [...MOCK_MONITORS];
    const defaultImpl = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === "list_monitors") {
        return currentMonitors;
      }
      return defaultImpl ? defaultImpl(cmd, args) : undefined;
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTitle(/Pin Side Monitor/i));
    expect(screen.getByText("Pinned")).toBeInTheDocument();

    currentMonitors = [MOCK_MONITORS[0]];
    fireEvent.click(screen.getByRole("button", { name: "Refresh Displays" }));

    expect(await screen.findByText("Disconnected")).toBeInTheDocument();
    expect(screen.getByText("Side Monitor")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Capture" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Start Capture" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          targetMode: "monitors",
          persistentSources: {
            apps: [],
            monitors: [
              expect.objectContaining({
                deviceName: "\\\\.\\DISPLAY2",
                friendlyName: "Side Monitor",
              }),
            ],
          },
        }),
      });
    });
  });

  it("navigates via 56px NavRail, switches Capture right-sheet tabs via command pill, and enters Live Telemetry on recording", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    // NavRail shows v0.8 idle indicator and accessible nav buttons.
    const nav = screen.getByRole("navigation", { name: "Primary Navigation" });
    expect(within(nav).getByRole("button", { name: "Capture" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByText("v0.8")).toBeInTheDocument();

    // Command pill cadence chip switches right sheet to Timing tab.
    fireEvent.click(screen.getAllByRole("button", { name: /^2s$/ })[0]);
    expect(screen.getByRole("tab", { name: "Timing" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByLabelText("Custom start delay seconds")).toBeInTheDocument();

    // Switching back to Setup shows Quick Timing & Output summary card.
    fireEvent.click(screen.getByRole("tab", { name: "Setup" }));
    expect(screen.getByText("Quick Timing & Output")).toBeInTheDocument();

    // Starting capture swaps the right sheet to Live Telemetry.
    fireEvent.click(screen.getByRole("button", { name: "Start Capture" }));
    await waitFor(() => {
      expect(screen.getByText("Live Telemetry")).toBeInTheDocument();
    });
    expect(screen.getByText("Active Profile")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
  });

  it("renders E2 Step-Flow Workbench when idle and transitions to E4 Active Render Deck while encoding", async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Export$/i }));

    await waitFor(() => {
      expect(screen.getByText("Export Pipeline")).toBeInTheDocument();
    });
    expect(screen.getByText("Source & Tracks")).toBeInTheDocument();
    expect(screen.getByText("Timing, Scale & Overlay")).toBeInTheDocument();
    expect(screen.getByText("Encoding")).toBeInTheDocument();
    expect(screen.getByText("Output & Summary")).toBeInTheDocument();

    act(() => {
      eventHandlers["export:progress"]({
        payload: {
          ...INITIAL_EXPORT_STATUS,
          state: "encoding",
          jobId: "export_job_e4",
          sourceDir: MOCK_SESSIONS[0].sessionDir,
          currentTrackLabel: "Coding Session",
          trackIndex: 0,
          trackCount: 1,
          encodedFrames: 21,
          totalFrames: 42,
          percent: 50,
          encodingFps: 42.6,
          speed: "0.71x",
          etaSec: 11,
          elapsedMs: 1400,
        } satisfies ExportStatus,
      });
    });

    expect(screen.getByText("Active Render")).toBeInTheDocument();
    expect(screen.getByText("Batch Track Queue")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /FFmpeg Console/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.click(screen.getByRole("tab", { name: "Profile" }));
    expect(screen.getByRole("tab", { name: "Profile" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("tabpanel", { name: "Export Profile" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /FFmpeg Console/i }));
    expect(
      screen.getByRole("tabpanel", { name: "FFmpeg Console" }),
    ).toBeInTheDocument();

    act(() => {
      eventHandlers["export:progress"]({
        payload: {
          ...INITIAL_EXPORT_STATUS,
          state: "completed",
          jobId: "export_job_e4",
          sourceDir: MOCK_SESSIONS[0].sessionDir,
          currentTrackLabel: "Coding Session",
          trackIndex: 0,
          trackCount: 1,
          encodedFrames: 42,
          totalFrames: 42,
          percent: 100,
          elapsedMs: 2800,
          outputs: [
            {
              trackId: "root",
              trackLabel: "Coding Session",
              outputPath:
                "C:\\Users\\test\\AppData\\Local\\com.desklapse.app\\exports\\Coding Session.mp4",
              fileBytes: 3_145_728,
              frameCount: 42,
              durationSec: 1.4,
              width: 2560,
              height: 1440,
            },
          ],
        } satisfies ExportStatus,
      });
    });

    expect(screen.getByText("Export Pipeline")).toBeInTheDocument();
    expect(screen.getByText("Export Complete (1 file)")).toBeInTheDocument();
  });

  it("blocks and unblocks specific windows of a pinned app, passes blockedWindows to start_capture, and prunes on unpin", async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText("Primary Studio Display")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Apps" }));
    await waitFor(() => {
      expect(screen.getByText("Personal Chrome")).toBeInTheDocument();
    });

    // Pin Google Chrome (two live windows: Work Chrome — Docs and Personal Chrome).
    const pinButtons = screen.getAllByTitle(/Pin Google Chrome/i);
    fireEvent.click(pinButtons[0]);

    // Click Personal Chrome row to block it.
    const personalBtn = screen.getByRole("button", {
      name: /Personal Chrome/i,
    });
    fireEvent.click(personalBtn);

    expect(screen.getByText("Blocked")).toBeInTheDocument();
    expect(screen.getByText(/1 blocked/)).toBeInTheDocument();
    expect(personalBtn).toHaveAttribute("aria-pressed", "false");

    // Click Personal Chrome row again -> unblocks it cleanly.
    fireEvent.click(personalBtn);
    expect(screen.queryByText("Blocked")).not.toBeInTheDocument();
    expect(personalBtn).toHaveAttribute("aria-pressed", "true");

    // Block again, then unpin -> blocks are pruned; re-pinning starts clean.
    fireEvent.click(personalBtn);
    expect(screen.getByText("Blocked")).toBeInTheDocument();
    const unpinButtons = screen.getAllByTitle(/Unpin Google Chrome/i);
    fireEvent.click(unpinButtons[0]);
    expect(screen.queryByText("Blocked")).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByTitle(/Pin Google Chrome/i)[0]);
    expect(screen.queryByText("Blocked")).not.toBeInTheDocument();

    // Block Personal Chrome again and Start Capture -> passes blockedWindows and persistentSources.
    fireEvent.click(screen.getByRole("button", { name: /Personal Chrome/i }));
    expect(screen.getByText("Blocked")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start Capture" }));
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("start_capture", {
        request: expect.objectContaining({
          targetMode: "windows",
          blockedWindows: [
            {
              windowId: 1003,
              appName: "Google Chrome",
              title: "Personal Chrome",
            },
          ],
          persistentSources: {
            monitors: [],
            apps: [{ appName: "Google Chrome" }],
          },
        }),
      });
    });
  });
});
