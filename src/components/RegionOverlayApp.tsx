import { useEffect, useState } from "react";
import {
  cancelRegionSelection,
  confirmRegionSelection,
  getOverlayMonitor,
  type MonitorInfo,
} from "../lib/tauri";

interface RegionOverlayAppProps {
  overlayIndex: number;
}

interface DragRect {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

export function RegionOverlayApp({ overlayIndex }: RegionOverlayAppProps) {
  const [monitor, setMonitor] = useState<MonitorInfo | null>(null);
  const [drag, setDrag] = useState<DragRect | null>(null);

  useEffect(() => {
    let active = true;
    void getOverlayMonitor(overlayIndex)
      .then((info) => {
        if (active) setMonitor(info);
      })
      .catch(() => {
        if (active) void cancelRegionSelection();
      });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void cancelRegionSelection();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      active = false;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [overlayIndex]);

  const cssBox = drag
    ? {
        left: Math.min(drag.startX, drag.currX),
        top: Math.min(drag.startY, drag.currY),
        width: Math.abs(drag.currX - drag.startX),
        height: Math.abs(drag.currY - drag.startY),
      }
    : null;

  const toMonitorRegion = (box: NonNullable<typeof cssBox>) => {
    if (!monitor) return null;
    const winW = Math.max(1, window.innerWidth);
    const winH = Math.max(1, window.innerHeight);
    const x = Math.max(0, Math.round((box.left / winW) * monitor.width));
    const y = Math.max(0, Math.round((box.top / winH) * monitor.height));
    const width = Math.max(
      16,
      Math.min(monitor.width - x, Math.round((box.width / winW) * monitor.width)),
    );
    const height = Math.max(
      16,
      Math.min(
        monitor.height - y,
        Math.round((box.height / winH) * monitor.height),
      ),
    );
    return {
      monitorDeviceName: monitor.deviceName,
      monitorFriendlyName: monitor.friendlyName,
      x,
      y,
      width,
      height,
    };
  };

  const mapped = cssBox ? toMonitorRegion(cssBox) : null;

  return (
    <div
      className="relative h-screen w-screen cursor-crosshair select-none overflow-hidden bg-transparent"
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({
          startX: event.clientX,
          startY: event.clientY,
          currX: event.clientX,
          currY: event.clientY,
        });
      }}
      onPointerMove={(event) => {
        if (!drag) return;
        setDrag((prev) =>
          prev
            ? { ...prev, currX: event.clientX, currY: event.clientY }
            : null,
        );
      }}
      onPointerUp={() => {
        if (!cssBox || !monitor) {
          setDrag(null);
          return;
        }
        if (cssBox.width < 8 || cssBox.height < 8) {
          setDrag(null);
          return;
        }
        const region = toMonitorRegion(cssBox);
        setDrag(null);
        if (region) {
          void confirmRegionSelection(region);
        }
      }}
    >
      {!cssBox && (
        <div className="pointer-events-none absolute inset-0 bg-[#0b0d10]/45" />
      )}

      {cssBox && (
        <div
          style={{
            left: cssBox.left,
            top: cssBox.top,
            width: cssBox.width,
            height: cssBox.height,
            boxShadow: "0 0 0 99999px rgba(11, 13, 16, 0.58)",
          }}
          className="pointer-events-none absolute border-2 border-indigo-400 bg-transparent"
        >
          {mapped && (
            <span className="absolute -top-7 left-0 rounded bg-[#12161d]/95 px-2 py-0.5 font-mono text-[11px] font-medium text-white ring-1 ring-indigo-400/50">
              {mapped.width} × {mapped.height}
            </span>
          )}
        </div>
      )}

      <div className="pointer-events-auto absolute top-4 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full border border-[#374154] bg-[#12161d]/90 px-4 py-1.5 text-xs text-[#f3f5f8] shadow-xl backdrop-blur-md">
        <span>
          Drag to select area on{" "}
          <strong className="font-semibold">
            {monitor?.friendlyName ?? "display"}
          </strong>{" "}
          · <span className="text-[#98a2b3]">Esc to cancel</span>
        </span>
        <button
          type="button"
          onClick={() => void cancelRegionSelection()}
          className="rounded-full border border-[#374154] bg-[#181d26] px-2.5 py-0.5 text-[11px] font-medium text-[#f3f5f8] hover:bg-[#202734]"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
