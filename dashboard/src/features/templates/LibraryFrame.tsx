import { Search, SearchX, X } from "lucide-react";
import { useId, type ReactNode } from "react";

import { EmptyState } from "@/components/Feedback";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Segmented } from "@/components/ui/segmented";
import { useLocale } from "@/lib/locale";

export type RailItem<T extends string> = { value: T; label: string; hint: string; icon: ReactNode; count?: number };

/** The library card of all three tabs: a rail of filters beside a searchable list, its count in the footer. */
export function LibraryFrame<T extends string>({ title, description, actions, railLabel, rail, filter, onFilter, search, query, onQuery, count, children }: {
  title: string;
  description: string;
  actions?: ReactNode;
  railLabel: string;
  rail: RailItem<T>[];
  filter: T;
  onFilter: (value: T) => void;
  search: string;
  query: string;
  onQuery: (query: string) => void;
  /** Nothing until the list has loaded. */
  count: string | null;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="@container flex min-w-0 flex-col overflow-hidden rounded-xl border border-hairline bg-surface text-sm shadow-xs">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-hairline px-4 py-4 @4xl:px-5">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id={id} className="text-base font-semibold text-ink">{title}</h2>
          <p className="max-w-prose text-muted-ink">{description}</p>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </header>
      <div className="grid flex-1 content-start @4xl:min-h-96 @4xl:grid-cols-[17rem_minmax(0,1fr)] @4xl:content-stretch">
        <div className="border-hairline p-4 @max-4xl:border-b @4xl:border-r @4xl:p-5">
          <p aria-hidden="true" className="mb-2 text-xs font-medium text-muted-ink @max-4xl:hidden">{railLabel}</p>
          <Segmented
            aria-label={railLabel}
            value={filter}
            onValueChange={onFilter}
            className="bg-transparent p-0 *:min-h-8 *:gap-2 @4xl:w-full @4xl:flex-col @4xl:gap-1 @4xl:*:w-full @4xl:*:justify-start @4xl:*:rounded-lg @4xl:*:px-2.5 @4xl:*:py-2 [&_svg]:size-4"
            items={rail.map((item) => ({
              value: item.value,
              label: (
                <>
                  <span aria-hidden="true" className="grid place-items-center @4xl:size-9 @4xl:shrink-0 @4xl:rounded-lg @4xl:border @4xl:border-hairline @4xl:bg-raised @4xl:text-ink">{item.icon}</span>
                  <span className="flex min-w-0 flex-col text-left">
                    <span className="@4xl:text-ink">{item.label}</span>{" "}
                    <span className="text-xs font-normal whitespace-normal text-muted-ink @max-4xl:hidden">{item.hint}</span>
                  </span>
                  {item.count !== undefined && <span aria-hidden="true" className="text-xs text-muted-ink tabular-nums @4xl:ml-auto">{item.count}</span>}
                </>
              ),
            }))}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4 p-4 @4xl:p-5">
          <div role="search">
            <InputGroup>
              <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
              <InputGroupInput type="search" aria-label={search} placeholder={search} value={query} onChange={(event) => onQuery(event.target.value)} />
            </InputGroup>
          </div>
          {children}
        </div>
      </div>
      {count && <footer aria-live="polite" className="border-t border-hairline bg-raised/50 px-4 py-3 text-muted-ink tabular-nums @4xl:px-5">{count}</footer>}
    </section>
  );
}

/** The list has items, but none passes the search and the filter. */
export function NoMatch({ onClear }: { onClear: () => void }) {
  const { t } = useLocale();
  return (
    <EmptyState icon={<SearchX aria-hidden="true" />} action={<Button variant="outline" icon={<X aria-hidden="true" />} onClick={onClear}>{t("common.clearFilters")}</Button>}>
      {t("templates.noMatch")}
    </EmptyState>
  );
}
