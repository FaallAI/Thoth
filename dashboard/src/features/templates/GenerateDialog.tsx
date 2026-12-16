// Prompt to template: examples over one composer, then what the draft changed from its start.
// Every try starts from the chosen style; the API keeps no conversation and saves nothing.
import { ArrowRight, ArrowUp, Lightbulb, MessagesSquare, Moon, Zap } from "lucide-react";
import { useId, useRef, useState } from "react";

import { TemplatesRequestError, type StyleTemplateView, type TemplatesClient } from "@/api/templates-skills";
import { FormDialog } from "@/components/FormDialog";
import { Note } from "@/components/Note";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

import { PromptComposer, PromptExamples, PromptSetting } from "./PromptComposer";
import { StylePreviewPane } from "./StylePreview";

const PROMPT_LIMIT = 2_000;
/** They ask only for what a template can hold: captions, shots, backgrounds and narration. */
const EXAMPLES = [
  { id: "calm", icon: <Moon /> },
  { id: "fast", icon: <Zap /> },
  { id: "explainer", icon: <Lightbulb /> },
  { id: "comments", icon: <MessagesSquare /> },
] as const;
const caption = "text-xs font-medium text-muted-ink";

type Change = { label: MessageKey; before?: string; after: string };

export function GenerateDialog({ client, projects, projectId, templates, onClose, onUse }: {
  client: Pick<TemplatesClient, "generateTemplate">;
  projects: { project_id: string; name: string }[];
  projectId: string | null;
  templates: StyleTemplateView[];
  onClose: () => void;
  onUse: (template: StyleTemplateView) => void;
}) {
  const { t } = useLocale();
  const composer = useRef<HTMLTextAreaElement>(null);
  const [project, setProject] = useState(
    projects.some((entry) => entry.project_id === projectId) ? projectId! : projects[0]?.project_id ?? "",
  );
  const [base, setBase] = useState("style_a");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [draft, setDraft] = useState<{ template: StyleTemplateView; from?: StyleTemplateView } | null>(null);

  const from = templates.find((entry) => entry.template_id === base);
  const ready = !busy && project !== "" && prompt.trim() !== "";

  async function generate() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const result = await client.generateTemplate(project, prompt.trim(), base);
      setDraft({ template: result.template as StyleTemplateView, from });
    } catch (failure) {
      setError(failure instanceof TemplatesRequestError && failure.code === "style_generate_not_configured" ? "templates.generate.notConfigured" : "templates.generate.failed");
    } finally {
      setBusy(false);
    }
  }

  const examples = EXAMPLES.map(({ id, icon }) => ({
    id, icon, title: t(`templates.generate.example.${id}`), text: t(`templates.generate.example.${id}.prompt`),
  }));
  const drafting = from ? t("templates.generate.drafting", { name: from.name }) : t("templates.generate.busy");
  const previewed = draft?.template ?? from;

  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={t("templates.generate.title")} description={t("templates.generate.description")} className="md:max-w-4xl" initialFocus={composer}>
      <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void generate(); }}>
        <p role="status" className="sr-only">{busy ? drafting : draft ? t("templates.generate.ready") : ""}</p>
        <div className={cn("grid gap-5", previewed && "md:grid-cols-[minmax(0,1fr)_17rem]")}>
          <div className="flex min-w-0 flex-col justify-between gap-5">
            {busy ? (
              <div className="flex flex-col gap-2">
                <p aria-hidden="true" className={caption}>{drafting}</p>
                {EXAMPLES.map(({ id }) => <Skeleton key={id} className="h-11 rounded-lg" />)}
              </div>
            ) : draft ? <Changes {...draft} /> : (
              <PromptExamples examples={examples} prompt={prompt} limit={PROMPT_LIMIT} onPick={(text) => { setPrompt(text); composer.current?.focus(); }} />
            )}
            <div className="flex flex-col gap-2">
              {error && <Note tone="error" role="alert">{t(error)}</Note>}
              {projects.length === 0 && <Note tone="warning">{t("templates.generate.noProject")}</Note>}
              <PromptComposer
                ref={composer}
                label={t("templates.generate.prompt")}
                placeholder={t("templates.generate.placeholder")}
                limit={PROMPT_LIMIT}
                value={prompt}
                onChange={setPrompt}
                onSend={() => void generate()}
                sendHint={t("templates.generate.send")}
                readOnly={busy}
                settings={<>
                  {templates.length > 0 && (
                    <PromptSetting label={t("templates.generate.base")}>
                      <NativeSelect className="flex-1" aria-label={t("templates.generate.base")} value={base} onChange={(event) => setBase(event.target.value)}>
                        {templates.map((entry) => <option key={entry.template_id} value={entry.template_id}>{entry.name}</option>)}
                      </NativeSelect>
                    </PromptSetting>
                  )}
                  {projects.length > 0 && (
                    <PromptSetting label={t("templates.generate.project")}>
                      <NativeSelect className="flex-1" aria-label={t("templates.generate.project")} value={project} onChange={(event) => setProject(event.target.value)}>
                        {projects.map((entry) => <option key={entry.project_id} value={entry.project_id}>{entry.name}</option>)}
                      </NativeSelect>
                    </PromptSetting>
                  )}
                </>}
                action={
                  <Button type="submit" variant={draft ? "outline" : "default"} icon={<ArrowUp aria-hidden="true" />} loading={busy} disabled={!ready}>
                    {t(busy ? "templates.generate.busy" : draft ? "templates.generate.again" : "templates.generate.run")}
                  </Button>
                }
              />
            </div>
          </div>
          {previewed && <StylePreviewPane body={previewed} note={t(draft ? "templates.generate.unsaved" : "templates.generate.start")} />}
        </div>
        {draft && (
          <DialogFooter className="sm:items-center">
            <p className="text-muted-ink sm:mr-auto">{t("templates.generate.next")}</p>
            <Button type="button" disabled={busy} onClick={() => onUse(draft.template)}>{t("templates.generate.save")}</Button>
          </DialogFooter>
        )}
      </form>
    </FormDialog>
  );
}

function Changes({ template, from }: { template: StyleTemplateView; from?: StyleTemplateView }) {
  const { t, number } = useLocale();
  const id = useId();
  if (!from) return null;
  const shown: Record<"captions" | "words" | "longest" | "shortest" | "stability", [MessageKey, (style: StyleTemplateView) => string]> = {
    captions: ["templates.field.captionStyle", (style) => t(`templates.caption.${style.captions.style}` as MessageKey)],
    words: ["templates.field.wordsPerCaption", (style) => number(style.captions.words_per_caption)],
    longest: ["templates.preview.shot", (style) => t("templates.preview.seconds", { seconds: number(style.cuts.max_shot_seconds) })],
    shortest: ["templates.generate.shortest", (style) => t("templates.preview.seconds", { seconds: number(style.cuts.min_shot_seconds ?? 1) })],
    stability: ["templates.generate.stability", (style) => number(style.narration.delivery?.stability ?? 0.48)],
  };
  const beats = Object.keys(template.beats).filter((beat) => JSON.stringify(template.beats[beat]) !== JSON.stringify(from.beats[beat]));
  const rewritten = t("templates.generate.rewritten");
  const changes: Change[] = [
    ...Object.values(shown).map(([label, read]) => ({ label, before: read(from), after: read(template) })).filter((change) => change.before !== change.after),
    ...(beats.length ? [{ label: "templates.field.beats" as const, after: beats.map((beat) => t(`studio.story.beat.${beat}` as MessageKey)).join(", ") }] : []),
    ...(template.narration.starter !== from.narration.starter ? [{ label: "templates.field.starter" as const, after: rewritten }] : []),
    ...(template.narration.delivery?.guide !== from.narration.delivery?.guide ? [{ label: "templates.field.guide" as const, after: rewritten }] : []),
  ];
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className={caption}>{t("templates.generate.changed", { name: from.name })}</h3>
      {changes.length === 0 ? <Note>{t("templates.generate.unchanged")}</Note> : (
        <dl className="divide-y divide-hairline rounded-lg border border-hairline bg-ink/5">
          {changes.map(({ label, before, after }) => (
            <div key={label} className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-3.5 py-2">
              <dt className="text-muted-ink">{t(label)}</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-x-1.5 font-medium text-ink tabular-nums">
                {before && <><span className="font-normal text-muted-ink">{before}</span><ArrowRight aria-hidden="true" className="size-3.5 text-muted-ink" /><span className="sr-only"> {t("templates.generate.to")} </span></>}
                <span>{after}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
