import type { ReactNode } from "react";

interface ObsDockProps {
  title: string;
  headerRight?: ReactNode;
  footer?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

export function ObsDock({
  title,
  headerRight,
  footer,
  className = "",
  bodyClassName = "",
  children,
}: ObsDockProps) {
  return (
    <section
      className={`flex min-h-0 flex-col overflow-hidden rounded-md border border-border bg-surface ${className}`}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface-elevated px-2.5 py-1.5">
        <h2 className="truncate text-[11px] font-semibold tracking-wide text-ink uppercase">
          {title}
        </h2>
        {headerRight && (
          <div className="flex shrink-0 items-center gap-1.5">{headerRight}</div>
        )}
      </div>

      <div className={`min-h-0 flex-1 overflow-y-auto p-2.5 ${bodyClassName}`}>
        {children}
      </div>

      {footer && (
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-t border-border bg-surface-elevated/60 px-2 py-1">
          {footer}
        </div>
      )}
    </section>
  );
}
