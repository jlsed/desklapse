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

interface TopBarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  captureStats: CaptureStats;
  exportStatus: ExportStatus;
}

interface NavItem {
  id: NavTab;
  label: string;
  badge?: string;
  icon: typeof Camera;
}

const NAV_ITEMS: NavItem[] = [
  { id: "capture", label: "Capture", icon: Camera },
  { id: "export", label: "Export", icon: Film },
  { id: "gif", label: "GIF Converter", badge: "M3", icon: Sparkles },
  { id: "combine", label: "Combine Videos", badge: "M4", icon: Layers },
  {
    id: "diagnostics",
    label: "Settings & Diagnostics",
    icon: SlidersHorizontal,
  },
];

export function TopBar({
  activeTab,
  onSelectTab,
  captureStats,
  exportStatus,
}: TopBarProps) {
  const { state } = captureStats;
  const isIdle = state === "idle";
  const isCapturing = state === "capturing";
  const isPaused = state === "paused";
  const isCountdown = state === "countdown";
  const isScheduled = state === "scheduled";
  const isWaiting =
    state === "waitingForDisplay" || state === "waitingForWindow";
  const isHibernating = state === "hibernating";

  const pillColors = isCapturing
    ? "border-rec/40 bg-rec-soft/70 text-red-200"
    : isPaused || isWaiting
      ? "border-warn/40 bg-amber-950/40 text-amber-200"
      : "border-accent/40 bg-accent/15 text-indigo-200";

  const dotColors = isCapturing
    ? "animate-pulse bg-rec"
    : isPaused || isWaiting
      ? "bg-warn"
      : isHibernating
        ? "bg-accent-hover"
        : "animate-pulse bg-accent-hover";

  const stateLabel = isCapturing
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

  const rightLabel = isScheduled
    ? (captureStats.nextScheduledStartAt ?? "")
    : `${captureStats.framesCaptured}f`;

  return (
    <header className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-3">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex shrink-0 items-center gap-2">
          <img
            src={deskLapseLogo}
            alt="DeskLapse logo"
            className="h-5 w-auto shrink-0 select-none object-contain"
          />
          <span className="text-xs font-semibold tracking-tight text-ink">
            DeskLapse
          </span>
        </div>

        <span className="h-4 w-px shrink-0 bg-border" aria-hidden="true" />

        <nav
          className="flex items-center gap-1 overflow-x-auto"
          aria-label="Primary Navigation"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? "page" : undefined}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-accent/15 text-ink ring-1 ring-accent/30"
                    : "text-ink-muted hover:bg-surface-hover hover:text-ink"
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${active ? "text-accent-hover" : "text-ink-subtle"}`}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
                {item.badge && (
                  <span className="rounded bg-surface-elevated px-1 py-0.5 font-mono text-[9px] leading-none text-ink-subtle">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {(exportStatus.state === "preparing" ||
          exportStatus.state === "encoding") && (
          <button
            type="button"
            onClick={() => onSelectTab("export")}
            className="flex shrink-0 items-center gap-1.5 rounded-md border border-accent/40 bg-accent/15 px-2 py-0.5 text-[11px] text-indigo-200 transition-colors hover:bg-accent/25"
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-hover" />
            <span className="font-medium">
              {exportStatus.state === "preparing"
                ? "Exporting..."
                : `Exporting ${Math.round(exportStatus.percent)}%`}
            </span>
          </button>
        )}

        {!isIdle && (
          <div
            className={`flex shrink-0 items-center gap-2 rounded-md border px-2 py-0.5 text-[11px] ${pillColors}`}
          >
            <span className="flex items-center gap-1.5 font-medium">
              <span className={`h-1.5 w-1.5 rounded-full ${dotColors}`} />
              {stateLabel}
            </span>
            {rightLabel && (
              <span className="font-mono text-[10px] tabular-nums opacity-90">
                {rightLabel}
              </span>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
