import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

/** One group of settings: a thin header that folds it, and its rows on a card. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="group min-w-0 rounded-xl border border-hairline bg-raised/50">
      <summary className="flex min-h-9 cursor-default list-none items-center gap-2 rounded-xl px-4 focus-visible:outline-2 focus-visible:outline-copper pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="size-4 text-muted-ink transition-transform group-not-open:-rotate-90" />
        <h2 className="text-sm font-medium text-ink">{title}</h2>
      </summary>
      <div className="-mx-px -mb-px divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-surface shadow-xs">{children}</div>
    </details>
  );
}

/** One setting: what it is on the left, its control on the right, stacked on a phone. */
export function SettingsRow({ title, hint, children }: { title?: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start justify-between gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-6">
      <div className="min-w-0">
        {title && <p className="text-sm font-medium text-ink">{title}</p>}
        <p className="text-sm text-muted-ink">{hint}</p>
      </div>
      {children}
    </div>
  );
}
