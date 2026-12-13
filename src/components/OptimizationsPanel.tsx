import { useEffect, useState } from "react";
import type { CaptureSettings, ImageFormat, ResolutionCap } from "../lib/tauri";
import { ObsDock } from "./ObsDock";

interface OptimizationsPanelProps {
  settings: CaptureSettings;
  disabled: boolean;
  lockedImageFormat?: ImageFormat | null;
  embedded?: boolean;
  className?: string;
  onUpdateSettings: (patch: Partial<CaptureSettings>) => void;
}

type IdleUnit = "sec" | "min";

const RESOLUTION_CAP_OPTIONS: Array<{ value: ResolutionCap; label: string }> = [
  { value: "native", label: "Native" },
  { value: "1440p", label: "1440p" },
  { value: "1080p", label: "1080p" },
  { value: "720p", label: "720p" },
];

const IDLE_HIBERNATE_PRESETS_SEC = [30, 60, 120, 300, 600];
const MIN_IDLE_HIBERNATE_SEC = 5;
const MAX_IDLE_HIBERNATE_SEC = 7200;

function formatIdlePresetLabel(sec: number): string {
  return sec < 60 ? `${sec}s` : `${sec / 60}m`;
}

function secToUnitAndValue(sec: number): { unit: IdleUnit; text: string } {
  if (sec >= 60 && sec % 60 === 0) {
    return { unit: "min", text: String(sec / 60) };
  }
  return { unit: "sec", text: String(sec) };
}

function unitAndValueToSec(raw: string, unit: IdleUnit): number | null {
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  const rawSec = parsed * (unit === "min" ? 60 : 1);
  return Math.min(
    MAX_IDLE_HIBERNATE_SEC,
    Math.max(MIN_IDLE_HIBERNATE_SEC, Math.round(rawSec)),
  );
}

export function OptimizationsPanel({
  settings,
  disabled,
  lockedImageFormat = null,
  embedded = false,
  className = "",
  onUpdateSettings,
}: OptimizationsPanelProps) {
  const formatLocked = disabled || Boolean(lockedImageFormat);
  const effectiveFormat = lockedImageFormat ?? settings.imageFormat;
  const initialIdle = secToUnitAndValue(settings.idleHibernateTimeoutSec);
  const [idleUnit, setIdleUnit] = useState<IdleUnit>(initialIdle.unit);
  const [idleValue, setIdleValue] = useState<string>(initialIdle.text);

  useEffect(() => {
    const next = secToUnitAndValue(settings.idleHibernateTimeoutSec);
    setIdleUnit(next.unit);
    setIdleValue(next.text);
  }, [settings.idleHibernateTimeoutSec]);

  const commitIdleTimeout = (
    overrideVal?: string,
    overrideUnit?: IdleUnit,
  ) => {
    const valStr = overrideVal ?? idleValue;
    const unit = overrideUnit ?? idleUnit;
    const nextSec = unitAndValueToSec(valStr, unit);
    if (nextSec === null) {
      const reset = secToUnitAndValue(settings.idleHibernateTimeoutSec);
      setIdleUnit(reset.unit);
      setIdleValue(reset.text);
      return;
    }
    if (nextSec !== settings.idleHibernateTimeoutSec) {
      onUpdateSettings({ idleHibernateTimeoutSec: nextSec });
    } else {
      const normalized = unit === "min" ? nextSec / 60 : nextSec;
      setIdleValue(String(normalized));
    }
  };

  const handleIdleUnitChange = (nextUnit: IdleUnit) => {
    setIdleUnit(nextUnit);
    const nextSec = unitAndValueToSec(idleValue, nextUnit);
    if (nextSec !== null) {
      onUpdateSettings({ idleHibernateTimeoutSec: nextSec });
    }
  };

  const bodyContent = (
    <div className="space-y-3">
      {embedded && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold tracking-wider text-ink-muted uppercase">
            Output &amp; Smart Guards
          </span>
          <span className="font-mono text-[10px] text-ink-muted">
            {effectiveFormat.toUpperCase()} · {settings.resolutionCap}
          </span>
        </div>
      )}
      {/* Image Format + Quality */}
        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-ink-muted">Image Format</p>

            <div
              role="group"
              aria-label="Image Format"
              title={
                lockedImageFormat
                  ? "Image format stays locked to match existing session frames."
                  : undefined
              }
              className="grid grid-cols-2 gap-0.5 rounded border border-border bg-canvas p-0.5"
            >
              <button
                type="button"
                disabled={formatLocked}
                aria-pressed={effectiveFormat === "jpeg"}
                onClick={() => onUpdateSettings({ imageFormat: "jpeg" })}
                className={`rounded-xs px-2.5 py-0.5 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  effectiveFormat === "jpeg"
                    ? "bg-accent text-accent-ink font-bold"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                JPEG
              </button>
              <button
                type="button"
                disabled={formatLocked}
                aria-pressed={effectiveFormat === "png"}
                onClick={() => onUpdateSettings({ imageFormat: "png" })}
                className={`rounded-xs px-2.5 py-0.5 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  effectiveFormat === "png"
                    ? "bg-accent text-accent-ink font-bold"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                PNG
              </button>
            </div>
          </div>

          {effectiveFormat === "jpeg" && (
            <div className="mt-2">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="jpeg-quality" className="text-ink-muted">
                  JPEG Quality
                </label>
                <span className="font-mono text-ink">
                  {settings.jpegQuality}%
                </span>
              </div>
              <input
                id="jpeg-quality"
                type="range"
                min={50}
                max={100}
                disabled={disabled}
                value={settings.jpegQuality}
                onChange={(e) =>
                  onUpdateSettings({
                    jpegQuality: Number.parseInt(e.target.value, 10),
                  })
                }
                className="mt-1 w-full accent-accent disabled:opacity-60"
              />
            </div>
          )}
        </div>

        {/* Resolution Cap */}
        <div className="border-t border-border pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <p className="text-[11px] font-medium text-ink-muted">
              Resolution Cap
            </p>

            <div
              role="group"
              aria-label="Resolution Cap"
              className="grid grid-cols-4 gap-0.5 rounded border border-border bg-canvas p-0.5"
            >
              {RESOLUTION_CAP_OPTIONS.map((opt) => {
                const active = settings.resolutionCap === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    onClick={() =>
                      onUpdateSettings({ resolutionCap: opt.value })
                    }
                    className={`rounded-xs px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      active
                        ? "bg-accent text-accent-ink font-bold"
                        : "text-ink-muted hover:text-ink"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Resource-Saving Toggles */}
        <div className="space-y-1.5 border-t border-border pt-2.5">
          <label className="flex cursor-pointer items-start justify-between gap-2 rounded border border-border bg-canvas/50 p-2">
            <div>
              <p className="text-[11px] font-medium text-ink">
                Skip unchanged frames
              </p>
              <p className="text-[10px] text-ink-subtle">
                Skips encoding when pixel fingerprint is identical.
              </p>
            </div>
            <input
              id="toggle-skip-unchanged"
              type="checkbox"
              disabled={disabled}
              checked={settings.skipUnchangedFrames}
              onChange={(e) =>
                onUpdateSettings({ skipUnchangedFrames: e.target.checked })
              }
              className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-border-strong bg-canvas accent-accent"
            />
          </label>

          <div className="rounded border border-border bg-canvas/50 p-2">
            <label
              htmlFor="toggle-idle-hibernate"
              className="flex cursor-pointer items-start justify-between gap-2"
            >
              <div>
                <p className="text-[11px] font-medium text-ink">
                  Hibernate on inactivity
                </p>
                <p className="text-[10px] text-ink-subtle">
                  Pauses after no input and wakes on activity.
                </p>
              </div>
              <input
                id="toggle-idle-hibernate"
                type="checkbox"
                disabled={disabled}
                checked={settings.idleHibernateEnabled}
                onChange={(e) =>
                  onUpdateSettings({ idleHibernateEnabled: e.target.checked })
                }
                className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-border-strong bg-canvas accent-accent"
              />
            </label>

            {settings.idleHibernateEnabled && (
              <div className="mt-2 space-y-1.5 border-t border-border pt-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div
                    role="group"
                    aria-label="Idle hibernate timeout presets"
                    className="flex flex-wrap gap-1"
                  >
                    {IDLE_HIBERNATE_PRESETS_SEC.map((presetSec) => {
                      const active = settings.idleHibernateTimeoutSec === presetSec;
                      return (
                        <button
                          key={presetSec}
                          type="button"
                          disabled={disabled}
                          aria-pressed={active}
                          onClick={() =>
                            onUpdateSettings({ idleHibernateTimeoutSec: presetSec })
                          }
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                            active
                              ? "border-accent bg-accent text-accent-ink font-bold"
                              : "border-border-strong bg-surface-elevated text-ink-muted hover:bg-surface-hover hover:text-ink"
                          }`}
                        >
                          {formatIdlePresetLabel(presetSec)}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1">
                    <input
                      id="idle-hibernate-timeout-value"
                      type="number"
                      min={idleUnit === "sec" ? MIN_IDLE_HIBERNATE_SEC : 0.1}
                      max={idleUnit === "sec" ? MAX_IDLE_HIBERNATE_SEC : 120}
                      step={idleUnit === "sec" ? 5 : 0.5}
                      disabled={disabled}
                      aria-label="Idle hibernate timeout value"
                      value={idleValue}
                      onChange={(e) => setIdleValue(e.target.value)}
                      onBlur={() => commitIdleTimeout()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          commitIdleTimeout();
                        }
                      }}
                      className="w-14 rounded border border-border-strong bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none disabled:opacity-60"
                    />
                    <select
                      id="idle-hibernate-timeout-unit"
                      aria-label="Idle hibernate timeout unit"
                      disabled={disabled}
                      value={idleUnit}
                      onChange={(e) =>
                        handleIdleUnitChange(e.target.value as IdleUnit)
                      }
                      className="rounded border border-border-strong bg-canvas px-1.5 py-0.5 text-[11px] text-ink focus:border-accent focus:outline-none disabled:opacity-60"
                    >
                      <option value="sec">sec</option>
                      <option value="min">min</option>
                    </select>
                  </div>
                </div>
              </div>
            )}
          </div>

          <label className="flex cursor-pointer items-start justify-between gap-2 rounded border border-border bg-canvas/50 p-2">
            <div>
              <p className="text-[11px] font-medium text-ink">
                Auto-pause on lock / display sleep
              </p>
              <p className="text-[10px] text-ink-subtle">
                Pauses on lock/sleep and resumes on return.
              </p>
            </div>
            <input
              id="toggle-auto-pause-lock"
              type="checkbox"
              disabled={disabled}
              checked={settings.autoPauseOnLock}
              onChange={(e) =>
                onUpdateSettings({ autoPauseOnLock: e.target.checked })
              }
              className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-border-strong bg-canvas accent-accent"
            />
          </label>
        </div>
      </div>
  );

  if (embedded) {
    return (
      <div className={`rounded-[7px] border border-border bg-canvas p-2.5 ${className}`}>
        {bodyContent}
      </div>
    );
  }

  return (
    <ObsDock title="Output & Guards" className={className}>
      {bodyContent}
    </ObsDock>
  );
}
