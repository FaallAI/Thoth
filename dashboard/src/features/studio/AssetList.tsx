import { Plus, Search } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { PlainButton } from "@/components/ui/plain";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

/** Search, one action and the kind filter: they stay in view while the list under them scrolls. */
export function AssetTools<T extends string>({ search, query, onQuery, filterLabel, filters, filter, onFilter, children }: {
  search: string;
  query: string;
  onQuery: (query: string) => void;
  filterLabel: string;
  filters: readonly { id: T; label: string }[];
  filter: T;
  onFilter: (id: T) => void;
  /** The action beside the search field. */
  children?: ReactNode;
}) {
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-hairline p-2">
      <div className="flex gap-1.5">
        <InputGroup className="flex-1">
          <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
          <InputGroupInput type="search" aria-label={search} placeholder={search} value={query} onChange={(event) => onQuery(event.target.value)} />
        </InputGroup>
        {children}
      </div>
      <div role="group" aria-label={filterLabel} className="flex flex-wrap gap-0.5 rounded-lg bg-muted p-[3px]">
        {filters.map((item) => (
          <PlainButton
            key={item.id}
            type="button"
            aria-pressed={filter === item.id}
            onClick={() => onFilter(item.id)}
            className="min-h-[26px] flex-auto rounded-md border border-transparent px-1 text-xs font-medium whitespace-nowrap text-muted-ink transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-copper aria-pressed:border-border aria-pressed:bg-ink/10 aria-pressed:text-ink pointer-coarse:min-h-11"
          >
            {item.label}
          </PlainButton>
        ))}
      </div>
    </div>
  );
}

/** One asset in either list: its picture or sound, what it is, whether the draft uses it, and Add. */
export function AssetRow({ name, detail, used, preview, addLabel, adding, onAdd, className, ...row }: {
  name: string;
  detail: string;
  used?: boolean;
  preview: ReactNode;
  addLabel: string;
  adding?: boolean;
  /** Absent on a view-only Timeline. */
  onAdd?: () => void;
} & Omit<ComponentProps<"li">, "children">) {
  const { t } = useLocale();
  return (
    <li {...row} className={cn("flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-raised/60", className)}>
      {preview}
      <div className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[13px] leading-4 font-medium break-words text-ink" title={name}>{name}</span>
        <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-ink">
          <span className="tabular-nums">{detail}</span>
          {used ? <span className="rounded-md bg-raised px-1.5">{t("studio.assets.used")}</span> : null}
        </span>
      </div>
      {onAdd ? (
        <Button type="button" variant="outline" size="icon-sm" className="shrink-0 pointer-coarse:size-11" aria-label={addLabel} title={t("studio.assets.add")} loading={adding} icon={<Plus aria-hidden="true" />} onClick={onAdd} />
      ) : null}
    </li>
  );
}
