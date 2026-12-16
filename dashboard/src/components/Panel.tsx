import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The frame of the blocks: a tinted strip with the title, the content on its own card, a footer strip. */
export function Panel({ title, description, aside, footer, className, children }: {
  title: string;
  description?: string;
  aside?: ReactNode;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("min-w-0 rounded-xl border border-hairline bg-raised/50 text-xs/5 text-muted-ink", className)}>
      <header className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
        <div className="min-w-0 flex-1">
          <h2 id={id} className="truncate text-sm font-semibold text-ink">{title}</h2>
          {description && <p className="text-sm text-muted-ink">{description}</p>}
        </div>
        {aside && <div className="ml-auto shrink-0 tabular-nums">{aside}</div>}
      </header>
      <div className="-mx-px overflow-hidden rounded-xl border border-hairline bg-surface shadow-xs last:-mb-px">{children}</div>
      {footer && <footer className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-2 tabular-nums">{footer}</footer>}
    </section>
  );
}

/** The raised square that carries a row's or a card's icon. */
export function IconTile({ className, children }: { className?: string; children: ReactNode }) {
  return <span aria-hidden="true" className={cn("grid size-9 shrink-0 place-items-center rounded-lg border border-hairline bg-raised text-ink shadow-sm [&_svg]:size-4", className)}>{children}</span>;
}

/** A card inside a thin outer frame; several share one frame. */
export function Tray({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("flex min-w-0 flex-col gap-[3px] rounded-xl border border-hairline bg-raised/50 p-[3px]", className)}>{children}</div>;
}

/** One card in a `Tray`, named by its heading. */
export function TrayCard({ title, aside, className, children }: { title: ReactNode; aside?: ReactNode; className?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("flex min-w-0 flex-1 flex-col rounded-lg border border-hairline bg-surface p-4 text-sm text-ink shadow-xs", className)}>
      <header className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="min-w-0 font-semibold">{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  );
}
