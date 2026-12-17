import {
  Camera,
  Film,
  Layers,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import deskLapseLogo from "../assets/desklapse_logo.png";
import type { CaptureStats, ExportStatus } from "../lib/tauri";

export type NavTab = "capture" | "export" | "gif" | "combine" | "diagnostics";

interface NavRailProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  captureStats: CaptureStats;
  exportStatus: ExportStatus;
}

interface NavItem {
  id: NavTab;
  shortLabel: string;
  label: string;
  title: string;
  icon: typeof Camera;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "capture",
    shortLabel: "Cap",
    label: "Capture",
    title: "Capture",
    icon: Camera,
  },
  {
    id: "export",
    shortLabel: "Exp",
    label: "Export",
    title: "Export",
    icon: Film,
  },
  {
    id: "gif",
    shortLabel: "GIF",
    label: "GIF Converter",
    title: "GIF Converter (M3)",
    icon: Sparkles,
  },
  {
    id: "combine",
    shortLabel: "Join",
    label: "Combine Videos",
    title: "Combine Videos (M4)",
    icon: Layers,
  },
  {
    id: "diagnostics",
    shortLabel: "Cfg",
    label: "Settings & Diagnostics",
    title: "Settings & Diagnostics",
    icon: SlidersHorizontal,
  },
];

export function NavRail({
  activeTab,
  onSelectTab,
  captureStats,
  exportStatus,
}: NavRailProps) {
  const { state } = captureStats;
  const isIdle = state === "idle";
  const isCapturing = state === "capturing";
  const isPaused = state === "paused";
  const isCountdown = state === "countdown";
  const isScheduled = state === "scheduled";
  const isWaiting =
    state === "waitingForDisplay" || state === "waitingForWindow";
  const isHibernating = state === "hibernating";

  const dotColors = isCapturing
    ? "animate-pulse bg-rec shadow-[0_0_8px_rgba(255,59,48,0.9)]"
    : isPaused || isWaiting
      ? "bg-warn"
      : isCountdown || isScheduled
        ? "animate-pulse bg-ink"
        : isHibernating
          ? "bg-ink-muted"
          : "bg-ok";

  const shortStatus = isCapturing
    ? "REC"
    : isPaused
      ? "PAUSE"
      : isCountdown
        ? `${captureStats.countdownRemainingSec ?? 0}s`
        : isScheduled
          ? "ARM"
          : isWaiting
            ? "WAIT"
            : isHibernating
              ? "HIB"
              : "v0.8";

  const statusTextClass = isCapturing
    ? "text-red-300 font-bold"
    : isPaused || isWaiting
      ? "text-amber-300 font-semibold"
      : isCountdown || isScheduled || isHibernating
        ? "text-ink font-semibold"
        : "text-ink-subtle";

  const fullStateLabel = isCapturing
    ? "Recording"
    : isPaused
      ? "Paused"
      : isCountdown
        ? `Starting in ${captureStats.countdownRemainingSec ?? 0}s`
        : isScheduled
          ? "Scheduled"
          : isWaiting
            ? "Waiting"
            : isHibernating
              ? "Hibernating"
              : "";

  const isExportRunning =
    exportStatus.state === "preparing" || exportStatus.state === "encoding";
  const exportFullLabel =
    exportStatus.state === "preparing"
      ? "Exporting..."
      : `Exporting ${Math.round(exportStatus.percent)}%`;

  return (
    <aside className="flex w-14 shrink-0 flex-col items-center justify-between border-r border-border bg-surface py-3">
      <div className="flex flex-col items-center gap-3.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-strong bg-surface-elevated">
          <img
            src={deskLapseLogo}
            alt="DeskLapse logo"
            className="h-[19px] w-auto select-none object-contain"
          />
        </div>

        <nav
          aria-label="Primary Navigation"
          className="flex flex-col items-center gap-1.5"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                title={item.title}
                aria-current={active ? "page" : undefined}
                onClick={() => onSelectTab(item.id)}
                className={`flex h-[38px] w-[38px] flex-col items-center justify-center gap-0.5 rounded-lg border text-[8.5px] font-semibold transition-colors ${
                  active
                    ? "border-accent bg-accent text-accent-ink"
                    : "border-transparent text-ink-subtle hover:bg-surface-hover hover:text-ink"
                }`}
              >
                <Icon className="h-[15px] w-[15px]" aria-hidden="true" />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col items-center gap-2">
        {isExportRunning && (
          <button
            type="button"
            title={exportFullLabel}
            onClick={() => onSelectTab("export")}
            className="flex flex-col items-center gap-0.5 rounded-md border border-border-strong bg-surface-elevated px-1.5 py-1 font-mono text-[9px] font-semibold text-ink transition-colors hover:bg-surface-hover"
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink" />
            <span className="tabular-nums">
              {exportStatus.state === "preparing"
                ? "..."
                : `${Math.round(exportStatus.percent)}%`}
            </span>
            <span className="sr-only">{exportFullLabel}</span>
          </button>
        )}

        <div
          title={isIdle ? "DeskLapse v0.8.0" : fullStateLabel}
          className="flex flex-col items-center gap-1.5"
        >
          <span className={`h-2 w-2 rounded-full ${dotColors}`} />
          <span
            className={`font-mono text-[9px] tabular-nums ${statusTextClass}`}
          >
            {shortStatus}
          </span>
          {!isIdle && <span className="sr-only">{fullStateLabel}</span>}
        </div>
      </div>
    </aside>
  );
}
