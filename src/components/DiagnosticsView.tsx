import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { Keyboard, MonitorDown, Power, RefreshCw, RotateCcw } from "lucide-react";
import {
  DEFAULT_HOTKEY_STOP,
  DEFAULT_HOTKEY_TOGGLE_PAUSE,
  runHealthCheck,
  type CaptureSettings,
  type HealthCheckResponse,
  type HotkeyStatus,
} from "../lib/tauri";

interface DiagnosticsViewProps {
  settings: CaptureSettings;
  hotkeyStatus: HotkeyStatus;
  onUpdateSettings: (patch: Partial<CaptureSettings>) => void;
  onQuitApp: () => void;
}

function keyEventToShortcut(event: KeyboardEvent<HTMLInputElement>): string | null {
  const { key, code } = event;
  if (["Control", "Shift", "Alt", "Meta", "OS"].includes(key)) {
    return null;
  }

  let mainKey: string | null = null;
  if (/^Key[A-Z]$/.test(code)) {
    mainKey = code.slice(3);
  } else if (/^Digit[0-9]$/.test(code)) {
    mainKey = code.slice(5);
  } else if (/^F([1-9]|1[0-2])$/.test(key)) {
    mainKey = key;
  } else if (code === "Space") {
    mainKey = "Space";
  } else if (key.startsWith("Arrow")) {
    mainKey = key.slice(5);
  } else if (key.length === 1 && /^[a-zA-Z0-9]$/.test(key)) {
    mainKey = key.toUpperCase();
  }

  if (!mainKey) {
    return null;
  }

  const modifiers: string[] = [];
  if (event.ctrlKey || event.metaKey) {
    modifiers.push("CmdOrControl");
  }
  if (event.altKey) {
    modifiers.push("Alt");
  }
  if (event.shiftKey) {
    modifiers.push("Shift");
  }

  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(mainKey);
  if (modifiers.length === 0 && !isFunctionKey) {
    return null;
  }

  return [...modifiers, mainKey].join("+");
}

export function DiagnosticsView({
  settings,
  hotkeyStatus,
  onUpdateSettings,
  onQuitApp,
}: DiagnosticsViewProps) {
  const [health, setHealth] = useState<HealthCheckResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [ffmpegInput, setFfmpegInput] = useState<string>(
    settings.customFfmpegPath ?? "",
  );

  useEffect(() => {
    setFfmpegInput(settings.customFfmpegPath ?? "");
  }, [settings.customFfmpegPath]);

  const checkHealth = useCallback(async (overridePath?: string) => {
    setLoading(true);
    setError(null);
    try {
      const response = await runHealthCheck(overridePath);
      setHealth(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkHealth(settings.customFfmpegPath ?? undefined);
  }, [checkHealth, settings.customFfmpegPath]);

  const handleShortcutKeyDown = (
    field: "hotkeyTogglePause" | "hotkeyStop",
    event: KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      onUpdateSettings({ [field]: null });
      return;
    }
    const combo = keyEventToShortcut(event);
    if (combo) {
      event.preventDefault();
      onUpdateSettings({ [field]: combo });
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="flex items-center justify-between border-b border-border pb-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-ink">
            Settings &amp; Diagnostics
          </h2>
          <p className="text-xs text-ink-muted">
            System tray behavior, global hotkeys, OS directories, and FFmpeg sidecar.
          </p>
        </div>
        <span
          className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
            health?.status === "ok"
              ? "border-ok/40 bg-emerald-950/60 text-emerald-300"
              : error
                ? "border-rec/40 bg-rec-soft text-red-200"
                : "border-border-strong bg-surface-elevated text-ink-muted"
          }`}
        >
          {loading ? "Checking..." : health?.status === "ok" ? "IPC OK" : "IPC Error"}
        </span>
      </header>

      {/* System Tray & Background Execution */}
      <section className="rounded-xl border border-border bg-surface p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MonitorDown className="h-4 w-4 text-accent-hover" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-ink">
                Background &amp; System Tray
              </h3>
              <p className="text-xs text-ink-muted">
                Keep DeskLapse running silently in the system tray when closed or minimized.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onQuitApp}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rec/40 bg-rec-soft px-3 py-1.5 text-xs font-semibold text-red-200 transition-colors hover:bg-red-900/60"
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            Quit DeskLapse
          </button>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 p-3">
          <div>
            <p className="text-xs font-medium text-ink">
              Close / Minimize to System Tray
            </p>
            <p className="text-[11px] text-ink-subtle">
              Closing hides to the tray; minimizing hides to the tray while recording (stays in the taskbar when idle).
            </p>
          </div>
          <input
            id="toggle-minimize-to-tray"
            type="checkbox"
            checked={settings.minimizeToTray}
            onChange={(e) =>
              onUpdateSettings({ minimizeToTray: e.target.checked })
            }
            className="h-4 w-4 shrink-0 rounded border-border-strong bg-canvas accent-accent"
          />
        </label>
      </section>

      {/* Global Keyboard Shortcuts */}
      <section className="rounded-xl border border-border bg-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-accent-hover" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-ink">
                Global Keyboard Shortcuts
              </h3>
              <p className="text-xs text-ink-muted">
                Click a field and press a modifier + key combination (or Backspace to clear).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
                !hotkeyStatus.supported
                  ? "border-warn/40 bg-amber-950/40 text-amber-200"
                  : hotkeyStatus.warning
                    ? "border-warn/40 bg-amber-950/40 text-amber-200"
                    : "border-ok/40 bg-emerald-950/60 text-emerald-300"
              }`}
            >
              {!hotkeyStatus.supported
                ? "Unavailable on Wayland"
                : hotkeyStatus.warning
                  ? "Warning"
                  : "Active"}
            </span>
            <button
              type="button"
              onClick={() =>
                onUpdateSettings({
                  hotkeyTogglePause: DEFAULT_HOTKEY_TOGGLE_PAUSE,
                  hotkeyStop: DEFAULT_HOTKEY_STOP,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-surface-hover"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset Defaults
            </button>
          </div>
        </div>

        {hotkeyStatus.warning && (
          <p className="rounded-lg border border-warn/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
            {hotkeyStatus.warning}
          </p>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="hotkey-toggle-pause"
              className="text-xs font-medium text-ink-muted"
            >
              Pause / Resume Capture
            </label>
            <div className="mt-1.5 flex items-center gap-1.5">
              <input
                id="hotkey-toggle-pause"
                type="text"
                readOnly
                value={settings.hotkeyTogglePause ?? ""}
                placeholder="Click & press shortcut..."
                onKeyDown={(e) => handleShortcutKeyDown("hotkeyTogglePause", e)}
                className="flex-1 rounded-lg border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
              />
              {settings.hotkeyTogglePause && (
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ hotkeyTogglePause: null })}
                  className="rounded-lg border border-border-strong bg-surface-elevated px-2.5 py-1.5 text-xs text-ink-muted hover:text-ink"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="hotkey-stop"
              className="text-xs font-medium text-ink-muted"
            >
              Stop Capture
            </label>
            <div className="mt-1.5 flex items-center gap-1.5">
              <input
                id="hotkey-stop"
                type="text"
                readOnly
                value={settings.hotkeyStop ?? ""}
                placeholder="Click & press shortcut..."
                onKeyDown={(e) => handleShortcutKeyDown("hotkeyStop", e)}
                className="flex-1 rounded-lg border border-border-strong bg-canvas px-3 py-1.5 font-mono text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
              />
              {settings.hotkeyStop && (
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ hotkeyStop: null })}
                  className="rounded-lg border border-border-strong bg-surface-elevated px-2.5 py-1.5 text-xs text-ink-muted hover:text-ink"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {error && (
        <section
          role="alert"
          className="rounded-xl border border-rec/40 bg-rec-soft/60 p-4 text-sm text-red-200"
        >
          <p className="font-medium">Health check failed</p>
          <p className="mt-1 font-mono text-xs">{error}</p>
        </section>
      )}

      {health && (
        <div className="space-y-4">
          <section className="rounded-xl border border-border bg-surface p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Runtime
            </h3>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-ink-subtle">Version</dt>
                <dd className="font-mono text-ink">{health.appVersion}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-subtle">Target</dt>
                <dd className="font-mono text-ink">
                  {health.platform} ({health.arch})
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-xl border border-border bg-surface p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              OS-Standard Directories
            </h3>
            <dl className="mt-3 space-y-2 text-xs">
              <div>
                <dt className="text-ink-subtle">Config Dir</dt>
                <dd className="font-mono break-all text-ink">
                  {health.paths.configDir}
                </dd>
              </div>
              <div>
                <dt className="text-ink-subtle">Data Dir</dt>
                <dd className="font-mono break-all text-ink">
                  {health.paths.dataDir}
                </dd>
              </div>
              <div>
                <dt className="text-ink-subtle">Sessions Dir</dt>
                <dd className="font-mono break-all text-ink">
                  {health.paths.sessionsDir}
                </dd>
              </div>
              <div>
                <dt className="text-ink-subtle">Exports Dir</dt>
                <dd className="font-mono break-all text-ink">
                  {health.paths.exportsDir}
                </dd>
              </div>
              <div>
                <dt className="text-ink-subtle">Settings File</dt>
                <dd className="font-mono break-all text-ink">
                  {health.paths.settingsFile}
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-xl border border-border bg-surface p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                FFmpeg Sidecar
              </h3>
              <span className="font-mono text-xs text-ink">
                {health.ffmpeg.available
                  ? `${health.ffmpeg.source} (ready)`
                  : "unavailable"}
              </span>
            </div>
            <p className="mt-2 text-xs text-ink-muted">{health.ffmpeg.detail}</p>
            {health.ffmpeg.path && (
              <p className="mt-1 font-mono text-xs break-all text-ink-subtle">
                {health.ffmpeg.path}
              </p>
            )}
          </section>
        </div>
      )}

      <form
        className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4 sm:flex-row sm:items-center"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = ffmpegInput.trim();
          onUpdateSettings({ customFfmpegPath: trimmed ? trimmed : null });
          void checkHealth(trimmed ? trimmed : undefined);
        }}
      >
        <input
          type="text"
          value={ffmpegInput}
          onChange={(event) => setFfmpegInput(event.target.value)}
          placeholder="Optional custom FFmpeg binary path override..."
          aria-label="Custom FFmpeg binary path"
          className="flex-1 rounded-lg border border-border-strong bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Re-run Check
        </button>
      </form>
    </div>
  );
}
