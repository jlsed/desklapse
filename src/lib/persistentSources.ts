import type {
  MonitorInfo,
  PersistentAppSource,
  PersistentMonitorSource,
  PersistentSources,
  SelectedWindowTarget,
  SessionSummary,
  WindowInfo,
} from "./tauri";

export function isAppPinned(pins: PersistentSources, appName: string): boolean {
  const lower = appName.trim().toLowerCase();
  if (!lower) return false;
  return pins.apps.some((app) => app.appName.trim().toLowerCase() === lower);
}

export function isMonitorPinned(
  pins: PersistentSources,
  deviceName: string,
): boolean {
  const trimmed = deviceName.trim();
  if (!trimmed) return false;
  return pins.monitors.some((mon) => mon.deviceName.trim() === trimmed);
}

export function isWindowBlocked(
  win: WindowInfo,
  blocked: SelectedWindowTarget[],
): boolean {
  const winAppLower = win.appName.trim().toLowerCase();
  const winTitleLower = win.title.trim().toLowerCase();
  return blocked.some(
    (b) =>
      b.windowId === win.id ||
      (b.windowId === 0 &&
        b.appName.trim().toLowerCase() === winAppLower &&
        b.title.trim().toLowerCase() === winTitleLower),
  );
}

export function toggleBlockedWindow(
  blocked: SelectedWindowTarget[],
  win: WindowInfo,
): SelectedWindowTarget[] {
  const winAppLower = win.appName.trim().toLowerCase();
  const winTitleLower = win.title.trim().toLowerCase();
  const matchesEntry = (b: SelectedWindowTarget) =>
    b.windowId === win.id ||
    (b.windowId === 0 &&
      b.appName.trim().toLowerCase() === winAppLower &&
      b.title.trim().toLowerCase() === winTitleLower);

  if (blocked.some(matchesEntry)) {
    return blocked.filter((b) => !matchesEntry(b));
  }

  return [
    ...blocked,
    { windowId: win.id, appName: win.appName, title: win.title },
  ];
}

export function pruneBlockedWindows(
  blocked: SelectedWindowTarget[],
  pins: PersistentSources,
): SelectedWindowTarget[] {
  if (blocked.length === 0 || pins.apps.length === 0) {
    return [];
  }
  const pinnedSet = new Set(
    pins.apps
      .map((app) => app.appName.trim().toLowerCase())
      .filter((name) => name.length > 0),
  );
  return blocked.filter((b) =>
    pinnedSet.has(b.appName.trim().toLowerCase()),
  );
}

export function togglePinnedApp(
  pins: PersistentSources,
  selectedWindows: SelectedWindowTarget[],
  appName: string,
  blockedWindows: SelectedWindowTarget[] = [],
): {
  pins: PersistentSources;
  selectedWindows: SelectedWindowTarget[];
  blockedWindows: SelectedWindowTarget[];
} {
  const trimmed = appName.trim();
  if (!trimmed) {
    return { pins, selectedWindows, blockedWindows };
  }
  const lower = trimmed.toLowerCase();

  if (isAppPinned(pins, trimmed)) {
    return {
      pins: {
        ...pins,
        apps: pins.apps.filter(
          (app) => app.appName.trim().toLowerCase() !== lower,
        ),
      },
      selectedWindows,
      blockedWindows: blockedWindows.filter(
        (b) => b.appName.trim().toLowerCase() !== lower,
      ),
    };
  }

  return {
    pins: {
      ...pins,
      apps: [...pins.apps, { appName: trimmed }],
    },
    selectedWindows: selectedWindows.filter(
      (win) => win.appName.trim().toLowerCase() !== lower,
    ),
    blockedWindows,
  };
}

export function togglePinnedMonitor(
  pins: PersistentSources,
  source: MonitorInfo | PersistentMonitorSource,
): PersistentSources {
  const deviceName = source.deviceName.trim();
  if (!deviceName) {
    return pins;
  }

  if (isMonitorPinned(pins, deviceName)) {
    return {
      ...pins,
      monitors: pins.monitors.filter(
        (mon) => mon.deviceName.trim() !== deviceName,
      ),
    };
  }

  const friendlyName = source.friendlyName.trim() || deviceName;
  return {
    ...pins,
    monitors: [
      ...pins.monitors,
      {
        deviceName,
        friendlyName,
        x: source.x,
        y: source.y,
        width: source.width,
        height: source.height,
      },
    ],
  };
}

export function buildEffectiveWindowTargets(
  selectedWindows: SelectedWindowTarget[],
  pinnedApps: PersistentAppSource[],
  windows: WindowInfo[],
  blockedWindows: SelectedWindowTarget[] = [],
): SelectedWindowTarget[] {
  const pinnedSet = new Set(
    pinnedApps
      .map((app) => app.appName.trim().toLowerCase())
      .filter((name) => name.length > 0),
  );

  const result: SelectedWindowTarget[] = selectedWindows.filter(
    (win) => !pinnedSet.has(win.appName.trim().toLowerCase()),
  );

  const seenPinned = new Set<string>();
  for (const pin of pinnedApps) {
    const trimmed = pin.appName.trim();
    const lower = trimmed.toLowerCase();
    if (!lower || seenPinned.has(lower)) continue;
    seenPinned.add(lower);

    const matching = windows.filter(
      (win) =>
        win.appName.trim().toLowerCase() === lower &&
        !isWindowBlocked(win, blockedWindows),
    );
    const best =
      matching.find((win) => win.isFocused && !win.isMinimized) ??
      matching.find((win) => !win.isMinimized) ??
      matching[0];

    if (best) {
      result.push({
        windowId: best.id,
        appName: best.appName,
        title: best.title,
      });
    } else {
      result.push({
        windowId: 0,
        appName: trimmed,
        title: "",
      });
    }
  }

  return result;
}

export function buildEffectiveMonitorKeys(
  selectedMonitors: string[],
  pinnedMonitors: PersistentMonitorSource[],
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const key of selectedMonitors) {
    const trimmed = key.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }

  for (const mon of pinnedMonitors) {
    const trimmed = mon.deviceName.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }

  return result;
}

export function pinnedAppsNotRunning(
  pins: PersistentSources,
  windows: WindowInfo[],
): PersistentAppSource[] {
  const liveApps = new Set(
    windows.map((win) => win.appName.trim().toLowerCase()),
  );
  return pins.apps.filter(
    (app) => !liveApps.has(app.appName.trim().toLowerCase()),
  );
}

export function pinnedMonitorsDisconnected(
  pins: PersistentSources,
  monitors: MonitorInfo[],
): PersistentMonitorSource[] {
  const liveDevices = new Set(monitors.map((mon) => mon.deviceName.trim()));
  return pins.monitors.filter(
    (mon) => !liveDevices.has(mon.deviceName.trim()),
  );
}

export function getSessionPinLabels(
  session: SessionSummary | null | undefined,
): string[] {
  const pins = session?.persistentSources;
  if (!session || !pins) return [];
  if (session.targetMode === "windows") {
    return pins.apps.map((app) => app.appName);
  }
  if (session.targetMode === "monitors") {
    return pins.monitors.map((mon) => mon.friendlyName || mon.deviceName);
  }
  return [
    ...pins.monitors.map((mon) => mon.friendlyName || mon.deviceName),
    ...pins.apps.map((app) => app.appName),
  ];
}

export function sessionHasPins(
  session: SessionSummary | null | undefined,
): boolean {
  return getSessionPinLabels(session).length > 0;
}
