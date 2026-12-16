// A style drawn from its own settings: no render exists for a template, so nothing here claims to be one.
import type { StyleTemplateBody } from "@/api/templates-skills";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

type Look = Pick<StyleTemplateBody, "name" | "captions" | "beats">;

/** The caption looks of the renderer (AdvancedTimelineComposition CAPTION_STYLES), scaled to the picture. */
const CAPTION = {
  boxed: "bottom-[12%] rounded-sm bg-black px-1.5 py-0.5 text-[length:clamp(12px,6cqw,18px)]/tight",
  word_highlight: "bottom-[12%] rounded-sm bg-black/70 px-1.5 py-0.5 text-[length:clamp(12px,7cqw,20px)]/tight font-bold",
  kinetic: "top-1/2 -translate-y-1/2 text-[length:clamp(17px,12cqw,34px)]/none font-extrabold uppercase [text-shadow:0_1px_4px_rgb(0_0_0/0.85)]",
} as const;

function Scene({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 100" preserveAspectRatio="xMidYMid slice" className={cn("absolute inset-0 size-full", className)}>
      <rect width="160" height="100" className="fill-copper" opacity="0.3" />
      <circle cx="88" cy="32" r="10" className="fill-copper" />
      <path d="M0 64 34 44l26 18 24-12 30 16 24-12 22 12v34H0z" className="fill-raised" />
      <path d="M0 82 46 64l36 16 32-10 46 14v16H0z" className="fill-surface" />
    </svg>
  );
}

/** The main beat's background and dim, under the words of one caption. */
export function StyleThumb({ look, className }: { look: Look; className?: string }) {
  const main = look.beats?.main;
  const style = look.captions.style in CAPTION ? look.captions.style as keyof typeof CAPTION : "boxed";
  const words = look.name.trim().split(/\s+/).slice(0, Math.max(1, look.captions.words_per_caption || 1));
  return (
    <div aria-hidden="true" data-caption-style={style} className={cn("@container relative shrink-0 overflow-hidden rounded-lg border border-hairline bg-well", className)}>
      {main?.background === "blur_fill" ? (
        <>
          <Scene className="scale-150 blur-[6px]" />
          <div className="absolute inset-y-0 left-1/2 w-1/2 -translate-x-1/2 overflow-hidden bg-well"><Scene /></div>
        </>
      ) : <Scene />}
      <div className="absolute inset-0 bg-black" style={{ opacity: main?.dim ?? 0 }} />
      <div className="absolute inset-0 px-2">
        <p className={cn("absolute left-1/2 line-clamp-2 w-max max-w-[92%] -translate-x-1/2 text-center text-white [overflow-wrap:anywhere]", CAPTION[style])}>
          {words.map((word, index) => (
            <span key={index} className={style === "word_highlight" && index === 0 ? "text-copper" : undefined}>{index > 0 ? ` ${word}` : word}</span>
          ))}
        </p>
      </div>
    </div>
  );
}

/** The side of a style's form: what the fields add up to. The note says which style this is. */
export function StylePreviewPane({ body, note }: { body: Look & Pick<StyleTemplateBody, "description" | "cuts" | "narration">; note?: string }) {
  const { t, number } = useLocale();
  const facts: [MessageKey, string][] = [
    ["templates.field.captionStyle", t(`templates.caption.${body.captions.style}` as MessageKey)],
    ["templates.field.wordsPerCaption", number(body.captions.words_per_caption)],
    ["templates.preview.shot", t("templates.preview.seconds", { seconds: number(body.cuts.max_shot_seconds) })],
  ];
  return (
    <section aria-label={t("templates.preview")} className="flex min-w-0 flex-col gap-4 self-start rounded-xl border border-hairline bg-well p-3 md:sticky md:top-0">
      <StyleThumb look={body} className="aspect-[4/3] w-full" />
      <div className="flex flex-col gap-1 px-1 [overflow-wrap:anywhere]">
        {note && <p className="text-xs text-muted-ink">{note}</p>}
        <h3 className="font-semibold text-ink">{body.name || t("templates.field.name")}</h3>
        {body.description && <p className="text-muted-ink">{body.description}</p>}
      </div>
      <dl className="flex flex-col gap-2 border-t border-hairline px-1 pt-3">
        {facts.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="shrink-0 text-muted-ink">{t(label)}</dt>
            <dd className="text-right font-medium text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="line-clamp-3 border-t border-hairline px-1 pt-3 text-muted-ink [overflow-wrap:anywhere]">{body.narration.starter}</p>
    </section>
  );
}
