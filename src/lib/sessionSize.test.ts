import { describe, expect, it } from "vitest";
import {
  applyResolutionCapDims,
  detectResumeSizeMismatch,
  regionsEqual,
} from "./sessionSize";
import type { CaptureRegion, MonitorInfo, SessionSummary, WindowInfo } from "./tauri";

const MONITORS: MonitorInfo[] = [
  {
    id: 1,
    deviceName: "\\\\.\\DISPLAY1",
    friendlyName: "Primary Studio Display",
    x: 0,
    y: 0,
    width: 2560,
    height: 1440,
    scaleFactor: 1,
    isPrimary: true,
    thumbnailDataUrl: null,
  },
];

const WINDOWS: WindowInfo[] = [
  {
    id: 10,
    pid: 100,
    appName: "Blockbench",
    title: "Street 1",
    x: 0,
    y: 0,
    width: 1920,
    height: 1032,
    isMinimized: false,
    isFocused: true,
  },
  {
    id: 20,
    pid: 200,
    appName: "Aseprite",
    title: "tex.png",
    x: 100,
    y: 100,
    width: 1280,
    height: 720,
    isMinimized: false,
    isFocused: false,
  },
];

function makeSession(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    sessionDir: "C:\\sessions\\test",
    sessionId: "test",
    name: "Test Session",
    createdAt: "2026-11-22T10:00:00+08:00",
    updatedAt: "2026-11-22T10:10:00+08:00",
    frameCount: 10,
    nextFrameIndex: 11,
    totalBytes: 100_000,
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
    ...overrides,
  };
}

describe("sessionSize helpers", () => {
  it("compares capture regions accurately", () => {
    const a: CaptureRegion = {
      monitorDeviceName: "\\\\.\\DISPLAY1",
      monitorFriendlyName: "Primary",
      x: 10,
      y: 20,
      width: 800,
      height: 600,
    };
    const b: CaptureRegion = { ...a, monitorFriendlyName: "Renamed" };
    const c: CaptureRegion = { ...a, width: 801 };

    expect(regionsEqual(a, b)).toBe(true);
    expect(regionsEqual(a, c)).toBe(false);
    expect(regionsEqual(a, null)).toBe(false);
  });

  it("detects exact vs 1px region mismatch", () => {
    const savedRegion: CaptureRegion = {
      monitorDeviceName: "\\\\.\\DISPLAY1",
      monitorFriendlyName: "Primary Studio Display",
      x: 100,
      y: 100,
      width: 800,
      height: 600,
    };
    const session = makeSession({
      targetMode: "region",
      captureRegion: savedRegion,
      referenceWidth: 800,
      referenceHeight: 600,
    });

    expect(
      detectResumeSizeMismatch({
        session,
        effectiveLayoutMode: "stitched",
        targetMode: "region",
        monitors: MONITORS,
        selectedMonitors: ["\\\\.\\DISPLAY1"],
        windows: WINDOWS,
        selectedWindows: [],
        region: savedRegion,
        resolutionCap: "native",
      }),
    ).toBeNull();

    const mismatch = detectResumeSizeMismatch({
      session,
      effectiveLayoutMode: "stitched",
      targetMode: "region",
      monitors: MONITORS,
      selectedMonitors: ["\\\\.\\DISPLAY1"],
      windows: WINDOWS,
      selectedWindows: [],
      region: { ...savedRegion, width: 801 },
      resolutionCap: "native",
    });
    expect(mismatch).not.toBeNull();
    expect(mismatch?.sessionDimensions).toEqual({ width: 800, height: 600 });
    expect(mismatch?.targetDimensionsLabel).toBe("801×600");
  });

  it("detects mismatch when resuming a Specific Area session with full Display", () => {
    const savedRegion: CaptureRegion = {
      monitorDeviceName: "\\\\.\\DISPLAY1",
      monitorFriendlyName: "Primary Studio Display",
      x: 50,
      y: 50,
      width: 800,
      height: 600,
    };
    const session = makeSession({
      targetMode: "region",
      captureRegion: savedRegion,
      referenceWidth: 800,
      referenceHeight: 600,
    });

    const mismatch = detectResumeSizeMismatch({
      session,
      effectiveLayoutMode: "stitched",
      targetMode: "monitors",
      monitors: MONITORS,
      selectedMonitors: ["\\\\.\\DISPLAY1"],
      windows: WINDOWS,
      selectedWindows: [],
      region: savedRegion,
      resolutionCap: "native",
    });

    expect(mismatch).not.toBeNull();
    expect(mismatch?.sessionDimensions).toEqual({ width: 800, height: 600 });
    expect(mismatch?.targetDimensionsLabel).toBe("2560×1440");
  });

  it("accounts for ResolutionCap when comparing frame dimensions", () => {
    expect(applyResolutionCapDims(2560, 1440, "1080p")).toEqual({
      width: 1920,
      height: 1080,
    });

    const session = makeSession({
      resolutionCap: "1080p",
      referenceWidth: 1920,
      referenceHeight: 1080,
    });

    // 2560x1440 capped to 1080p matches 1920x1080 reference.
    expect(
      detectResumeSizeMismatch({
        session,
        effectiveLayoutMode: "stitched",
        targetMode: "monitors",
        monitors: MONITORS,
        selectedMonitors: ["\\\\.\\DISPLAY1"],
        windows: WINDOWS,
        selectedWindows: [],
        region: null,
        resolutionCap: "1080p",
      }),
    ).toBeNull();

    // Changing ResolutionCap to 720p shrinks frames to 1280x720 -> mismatch!
    const mismatch = detectResumeSizeMismatch({
      session,
      effectiveLayoutMode: "stitched",
      targetMode: "monitors",
      monitors: MONITORS,
      selectedMonitors: ["\\\\.\\DISPLAY1"],
      windows: WINDOWS,
      selectedWindows: [],
      region: null,
      resolutionCap: "720p",
    });
    expect(mismatch?.targetDimensionsLabel).toBe("1280×720");
  });

  it("allows small DWM window border deltas while flagging mismatched second apps", () => {
    const session = makeSession({
      targetMode: "windows",
      referenceWidth: 1911,
      referenceHeight: 1023,
    });

    // 1920x1032 vs 1911x1023 is within the 28px Windows border tolerance.
    expect(
      detectResumeSizeMismatch({
        session,
        effectiveLayoutMode: "stitched",
        targetMode: "windows",
        monitors: MONITORS,
        selectedMonitors: [],
        windows: WINDOWS,
        selectedWindows: [
          { windowId: 10, appName: "Blockbench", title: "Street 1" },
        ],
        region: null,
        resolutionCap: "native",
      }),
    ).toBeNull();

    // Adding Aseprite (1280x720) triggers mismatch warning!
    const mismatch = detectResumeSizeMismatch({
      session,
      effectiveLayoutMode: "stitched",
      targetMode: "windows",
      monitors: MONITORS,
      selectedMonitors: [],
      windows: WINDOWS,
      selectedWindows: [
        { windowId: 10, appName: "Blockbench", title: "Street 1" },
        { windowId: 20, appName: "Aseprite", title: "tex.png" },
      ],
      region: null,
      resolutionCap: "native",
    });
    expect(mismatch).not.toBeNull();
    expect(mismatch?.targetDimensionsLabel).toBe("1920×1032, 1280×720");
  });

  it("skips cross-app mismatch warnings in Separate Subfolders layout", () => {
    const session = makeSession({
      multiMonitorMode: "separate",
      hasSeparateSubfolders: true,
      targetMode: "windows",
      referenceWidth: null,
      referenceHeight: null,
    });

    expect(
      detectResumeSizeMismatch({
        session,
        effectiveLayoutMode: "separate",
        targetMode: "windows",
        monitors: MONITORS,
        selectedMonitors: [],
        windows: WINDOWS,
        selectedWindows: [
          { windowId: 10, appName: "Blockbench", title: "Street 1" },
          { windowId: 20, appName: "Aseprite", title: "tex.png" },
        ],
        region: null,
        resolutionCap: "native",
      }),
    ).toBeNull();
  });
});
