import { useEffect, useRef, useState } from "react";
import { Crop, Monitor, X } from "lucide-react";
import type { CaptureRegion, MonitorInfo } from "../lib/tauri";

interface RegionCropModalProps {
  isOpen: boolean;
  monitors: MonitorInfo[];
  initialRegion: CaptureRegion | null;
  notice: string | null;
  onApply: (region: CaptureRegion) => void;
  onClose: () => void;
}

const MIN_REGION = 16;

function clampValues(
  monitor: MonitorInfo,
  rawX: number,
  rawY: number,
  rawW: number,
  rawH: number,
): CaptureRegion {
  const maxW = Math.max(MIN_REGION, monitor.width);
  const maxH = Math.max(MIN_REGION, monitor.height);
  const x = Math.min(Math.max(0, Math.round(rawX)), maxW - MIN_REGION);
  const y = Math.min(Math.max(0, Math.round(rawY)), maxH - MIN_REGION);
  const width = Math.min(maxW - x, Math.max(MIN_REGION, Math.round(rawW)));
  const height = Math.min(maxH - y, Math.max(MIN_REGION, Math.round(rawH)));
  return {
    monitorDeviceName: monitor.deviceName,
    monitorFriendlyName: monitor.friendlyName,
    x,
    y,
    width,
    height,
  };
}

export function RegionCropModal({
  isOpen,
  monitors,
  initialRegion,
  notice,
  onApply,
  onClose,
}: RegionCropModalProps) {
  const defaultMonitor =
    monitors.find((m) => m.deviceName === initialRegion?.monitorDeviceName) ??
    monitors.find((m) => m.isPrimary) ??
    monitors[0] ??
    null;

  const [selectedDevice, setSelectedDevice] = useState<string>(
    defaultMonitor?.deviceName ?? "",
  );
  const [xInput, setXInput] = useState<number>(0);
  const [yInput, setYInput] = useState<number>(0);
  const [wInput, setWInput] = useState<number>(800);
  const [hInput, setHInput] = useState<number>(600);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(
    null,
  );
  const previewRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen || monitors.length === 0) return;
    const mon =
      monitors.find((m) => m.deviceName === initialRegion?.monitorDeviceName) ??
      monitors.find((m) => m.isPrimary) ??
      monitors[0];
    setSelectedDevice(mon.deviceName);
    if (initialRegion && initialRegion.monitorDeviceName === mon.deviceName) {
      const clamped = clampValues(
        mon,
        initialRegion.x,
        initialRegion.y,
        initialRegion.width,
        initialRegion.height,
      );
      setXInput(clamped.x);
      setYInput(clamped.y);
      setWInput(clamped.width);
      setHInput(clamped.height);
    } else {
      const w = Math.max(MIN_REGION, Math.round(mon.width * 0.5));
      const h = Math.max(MIN_REGION, Math.round(mon.height * 0.5));
      setXInput(Math.round((mon.width - w) / 2));
      setYInput(Math.round((mon.height - h) / 2));
      setWInput(w);
      setHInput(h);
    }
  }, [isOpen, monitors, initialRegion]);

  if (!isOpen || monitors.length === 0) {
    return null;
  }

  const activeMonitor =
    monitors.find((m) => m.deviceName === selectedDevice) ?? monitors[0];

  const handleMonitorChange = (deviceName: string) => {
    setSelectedDevice(deviceName);
    const mon = monitors.find((m) => m.deviceName === deviceName);
    if (!mon) return;
    const w = Math.max(MIN_REGION, Math.round(mon.width * 0.5));
    const h = Math.max(MIN_REGION, Math.round(mon.height * 0.5));
    setXInput(Math.round((mon.width - w) / 2));
    setYInput(Math.round((mon.height - h) / 2));
    setWInput(w);
    setHInput(h);
  };

  const clientToMonitor = (clientX: number, clientY: number) => {
    const rect = previewRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return { x: 0, y: 0 };
    }
    const relX = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const relY = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    return {
      x: Math.round(relX * activeMonitor.width),
      y: Math.round(relY * activeMonitor.height),
    };
  };

  const clampedPreview = clampValues(
    activeMonitor,
    xInput,
    yInput,
    wInput,
    hInput,
  );
  const leftPct = (clampedPreview.x / Math.max(1, activeMonitor.width)) * 100;
  const topPct = (clampedPreview.y / Math.max(1, activeMonitor.height)) * 100;
  const widthPct =
    (clampedPreview.width / Math.max(1, activeMonitor.width)) * 100;
  const heightPct =
    (clampedPreview.height / Math.max(1, activeMonitor.height)) * 100;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="In-App Region Crop"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl rounded-xl border border-border-strong bg-surface p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Crop className="h-4 w-4 text-accent-hover" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-ink">
              Select Capture Area (Preview Crop)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close region crop modal"
            className="rounded-lg p-1 text-ink-muted hover:bg-surface-hover hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {notice && (
          <p className="mt-3 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-indigo-200">
            {notice}
          </p>
        )}

        {monitors.length > 1 && (
          <div className="mt-3">
            <label
              htmlFor="crop-monitor-select"
              className="text-xs font-medium text-ink-muted"
            >
              Target Display
            </label>
            <select
              id="crop-monitor-select"
              value={activeMonitor.deviceName}
              onChange={(e) => handleMonitorChange(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border-strong bg-canvas px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
            >
              {monitors.map((mon) => (
                <option key={mon.deviceName} value={mon.deviceName}>
                  {mon.friendlyName} ({mon.width}×{mon.height})
                </option>
              ))}
            </select>
          </div>
        )}

        <div
          ref={previewRef}
          onPointerDown={(e) => {
            const pt = clientToMonitor(e.clientX, e.clientY);
            setDragStart(pt);
          }}
          onPointerMove={(e) => {
            if (!dragStart) return;
            const pt = clientToMonitor(e.clientX, e.clientY);
            const rx = Math.min(dragStart.x, pt.x);
            const ry = Math.min(dragStart.y, pt.y);
            const rw = Math.max(MIN_REGION, Math.abs(pt.x - dragStart.x));
            const rh = Math.max(MIN_REGION, Math.abs(pt.y - dragStart.y));
            const next = clampValues(activeMonitor, rx, ry, rw, rh);
            setXInput(next.x);
            setYInput(next.y);
            setWInput(next.width);
            setHInput(next.height);
          }}
          onPointerUp={() => setDragStart(null)}
          className="relative mt-3 aspect-video w-full cursor-crosshair select-none overflow-hidden rounded-lg border border-border-strong bg-canvas"
        >
          {activeMonitor.thumbnailDataUrl ? (
            <img
              src={activeMonitor.thumbnailDataUrl}
              alt={`${activeMonitor.friendlyName} crop preview`}
              className="h-full w-full object-fill opacity-75"
              draggable={false}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-ink-subtle">
              <Monitor className="h-10 w-10" aria-hidden="true" />
            </div>
          )}

          <div
            style={{
              left: `${leftPct}%`,
              top: `${topPct}%`,
              width: `${widthPct}%`,
              height: `${heightPct}%`,
            }}
            className="pointer-events-none absolute border-2 border-accent-hover bg-accent/20"
          />
        </div>

        <div className="mt-4 grid grid-cols-4 gap-2.5">
          <div>
            <label htmlFor="crop-x" className="text-[11px] text-ink-muted">
              X (px)
            </label>
            <input
              id="crop-x"
              type="number"
              min={0}
              max={Math.max(0, activeMonitor.width - MIN_REGION)}
              value={xInput}
              onChange={(e) => setXInput(Number(e.target.value) || 0)}
              className="mt-1 w-full rounded-md border border-border-strong bg-canvas px-2.5 py-1 font-mono text-xs text-ink focus:border-accent focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="crop-y" className="text-[11px] text-ink-muted">
              Y (px)
            </label>
            <input
              id="crop-y"
              type="number"
              min={0}
              max={Math.max(0, activeMonitor.height - MIN_REGION)}
              value={yInput}
              onChange={(e) => setYInput(Number(e.target.value) || 0)}
              className="mt-1 w-full rounded-md border border-border-strong bg-canvas px-2.5 py-1 font-mono text-xs text-ink focus:border-accent focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="crop-w" className="text-[11px] text-ink-muted">
              Width (px)
            </label>
            <input
              id="crop-w"
              type="number"
              min={MIN_REGION}
              max={activeMonitor.width}
              value={wInput}
              onChange={(e) => setWInput(Number(e.target.value) || MIN_REGION)}
              className="mt-1 w-full rounded-md border border-border-strong bg-canvas px-2.5 py-1 font-mono text-xs text-ink focus:border-accent focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="crop-h" className="text-[11px] text-ink-muted">
              Height (px)
            </label>
            <input
              id="crop-h"
              type="number"
              min={MIN_REGION}
              max={activeMonitor.height}
              value={hInput}
              onChange={(e) => setHInput(Number(e.target.value) || MIN_REGION)}
              className="mt-1 w-full rounded-md border border-border-strong bg-canvas px-2.5 py-1 font-mono text-xs text-ink focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border-strong bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-surface-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() =>
              onApply(
                clampValues(activeMonitor, xInput, yInput, wInput, hInput),
              )
            }
            className="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
          >
            Apply Area
          </button>
        </div>
      </div>
    </div>
  );
}
