import type { ReactNode } from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** The 40 px strip on top of every region of the editor: its title or tabs, then its own actions. */
export function PanelHead({ title, meta, children }: { title: ReactNode; meta?: ReactNode; children?: ReactNode }) {
  return (
    <div className="studio-panel-head flex min-h-10 shrink-0 items-center gap-2 border-b border-hairline bg-surface px-3">
      {typeof title === "string" ? <h2 className="min-w-0 truncate text-[13px] font-semibold text-ink">{title}</h2> : title}
      {meta ? <span className="min-w-0 truncate font-mono text-xs text-muted-ink tabular-nums">{meta}</span> : null}
      {children ? <div className="ml-auto flex shrink-0 items-center gap-1.5">{children}</div> : null}
    </div>
  );
}

/** Two lists or forms that share one region, as tabs in its head. */
export function PanelTabs<T extends string>({ label, items, selected, onSelect }: {
  label: string;
  items: readonly { id: T; label: ReactNode }[];
  selected: T;
  onSelect: (id: T) => void;
}) {
  return (
    <Tabs value={selected} onValueChange={(value) => onSelect(value as T)} className="-ml-2">
      <TabsList variant="line" aria-label={label} className="p-0 group-data-horizontal/tabs:h-10">
        {items.map((item) => (
          <TabsTrigger key={item.id} value={item.id} className="h-full px-2 text-[13px] group-data-horizontal/tabs:after:bottom-0 after:bg-copper">
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
