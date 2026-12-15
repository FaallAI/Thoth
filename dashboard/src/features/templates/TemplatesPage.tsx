// Style templates, installable skills and the gallery (spec 2026-11-29, 6). A workspace edits its
// own templates and skills; built-in styles are duplicated, never edited; nothing reaches the
// gallery without its creator's approval.
import { Images, Sparkles } from "lucide-react";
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
import { Segmented } from "@/components/ui/segmented";
import { SlotReview } from "./SlotReview";
import { FormDialog } from "@/components/FormDialog";
import { Badge as UiBadge } from "@/components/ui/badge";
import { DialogFooter } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, NativeSelect } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PlainInput } from "@/components/ui/plain";
import { Textarea } from "@/components/ui/textarea";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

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

const row = "flex h-full min-w-0 flex-col gap-3 rounded-xl border border-hairline bg-surface p-4";
/** Names are the person's own words: any length, and they never push the card wider. */
const cardName = "min-w-0 text-sm font-medium text-ink [overflow-wrap:anywhere]";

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

function TemplatesTab({ client, canWrite, projects, projectId, onOpenWorkshop }: { client: TemplatesClient; canWrite: boolean; projects: Props["projects"]; projectId: string | null; onOpenWorkshop?: Props["onOpenWorkshop"] }) {
  const { t } = useLocale();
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

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-ink">{t("templates.subtitle")}</p>
        <div className="flex flex-wrap gap-2">
          {onOpenWorkshop && <Button variant="outline" onClick={() => onOpenWorkshop()}>{t("templates.workshop.open")}</Button>}
          <Button onClick={() => setGenerating(true)}>{t("templates.generate.open")}</Button>
        </div>
      </div>
      {actionFailed && <Notice>{t("templates.slots.error.failed")}</Notice>}
      {failed ? <LoadError message={t("templates.error.load")} onRetry={() => setAttempt((n) => n + 1)} /> : templates === null ? <Skeleton rows={4} height={148} className="grid md:grid-cols-2" /> : (
        <ul aria-label={t("templates.list")} className="grid items-start gap-3 md:grid-cols-2">
          {templates.map((template) => (
            <li key={template.template_id} aria-label={template.name} className={row}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={cardName}>{template.name}</h3>
                <Badge>{t(`templates.origin.${template.origin ?? "built_in"}` as MessageKey)}</Badge>
                {template.creator_credit && <Badge>{t("gallery.credit", { credit: template.creator_credit })}</Badge>}
              </div>
              {template.description && <p className="text-sm text-muted-ink">{template.description}</p>}
              <p className="text-xs text-muted-ink">{t(`templates.caption.${template.captions.style}` as MessageKey)}</p>
              <div className="mt-auto flex flex-wrap gap-2">
                {template.editable && <Button variant="outline" onClick={() => setEditing({ template, create: false })}>{t("templates.edit")}</Button>}
                {template.editable && onOpenWorkshop && <Button variant="outline" onClick={() => onOpenWorkshop(template.template_id)}>{t("templates.promptEdit")}</Button>}
                <Button variant="outline" onClick={() => { setActionFailed(false); void client.duplicateTemplate(template.template_id).then(add, () => setActionFailed(true)); }}>
                  {t("templates.duplicate")}
                </Button>
                {template.editable && <Button variant="ghost" onClick={() => setArchiving(template)}>{t("templates.archive")}</Button>}
              </div>
              {template.editable && <SlotReview template={template} client={client} canWrite={canWrite} onChanged={replace} />}
            </li>
          ))}
        </ul>
      )}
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
    </div>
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
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={t(create ? "templates.editor.new" : "templates.editor.edit")}>
      <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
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
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium text-ink">{t("templates.field.beats")}</legend>
          {BEATS.map((beat) => {
            const look = body.beats[beat]!;
            const name = t(`studio.story.beat.${beat}` as MessageKey);
            const setLook = (patch: Partial<typeof look>) => set({ beats: { ...body.beats, [beat]: { ...look, ...patch } } });
            return (
              <div key={beat} className="grid items-end gap-3 rounded-lg border border-hairline p-3 sm:grid-cols-3">
                <label className="flex min-h-8 items-center gap-2 text-sm text-ink">
                  <PlainInput type="checkbox" className="size-4 shrink-0 accent-[var(--copper)]" checked={look.use ?? true} onChange={(event) => setLook({ use: event.target.checked })} />
                  {t("templates.field.beatUse", { beat: name })}
                </label>
                <Field label={t("templates.field.background", { beat: name })}>
                  <NativeSelect value={look.background ?? "none"} onChange={(event) => setLook({ background: event.target.value as "none" | "blur_fill" })}>
                    <option value="none">{t("templates.background.none")}</option>
                    <option value="blur_fill">{t("templates.background.blur_fill")}</option>
                  </NativeSelect>
                </Field>
                <Field label={t("templates.field.dim", { beat: name })}>
                  <Input type="number" min={0} max={0.8} step="any"  value={look.dim ?? 0} onChange={(event) => setLook({ dim: number(event.target.value) })} />
                </Field>
              </div>
            );
          })}
        </fieldset>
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
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={t("templates.generate.title")} description={t("templates.generate.description")}>
      <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void generate(); }}>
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
          <Textarea rows={4} maxLength={2_000} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
        </Field>
        {error && <Notice>{t(error)}</Notice>}
        {generated && (
          <div className="flex flex-col gap-1 rounded-lg border border-hairline bg-well p-3 [overflow-wrap:anywhere]">
            <p className="text-sm font-medium text-ink">{generated.name}</p>
            {generated.description && <p className="text-sm text-muted-ink">{generated.description}</p>}
            <p className="text-xs text-muted-ink">{t(`templates.caption.${generated.captions.style}` as MessageKey)}</p>
            <p className="line-clamp-3 text-sm text-muted-ink">{generated.narration.starter}</p>
          </div>
        )}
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

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-ink">{t("skills.subtitle")}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setImporting(true)}>{t("skills.import")}</Button>
          <Button onClick={() => setForm({ skill: null })}>{t("skills.new")}</Button>
        </div>
      </div>
      {actionFailed && <Notice>{t("templates.slots.error.failed")}</Notice>}
      {overBudget(skills ?? []).map((target) => (
        <Notice warning key={target}>{t("skills.budget", { stage: t(`skills.target.${target}` as MessageKey) })}</Notice>
      ))}
      {failed ? <LoadError message={t("skills.error.load")} onRetry={() => setAttempt((n) => n + 1)} /> : skills === null ? <Skeleton rows={2} height={132} /> : skills.length === 0 ? <EmptyState icon={<Sparkles aria-hidden="true" />}>{t("skills.empty")}</EmptyState> : (
        <ul aria-label={t("skills.list")} className="flex flex-col gap-3">
          {skills.map((skill) => (
            <li key={skill.skill_id} aria-label={skill.name} className={row}>
              <div className="flex items-start gap-3">
                <h3 className={`flex-1 ${cardName}`}>{skill.name}</h3>
                <Switch
                  aria-label={t("skills.toggle", { name: skill.name })}
                  checked={skill.enabled !== false}
                  onCheckedChange={(enabled) => void client.patchSkill(skill.skill_id, { enabled }).then(put, () => setActionFailed(true))}
                />
              </div>
              {skill.description && <p className="text-sm text-muted-ink">{skill.description}</p>}
              <div className="flex flex-wrap gap-2">
                {(skill.targets ?? []).map((target) => (
                  <Badge key={target}>{t(`skills.target.${target}` as MessageKey)}{target === "prompt_edit" && ` (${t("skills.parked")})`}</Badge>
                ))}
                {skill.creator_credit && <Badge>{t("gallery.credit", { credit: skill.creator_credit })}</Badge>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setForm({ skill })}>{t("skills.edit")}</Button>
                <Button
                  variant="outline"
                  onClick={() => void client.getSkill(skill.skill_id).then((view) => setExported({ name: view.name, slug: view.slug, markdown: view.markdown }), () => setActionFailed(true))}
                >
                  {t("skills.export")}
                </Button>
                <Button variant="ghost" onClick={() => setDeleting(skill)}>{t("skills.delete")}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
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
    </div>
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

const KINDS: { kind: GalleryKind | null; label: MessageKey }[] = [
  { kind: null, label: "gallery.kind.all" },
  { kind: "style_template", label: "gallery.kind.style_template" },
  { kind: "skill", label: "gallery.kind.skill" },
];

function GalleryTab({ client, me }: { client: TemplatesClient; me: Props["me"] }) {
  const { t } = useLocale();
  const [kind, setKind] = useState<GalleryKind | null>(null);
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

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-ink">{t("gallery.subtitle")}</p>
      {pending.length > 0 && (
        <section aria-label={t("gallery.pending")} className="flex flex-col gap-3 rounded-xl border border-status-waiting/40 bg-surface p-4">
          <h3 className="text-base font-medium text-ink">{t("gallery.pending")}</h3>
          <p className="text-sm text-muted-ink">{t("gallery.pending.body")}</p>
          {pending.map((request) => (
            <div key={request.request_id} className="flex flex-wrap items-center gap-2 rounded-lg border border-hairline p-3">
              <Badge>{t(`gallery.kind.${request.kind}` as MessageKey)}</Badge>
              <span className="text-sm text-ink">{t("gallery.credit", { credit: request.proposed_credit })}</span>
              {request.note && <span className="min-w-0 flex-1 basis-40 text-sm text-muted-ink">{request.note}</span>}
              <div className="ml-auto flex gap-2">
                <Button onClick={() => decide(request, "approve")}>{t("gallery.approve")}</Button>
                <Button variant="ghost" onClick={() => decide(request, "decline")}>{t("gallery.decline")}</Button>
              </div>
            </div>
          ))}
        </section>
      )}
      <Segmented
        aria-label={t("gallery.list")}
        value={kind ?? "all"}
        onValueChange={(value) => {
          const next = value === "all" ? null : (value as GalleryKind);
          if (next !== kind) { resetList(); setKind(next); }
        }}
        items={KINDS.map((entry) => ({ value: entry.kind ?? "all", label: t(entry.label) }))}
      />
      {error && <Notice>{t(error)}</Notice>}
      {loadFailed ? (
        <LoadError message={t("gallery.error.load")} onRetry={refreshList} />
      ) : items === null ? <Skeleton rows={2} height={132} className="grid md:grid-cols-2" /> : items.length === 0 ? <EmptyState icon={<Images aria-hidden="true" />}>{t("gallery.empty")}</EmptyState> : (
        <ul aria-label={t("gallery.list")} className="grid gap-3 md:grid-cols-2">
          {items.map((item) => (
            <li key={item.gallery_id} aria-label={item.name} className={row}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={cardName}>{item.name}</h3>
                <Badge>{t(`gallery.kind.${item.kind}` as MessageKey)}</Badge>
                <Badge>{t("gallery.credit", { credit: item.creator_credit })}</Badge>
              </div>
              {item.description && <p className="text-sm text-muted-ink">{item.description}</p>}
              {installed.has(item.gallery_id) ? <p role="status" className="mt-auto text-sm text-status-done">{t("gallery.installed")}</p> : (
                <Button
                  variant="outline"
                  className="mt-auto self-start"
                  onClick={() => void client.installGalleryItem(item.gallery_id).then(
                    () => setInstalled((done) => new Set(done).add(item.gallery_id)),
                    () => setError("gallery.error.install"),
                  )}
                >
                  {t("gallery.install")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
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
    <section aria-label={t("gallery.admin")} className="mt-4 flex flex-col gap-3 rounded-xl border border-hairline bg-surface p-4">
      <h3 className="text-base font-medium text-ink">{t("gallery.admin")}</h3>
      <p className="text-sm text-muted-ink">{t("gallery.admin.body")}</p>
      {error && <Notice>{t(error)}</Notice>}
      {loadError ? (
        loadError === "gallery.error.adminAccess" ? (
          <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-status-waiting">
            {t(loadError)}
            <Link className="underline" to="/login?next=%2Ftemplates">{t("signin.back")}</Link>
          </p>
        ) : (
          <LoadError message={t(loadError)} onRetry={() => { setLoadError(null); setReload((value) => value + 1); }} />
        )
      ) : candidates === null ? <Skeleton rows={2} /> : candidates.map((candidate) => (
        <div key={`${candidate.kind}:${candidate.source_workspace_id}:${candidate.item_id}`} className="flex flex-wrap items-center gap-2 rounded-lg border border-hairline p-3">
          <Badge>{t(`gallery.kind.${candidate.kind}` as MessageKey)}</Badge>
          <span className="min-w-0 text-sm text-ink [overflow-wrap:anywhere]">{candidate.name}</span>
          <span className="flex-1 text-xs text-faint">{candidate.source_workspace_id}</span>
          {asked[candidate.item_id] ? (
            <span role="status" className="text-sm text-status-done">{t(asked[candidate.item_id] === "approved" ? "gallery.admin.published" : "gallery.admin.requested")}</span>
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
    </section>
  );
}
