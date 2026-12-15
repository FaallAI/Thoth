// Where pasted text goes (spec 2026-11-08 §6): the person picks the place, and nothing is placed
// until they do. Text comes from the system clipboard; clips and media never do.
import { useId } from "react";

import { FormDialog } from "@/components/FormDialog";
import { PlainButton } from "@/components/ui/plain";
import { useLocale } from "@/lib/locale";
import type { PasteTarget } from "./timeline_edits";

type Props = {
  text: string;
  targets: { target: PasteTarget; disabled?: boolean; reason?: string }[];
  onPick: (target: PasteTarget) => void;
  onClose: () => void;
};

const choice =
  "w-full rounded-lg border border-hairline px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-raised aria-disabled:cursor-not-allowed aria-disabled:text-muted-ink aria-disabled:hover:bg-transparent";

export function PasteTextDialog({ text, targets, onPick, onClose }: Props) {
  const { t } = useLocale();
  const reasonId = useId();

  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={t("studio.paste.title")} className="sm:max-w-sm">
      <blockquote className="rounded-lg bg-well px-3 py-2 text-muted-ink"><p className="line-clamp-3 [overflow-wrap:anywhere]">{text}</p></blockquote>
      <div className="flex flex-col gap-2">
        {/* A place that does not apply stays in the tab order and says why in words (final review 2026-11-08). */}
        {targets.map(({ target, disabled, reason }) => (
          <PlainButton
            key={target}
            type="button"
            className={choice}
            aria-label={t(`studio.paste.target.${target}`)}
            aria-disabled={disabled || undefined}
            aria-describedby={disabled && reason ? `${reasonId}-${target}` : undefined}
            onClick={() => !disabled && onPick(target)}
          >
            {t(`studio.paste.target.${target}`)}
            {disabled && reason ? (
              <span id={`${reasonId}-${target}`} className="block text-xs text-muted-ink">
                {reason}
              </span>
            ) : null}
          </PlainButton>
        ))}
      </div>
    </FormDialog>
  );
}
