import { useCallback, useEffect, useRef, useState } from "react";
import { CaptureView } from "./components/CaptureView";
import { DiagnosticsView } from "./components/DiagnosticsView";
import { ExportView } from "./components/ExportView";
import { PlaceholderView } from "./components/PlaceholderView";
import { NavRail, type NavTab } from "./components/NavRail";
import {
  isAppPinned,
  pruneBlockedWindows,
  toggleBlockedWindow,
  togglePinnedApp,
  togglePinnedMonitor,
} from "./lib/persistentSources";
import {
  DEFAULT_CAPTURE_SETTINGS,
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_PREVIEW_CAPABILITIES,
  EMPTY_PERSISTENT_SOURCES,
  INITIAL_CAPTURE_STATS,
  INITIAL_EXPORT_STATUS,
  cancelExport,
  getCaptureStatus,
  getExportStatus,
  getHotkeyStatus,
  getPreviewCapabilities,
  getSettings,
  listMonitors,
  listSessions,
  listWindows,
  onCaptureLog,
  onCaptureStatus,
  onExportLog,
  onExportProgress,
  onRegionCancelled,
  onRegionSelected,
  openFileDefault,
  openFolderInExplorer,
  openRegionOverlay,
  pauseCapture,
  quitApp,
  resumeCapture,
  revealFileInFolder,
  runHealthCheck,
  saveSettings,
  startCapture,
  startExport,
  stopCapture,
  type CaptureLogEntry,
  type CaptureRegion,
  type CaptureSettings,
  type CaptureStats,
  type ExportLogEntry,
  type ExportStatus,
  type HotkeyStatus,
  type MonitorInfo,
  type PersistentMonitorSource,
  type PersistentSources,
  type PreviewCapabilities,
  type SelectedWindowTarget,
  type SessionSummary,
  type StartExportRequest,
  type WindowInfo,
  type WindowListResponse,
} from "./lib/tauri";

const MAX_LOG_ENTRIES = 200;

const INITIAL_HOTKEY_STATUS: HotkeyStatus = {
  supported: true,
  pauseResumeShortcut: DEFAULT_CAPTURE_SETTINGS.hotkeyTogglePause,
  stopShortcut: DEFAULT_CAPTURE_SETTINGS.hotkeyStop,
  pauseResumeActive: false,
  stopActive: false,
  warning: null,
};

function reconcileSelectedMonitors(
  savedKeys: string[],
  available: MonitorInfo[],
  hasPinnedMonitors = false,
): string[] {
  if (available.length === 0) {
    return [];
  }
  const availableSet = new Set(available.map((m) => m.deviceName));
  const validSaved = savedKeys.filter((k) => availableSet.has(k));
  if (validSaved.length > 0 || hasPinnedMonitors) {
    return validSaved;
  }
  const primary = available.find((m) => m.isPrimary) ?? available[0];
  return [primary.deviceName];
}

function reconcileSelectedWindows(
  saved: SelectedWindowTarget[],
  available: WindowInfo[],
): SelectedWindowTarget[] {
  if (saved.length === 0 || available.length === 0) {
    return [];
  }
  const usedIds = new Set<number>();
  const reconciled: SelectedWindowTarget[] = [];
  for (const target of saved) {
    const byId = available.find(
      (w) => !usedIds.has(w.id) && w.id === target.windowId,
    );
    const matched =
      byId ??
      available.find(
        (w) =>
          !usedIds.has(w.id) &&
          Boolean(target.appName) &&
          w.appName.toLowerCase() === target.appName.toLowerCase() &&
          w.title.toLowerCase() === target.title.toLowerCase(),
      );
    if (matched) {
      usedIds.add(matched.id);
      reconciled.push({
        windowId: matched.id,
        appName: matched.appName,
        title: matched.title,
      });
    }
  }
  return reconciled;
}

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("capture");
  const [settings, setSettings] = useState<CaptureSettings>(DEFAULT_CAPTURE_SETTINGS);
  const [defaultSessionsDir, setDefaultSessionsDir] = useState<string | null>(null);
  const [defaultExportsDir, setDefaultExportsDir] = useState<string | null>(null);
  const [ffmpegAvailable, setFfmpegAvailable] = useState<boolean>(true);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [monitorsLoading, setMonitorsLoading] = useState<boolean>(true);
  const [windows, setWindows] = useState<WindowInfo[]>([]);
  const [windowsLoading, setWindowsLoading] = useState<boolean>(false);
  const [windowCaptureSupported, setWindowCaptureSupported] =
    useState<boolean>(true);
  const [windowCaptureNotice, setWindowCaptureNotice] = useState<string | null>(
    null,
  );
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState<boolean>(false);
  const [stats, setStats] = useState<CaptureStats>(INITIAL_CAPTURE_STATS);
  const [logs, setLogs] = useState<CaptureLogEntry[]>([]);
  const [exportStatus, setExportStatus] = useState<ExportStatus>(
    INITIAL_EXPORT_STATUS,
  );
  const [exportLogs, setExportLogs] = useState<ExportLogEntry[]>([]);
  const [selectedExportSourceDir, setSelectedExportSourceDir] = useState<
    string | null
  >(null);
  const [hotkeyStatus, setHotkeyStatus] = useState<HotkeyStatus>(
    INITIAL_HOTKEY_STATUS,
  );
  const [previewCapabilities, setPreviewCapabilities] =
    useState<PreviewCapabilities>(DEFAULT_PREVIEW_CAPABILITIES);
  const [regionCropOpen, setRegionCropOpen] = useState<boolean>(false);
  const [regionNotice, setRegionNotice] = useState<string | null>(null);
  const [pinnedSources, setPinnedSources] = useState<PersistentSources>(
    EMPTY_PERSISTENT_SOURCES,
  );
  const [actionPending, setActionPending] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const hydratedRef = useRef<boolean>(false);
  const saveTimerRef = useRef<number | null>(null);
  const prevStateRef = useRef<CaptureStats["state"]>("idle");
  const settingsRef = useRef<CaptureSettings>(settings);
  settingsRef.current = settings;
  const pinnedSourcesRef = useRef<PersistentSources>(pinnedSources);
  pinnedSourcesRef.current = pinnedSources;
  const outputDirRef = useRef<string | null>(settings.outputDirOverride);
  outputDirRef.current = settings.outputDirOverride;
  const targetModeRef = useRef<CaptureSettings["targetMode"]>(
    settings.targetMode,
  );
  targetModeRef.current = settings.targetMode;

  const refreshMonitors = useCallback(async () => {
    setMonitorsLoading(true);
    try {
      const detected = await listMonitors(true);
      setMonitors(detected);
      setSettings((prev) => ({
        ...prev,
        selectedMonitors: reconcileSelectedMonitors(
          prev.selectedMonitors,
          detected,
          pinnedSourcesRef.current.monitors.length > 0,
        ),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMonitorsLoading(false);
    }
  }, []);

  const refreshWindows = useCallback(async () => {
    setWindowsLoading(true);
    try {
      const resp = await listWindows();
      setWindowCaptureSupported(resp.supported);
      setWindowCaptureNotice(resp.notice);
      setWindows(resp.windows);
      if (resp.supported) {
        setSettings((prev) => ({
          ...prev,
          selectedWindows: reconcileSelectedWindows(
            prev.selectedWindows,
            resp.windows,
          ),
          blockedWindows: reconcileSelectedWindows(
            prev.blockedWindows ?? [],
            resp.windows,
          ),
        }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setWindowsLoading(false);
    }
  }, []);

  const refreshSessions = useCallback(async (overrideDir?: string | null) => {
    setSessionsLoading(true);
    try {
      const list = await listSessions(overrideDir);
      setSessions(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const scheduleSaveSettings = useCallback((nextSettings: CaptureSettings) => {
    if (!hydratedRef.current) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void saveSettings(nextSettings)
        .then(() => getHotkeyStatus())
        .then((hkStatus) => {
          setHotkeyStatus(hkStatus);
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : String(err));
        });
    }, 200);
  }, []);

  const handleUpdateSettings = useCallback(
    (patch: Partial<CaptureSettings>) => {
      if (
        patch.targetMode === "windows" &&
        targetModeRef.current !== "windows"
      ) {
        void refreshWindows();
      }
      setSettings((prev) => {
        const next: CaptureSettings = { ...prev, ...patch };
        scheduleSaveSettings(next);
        if (
          "outputDirOverride" in patch &&
          patch.outputDirOverride !== prev.outputDirOverride
        ) {
          void refreshSessions(next.outputDirOverride);
        }
        if (
          "customFfmpegPath" in patch &&
          patch.customFfmpegPath !== prev.customFfmpegPath
        ) {
          void runHealthCheck(next.customFfmpegPath ?? undefined)
            .then((health) => {
              setFfmpegAvailable(health.ffmpeg.available);
            })
            .catch(() => {
              // Non-fatal in unit tests
            });
        }
        return next;
      });
    },
    [refreshSessions, refreshWindows, scheduleSaveSettings],
  );

  useEffect(() => {
    let active = true;
    let unlistenStatus: (() => void) | undefined;
    let unlistenLog: (() => void) | undefined;
    let unlistenRegionSelected: (() => void) | undefined;
    let unlistenRegionCancelled: (() => void) | undefined;
    let unlistenExportProgress: (() => void) | undefined;
    let unlistenExportLog: (() => void) | undefined;

    void onCaptureStatus((nextStats) => {
      if (active) {
        const prevState = prevStateRef.current;
        prevStateRef.current = nextStats.state;
        setStats(nextStats);
        if (prevState !== "idle" && nextStats.state === "idle") {
          void refreshSessions(outputDirRef.current);
        }
      }
    }).then((fn) => {
      if (active) {
        unlistenStatus = fn;
      } else {
        fn();
      }
    });

    void onCaptureLog((entry) => {
      if (active) {
        setLogs((prev) => [...prev.slice(-(MAX_LOG_ENTRIES - 1)), entry]);
      }
    }).then((fn) => {
      if (active) {
        unlistenLog = fn;
      } else {
        fn();
      }
    });

    void onRegionSelected((region) => {
      if (active) {
        setRegionNotice(null);
        setRegionCropOpen(false);
        handleUpdateSettings({ targetMode: "region", region });
      }
    }).then((fn) => {
      if (active) {
        unlistenRegionSelected = fn;
      } else {
        fn();
      }
    });

    void onRegionCancelled(() => {
      // No-op when user cancels the live desktop overlay
    }).then((fn) => {
      if (active) {
        unlistenRegionCancelled = fn;
      } else {
        fn();
      }
    });

    void onExportProgress((nextExportStatus) => {
      if (active) {
        setExportStatus(nextExportStatus);
      }
    }).then((fn) => {
      if (active) {
        unlistenExportProgress = fn;
      } else {
        fn();
      }
    });

    void onExportLog((entry) => {
      if (active) {
        setExportLogs((prev) => [...prev.slice(-(MAX_LOG_ENTRIES - 1)), entry]);
      }
    }).then((fn) => {
      if (active) {
        unlistenExportLog = fn;
      } else {
        fn();
      }
    });

    const bootstrap = async () => {
      setMonitorsLoading(true);
      try {
        const [loadedSettings, currentStatus, detectedMonitors, windowResp] =
          await Promise.all([
            getSettings(),
            getCaptureStatus(),
            listMonitors(true),
            listWindows().catch(
              (): WindowListResponse => ({
                supported: true,
                notice: null,
                windows: [],
              }),
            ),
          ]);
        if (!active) return;

        const reconciled: CaptureSettings = {
          ...loadedSettings,
          selectedMonitors: reconcileSelectedMonitors(
            loadedSettings.selectedMonitors,
            detectedMonitors,
            pinnedSourcesRef.current.monitors.length > 0,
          ),
          selectedWindows: windowResp.supported
            ? reconcileSelectedWindows(
                loadedSettings.selectedWindows ?? [],
                windowResp.windows,
              )
            : (loadedSettings.selectedWindows ?? []),
          blockedWindows: windowResp.supported
            ? reconcileSelectedWindows(
                loadedSettings.blockedWindows ?? [],
                windowResp.windows,
              )
            : (loadedSettings.blockedWindows ?? []),
          export: {
            ...DEFAULT_EXPORT_SETTINGS,
            ...(loadedSettings.export ?? {}),
          },
        };
        setSettings(reconciled);
        prevStateRef.current = currentStatus.state;
        setStats(currentStatus);
        setMonitors(detectedMonitors);
        setWindows(windowResp.windows);
        setWindowCaptureSupported(windowResp.supported);
        setWindowCaptureNotice(windowResp.notice);
        hydratedRef.current = true;

        void refreshSessions(reconciled.outputDirOverride);

        void getExportStatus()
          .then((status) => {
            if (active && status) {
              setExportStatus(status);
            }
          })
          .catch(() => {
            // Non-fatal in unit tests where export IPC isn't mocked
          });

        void getHotkeyStatus()
          .then((hk) => {
            if (active) setHotkeyStatus(hk);
          })
          .catch(() => {
            // Non-fatal in unit tests where hotkey IPC isn't mocked
          });

        void getPreviewCapabilities()
          .then((caps) => {
            if (active) setPreviewCapabilities(caps);
          })
          .catch(() => {
            // Non-fatal in unit tests where preview IPC isn't mocked
          });

        try {
          const health = await runHealthCheck(
            reconciled.customFfmpegPath ?? undefined,
          );
          if (active) {
            setDefaultSessionsDir(health.paths.sessionsDir);
            setDefaultExportsDir(health.paths.exportsDir);
            setFfmpegAvailable(health.ffmpeg.available);
          }
        } catch {
          // Non-fatal during initial Capture bootstrap
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (active) {
          setMonitorsLoading(false);
        }
      }
    };

    void bootstrap();

    return () => {
      active = false;
      unlistenStatus?.();
      unlistenLog?.();
      unlistenRegionSelected?.();
      unlistenRegionCancelled?.();
      unlistenExportProgress?.();
      unlistenExportLog?.();
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [handleUpdateSettings, refreshSessions]);

  const handleOpenRegionOverlay = async () => {
    setError(null);
    setRegionNotice(null);
    try {
      const launch = await openRegionOverlay();
      if (launch.mode === "inAppFallback") {
        setRegionNotice(
          launch.message ??
            "Using in-app preview crop for region selection.",
        );
        setRegionCropOpen(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApplyRegion = (region: CaptureRegion) => {
    setRegionCropOpen(false);
    handleUpdateSettings({ targetMode: "region", region });
  };

  const handleToggleWindow = (win: WindowInfo) => {
    if (isAppPinned(pinnedSourcesRef.current, win.appName)) {
      handleUpdateSettings({
        blockedWindows: toggleBlockedWindow(
          settingsRef.current.blockedWindows ?? [],
          win,
        ),
      });
      return;
    }
    const matchesTarget = (s: SelectedWindowTarget) =>
      s.windowId === win.id ||
      (s.windowId === 0 &&
        s.appName.toLowerCase() === win.appName.toLowerCase() &&
        s.title.toLowerCase() === win.title.toLowerCase());

    const exists = settings.selectedWindows.some(matchesTarget);
    if (exists) {
      handleUpdateSettings({
        selectedWindows: settings.selectedWindows.filter(
          (s) => !matchesTarget(s),
        ),
      });
    } else {
      handleUpdateSettings({
        selectedWindows: [
          ...settings.selectedWindows,
          { windowId: win.id, appName: win.appName, title: win.title },
        ],
        blockedWindows: (settings.blockedWindows ?? []).filter(
          (b) => !matchesTarget(b),
        ),
      });
    }
  };

  const handleClearWindows = () => {
    handleUpdateSettings({ selectedWindows: [] });
  };

  const handleTogglePinApp = useCallback(
    (appName: string) => {
      const { pins, selectedWindows, blockedWindows } = togglePinnedApp(
        pinnedSourcesRef.current,
        settingsRef.current.selectedWindows,
        appName,
        settingsRef.current.blockedWindows ?? [],
      );
      pinnedSourcesRef.current = pins;
      setPinnedSources(pins);
      handleUpdateSettings({ selectedWindows, blockedWindows });
    },
    [handleUpdateSettings],
  );

  const handleTogglePinMonitor = useCallback(
    (source: MonitorInfo | PersistentMonitorSource) => {
      const next = togglePinnedMonitor(pinnedSourcesRef.current, source);
      pinnedSourcesRef.current = next;
      setPinnedSources(next);
    },
    [],
  );

  const handleRestoreSessionPins = useCallback(
    (session: SessionSummary) => {
      const pins = session.persistentSources ?? EMPTY_PERSISTENT_SOURCES;
      pinnedSourcesRef.current = pins;
      setPinnedSources(pins);
      if (session.targetMode === "windows" && pins.apps.length > 0) {
        handleUpdateSettings({ targetMode: "windows", selectedWindows: [] });
        void refreshWindows();
      } else if (session.targetMode === "monitors" && pins.monitors.length > 0) {
        handleUpdateSettings({ targetMode: "monitors", selectedMonitors: [] });
      }
    },
    [handleUpdateSettings, refreshWindows],
  );

  const handleStartCapture = async (options: {
    sessionName: string | null;
    resumeSessionDir: string | null;
  }) => {
    setActionPending(true);
    setError(null);
    try {
      const nextStats = await startCapture({
        selectedMonitors: settings.selectedMonitors,
        multiMonitorMode: settings.multiMonitorMode,
        intervalMs: settings.intervalMs,
        imageFormat: settings.imageFormat,
        jpegQuality: settings.jpegQuality,
        sessionName: options.sessionName,
        outputDirOverride: settings.outputDirOverride,
        resumeSessionDir: options.resumeSessionDir,
        startDelaySec: settings.startDelaySec,
        autoStopDurationMin: settings.autoStopDurationMin,
        autoStopMaxFrames: settings.autoStopMaxFrames,
        schedule: settings.schedule,
        skipUnchangedFrames: settings.skipUnchangedFrames,
        idleHibernateEnabled: settings.idleHibernateEnabled,
        idleHibernateTimeoutSec: settings.idleHibernateTimeoutSec,
        autoPauseOnLock: settings.autoPauseOnLock,
        resolutionCap: settings.resolutionCap,
        targetMode: settings.targetMode,
        region: settings.region,
        selectedWindows: settings.selectedWindows,
        blockedWindows: pruneBlockedWindows(
          settings.blockedWindows ?? [],
          pinnedSourcesRef.current,
        ),
        persistentSources: pinnedSourcesRef.current,
      });
      prevStateRef.current = nextStats.state;
      setStats(nextStats);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionPending(false);
    }
  };

  const handlePauseCapture = async () => {
    setActionPending(true);
    setError(null);
    try {
      const nextStats = await pauseCapture();
      setStats(nextStats);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionPending(false);
    }
  };

  const handleResumeCapture = async () => {
    setActionPending(true);
    setError(null);
    try {
      const nextStats = await resumeCapture();
      setStats(nextStats);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionPending(false);
    }
  };

  const handleStopCapture = async () => {
    setActionPending(true);
    setError(null);
    try {
      const nextStats = await stopCapture();
      setStats(nextStats);
      void refreshSessions(settings.outputDirOverride);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionPending(false);
    }
  };

  const handleOpenFolder = async (path: string) => {
    try {
      await openFolderInExplorer(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleQuitApp = async () => {
    try {
      await quitApp();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExportSession = (sessionDir: string) => {
    setSelectedExportSourceDir(sessionDir);
    setActiveTab("export");
  };

  const handleStartExport = async (request: StartExportRequest) => {
    const next = await startExport(request);
    setExportStatus(next);
  };

  const handleCancelExport = async () => {
    try {
      const next = await cancelExport();
      setExportStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePlayOutput = async (path: string) => {
    try {
      await openFileDefault(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRevealOutput = async (path: string) => {
    try {
      await revealFileInFolder(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex h-screen flex-row overflow-hidden bg-canvas text-ink">
      <NavRail
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        captureStats={stats}
        exportStatus={exportStatus}
      />

      {activeTab === "capture" ? (
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <CaptureView
            settings={settings}
            monitors={monitors}
            monitorsLoading={monitorsLoading}
            windows={windows}
            windowsLoading={windowsLoading}
            windowCaptureSupported={windowCaptureSupported}
            windowCaptureNotice={windowCaptureNotice}
            sessions={sessions}
            sessionsLoading={sessionsLoading}
            defaultSessionsDir={defaultSessionsDir}
            stats={stats}
            logs={logs}
            actionPending={actionPending}
            error={error}
            regionCropOpen={regionCropOpen}
            regionNotice={regionNotice}
            previewActive={true}
            previewCapabilities={previewCapabilities}
            pinnedSources={pinnedSources}
            onUpdateSettings={handleUpdateSettings}
            onRefreshMonitors={() => void refreshMonitors()}
            onRefreshWindows={() => void refreshWindows()}
            onToggleWindow={handleToggleWindow}
            onClearWindows={handleClearWindows}
            onTogglePinApp={handleTogglePinApp}
            onTogglePinMonitor={handleTogglePinMonitor}
            onRestoreSessionPins={handleRestoreSessionPins}
            onRefreshSessions={() =>
              void refreshSessions(settings.outputDirOverride)
            }
            onOpenRegionOverlay={() => void handleOpenRegionOverlay()}
            onOpenRegionCropModal={() => setRegionCropOpen(true)}
            onCloseRegionCropModal={() => setRegionCropOpen(false)}
            onApplyRegion={handleApplyRegion}
            onStartCapture={(opts) => void handleStartCapture(opts)}
            onPauseCapture={() => void handlePauseCapture()}
            onResumeCapture={() => void handleResumeCapture()}
            onStopCapture={() => void handleStopCapture()}
            onOpenFolder={(path) => void handleOpenFolder(path)}
            onExportSession={handleExportSession}
            onOpenSettings={() => setActiveTab("diagnostics")}
            onClearLogs={() => setLogs([])}
            onDismissError={() => setError(null)}
          />
        </main>
      ) : activeTab === "export" ? (
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <ExportView
            settings={settings}
            sessions={sessions}
            sessionsLoading={sessionsLoading}
            captureStats={stats}
            selectedSourceDir={selectedExportSourceDir}
            defaultExportsDir={defaultExportsDir}
            ffmpegAvailable={ffmpegAvailable}
            exportStatus={exportStatus}
            exportLogs={exportLogs}
            onUpdateSettings={handleUpdateSettings}
            onSelectSourceDir={setSelectedExportSourceDir}
            onRefreshSessions={() =>
              void refreshSessions(settings.outputDirOverride)
            }
            onStartExport={handleStartExport}
            onCancelExport={handleCancelExport}
            onPlayOutput={(path) => void handlePlayOutput(path)}
            onRevealOutput={(path) => void handleRevealOutput(path)}
            onOpenSettings={() => setActiveTab("diagnostics")}
            onClearExportLogs={() => setExportLogs([])}
          />
        </main>
      ) : (
        <main className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-5xl">
            {activeTab === "gif" && (
              <PlaceholderView
                title="GIF Converter"
                milestone="M3"
                description="Convert exported videos into high-quality palette-optimized GIFs with configurable width, framerate, and automatic target file-size fitting."
              />
            )}

            {activeTab === "combine" && (
              <PlaceholderView
                title="Combine Videos"
                milestone="M4"
                description="Queue multiple timelapse clips, inspect stream compatibility with ffprobe, reorder items, and concatenate losslessly via FFmpeg."
              />
            )}

            {activeTab === "diagnostics" && (
              <DiagnosticsView
                settings={settings}
                hotkeyStatus={hotkeyStatus}
                onUpdateSettings={handleUpdateSettings}
                onQuitApp={() => void handleQuitApp()}
              />
            )}
          </div>
        </main>
      )}
    </div>
  );
}

export default App;
