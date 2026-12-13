import { useEffect, useState } from "react";
import { CalendarClock, Pencil, Plus, RotateCcw, X } from "lucide-react";
import { formatInterval } from "../lib/format";
import {
  DEFAULT_CAPTURE_SETTINGS,
  type CaptureSettings,
  type ScheduleConfig,
} from "../lib/tauri";
import { ObsDock } from "./ObsDock";

interface TimingPanelProps {
  settings: CaptureSettings;
  disabled: boolean;
  embedded?: boolean;
  className?: string;
  onUpdateSettings: (patch: Partial<CaptureSettings>) => void;
}

type IntervalUnit = "sec" | "min";

const DELAY_QUICK_OPTIONS = [0, 3, 5, 10];

function msToUnitAndValue(ms: number): { unit: IntervalUnit; text: string } {
  if (ms >= 60_000 && ms % 60_000 === 0) {
    return { unit: "min", text: String(ms / 60_000) };
  }
  return { unit: "sec", text: String(ms / 1000) };
}

function unitAndValueToMs(raw: string, unit: IntervalUnit): number | null {
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  const rawMs = parsed * (unit === "min" ? 60_000 : 1000);
  return Math.min(86_400_000, Math.max(500, Math.round(rawMs)));
}

export function TimingPanel({
  settings,
  disabled,
  embedded = false,
  className = "",
  onUpdateSettings,
}: TimingPanelProps) {
  const initialCustom = msToUnitAndValue(settings.intervalMs);
  const [customUnit, setCustomUnit] = useState<IntervalUnit>(initialCustom.unit);
  const [customValue, setCustomValue] = useState<string>(initialCustom.text);

  const [editingPresets, setEditingPresets] = useState<boolean>(false);
  const [newPresetValue, setNewPresetValue] = useState<string>("0.5");
  const [newPresetUnit, setNewPresetUnit] = useState<IntervalUnit>("sec");

  useEffect(() => {
    const next = msToUnitAndValue(settings.intervalMs);
    setCustomUnit(next.unit);
    setCustomValue(next.text);
  }, [settings.intervalMs]);

  const commitCustomInterval = (
    overrideVal?: string,
    overrideUnit?: IntervalUnit,
  ) => {
    const valStr = overrideVal ?? customValue;
    const unit = overrideUnit ?? customUnit;
    const nextMs = unitAndValueToMs(valStr, unit);
    if (nextMs === null) {
      const reset = msToUnitAndValue(settings.intervalMs);
      setCustomUnit(reset.unit);
      setCustomValue(reset.text);
      return;
    }
    if (nextMs !== settings.intervalMs) {
      onUpdateSettings({ intervalMs: nextMs });
    } else {
      const normalized = unit === "min" ? nextMs / 60_000 : nextMs / 1000;
      setCustomValue(String(normalized));
    }
  };

  const handleCustomUnitChange = (nextUnit: IntervalUnit) => {
    setCustomUnit(nextUnit);
    const nextMs = unitAndValueToMs(customValue, nextUnit);
    if (nextMs !== null) {
      onUpdateSettings({ intervalMs: nextMs });
    }
  };

  const handleAddPreset = () => {
    const ms = unitAndValueToMs(newPresetValue, newPresetUnit);
    if (ms === null) return;
    const merged = Array.from(new Set([...settings.intervalPresetsMs, ms]))
      .sort((a, b) => a - b)
      .slice(0, 12);
    onUpdateSettings({ intervalPresetsMs: merged });
  };

  const handleRemovePreset = (presetMs: number) => {
    if (settings.intervalPresetsMs.length <= 1) return;
    onUpdateSettings({
      intervalPresetsMs: settings.intervalPresetsMs.filter((p) => p !== presetMs),
    });
  };

  const handleResetPresets = () => {
    onUpdateSettings({
      intervalPresetsMs: [...DEFAULT_CAPTURE_SETTINGS.intervalPresetsMs],
    });
  };

  const updateSchedule = (patch: Partial<ScheduleConfig>) => {
    onUpdateSettings({
      schedule: { ...settings.schedule, ...patch },
    });
  };

  const scheduleTimesEqual =
    settings.schedule.enabled &&
    settings.schedule.startTime === settings.schedule.endTime;

  const headerRight = (
    <div className="flex items-center gap-2">
      {editingPresets && (
        <button
          type="button"
          disabled={disabled}
          onClick={handleResetPresets}
          className="inline-flex items-center gap-1 text-[10px] text-ink-muted hover:text-ink disabled:opacity-50"
        >
          <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
          Reset
        </button>
      )}
      <button
        type="button"
        disabled={disabled}
        aria-pressed={editingPresets}
        onClick={() => setEditingPresets((prev) => !prev)}
        className="inline-flex items-center gap-1 text-[10px] font-medium text-ink underline hover:text-ink-muted disabled:opacity-50"
      >
        <Pencil className="h-2.5 w-2.5" aria-hidden="true" />
        {editingPresets ? "Done Editing" : "Edit Presets"}
      </button>
    </div>
  );

  const bodyContent = (
    <div className="space-y-3">
      {embedded && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold tracking-wider text-ink-muted uppercase">
            Timing &amp; Schedule
          </span>
          {headerRight}
        </div>
      )}
      {/* Interval Presets + Editable Chips */}
        <div>
          <label className="text-[11px] font-medium text-ink-muted">
            Capture Interval
          </label>

          <div className="mt-1.5 flex flex-wrap gap-1">
            {settings.intervalPresetsMs.map((presetMs) => {
              const active = settings.intervalMs === presetMs;
              const label = formatInterval(presetMs);
              return (
                <div key={presetMs} className="inline-flex items-center">
                  <button
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    onClick={() => onUpdateSettings({ intervalMs: presetMs })}
                    className={`border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      editingPresets ? "rounded-l border-r-0" : "rounded"
                    } ${
                      active
                        ? "border-accent bg-accent text-accent-ink font-bold"
                        : "border-border-strong bg-surface-elevated text-ink-muted hover:bg-surface-hover hover:text-ink"
                    }`}
                  >
                    {label}
                  </button>
                  {editingPresets && (
                    <button
                      type="button"
                      disabled={disabled || settings.intervalPresetsMs.length <= 1}
                      aria-label={`Remove ${label} preset`}
                      onClick={() => handleRemovePreset(presetMs)}
                      className="rounded-r border border-border-strong bg-surface-elevated px-1 py-0.5 text-ink-subtle hover:bg-rec-soft hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {editingPresets && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded border border-border bg-canvas/60 p-1.5">
              <input
                type="number"
                min={0.5}
                step={0.5}
                disabled={disabled}
                aria-label="New preset value"
                value={newPresetValue}
                onChange={(e) => setNewPresetValue(e.target.value)}
                className="w-16 rounded border border-border-strong bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
              />
              <select
                disabled={disabled}
                aria-label="New preset unit"
                value={newPresetUnit}
                onChange={(e) => setNewPresetUnit(e.target.value as IntervalUnit)}
                className="rounded border border-border-strong bg-canvas px-1.5 py-0.5 text-[11px] text-ink focus:border-accent focus:outline-none"
              >
                <option value="sec">sec</option>
                <option value="min">min</option>
              </select>
              <button
                type="button"
                disabled={disabled || settings.intervalPresetsMs.length >= 12}
                onClick={handleAddPreset}
                className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface-elevated px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-surface-hover disabled:opacity-50"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                Add Preset
              </button>
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <label htmlFor="custom-interval-value" className="text-[11px] text-ink-muted">
              Custom:
            </label>
            <input
              id="custom-interval-value"
              type="number"
              min={customUnit === "sec" ? 0.5 : 0.1}
              step={0.5}
              disabled={disabled}
              value={customValue}
              onChange={(e) => setCustomValue(e.target.value)}
              onBlur={() => commitCustomInterval()}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  commitCustomInterval();
                }
              }}
              className="w-16 rounded border border-border-strong bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none disabled:opacity-60"
            />
            <select
              id="custom-interval-unit"
              aria-label="Custom interval unit"
              disabled={disabled}
              value={customUnit}
              onChange={(e) =>
                handleCustomUnitChange(e.target.value as IntervalUnit)
              }
              className="rounded border border-border-strong bg-canvas px-1.5 py-0.5 text-[11px] text-ink focus:border-accent focus:outline-none disabled:opacity-60"
            >
              <option value="sec">sec</option>
              <option value="min">min</option>
            </select>
            <span className="text-[10px] text-ink-subtle">min 0.5s</span>
          </div>
        </div>

        {/* Delayed Start Countdown */}
        <div className="border-t border-border pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <label htmlFor="start-delay-sec" className="text-[11px] font-medium text-ink-muted">
              Start Delay
            </label>
            <div className="flex flex-wrap items-center gap-1">
              {DELAY_QUICK_OPTIONS.map((sec) => {
                const active = settings.startDelaySec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    onClick={() => onUpdateSettings({ startDelaySec: sec })}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors disabled:opacity-60 ${
                      active
                        ? "border-accent bg-accent text-accent-ink font-bold"
                        : "border-border-strong bg-surface-elevated text-ink-muted hover:text-ink"
                    }`}
                  >
                    {sec === 0 ? "Off" : `${sec}s`}
                  </button>
                );
              })}
              <input
                id="start-delay-sec"
                type="number"
                min={0}
                max={60}
                disabled={disabled}
                aria-label="Custom start delay seconds"
                value={settings.startDelaySec}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  const clamped = Number.isFinite(parsed)
                    ? Math.min(60, Math.max(0, parsed))
                    : 0;
                  onUpdateSettings({ startDelaySec: clamped });
                }}
                className="w-12 rounded border border-border-strong bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none disabled:opacity-60"
              />
            </div>
          </div>
        </div>

        {/* Auto-Stop Limits */}
        <div className="grid grid-cols-2 gap-2 border-t border-border pt-2.5">
          <div>
            <label
              htmlFor="auto-stop-duration-min"
              className="block truncate text-[10px] font-medium text-ink-muted"
            >
              Auto-Stop Duration (min)
            </label>
            <input
              id="auto-stop-duration-min"
              type="number"
              min={1}
              max={1440}
              disabled={disabled}
              placeholder="No limit"
              value={settings.autoStopDurationMin ?? ""}
              onChange={(e) => {
                const raw = e.target.value.trim();
                if (!raw) {
                  onUpdateSettings({ autoStopDurationMin: null });
                  return;
                }
                const parsed = Number.parseInt(raw, 10);
                if (Number.isFinite(parsed) && parsed > 0) {
                  onUpdateSettings({
                    autoStopDurationMin: Math.min(1440, Math.max(1, parsed)),
                  });
                }
              }}
              className="mt-1 w-full rounded border border-border-strong bg-canvas px-2 py-1 font-mono text-[11px] text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none disabled:opacity-60"
            />
          </div>

          <div>
            <label
              htmlFor="auto-stop-max-frames"
              className="block truncate text-[10px] font-medium text-ink-muted"
            >
              Auto-Stop Max Frames
            </label>
            <input
              id="auto-stop-max-frames"
              type="number"
              min={1}
              max={1000000}
              disabled={disabled}
              placeholder="No limit"
              value={settings.autoStopMaxFrames ?? ""}
              onChange={(e) => {
                const raw = e.target.value.trim();
                if (!raw) {
                  onUpdateSettings({ autoStopMaxFrames: null });
                  return;
                }
                const parsed = Number.parseInt(raw, 10);
                if (Number.isFinite(parsed) && parsed > 0) {
                  onUpdateSettings({
                    autoStopMaxFrames: Math.min(1_000_000, Math.max(1, parsed)),
                  });
                }
              }}
              className="mt-1 w-full rounded border border-border-strong bg-canvas px-2 py-1 font-mono text-[11px] text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>

        {/* Scheduled Time Window */}
        <div className="border-t border-border pt-2.5">
          <label className="flex cursor-pointer items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink">
              <CalendarClock className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
              Scheduled Time Window
            </span>
            <input
              id="schedule-enabled"
              type="checkbox"
              disabled={disabled}
              checked={settings.schedule.enabled}
              onChange={(e) => updateSchedule({ enabled: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-border-strong bg-canvas accent-accent"
            />
          </label>

          {settings.schedule.enabled && (
            <div className="mt-2 space-y-2 rounded border border-border bg-canvas/60 p-2">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="schedule-start-time"
                    className="text-[10px] text-ink-muted"
                  >
                    Start Time
                  </label>
                  <input
                    id="schedule-start-time"
                    type="time"
                    disabled={disabled}
                    value={settings.schedule.startTime}
                    onChange={(e) =>
                      updateSchedule({ startTime: e.target.value || "09:00" })
                    }
                    className="mt-0.5 w-full rounded border border-border-strong bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none disabled:opacity-60"
                  />
                </div>
                <div>
                  <label
                    htmlFor="schedule-end-time"
                    className="text-[10px] text-ink-muted"
                  >
                    End Time
                  </label>
                  <input
                    id="schedule-end-time"
                    type="time"
                    disabled={disabled}
                    value={settings.schedule.endTime}
                    onChange={(e) =>
                      updateSchedule({ endTime: e.target.value || "17:00" })
                    }
                    className="mt-0.5 w-full rounded border border-border-strong bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none disabled:opacity-60"
                  />
                </div>
              </div>

              {scheduleTimesEqual && (
                <p className="text-[10px] text-rec">
                  Start and end times must be different.
                </p>
              )}

              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-muted">
                <input
                  id="schedule-repeat-daily"
                  type="checkbox"
                  disabled={disabled}
                  checked={settings.schedule.repeatDaily}
                  onChange={(e) =>
                    updateSchedule({ repeatDaily: e.target.checked })
                  }
                  className="h-3.5 w-3.5 rounded border-border-strong bg-canvas accent-accent"
                />
                Repeat daily while running
              </label>
            </div>
          )}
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
    <ObsDock title="Timing" headerRight={headerRight} className={className}>
      {bodyContent}
    </ObsDock>
  );
}
