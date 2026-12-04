import { Clock } from "lucide-react";

interface PlaceholderViewProps {
  title: string;
  milestone: string;
  description: string;
}

export function PlaceholderView({
  title,
  milestone,
  description,
}: PlaceholderViewProps) {
  return (
    <div className="mx-auto max-w-2xl rounded-xl border border-border bg-surface p-8 text-center">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-border-strong bg-surface-elevated text-accent-hover">
        <Clock className="h-5 w-5" aria-hidden="true" />
      </div>
      <span className="mt-4 inline-block rounded-full border border-border-strong bg-canvas px-2.5 py-0.5 font-mono text-[11px] text-ink-muted">
        Planned for {milestone}
      </span>
      <h2 className="mt-3 text-lg font-semibold text-ink">{title}</h2>
      <p className="mt-2 text-sm text-ink-muted">{description}</p>
    </div>
  );
}
