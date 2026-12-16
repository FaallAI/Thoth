// Style templates, installable skills and the gallery (spec 2026-11-29, 6). A workspace edits its
// own templates and skills; built-in styles are duplicated, never edited; nothing reaches the
// gallery without its creator's approval.
import { ChevronRight, Clapperboard, Copy, Download, Ellipsis, Images, LayoutGrid, MessagesSquare, Mic, Package, PenLine, Plus, Sparkles, Trash2, Upload, WandSparkles } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";

import {
  TemplatesRequestError,
  templatesClient,
  type GalleryCandidate,
  type GalleryItem,
  type GalleryKind,
  type GalleryPublishRequest,
  type SkillTarget,
  type StyleGenerateResult,
  type StyleTemplateBody,
  type StyleTemplateView,
  type TemplatesClient,
  type WorkspaceSkill,
} from "@/api/templates-skills";
import { ConfirmDialog, EmptyState, LoadError, Skeleton } from "@/components/Feedback";
import { FormDialog } from "@/components/FormDialog";
import { IconTile, Panel, Tray } from "@/components/Panel";
import { Badge as UiBadge } from "@/components/ui/badge";
import { DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, NativeSelect } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PlainInput } from "@/components/ui/plain";
import { Textarea } from "@/components/ui/textarea";
import type { MessageKey, PluralKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

import { LibraryFrame, NoMatch, type RailItem } from "./LibraryFrame";
import { SLOT_TONE, SlotList } from "./SlotReview";
import { StylePreviewPane, StyleThumb } from "./StylePreview";

type Tab = "templates" | "skills" | "gallery";
const TABS: { id: Tab; label: MessageKey }[] = [
  { id: "templates", label: "templates.tab.templates" },
  { id: "skills", label: "templates.tab.skills" },
  { id: "gallery", label: "templates.tab.gallery" },
];
const BEATS = ["hook", "main", "evidence", "reactions", "footage", "outro"] as const;
const CAPTION_STYLES = ["boxed", "kinetic", "word_highlight"] as const;
const TARGETS: SkillTarget[] = ["narration_script", "planner", "story_assist"];
/** The skill text one AI step's prompt takes (domain/skills.py MAX_SKILL_PROMPT_CHARS). */
const SKILL_BUDGET = 6_000;

/** Names are the person's own words: any length, and they never push the card wider. */
const cardName = "min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]";
/** One beat of the editor: its switch, background and dim. */
const beatRow = "grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_4rem] gap-2 px-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5.5rem] sm:gap-3";
/** As many equal tiles as fit. */
const tiles = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4";

type Props = {
  client?: TemplatesClient;
  me: { platform_admin: boolean; workspace_id: string; scopes?: string[] };
  projects: { project_id: string; name: string }[];
  projectId?: string | null;
  /** Opens the style workshop; with a template id it edits that style. */
  onOpenWorkshop?: (templateId?: string) => void;
};

export function TemplatesPage({ client = templatesClient, me, projects, projectId, onOpenWorkshop }: Props) {
  const { t } = useLocale();
  const [tab, setTab] = useState<Tab>("templates");
  return (
    <section className="flex min-w-0 flex-col">
      <Tabs className="gap-4" value={tab} onValueChange={(value) => { if (value === "templates" || value === "skills" || value === "gallery") setTab(value); }}>
        <TabsList aria-label={t("templates.tabs")}>
          {TABS.map((entry) => <TabsTrigger key={entry.id} value={entry.id}>{t(entry.label)}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="templates">
          {tab === "templates" && <TemplatesTab client={client} canWrite={me.scopes?.some((scope) => scope !== "read") ?? false} projects={projects} projectId={projectId ?? null} onOpenWorkshop={onOpenWorkshop} />}
        </TabsContent>
        <TabsContent value="skills">{tab === "skills" && <SkillsTab client={client} />}</TabsContent>
        <TabsContent value="gallery">{tab === "gallery" && <GalleryTab client={client} me={me} />}</TabsContent>
      </Tabs>
    </section>
  );
}

function Badge({ children }: { children: ReactNode }) {
  return <UiBadge variant="outline" className="text-muted-ink">{children}</UiBadge>;
}

/** The less common actions of one card. */
function CardMenu({ name, children }: { name: string; children: ReactNode }) {
  const { t } = useLocale();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="icon-sm" aria-label={t("templates.more", { name })} />}>
        <Ellipsis aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A list's filter and search. `count` is the footer: the total, or how many of it are shown. */
function useListFilter<T extends string>(all: T, noun: PluralKey) {
  const { t, plural, number } = useLocale();
  const [filter, setFilter] = useState<T>(all);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  return {
    filter, setFilter, query, setQuery,
    clear: () => { setFilter(all); setQuery(""); },
    matches: (...words: (string | null | undefined)[]) => words.join("\n").toLowerCase().includes(needle),
    count: (shown: number, total: number) => (shown === total ? plural(noun, total) : t("templates.shown", { shown: number(shown), total: number(total) })),
  };
}

function Credit({ name }: { name: string }) {
  const { t } = useLocale();
  return <span className="min-w-0 text-xs text-muted-ink [overflow-wrap:anywhere]">{t("gallery.credit", { credit: name })}</span>;
}

/** What went wrong; `warning` is advice that blocks nothing. */
function Notice({ warning = false, children }: { warning?: boolean; children: ReactNode }) {
  return <p role={warning ? "status" : "alert"} className={warning ? "text-sm text-status-waiting" : "text-sm text-status-failed"}>{children}</p>;
}

function codeOf(error: unknown): string | null {
  return error instanceof TemplatesRequestError ? error.code : null;
}

// --- templates --------------------------------------------------------------------------------

function bodyOf(template: StyleTemplateView): StyleTemplateBody {
  const { name, description, rules, beats, cuts, captions, narration } = template;
  // A slot goes back as its source alone; its status and probe belong to the server.
  const slots = Object.fromEntries(Object.entries(template.slots ?? {}).map(([slot, module]) => [slot, { source: module.source }]));
  return { name, description, rules, slots, beats, cuts, captions, narration, origin: template.origin === "prompt" ? "prompt" : "custom" };
}

const SLOT_STATES = ["draft", "failed", "probed", "approved"] as const;
const ORIGINS = [
  { value: "built_in", icon: <Package /> },
  { value: "custom", icon: <PenLine /> },
  { value: "prompt", icon: <WandSparkles /> },
  { value: "gallery", icon: <Images /> },
] as const;
type Origin = "all" | (typeof ORIGINS)[number]["value"];

function TemplatesTab({ client, canWrite, projects, projectId, onOpenWorkshop }: { client: TemplatesClient; canWrite: boolean; projects: Props["projects"]; projectId: string | null; onOpenWorkshop?: Props["onOpenWorkshop"] }) {
  const { t, number } = useLocale();
  const [templates, setTemplates] = useState<StyleTemplateView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [actionFailed, setActionFailed] = useState(false);
  const [editing, setEditing] = useState<{ template: StyleTemplateView; create: boolean } | null>(null);
  const [archiving, setArchiving] = useState<StyleTemplateView | null>(null);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    setFailed(false);
    client.listTemplates().then(setTemplates, () => setFailed(true));
  }, [client, attempt]);

  const add = (template: StyleTemplateView) => setTemplates((list) => [...(list ?? []), template]);
  const replace = (template: StyleTemplateView) =>
    setTemplates((list) => (list ?? []).map((entry) => (entry.template_id === template.template_id ? template : entry)));
  const duplicate = (template: StyleTemplateView) => {
    setActionFailed(false);
    void client.duplicateTemplate(template.template_id).then(add, () => setActionFailed(true));
  };

  const list = useListFilter<Origin>("all", "templates.count");
  const from = (template: StyleTemplateView) => template.origin ?? "built_in";
  const shown = (templates ?? []).filter((template) =>
    (list.filter === "all" || from(template) === list.filter) && list.matches(template.name, template.description, template.creator_credit));
  const rail: RailItem<Origin>[] = [
    { value: "all", label: t("templates.filter.all"), hint: t("templates.hint.all"), icon: <LayoutGrid />, count: templates?.length },
    ...ORIGINS.map(({ value, icon }) => ({
      value, icon, label: t(`templates.origin.${value}`), hint: t(`templates.hint.${value}`), count: templates?.filter((template) => from(template) === value).length,
    })),
  ];

  return (
    <>
      <LibraryFrame
        title={t("templates.title")}
        description={t("templates.subtitle")}
        actions={
          <>
            {onOpenWorkshop && <Button variant="outline" onClick={() => onOpenWorkshop()}>{t("templates.workshop.open")}</Button>}
            <Button icon={<WandSparkles aria-hidden="true" />} onClick={() => setGenerating(true)}>{t("templates.generate.open")}</Button>
          </>
        }
        railLabel={t("templates.rail")}
        rail={rail}
        filter={list.filter}
        onFilter={list.setFilter}
        search={t("templates.search")}
        query={list.query}
        onQuery={list.setQuery}
        count={templates && list.count(shown.length, templates.length)}
      >
        {actionFailed && <Notice>{t("templates.slots.error.failed")}</Notice>}
        {failed ? <LoadError message={t("templates.error.load")} onRetry={() => setAttempt((n) => n + 1)} /> : templates === null ? <Skeleton rows={4} height={112} /> : shown.length === 0 ? <NoMatch onClear={list.clear} /> : (
          <ul aria-label={t("templates.list")} className="flex flex-col gap-2">
            {shown.map((template) => (
              <li key={template.template_id} aria-label={template.name} className="min-w-0 rounded-lg border border-hairline transition-colors hover:bg-raised/40">
                <div className="flex gap-3 p-3 max-sm:flex-col">
                  <StyleThumb look={template} className="h-20 w-32 max-sm:h-32 max-sm:w-full" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className={cardName}>{template.name}</h3>
                      <Badge>{t(`templates.origin.${from(template)}`)}</Badge>
                    </div>
                    {template.description && <p className="text-muted-ink [overflow-wrap:anywhere]">{template.description}</p>}
                    <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                      <UiBadge tone="neutral">{t(`templates.caption.${template.captions.style}` as MessageKey)}</UiBadge>
                      <UiBadge tone="neutral">{t("templates.shot", { seconds: number(template.cuts.max_shot_seconds) })}</UiBadge>
                      {template.creator_credit && <Credit name={template.creator_credit} />}
                      <div className="ml-auto flex gap-2">
                        {template.editable ? (
                          <>
                            <Button variant="outline" size="sm" onClick={() => setEditing({ template, create: false })}>{t("templates.edit")}</Button>
                            <CardMenu name={template.name}>
                              {onOpenWorkshop && <DropdownMenuItem onClick={() => onOpenWorkshop(template.template_id)}><WandSparkles aria-hidden="true" />{t("templates.promptEdit")}</DropdownMenuItem>}
                              <DropdownMenuItem onClick={() => duplicate(template)}><Copy aria-hidden="true" />{t("templates.duplicate")}</DropdownMenuItem>
                              <DropdownMenuItem variant="destructive" onClick={() => setArchiving(template)}><Trash2 aria-hidden="true" />{t("templates.archive")}</DropdownMenuItem>
                            </CardMenu>
                          </>
                        ) : (
                          <Button variant="outline" size="sm" icon={<Copy aria-hidden="true" />} onClick={() => duplicate(template)}>{t("templates.duplicate")}</Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                {template.editable && Object.keys(template.slots ?? {}).length > 0 && (
                  <details className="group border-t border-hairline">
                    <summary className="flex min-h-9 cursor-pointer flex-wrap items-center gap-2 px-3 py-1.5 font-medium text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-copper pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
                      <ChevronRight aria-hidden="true" className="size-4 text-muted-ink transition-transform group-open:rotate-90 motion-reduce:transition-none" />
                      <span>{t("templates.slots")}</span>
                      {SLOT_STATES.map((state) => {
                        const count = Object.values(template.slots ?? {}).filter((slot) => slot.status === state).length;
                        return count > 0 && <UiBadge key={state} tone={SLOT_TONE[state] ?? "neutral"}>{`${t(`templates.slots.status.${state}`)} ${number(count)}`}</UiBadge>;
                      })}
                    </summary>
                    <div className="border-t border-hairline"><SlotList template={template} client={client} canWrite={canWrite} onChanged={replace} /></div>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </LibraryFrame>
      {editing && (
        <TemplateEditor
          client={client}
          template={editing.template}
          create={editing.create}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            if (editing.create) add(saved);
            else replace(saved);
            setEditing(null);
          }}
        />
      )}
      {generating && (
        <GenerateDialog
          client={client}
          projects={projects}
          projectId={projectId}
          templates={templates ?? []}
          onClose={() => setGenerating(false)}
          onUse={(template) => {
            setGenerating(false);
            setEditing({ template: { ...template, editable: true }, create: true });
          }}
        />
      )}
      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={t("templates.archive.title", { name: archiving?.name ?? "" })}
        description={t("templates.archive.body")}
        confirmLabel={t("templates.archive.confirm")}
        danger
        onConfirm={() => {
          const target = archiving;
          if (!target) return;
          void client.archiveTemplate(target.template_id).then(
            () => setTemplates((list) => (list ?? []).filter((entry) => entry.template_id !== target.template_id)),
            () => setActionFailed(true),
          );
        }}
      />
    </>
  );
}

function TemplateEditor({ client, template, create, onClose, onSaved }: {
  client: TemplatesClient;
  template: StyleTemplateView;
  create: boolean;
  onClose: () => void;
  onSaved: (template: StyleTemplateView) => void;
}) {
  const { t } = useLocale();
  const [body, setBody] = useState<StyleTemplateBody>(() => bodyOf(template));
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<StyleTemplateBody>) => setBody((current) => ({ ...current, ...patch }));
  const number = (value: string) => Number(value);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      onSaved(create ? await client.createTemplate(body) : await client.updateTemplate(template.template_id, { ...body, base_revision: template.revision }));
    } catch (failure) {
      setError(codeOf(failure) === "style_revision_conflict" ? "templates.error.conflict" : "templates.error.save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={t(create ? "templates.editor.new" : "templates.editor.edit")} className="md:max-w-4xl">
      <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_17rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <Field label={t("templates.field.name")}>
              <Input  value={body.name} maxLength={120} required onChange={(event) => set({ name: event.target.value })} />
            </Field>
            <Field label={t("templates.field.description")}>
              <Textarea value={body.description ?? ""} maxLength={400} rows={2} onChange={(event) => set({ description: event.target.value })} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("templates.field.captionStyle")}>
                <NativeSelect value={body.captions.style} onChange={(event) => set({ captions: { ...body.captions, style: event.target.value as (typeof CAPTION_STYLES)[number] } })}>
                  {CAPTION_STYLES.map((style) => <option key={style} value={style}>{t(`templates.caption.${style}` as MessageKey)}</option>)}
                </NativeSelect>
              </Field>
              <Field label={t("templates.field.wordsPerCaption")}>
                <Input type="number" min={1} max={8}  value={body.captions.words_per_caption} onChange={(event) => set({ captions: { ...body.captions, words_per_caption: number(event.target.value) } })} />
              </Field>
              <Field label={t("templates.field.maxShot")}>
                <Input type="number" min={1} max={20} step="any"  value={body.cuts.max_shot_seconds} onChange={(event) => set({ cuts: { ...body.cuts, max_shot_seconds: number(event.target.value) } })} />
              </Field>
              <Field label={t("templates.field.minShot")}>
                <Input type="number" min={0.2} max={10} step="any"  value={body.cuts.min_shot_seconds ?? 1} onChange={(event) => set({ cuts: { ...body.cuts, min_shot_seconds: number(event.target.value) } })} />
              </Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-ink">
            <PlainInput type="checkbox" className="size-4 shrink-0 accent-[var(--copper)]" checked={body.cuts.planned ?? true} onChange={(event) => set({ cuts: { ...body.cuts, planned: event.target.checked } })} />
            {t("templates.field.planned")}
          </label>
          <Field label={t("templates.field.starter")}>
            <Textarea value={body.narration.starter} rows={6} maxLength={12_000} required onChange={(event) => set({ narration: { ...body.narration, starter: event.target.value } })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("templates.field.stability")}>
              <Input type="number" min={0} max={1} step="any"  value={body.narration.delivery?.stability ?? 0.48} onChange={(event) => set({ narration: { ...body.narration, delivery: { ...body.narration.delivery!, stability: number(event.target.value) } } })} />
            </Field>
            <Field label={t("templates.field.guide")}>
              <Textarea rows={2} maxLength={600} value={body.narration.delivery?.guide ?? ""} onChange={(event) => set({ narration: { ...body.narration, delivery: { ...body.narration.delivery!, guide: event.target.value } } })} />
            </Field>
        </div>
        <fieldset className="flex min-w-0 flex-col">
          <legend className="mb-2 text-sm font-medium text-ink">{t("templates.field.beats")}</legend>
          <div className="divide-y divide-hairline rounded-lg border border-hairline">
            <div aria-hidden="true" className={`${beatRow} py-2 text-xs text-muted-ink`}>
              <span>{t("templates.field.useColumn")}</span><span>{t("templates.field.backgroundColumn")}</span><span>{t("templates.field.dimColumn")}</span>
            </div>
            {BEATS.map((beat) => {
              const look = body.beats[beat]!;
              const name = t(`studio.story.beat.${beat}` as MessageKey);
              const setLook = (patch: Partial<typeof look>) => set({ beats: { ...body.beats, [beat]: { ...look, ...patch } } });
              return (
                <div key={beat} className={`${beatRow} items-center py-1.5`}>
                  <label className="flex min-h-8 min-w-0 items-center gap-2 text-ink">
                    <PlainInput type="checkbox" aria-label={t("templates.field.beatUse", { beat: name })} className="size-4 shrink-0 accent-[var(--copper)]" checked={look.use ?? true} onChange={(event) => setLook({ use: event.target.checked })} />
                    {name}
                  </label>
                  <NativeSelect aria-label={t("templates.field.background", { beat: name })} value={look.background ?? "none"} onChange={(event) => setLook({ background: event.target.value as "none" | "blur_fill" })}>
                    <option value="none">{t("templates.background.none")}</option>
                    <option value="blur_fill">{t("templates.background.blur_fill")}</option>
                  </NativeSelect>
                  <Input aria-label={t("templates.field.dim", { beat: name })} type="number" min={0} max={0.8} step="any" value={look.dim ?? 0} onChange={(event) => setLook({ dim: number(event.target.value) })} />
                </div>
              );
            })}
          </div>
        </fieldset>
        </div>
        <StylePreviewPane body={body} />
        </div>
        {error && <Notice>{t(error)}</Notice>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={busy}>{t("templates.save")}</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

function GenerateDialog({ client, projects, projectId, templates, onClose, onUse }: {
  client: TemplatesClient;
  projects: Props["projects"];
  projectId: string | null;
  templates: StyleTemplateView[];
  onClose: () => void;
  onUse: (template: StyleTemplateView) => void;
}) {
  const { t } = useLocale();
  const [project, setProject] = useState(
    projects.some((entry) => entry.project_id === projectId) ? projectId! : projects[0]?.project_id ?? "",
  );
  const [base, setBase] = useState("style_a");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [result, setResult] = useState<StyleGenerateResult | null>(null);

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      setResult(await client.generateTemplate(project, prompt.trim(), base));
    } catch (failure) {
      setError(codeOf(failure) === "style_generate_not_configured" ? "templates.generate.notConfigured" : "templates.generate.failed");
    } finally {
      setBusy(false);
    }
  }

  const generated = result?.template as StyleTemplateView | undefined;
  const previewed = generated ?? templates.find((entry) => entry.template_id === base);
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={t("templates.generate.title")} description={t("templates.generate.description")} className="md:max-w-3xl">
      <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void generate(); }}>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_17rem]">
          <div className="flex min-w-0 flex-col gap-4">
            {projects.length === 0 ? <p className="text-sm text-status-waiting">{t("templates.generate.noProject")}</p> : (
              <Field label={t("templates.generate.project")}>
                <NativeSelect value={project} onChange={(event) => setProject(event.target.value)}>
                  {projects.map((entry) => <option key={entry.project_id} value={entry.project_id}>{entry.name}</option>)}
                </NativeSelect>
              </Field>
            )}
            <Field label={t("templates.generate.base")}>
              <NativeSelect value={base} onChange={(event) => setBase(event.target.value)}>
                {templates.map((entry) => <option key={entry.template_id} value={entry.template_id}>{entry.name}</option>)}
              </NativeSelect>
            </Field>
            <Field label={t("templates.generate.prompt")}>
              <Textarea className="min-h-40" maxLength={2_000} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
            </Field>
            {error && <Notice>{t(error)}</Notice>}
          </div>
          {previewed && <StylePreviewPane body={bodyOf(previewed)} />}
        </div>
        <DialogFooter>
          {generated && <Button type="button" variant="outline" onClick={() => onUse(generated)}>{t("templates.generate.save")}</Button>}
          <Button type="submit" disabled={busy || projects.length === 0 || !prompt.trim()}>
            {busy ? t("templates.generate.busy") : t("templates.generate.run")}
          </Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

// --- skills -----------------------------------------------------------------------------------

/** The stages whose enabled skills hold more than the prompt takes: some will be left out. */
function overBudget(skills: WorkspaceSkill[]): SkillTarget[] {
  return TARGETS.filter((target) => {
    const blocks = skills
      .filter((skill) => skill.enabled !== false && (skill.targets ?? []).includes(target))
      .map((skill) => `### Skill: ${skill.name}\n${skill.instructions}`);
    return blocks.join("\n\n").length > SKILL_BUDGET;
  });
}

function skillError(error: unknown): MessageKey {
  const code = codeOf(error);
  if (code === "invalid_skill") return "skills.error.invalid";
  if (code === "skill_duplicate") return "skills.error.duplicate";
  if (code === "skill_limit") return "skills.error.limit";
  return "skills.error.save";
}

const TARGET_ICON: Record<SkillTarget, ReactNode> = {
  narration_script: <Mic />, planner: <Clapperboard />, story_assist: <MessagesSquare />, prompt_edit: <WandSparkles />,
};

function SkillsTab({ client }: { client: TemplatesClient }) {
  const { t } = useLocale();
  const [skills, setSkills] = useState<WorkspaceSkill[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [actionFailed, setActionFailed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [form, setForm] = useState<{ skill: WorkspaceSkill | null } | null>(null);
  const [exported, setExported] = useState<{ name: string; slug: string; markdown: string } | null>(null);
  const [deleting, setDeleting] = useState<WorkspaceSkill | null>(null);

  useEffect(() => {
    setFailed(false);
    client.listSkills().then(setSkills, () => setFailed(true));
  }, [client, attempt]);

  const put = (skill: WorkspaceSkill) =>
    setSkills((list) => {
      const current = list ?? [];
      return current.some((entry) => entry.skill_id === skill.skill_id)
        ? current.map((entry) => (entry.skill_id === skill.skill_id ? skill : entry))
        : [skill, ...current];
    });

  const list = useListFilter<"all" | SkillTarget>("all", "skills.count");
  const shown = (skills ?? []).filter((skill) =>
    (list.filter === "all" || (skill.targets ?? []).includes(list.filter)) && list.matches(skill.name, skill.description, skill.creator_credit));
  const rail: RailItem<"all" | SkillTarget>[] = [
    { value: "all", label: t("skills.filter.all"), hint: t("skills.hint.all"), icon: <LayoutGrid />, count: skills?.length },
    ...TARGETS.map((target) => ({
      value: target, icon: TARGET_ICON[target], label: t(`skills.target.${target}`), hint: t(`skills.hint.${target}` as MessageKey),
      count: skills?.filter((skill) => (skill.targets ?? []).includes(target)).length,
    })),
  ];
  const ways = (
    <>
      <Button variant="outline" icon={<Upload aria-hidden="true" />} onClick={() => setImporting(true)}>{t("skills.import")}</Button>
      <Button icon={<Plus aria-hidden="true" />} onClick={() => setForm({ skill: null })}>{t("skills.new")}</Button>
    </>
  );

  return (
    <>
      <LibraryFrame
        title={t("templates.tab.skills")}
        description={t("skills.subtitle")}
        actions={skills?.length === 0 ? undefined : ways}
        railLabel={t("skills.field.targets")}
        rail={rail}
        filter={list.filter}
        onFilter={list.setFilter}
        search={t("skills.search")}
        query={list.query}
        onQuery={list.setQuery}
        count={skills && list.count(shown.length, skills.length)}
      >
      {actionFailed && <Notice>{t("templates.slots.error.failed")}</Notice>}
      {overBudget(skills ?? []).map((target) => (
        <Notice warning key={target}>{t("skills.budget", { stage: t(`skills.target.${target}` as MessageKey) })}</Notice>
      ))}
      {failed ? <LoadError message={t("skills.error.load")} onRetry={() => setAttempt((n) => n + 1)} /> : skills === null ? <Skeleton rows={4} height={176} className={tiles} /> : skills.length === 0 ? (
        <EmptyState icon={<Sparkles aria-hidden="true" />} text={t("skills.emptyText")} action={<div className="flex flex-wrap justify-center gap-2">{ways}</div>}>{t("skills.empty")}</EmptyState>
      ) : shown.length === 0 ? <NoMatch onClear={list.clear} /> : (
        <ul aria-label={t("skills.list")} className={tiles}>
          {shown.map((skill) => (
            <li key={skill.skill_id} aria-label={skill.name} className="flex min-w-0">
              <Tray className="flex-1">
                <div className="flex flex-1 flex-col gap-3 rounded-lg border border-hairline bg-surface p-4 shadow-xs">
                  <div className="flex items-start justify-between gap-3">
                    <IconTile className="size-10"><Sparkles /></IconTile>
                    <CardMenu name={skill.name}>
                      <DropdownMenuItem onClick={() => void client.getSkill(skill.skill_id).then((view) => setExported({ name: view.name, slug: view.slug, markdown: view.markdown }), () => setActionFailed(true))}>
                        <Download aria-hidden="true" />{t("skills.export")}
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onClick={() => setDeleting(skill)}><Trash2 aria-hidden="true" />{t("skills.delete")}</DropdownMenuItem>
                    </CardMenu>
                  </div>
                  <div className="flex flex-col gap-1">
                    <h3 className={cardName}>{skill.name}</h3>
                    {skill.description && <p className="text-muted-ink [overflow-wrap:anywhere]">{skill.description}</p>}
                    {skill.creator_credit && <Credit name={skill.creator_credit} />}
                  </div>
                  <div className="mt-auto flex flex-wrap gap-1.5">
                    {(skill.targets ?? []).map((target) => (
                      <UiBadge key={target} tone="neutral">{`${t(`skills.target.${target}`)}${target === "prompt_edit" ? ` (${t("skills.parked")})` : ""}`}</UiBadge>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 px-2 py-1.5">
                  <Button variant="outline" size="sm" onClick={() => setForm({ skill })}>{t("skills.edit")}</Button>
                  <Switch
                    aria-label={t("skills.toggle", { name: skill.name })}
                    checked={skill.enabled !== false}
                    onCheckedChange={(enabled) => void client.patchSkill(skill.skill_id, { enabled }).then(put, () => setActionFailed(true))}
                  />
                </div>
              </Tray>
            </li>
          ))}
        </ul>
      )}
      </LibraryFrame>
      {importing && <ImportDialog client={client} onClose={() => setImporting(false)} onImported={(skill) => { put(skill); setImporting(false); }} />}
      {form && <SkillForm client={client} skill={form.skill} onClose={() => setForm(null)} onSaved={(skill) => { put(skill); setForm(null); }} />}
      {exported && (
        <FormDialog open onOpenChange={(open) => !open && setExported(null)} title={t("skills.export.title")}>
          <div className="flex flex-col gap-3">
            <Field label={t("skills.export.text")}>
              <Textarea readOnly rows={10} className="max-h-96 font-mono" value={exported.markdown} />
            </Field>
            <a
              className={buttonVariants({ variant: "outline", className: "self-end" })}
              download={`${exported.slug}.md`}
              href={`data:text/markdown;charset=utf-8,${encodeURIComponent(exported.markdown)}`}
            >
              {t("skills.export.download")}
            </a>
          </div>
        </FormDialog>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("skills.delete.title", { name: deleting?.name ?? "" })}
        description={t("skills.delete.body")}
        confirmLabel={t("skills.delete.confirm")}
        danger
        onConfirm={() => {
          const target = deleting;
          if (!target) return;
          void client.deleteSkill(target.skill_id).then(
            () => setSkills((list) => (list ?? []).filter((entry) => entry.skill_id !== target.skill_id)),
            () => setActionFailed(true),
          );
        }}
      />
    </>
  );
}

/** What the frontmatter says, for the preview only; the server reads the file for real. */
function previewOf(markdown: string): { name: string; targets: string } | null {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  if (head === undefined) return null;
  const value = (key: string) => new RegExp(`^${key}:\\s*(.*)$`, "m").exec(head)?.[1]?.trim().replace(/^["']|["']$/g, "") ?? "";
  return { name: value("name"), targets: value("targets").replace(/[[\]]/g, "") };
}

function ImportDialog({ client, onClose, onImported }: { client: TemplatesClient; onClose: () => void; onImported: (skill: WorkspaceSkill) => void }) {
  const { t } = useLocale();
  const [text, setText] = useState("");
  const [error, setError] = useState<MessageKey | null>(null);
  const preview = previewOf(text);

  async function submit() {
    setError(null);
    try {
      onImported(await client.importSkill(text));
    } catch (failure) {
      setError(skillError(failure));
    }
  }

  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={t("skills.import.title")} description={t("skills.import.empty")}>
      <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <Field label={t("skills.import.file")}>
          <Input type="file" accept=".md,text/markdown,text/plain" onChange={(event) => void event.target.files?.[0]?.text().then(setText)} />
        </Field>
        <Field label={t("skills.import.text")}>
          <Textarea className="max-h-96 font-mono" rows={10} value={text} onChange={(event) => setText(event.target.value)} />
        </Field>
        {preview && (
          <div data-preview className="flex flex-col gap-1 rounded-lg border border-hairline bg-well p-3 [overflow-wrap:anywhere]">
            <p className="text-xs text-muted-ink">{t("skills.import.preview")}</p>
            <p className="text-sm font-medium text-ink">{preview.name}</p>
            {preview.targets && <p className="text-xs text-muted-ink">{preview.targets}</p>}
          </div>
        )}
        {error && <Notice>{t(error)}</Notice>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={!text.trim()}>{t("skills.import.confirm")}</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

function SkillForm({ client, skill, onClose, onSaved }: { client: TemplatesClient; skill: WorkspaceSkill | null; onClose: () => void; onSaved: (skill: WorkspaceSkill) => void }) {
  const { t } = useLocale();
  const [name, setName] = useState(skill?.name ?? "");
  const [description, setDescription] = useState(skill?.description ?? "");
  const [instructions, setInstructions] = useState(skill?.instructions ?? "");
  const [targets, setTargets] = useState<SkillTarget[]>(skill?.targets ?? ["narration_script"]);
  const [error, setError] = useState<MessageKey | null>(null);

  async function submit() {
    setError(null);
    const body = { name, description, instructions, targets: [...TARGETS.filter((target) => targets.includes(target)), ...(skill?.targets ?? []).filter((target) => !TARGETS.includes(target))] };
    // A parked target (prompt_edit) is no longer offered but stays on an installed skill.
    try {
      onSaved(skill ? await client.patchSkill(skill.skill_id, body) : await client.createSkill(body));
    } catch (failure) {
      setError(skillError(failure));
    }
  }

  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={t(skill ? "skills.form.edit" : "skills.form.new")}>
      <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <Field label={t("skills.field.name")}>
          <Input  value={name} maxLength={120} required onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label={t("skills.field.description")}>
          <Input  value={description} maxLength={300} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <fieldset className="flex flex-wrap gap-4">
          <legend className="mb-2 text-sm font-medium text-ink">{t("skills.field.targets")}</legend>
          {TARGETS.map((target) => (
            <label key={target} className="flex items-center gap-2 text-sm text-ink">
              <PlainInput
                type="checkbox"
                className="size-4 shrink-0 accent-[var(--copper)]"
                checked={targets.includes(target)}
                onChange={(event) => setTargets((current) => (event.target.checked ? [...current, target] : current.filter((entry) => entry !== target)))}
              />
              {t(`skills.target.${target}` as MessageKey)}
            </label>
          ))}
        </fieldset>
        <Field label={t("skills.field.instructions")}>
          <Textarea rows={8} maxLength={8_000} required value={instructions} onChange={(event) => setInstructions(event.target.value)} />
        </Field>
        {error && <Notice>{t(error)}</Notice>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={!name.trim() || !instructions.trim() || targets.length === 0}>{t("skills.save")}</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

// --- gallery ----------------------------------------------------------------------------------

const KINDS = [
  { value: "all", icon: <LayoutGrid /> },
  { value: "style_template", icon: <Clapperboard /> },
  { value: "skill", icon: <Sparkles /> },
] as const;

/** A template shows its own look; a skill, the steps that read it. An older entry may carry neither. */
function GalleryArt({ item }: { item: GalleryItem }) {
  const payload = item.payload as { captions?: StyleTemplateBody["captions"]; beats?: StyleTemplateBody["beats"]; targets?: SkillTarget[] };
  if (item.kind === "style_template" && payload.captions?.style) {
    return <StyleThumb look={{ name: item.name, captions: payload.captions, beats: payload.beats ?? {} }} className="h-32 w-full" />;
  }
  const [first, ...rest] = (Array.isArray(payload.targets) ? payload.targets : []).filter((target) => target in TARGET_ICON);
  const side = (target: SkillTarget) => <IconTile className="size-8">{TARGET_ICON[target]}</IconTile>;
  const wire = <span className="w-6 border-t border-dashed border-ink/30" />;
  return (
    <div aria-hidden="true" className="flex h-32 items-center justify-center rounded-lg border border-hairline bg-well bg-[radial-gradient(var(--hairline)_1px,transparent_1px)] bg-[size:8px_8px]">
      {first && <>{side(first)}{wire}</>}
      <IconTile className="size-12 [&_svg]:size-5">{item.kind === "skill" ? <Sparkles /> : <Clapperboard />}</IconTile>
      {rest[0] && <>{wire}{side(rest[0])}</>}
    </div>
  );
}

function GalleryTab({ client, me }: { client: TemplatesClient; me: Props["me"] }) {
  const { t } = useLocale();
  const list = useListFilter<"all" | GalleryKind>("all", "gallery.count");
  const kind = list.filter === "all" ? null : list.filter;
  const [items, setItems] = useState<GalleryItem[] | null>(null);
  const [requests, setRequests] = useState<GalleryPublishRequest[]>([]);
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  const [error, setError] = useState<MessageKey | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    void client.listGallery(kind ?? undefined).then(
      (entries) => { if (current) setItems(entries); },
      () => { if (current) setLoadFailed(true); },
    );
    return () => { current = false; };
  }, [client, kind, reload]);
  useEffect(() => {
    client.listPublishRequests().then(setRequests, () => setRequests([]));
  }, [client]);

  const resetList = () => { setItems(null); setLoadFailed(false); };
  const refreshList = () => { resetList(); setReload((value) => value + 1); };
  const pending = requests.filter((request) => request.status === "pending" && request.source_workspace_id === me.workspace_id);

  function decide(request: GalleryPublishRequest, decision: "approve" | "decline") {
    void client.decidePublishRequest(request.request_id, decision).then(
      (decided) => {
        setRequests((list) => list.map((entry) => (entry.request_id === decided.request_id ? decided : entry)));
        if (decided.status === "approved") refreshList();
      },
      () => setError("gallery.error.decide"),
    );
  }

  const shown = (items ?? []).filter((item) => list.matches(item.name, item.description, item.creator_credit));
  const choose = (next: "all" | GalleryKind) => { if (next !== list.filter) { resetList(); list.setFilter(next); } };

  return (
    <div className="flex flex-col gap-4">
      {pending.length > 0 && (
        <Panel title={t("gallery.pending")} description={t("gallery.pending.body")} aside={<UiBadge tone="waiting">{pending.length}</UiBadge>}>
          <ul className="divide-y divide-hairline text-sm">
            {pending.map((request) => (
              <li key={request.request_id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <IconTile>{request.kind === "skill" ? <Sparkles /> : <Clapperboard />}</IconTile>
                <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-ink"><span>{t("gallery.credit", { credit: request.proposed_credit })}</span><Badge>{t(`gallery.one.${request.kind}`)}</Badge></p>
                  {request.note && <p className="text-muted-ink">{request.note}</p>}
                </div>
                <div className="ml-auto flex gap-2">
                  <Button variant="outline" onClick={() => decide(request, "decline")}>{t("gallery.decline")}</Button>
                  <Button onClick={() => decide(request, "approve")}>{t("gallery.approve")}</Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <LibraryFrame
        title={t("gallery.list")}
        description={t("gallery.subtitle")}
        railLabel={t("gallery.rail")}
        rail={KINDS.map(({ value, icon }) => ({ value, icon, label: t(`gallery.kind.${value}`), hint: t(`gallery.hint.${value}`) }))}
        filter={list.filter}
        onFilter={choose}
        search={t("gallery.search")}
        query={list.query}
        onQuery={list.setQuery}
        count={items && list.count(shown.length, items.length)}
      >
        {error && <Notice>{t(error)}</Notice>}
        {loadFailed ? (
          <LoadError message={t("gallery.error.load")} onRetry={refreshList} />
        ) : items === null ? <Skeleton rows={4} height={240} className={tiles} /> : items.length === 0 ? (
          <EmptyState icon={<Images aria-hidden="true" />} text={t("gallery.emptyText")}>{t("gallery.empty")}</EmptyState>
        ) : shown.length === 0 ? <NoMatch onClear={() => { choose("all"); list.setQuery(""); }} /> : (
          <ul aria-label={t("gallery.list")} className={tiles}>
            {shown.map((item) => (
              <li key={item.gallery_id} aria-label={item.name} className="flex min-w-0">
                <Tray className="flex-1">
                  <GalleryArt item={item} />
                  <div className="flex flex-1 flex-col gap-1 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className={cardName}>{item.name}</h3>
                      <Badge>{t(`gallery.one.${item.kind}`)}</Badge>
                    </div>
                    {item.description && <p className="text-muted-ink [overflow-wrap:anywhere]">{item.description}</p>}
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
                      <Credit name={item.creator_credit} />
                      {installed.has(item.gallery_id) ? <UiBadge role="status" tone="done">{t("gallery.installed")}</UiBadge> : (
                        <Button
                          variant="outline"
                          size="sm"
                          icon={<Download aria-hidden="true" />}
                          onClick={() => void client.installGalleryItem(item.gallery_id).then(
                            () => setInstalled((done) => new Set(done).add(item.gallery_id)),
                            () => setError("gallery.error.install"),
                          )}
                        >
                          {t("gallery.install")}
                        </Button>
                      )}
                    </div>
                  </div>
                </Tray>
              </li>
            ))}
          </ul>
        )}
      </LibraryFrame>
      {me.platform_admin && <AdminReview client={client} />}
    </div>
  );
}

function AdminReview({ client }: { client: TemplatesClient }) {
  const { t } = useLocale();
  const [candidates, setCandidates] = useState<GalleryCandidate[] | null>(null);
  const [credits, setCredits] = useState<Record<string, string>>({});
  const [asked, setAsked] = useState<Record<string, GalleryPublishRequest["status"]>>({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [loadError, setLoadError] = useState<"gallery.error.adminAccess" | "gallery.error.adminLoad" | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    void client.listCandidates().then(
      (entries) => { if (current) setCandidates(entries); },
      (failure) => {
        if (!current) return;
        const restricted = failure instanceof TemplatesRequestError && (failure.status === 401 || failure.status === 403);
        setLoadError(restricted ? "gallery.error.adminAccess" : "gallery.error.adminLoad");
      },
    );
    return () => { current = false; };
  }, [client, reload]);

  function request(candidate: GalleryCandidate) {
    setError(null);
    const credit = (credits[candidate.item_id] ?? "").trim();
    void client.requestPublish({
      kind: candidate.kind,
      source_workspace_id: candidate.source_workspace_id,
      source_item_id: candidate.item_id,
      proposed_credit: credit,
    }).then(
      (made) => setAsked((done) => ({ ...done, [candidate.item_id]: made.status })),
      (failure) => setError(codeOf(failure) === "style_has_code" ? "gallery.error.styleHasCode" : "gallery.error.adminRequest"),
    );
  }

  return (
    <Panel title={t("gallery.admin")} description={t("gallery.admin.body")}>
      <div className="divide-y divide-hairline text-sm">
      {error && <div className="px-4 py-3"><Notice>{t(error)}</Notice></div>}
      {loadError ? (
        loadError === "gallery.error.adminAccess" ? (
          <p role="alert" className="flex flex-wrap items-center gap-3 px-4 py-3 text-status-waiting">
            {t(loadError)}
            <Link className="underline" to="/login?next=%2Ftemplates">{t("signin.back")}</Link>
          </p>
        ) : (
          <div className="p-3"><LoadError message={t(loadError)} onRetry={() => { setLoadError(null); setReload((value) => value + 1); }} /></div>
        )
      ) : candidates === null ? <Skeleton rows={2} className="p-3" /> : candidates.map((candidate) => (
        <div key={`${candidate.kind}:${candidate.source_workspace_id}:${candidate.item_id}`} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <IconTile>{candidate.kind === "skill" ? <Sparkles /> : <Clapperboard />}</IconTile>
          <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
            <p className="flex flex-wrap items-center gap-2 font-medium text-ink"><span>{candidate.name}</span><Badge>{t(`gallery.one.${candidate.kind}`)}</Badge></p>
            <p className="text-xs text-muted-ink">{candidate.source_workspace_id}</p>
          </div>
          {asked[candidate.item_id] ? (
            <UiBadge role="status" tone="done">{t(asked[candidate.item_id] === "approved" ? "gallery.admin.published" : "gallery.admin.requested")}</UiBadge>
          ) : (
            <>
              <Input
                aria-label={t("gallery.admin.credit", { name: candidate.name })}
                placeholder={t("gallery.admin.creditHint")}
                className="sm:w-44"
                maxLength={120}
                value={credits[candidate.item_id] ?? ""}
                onChange={(event) => setCredits((all) => ({ ...all, [candidate.item_id]: event.target.value }))}
              />
              <Button variant="outline" disabled={!(credits[candidate.item_id] ?? "").trim()} onClick={() => request(candidate)}>
                {t("gallery.admin.request")}
              </Button>
            </>
          )}
        </div>
      ))}
      </div>
    </Panel>
  );
}
