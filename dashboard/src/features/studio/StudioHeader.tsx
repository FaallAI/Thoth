// Studio's head (visual parity §13.2): one bar for the document and where saving stands, one for its
// jobs and views. Whatever does not fit lives in the overflow menu, so neither bar wraps.
import { useEffect, useId, useRef, type ReactNode } from "react";
import { ArrowLeft, Ellipsis } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { useLocale } from "@/lib/locale";

import type { StudioViewport } from "./studio_viewport";

type Props = {
  title: string;
  viewport: StudioViewport;
  onBack: () => void;
  backDisabled: boolean;
  jobs: ReactNode;
  mode?: ReactNode;
  /** The buttons that show and hide the side panels. */
  view?: ReactNode;
  history?: ReactNode;
  save: ReactNode;
  /** Request review: the one primary action. */
  primary?: ReactNode;
  /** The narration status: inline at full desktop, at the top of the menu below it. */
  narration?: ReactNode;
  menu: ReactNode;
  /** A beat needs re-voice: the menu button carries an amber dot. */
  menuAttention?: boolean;
  /** Anything else the header must keep, after the jobs (a compact-screen note). */
  extra?: ReactNode;
};

const BAR = "flex min-w-0 items-center border-b border-hairline bg-surface px-3";

export function StudioHeader({
  title,
  viewport,
  onBack,
  backDisabled,
  jobs,
  mode,
  view,
  history,
  save,
  primary,
  narration,
  menu,
  menuAttention = false,
  extra,
}: Props) {
  const { t } = useLocale();
  const backDescriptionId = useId();
  const desktop = viewport === "compact_desktop" || viewport === "full_desktop";
  const inlineNarration = viewport === "full_desktop";
  const header = useRef<HTMLElement>(null);
  // The menus are native <details>, which close only from their own button: add Escape and a press outside.
  useEffect(() => {
    const close = (event: PointerEvent) => {
      for (const menu of header.current?.querySelectorAll<HTMLDetailsElement>("details[open]") ?? []) {
        if (!menu.contains(event.target as Node)) menu.open = false;
      }
    };
    window.document.addEventListener("pointerdown", close);
    return () => window.document.removeEventListener("pointerdown", close);
  }, []);
  return (
    <header
      ref={header}
      className="studio-topbar relative z-30 shrink-0"
      onKeyDown={(event) => {
        const menu = event.key === "Escape" ? (event.target as Element).closest<HTMLDetailsElement>("details[open]") : null;
        if (!menu) return;
        event.stopPropagation();
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }}
    >
      <div className={`${BAR} h-12 gap-2`}>
        <Button
          variant="ghost"
          className="text-muted-ink"
          onClick={onBack}
          disabled={backDisabled}
          aria-label={t("studio.editor.backLabel")}
          aria-describedby={backDisabled ? backDescriptionId : undefined}
        >
          <ArrowLeft aria-hidden="true" />
          {inlineNarration ? t("studio.editor.back") : null}
        </Button>
        <span id={backDescriptionId} className="sr-only">
          {t("studio.editor.backDisabled")}
        </span>
        <span aria-hidden="true" className="h-5 w-px shrink-0 bg-hairline" />
        <span className={`ml-1 min-w-0 truncate text-sm font-semibold text-ink ${desktop ? "max-w-[28rem] flex-initial" : "flex-1"}`} title={title}>
          {title}
        </span>
        <div className={`flex items-center gap-2 text-xs whitespace-nowrap text-muted-ink ${desktop ? "shrink-0" : "min-w-0 max-w-[45%] truncate"}`}>{save}</div>
        {desktop ? <span aria-hidden="true" className="flex-1" /> : null}
        {history}
        {inlineNarration ? narration : null}
        <details className="relative shrink-0">
          <summary
            aria-label={t("studio.editor.menu")}
            className={buttonVariants({ variant: "outline", size: "icon", className: "relative cursor-pointer list-none focus-visible:outline-2 focus-visible:outline-copper [&::-webkit-details-marker]:hidden" })}
          >
            <Ellipsis aria-hidden="true" />
            {menuAttention ? (
              <span data-testid="menu-attention" aria-hidden="true" className="absolute top-1 right-1 size-2 rounded-full bg-status-waiting" />
            ) : null}
          </summary>
          <div className="absolute top-full right-0 z-40 mt-2 flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-3 rounded-lg border border-hairline bg-popover p-4 text-sm shadow-xl">
            {inlineNarration ? null : narration}
            {menu}
            {viewport === "phone" ? primary : null}
          </div>
        </details>
        {primary && viewport !== "phone" ? <div className="shrink-0 whitespace-nowrap">{primary}</div> : null}
      </div>
      <div className={`${BAR} gap-3 ${desktop ? "h-11" : "h-[52px] overflow-x-auto [scrollbar-width:none]"}`}>
        {jobs}
        {extra}
        <span aria-hidden="true" className="flex-1" />
        {mode}
        {view}
      </div>
    </header>
  );
}
