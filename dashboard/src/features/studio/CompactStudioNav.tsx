import { PlainButton } from "@/components/ui/plain";
import { useLocale } from "@/lib/locale";
import type { StudioEditPane } from "./studio_viewport";

type CompactStudioNavProps = {
  panes: readonly { id: StudioEditPane; label: string }[];
  selected: StudioEditPane;
  onSelect: (pane: StudioEditPane) => void;
};

export function CompactStudioNav({ panes, selected, onSelect }: CompactStudioNavProps) {
  const { t } = useLocale();
  return (
    <nav aria-label={t("studio.pane.navigation")} className="shrink-0 border-b border-hairline bg-surface px-3 py-1.5">
      <div className="flex gap-0.5 rounded-lg bg-muted p-[3px]">
      {panes.map((pane) => (
        <PlainButton
          key={pane.id}
          type="button"
          aria-current={pane.id === selected ? "page" : undefined}
          onClick={() => onSelect(pane.id)}
          className="min-h-11 min-w-0 flex-1 truncate rounded-md border border-transparent px-2 text-sm font-medium text-muted-ink transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-copper aria-[current=page]:border-hairline aria-[current=page]:bg-ink/10 aria-[current=page]:text-ink"
        >
          {pane.label}
        </PlainButton>
      ))}
      </div>
    </nav>
  );
}
