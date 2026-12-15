import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The frame of a run's plan and of its activity: a titled strip, the rows on their own card, a footer strip. */
export function RunPanel({ title, aside, footer, className, children }: {
  title: string;
  aside?: ReactNode;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("min-w-0 rounded-xl border border-hairline bg-raised/50 text-xs/5 text-muted-ink", className)}>
      <header className="flex h-11 items-center gap-2 px-4">
        <h2 id={id} className="min-w-0 truncate text-sm font-semibold text-ink">{title}</h2>
        {aside && <div className="ml-auto shrink-0 tabular-nums">{aside}</div>}
      </header>
      <div className="-mx-px overflow-hidden rounded-xl border border-hairline bg-surface shadow-xs last:-mb-px">{children}</div>
      {footer && <footer className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-2 tabular-nums">{footer}</footer>}
    </section>
  );
}
