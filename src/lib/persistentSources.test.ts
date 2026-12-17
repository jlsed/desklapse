import { describe, expect, it } from "vitest";
import {
  buildEffectiveMonitorKeys,
  buildEffectiveWindowTargets,
  isAppPinned,
  isMonitorPinned,
  isWindowBlocked,
  pinnedAppsNotRunning,
  pinnedMonitorsDisconnected,
  pruneBlockedWindows,
  sessionHasPins,
  toggleBlockedWindow,
  togglePinnedApp,
  togglePinnedMonitor,
} from "./persistentSources";
import {
  EMPTY_PERSISTENT_SOURCES,
  type MonitorInfo,
  type PersistentSources,
  type SessionSummary,
  type WindowInfo,
} from "./tauri";

const SAMPLE_MONITORS: MonitorInfo[] = [
  {
    id: 1,
    deviceName: "DISPLAY1",
    friendlyName: "Primary 4K",
    x: 0,
    y: 0,
    width: 3840,
    height: 2160,
    scaleFactor: 1.5,
    isPrimary: true,
    thumbnailDataUrl: null,
  },
  {
    id: 2,
    deviceName: "DISPLAY2",
    friendlyName: "Side Monitor",
    x: 3840,
    y: 0,
    width: 1920,
    height: 1080,
    scaleFactor: 1,
    isPrimary: false,
    thumbnailDataUrl: null,
  },
];

const SAMPLE_WINDOWS: WindowInfo[] = [
  {
    id: 10,
    pid: 100,
    appName: "Aseprite",
    title: "min.ase",
    x: 0,
    y: 0,
    width: 800,
    height: 600,
    isMinimized: true,
    isFocused: false,
  },
  {
    id: 20,
    pid: 100,
    appName: "Aseprite",
    title: "hero.ase",
    x: 10,
    y: 10,
    width: 1200,
    height: 900,
    isMinimized: false,
    isFocused: true,
  },
  {
    id: 30,
    pid: 200,
    appName: "Code",
    title: "App.tsx",
    x: 50,
    y: 50,
    width: 1400,
    height: 900,
    isMinimized: false,
    isFocused: false,
  },
];

describe("persistentSources helpers", () => {
  it("toggles pinned apps case-insensitively and removes one-off windows for newly pinned apps", () => {
    const initialSelected = [
      { windowId: 20, appName: "Aseprite", title: "hero.ase" },
      { windowId: 30, appName: "Code", title: "App.tsx" },
    ];

    const afterPin = togglePinnedApp(
      EMPTY_PERSISTENT_SOURCES,
      initialSelected,
      "aseprite",
    );
    expect(isAppPinned(afterPin.pins, "Aseprite")).toBe(true);
    expect(afterPin.pins.apps).toEqual([{ appName: "aseprite" }]);
    expect(afterPin.selectedWindows).toEqual([
      { windowId: 30, appName: "Code", title: "App.tsx" },
    ]);

    const afterUnpin = togglePinnedApp(
      afterPin.pins,
      afterPin.selectedWindows,
      "ASEPRITE",
    );
    expect(isAppPinned(afterUnpin.pins, "Aseprite")).toBe(false);
    expect(afterUnpin.pins.apps).toEqual([]);
    expect(afterUnpin.selectedWindows).toEqual([
      { windowId: 30, appName: "Code", title: "App.tsx" },
    ]);
  });

  it("toggles pinned monitors preserving last-known geometry", () => {
    const afterPin = togglePinnedMonitor(
      EMPTY_PERSISTENT_SOURCES,
      SAMPLE_MONITORS[1],
    );
    expect(isMonitorPinned(afterPin, "DISPLAY2")).toBe(true);
    expect(afterPin.monitors).toEqual([
      {
        deviceName: "DISPLAY2",
        friendlyName: "Side Monitor",
        x: 3840,
        y: 0,
        width: 1920,
        height: 1080,
      },
    ]);

    const afterUnpin = togglePinnedMonitor(afterPin, SAMPLE_MONITORS[1]);
    expect(isMonitorPinned(afterUnpin, "DISPLAY2")).toBe(false);
    expect(afterUnpin.monitors).toEqual([]);
  });

  it("builds effective window targets resolving focused/non-minimized live windows and unopened placeholders", () => {
    const targets = buildEffectiveWindowTargets(
      [
        { windowId: 20, appName: "Aseprite", title: "hero.ase" },
        { windowId: 30, appName: "Code", title: "App.tsx" },
      ],
      [{ appName: "aseprite" }, { appName: "Blender" }],
      SAMPLE_WINDOWS,
    );

    expect(targets).toEqual([
      { windowId: 30, appName: "Code", title: "App.tsx" },
      { windowId: 20, appName: "Aseprite", title: "hero.ase" },
      { windowId: 0, appName: "Blender", title: "" },
    ]);
  });

  it("builds deduplicated effective monitor keys", () => {
    const keys = buildEffectiveMonitorKeys(
      ["DISPLAY1", "DISPLAY2"],
      [
        {
          deviceName: "DISPLAY2",
          friendlyName: "Side Monitor",
          x: 3840,
          y: 0,
          width: 1920,
          height: 1080,
        },
        {
          deviceName: "DISPLAY3",
          friendlyName: "Drawing Tablet",
          x: 5760,
          y: 0,
          width: 1920,
          height: 1080,
        },
      ],
    );
    expect(keys).toEqual(["DISPLAY1", "DISPLAY2", "DISPLAY3"]);
  });

  it("detects not-running pinned apps and disconnected pinned monitors", () => {
    const pins: PersistentSources = {
      apps: [{ appName: "aseprite" }, { appName: "Blender" }],
      monitors: [
        {
          deviceName: "DISPLAY1",
          friendlyName: "Primary 4K",
          x: 0,
          y: 0,
          width: 3840,
          height: 2160,
        },
        {
          deviceName: "DISPLAY3",
          friendlyName: "Drawing Tablet",
          x: 5760,
          y: 0,
          width: 1920,
          height: 1080,
        },
      ],
    };

    expect(pinnedAppsNotRunning(pins, SAMPLE_WINDOWS)).toEqual([
      { appName: "Blender" },
    ]);
    expect(pinnedMonitorsDisconnected(pins, SAMPLE_MONITORS)).toEqual([
      {
        deviceName: "DISPLAY3",
        friendlyName: "Drawing Tablet",
        x: 5760,
        y: 0,
        width: 1920,
        height: 1080,
      },
    ]);
  });

  it("checks sessionHasPins according to the session targetMode", () => {
    const baseSession: SessionSummary = {
      sessionDir: "D:/Captures/session_1",
      sessionId: "session_1",
      name: "Session 1",
      createdAt: "2026-12-04T10:00:00Z",
      updatedAt: "2026-12-04T10:05:00Z",
      frameCount: 10,
      nextFrameIndex: 11,
      totalBytes: 1000,
      multiMonitorMode: "stitched",
      imageFormat: "jpeg",
      jpegQuality: 85,
      intervalMs: 2000,
      targetMode: "windows",
      captureRegion: null,
      monitorNames: [],
      monitorDeviceNames: [],
      persistentSources: {
        apps: [],
        monitors: [
          {
            deviceName: "DISPLAY2",
            friendlyName: "Side Monitor",
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
          },
        ],
      },
    };

    expect(sessionHasPins(baseSession)).toBe(false);
    expect(
      sessionHasPins({ ...baseSession, targetMode: "monitors" }),
    ).toBe(true);
    expect(
      sessionHasPins({ ...baseSession, targetMode: "region" }),
    ).toBe(true);
  });

  it("toggles and detects blocked windows, prunes on unpin, and skips blocked windows in effective targets", () => {
    const asepriteMin = SAMPLE_WINDOWS[0];
    const asepriteHero = SAMPLE_WINDOWS[1];

    // Toggle block on focused hero window.
    const blocked1 = toggleBlockedWindow([], asepriteHero);
    expect(isWindowBlocked(asepriteHero, blocked1)).toBe(true);
    expect(isWindowBlocked(asepriteMin, blocked1)).toBe(false);

    // Effective targets skips blocked hero window and picks remaining non-blocked Aseprite window.
    const targetsWithHeroBlocked = buildEffectiveWindowTargets(
      [],
      [{ appName: "Aseprite" }],
      SAMPLE_WINDOWS,
      blocked1,
    );
    expect(targetsWithHeroBlocked).toEqual([
      { windowId: 10, appName: "Aseprite", title: "min.ase" },
    ]);

    // When all live windows of a pinned app are blocked, effective targets falls back to a placeholder.
    const blockedBoth = toggleBlockedWindow(blocked1, asepriteMin);
    const targetsAllBlocked = buildEffectiveWindowTargets(
      [],
      [{ appName: "Aseprite" }],
      SAMPLE_WINDOWS,
      blockedBoth,
    );
    expect(targetsAllBlocked).toEqual([
      { windowId: 0, appName: "Aseprite", title: "" },
    ]);

    // Toggle block off removes the entry.
    const unblockedHero = toggleBlockedWindow(blockedBoth, asepriteHero);
    expect(isWindowBlocked(asepriteHero, unblockedHero)).toBe(false);
    expect(isWindowBlocked(asepriteMin, unblockedHero)).toBe(true);

    // pruneBlockedWindows keeps only blocks belonging to pinned apps.
    const mixedBlocks = [
      { windowId: 10, appName: "Aseprite", title: "min.ase" },
      { windowId: 30, appName: "Code", title: "App.tsx" },
    ];
    expect(
      pruneBlockedWindows(mixedBlocks, {
        monitors: [],
        apps: [{ appName: "aseprite" }],
      }),
    ).toEqual([{ windowId: 10, appName: "Aseprite", title: "min.ase" }]);

    // Unpinning an app prunes that app's blocked entries while keeping other pinned apps' blocks.
    const afterUnpin = togglePinnedApp(
      {
        monitors: [],
        apps: [{ appName: "Aseprite" }, { appName: "Code" }],
      },
      [],
      "aseprite",
      mixedBlocks,
    );
    expect(afterUnpin.blockedWindows).toEqual([
      { windowId: 30, appName: "Code", title: "App.tsx" },
    ]);
  });
});
