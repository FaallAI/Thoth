import { PlainButton, PlainInput } from "@/components/ui/plain";
// ⌘K: go to a page, project or recent run, or switch the language (DESIGN §4; restyle D5).
// Navigation only: full-text search is out of scope (D5).
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { FolderOpen, Languages, Search } from "lucide-react";
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";

import type { Project, WorkflowRun } from "@/api/control-plane";
import { StatusPill } from "@/components/RunProgress";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

export type PaletteLink = { path: string; label: string; icon: ComponentType<{ className?: string }> };

type Item = { id: string; group: string; label: string; lead: ReactNode; run: () => void };

export function CommandPalette({
  pages,
  projects,
  runs,
  onNavigate,
  onProject,
}: {
  pages: PaletteLink[];
  projects: Project[];
  runs: WorkflowRun[];
  onNavigate: (path: string) => void;
  onProject: (id: string) => void;
}) {
  const { locale, setLocale, t } = useLocale();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const items = useMemo(() => {
    const all: Item[] = [
      ...runs.slice(0, 5).map((run) => ({
        id: `run:${run.workflow_id}`,
        group: t("palette.runs"),
        label: run.source.display_url,
        lead: <StatusPill status={run.status} />,
        run: () => onNavigate(`/workflows/${encodeURIComponent(run.workflow_id)}`),
      })),
      ...pages.map(({ path, label, icon: Icon }) => ({
        id: `page:${path}`,
        group: t("palette.pages"),
        label,
        lead: <Icon className="size-4 text-muted-ink" />,
        run: () => onNavigate(path),
      })),
      ...projects.map((project) => ({
        id: `project:${project.project_id}`,
        group: t("palette.projects"),
        label: project.name,
        lead: <FolderOpen className="size-4 text-muted-ink" />,
        run: () => onProject(project.project_id),
      })),
      {
        id: "language",
        group: t("palette.actions"),
        label: t("palette.switchLanguage"),
        lead: <Languages className="size-4 text-muted-ink" />,
        run: () => void setLocale(locale === "en" ? "id" : "en"),
      },
    ];
    const wanted = query.trim().toLowerCase();
    return wanted ? all.filter((item) => item.label.toLowerCase().includes(wanted)) : all;
  }, [runs, pages, projects, query, locale, setLocale, onNavigate, onProject, t]);

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setQuery("");
      setActive(0);
    }
  };
  const choose = (item: Item | undefined) => {
    if (!item) return;
    close(false);
    item.run();
  };

  return (
    <>
      <PlainButton
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-7 items-center gap-2 rounded-lg border border-border bg-ink/5 px-2 text-sm text-muted-ink hover:bg-ink/10 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center lg:w-64"
      >
        <Search aria-hidden="true" className="size-4" />
        <span className="flex-1 truncate text-left max-lg:sr-only">{t("topbar.search")}</span>
        <Kbd aria-hidden="true" className="max-lg:hidden">{mac ? "⌘K" : "Ctrl+K"}</Kbd>
      </PlainButton>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent showCloseButton={false} className="top-[12vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl">
          <DialogTitle className="sr-only">{t("palette.title")}</DialogTitle>
          <div className="flex items-center gap-3 border-b border-hairline px-4 py-3">
            <Search aria-hidden="true" className="size-4 text-muted-ink" />
            <PlainInput
              autoFocus
              aria-label={t("palette.title")}
              placeholder={t("palette.placeholder")}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") setActive((index) => Math.min(index + 1, items.length - 1));
                else if (event.key === "ArrowUp") setActive((index) => Math.max(index - 1, 0));
                else if (event.key === "Enter") choose(items[active]);
                else return;
                event.preventDefault();
              }}
              className="flex-1 border-0 bg-transparent text-sm text-ink outline-none placeholder:text-faint"
            />
          </div>
          <ul role="listbox" aria-label={t("palette.title")} className="max-h-[60vh] overflow-y-auto p-1">
            {items.length === 0 && (
              <li className="px-3 py-6 text-sm text-muted-ink">{t("palette.empty", { query: query.trim() })}</li>
            )}
            {items.map((item, index) => (
              <li key={item.id} role="presentation">
                {(index === 0 || items[index - 1].group !== item.group) && (
                  <p className="px-2 pt-3 pb-1 text-xs font-medium text-muted-ink">{item.group}</p>
                )}
                <PlainButton
                  type="button"
                  role="option"
                  aria-selected={index === active}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(item)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm text-ink pointer-coarse:min-h-11",
                    index === active && "bg-raised",
                  )}
                >
                  {item.lead}
                  <span className="truncate">{item.label}</span>
                </PlainButton>
              </li>
            ))}
          </ul>
          <p className="border-t border-hairline px-4 py-2.5 text-xs text-muted-ink">{t("palette.footer")}</p>
        </DialogContent>
      </Dialog>
    </>
  );
}
