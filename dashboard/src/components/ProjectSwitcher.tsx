import { useEffect, useState } from "react";
import { controlPlaneClient, type ControlPlaneClient, type Project } from "@/api/control-plane";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Feather, FolderOpen, Plus } from "lucide-react";
import { ALL_PROJECTS } from "@/lib/active-project";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { FormDialog } from "./FormDialog";
import { DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";

/** Selects the active project for the whole cockpit and creates new ones
 *  inline (no window.prompt/alert — stays inside the design system).
 *  Lifts selection to App so RunForm and ProfileStudio stay project-scoped. */
export function ProjectSwitcher({
  projectId,
  onSelect,
  compact = false,
  onProjectsChanged,
  client = controlPlaneClient,
  allLabel,
}: {
  projectId: string | null;
  onSelect: (id: string | null) => void;
  compact?: boolean;
  onProjectsChanged?: (projects: Project[]) => void;
  client?: Pick<ControlPlaneClient, "listProjects" | "createProject">;
  /** With a label, the menu offers "All projects" first (DESIGN §9). */
  allLabel?: string;
}) {
  const { t } = useLocale();
  const [projects, setProjects] = useState<Project[]>([]);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<MessageKey | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [managing, setManaging] = useState(false);

  useEffect(() => {
    client.listProjects().then(
      (ps) => {
        setProjects(ps);
        onProjectsChanged?.(ps);
        // A remembered project that no longer exists falls back to the first one.
        if (allLabel && projectId === ALL_PROJECTS) return;
        if (ps.length && !ps.some((p) => p.project_id === projectId)) onSelect(ps[0].project_id);
        else if (!ps.length && projectId) onSelect(null);
      },
      () => setError("ps.loadFailed"),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function confirmCreate() {
    const name = newName.trim();
    if (!name) return;
    try {
      const p = await client.createProject(name);
      setProjects((cur) => [...cur, p]);
      onProjectsChanged?.([...projects, p]);
      onSelect(p.project_id);
      setCreating(false);
      setNewName("");
      setError(null);
    } catch {
      // Most commonly a 409 duplicate name — shown inline under the input, never the server's words.
      setError("ps.createFailed");
    }
  }

  const createForm = (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void confirmCreate();
      }}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor="new-project">{t("ps.newName")}</Label>
        <Input id="new-project" value={newName} autoFocus aria-invalid={error === "ps.createFailed" || undefined} onChange={(e) => setNewName(e.target.value)} />
        {error && <p role="alert" className="text-sm text-status-failed">{t(error)}</p>}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => { setCreating(false); setError(null); }}>{t("common.cancel")}</Button>
        <Button type="submit">{t("ps.create")}</Button>
      </DialogFooter>
    </form>
  );
  if (creating && !compact) return createForm;

  return (
    <div className={compact ? "min-w-0" : "flex items-center gap-2"}>
      {!compact && <Label htmlFor="project" className="text-xs text-muted-foreground">{t("project.label")}</Label>}
      <Select open={menuOpen} onOpenChange={setMenuOpen} items={[...(allLabel ? [{ value: ALL_PROJECTS, label: allLabel }] : []), ...projects.map((project) => ({ value: project.project_id, label: project.name }))]} value={projectId ?? null} onValueChange={(v) => v && onSelect(String(v))}>
        <SelectTrigger
          id={compact ? undefined : "project"}
          aria-label={t("project.label")}
          className={compact
            ? "w-full min-w-0 gap-2 overflow-hidden border-transparent bg-transparent p-1.5 font-semibold hover:bg-raised data-[size=default]:h-9 group-data-[rail=true]:size-8 group-data-[rail=true]:p-1 group-data-[rail=true]:data-[size=default]:h-8"
            : "w-44"}
        >
          {compact && (
            <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Feather className="size-3.5" />
            </span>
          )}
          <SelectValue placeholder={t("ps.none")} />
        </SelectTrigger>
        <SelectContent
          align="start"
          alignItemWithTrigger={!compact}
          className={compact ? "min-w-60" : undefined}
          footer={compact && (
            <div className="flex flex-col border-t border-hairline p-1">
              <Button variant="ghost" className="justify-start px-1.5 font-normal" icon={<Plus aria-hidden="true" />} onClick={() => { setMenuOpen(false); setCreating(true); }}>{t("ps.new")}</Button>
              <Button variant="ghost" className="justify-start px-1.5 font-normal" icon={<FolderOpen aria-hidden="true" />} onClick={() => { setMenuOpen(false); setManaging(true); }}>{t("ps.manage")}</Button>
            </div>
          )}
        >
          <SelectGroup>
            {compact && <SelectLabel>{t("project.switch")}</SelectLabel>}
            {allLabel && <SelectItem value={ALL_PROJECTS}>{allLabel}</SelectItem>}
            {projects.map((p) => <SelectItem key={p.project_id} value={p.project_id}>{p.name}</SelectItem>)}
          </SelectGroup>
        </SelectContent>
      </Select>
      {!compact && <Button size="sm" variant="secondary" onClick={() => setCreating(true)}>
        {t("ps.new")}
      </Button>}
      {compact && (
        <>
          <FormDialog open={creating} onOpenChange={setCreating} title={t("ps.new")} description={t("ps.newDescription")} className="sm:max-w-md">{createForm}</FormDialog>
          <FormDialog open={managing} onOpenChange={setManaging} title={t("ps.manage")} description={t("ps.manageDescription")} className="sm:max-w-md">
            <ul className="flex flex-col gap-1">
              {projects.map((project) => (
                <li key={project.project_id}>
                  <Button variant="ghost" className="w-full justify-between" onClick={() => { onSelect(project.project_id); setManaging(false); }}>
                    <span className="truncate">{project.name}</span>
                    <span className="text-xs font-normal text-muted-ink">{t(project.project_id === projectId ? "ps.current" : "project.switch")}</span>
                  </Button>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button icon={<Plus aria-hidden="true" />} onClick={() => { setManaging(false); setCreating(true); }}>{t("ps.new")}</Button>
            </DialogFooter>
          </FormDialog>
        </>
      )}
    </div>
  );
}
