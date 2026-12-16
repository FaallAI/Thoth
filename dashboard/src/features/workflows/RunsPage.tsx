// Runs (DESIGN §8.1): metrics when real, filters kept in the URL, and live rows.
import { FolderOpen, Link2, Plus, Search, SearchX, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

import type { ControlPlaneClient, Project, RunMetrics, RunStatus, WorkflowRun } from "@/api/control-plane";
import { PageActions } from "@/components/PageActions";
import { PlatformIcon } from "@/components/PlatformIcon";
import { SegmentedStageBar, StatusPill } from "@/components/RunProgress";
import { Button } from "@/components/ui/button";
import { EmptyState, LoadError, MetricStrip, MetricTile, Skeleton } from "@/components/Feedback";
import { FilterBar } from "@/components/FilterBar";
import { NativeSelect } from "@/components/ui/field";
import { Segmented } from "@/components/ui/segmented";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton as SkeletonBar } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ALL_PROJECTS } from "@/lib/active-project";
import { formatClock, messages, type MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { displayHost, PLATFORM_NAMES, PLATFORMS } from "@/lib/platforms";
import { stepText } from "@/lib/steps";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

import { NewRunDialog, type NewRunClient } from "./NewRunDialog";

export type RunsClient = NewRunClient & Pick<ControlPlaneClient, "listRuns" | "runMetrics" | "moveWorkflow" | "cardUrl">;

/** The status tabs and the run statuses each one lists. */
const TABS = {
  all: [],
  running: ["queued", "running", "unknown"],
  waiting: ["awaiting_approval"],
  done: ["succeeded"],
  failed: ["failed"],
} satisfies Record<string, RunStatus[]>;
type Tab = keyof typeof TABS;
const ACTIVE = new Set<RunStatus>(["queued", "running", "awaiting_approval", "unknown"]);
/** Live rows refresh on this beat; the open run itself polls every second. */
const REFRESH_MS = 5_000;

function stageName(t: (key: MessageKey) => string, id: string, fallback = id): string {
  const key = `stage.${id}`;
  return key in messages.en ? t(key as MessageKey) : fallback;
}

function RunRow({
  run,
  client,
  now,
  projects,
  allProjects,
  onMove,
}: {
  run: WorkflowRun;
  client: RunsClient;
  now: Date;
  projects: Project[];
  allProjects: boolean;
  onMove: (workflowId: string, projectId: string) => void;
}) {
  const { locale, t, day } = useLocale();
  const stages = run.stages ?? [];
  const title = run.title || run.source.display_url;
  const time = (iso: string) =>
    new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
      new Date(iso),
    );
  const failed = stages.find((stage) => stage.status === "failed");
  const running = stages.find((stage) => stage.status === "running");
  let line: string | null = null;
  if (run.status === "awaiting_approval") {
    // The subject stop waits inside footage (spec 2026-11-15, 10.12); other stops at the review.
    const waiting = stages.find((stage) => stage.status === "waiting");
    line = t("runs.row.waitingSince", {
      stage: stageName(t, waiting?.id ?? "approval", waiting?.label),
      time: time(waiting?.waiting_since ?? run.updated_at),
    });
  } else if (run.status === "failed" && failed) {
    line = t("runs.row.failedAt", { stage: stageName(t, failed.id, failed.label) });
  } else if (running) {
    const step = run.current_step ? stepText(locale, run.current_step) : null;
    line = [stageName(t, running.id, running.label), step].filter(Boolean).join(" · ");
  }
  const seconds = (new Date(ACTIVE.has(run.status) ? now : run.updated_at).getTime() - new Date(run.created_at).getTime()) / 1_000;
  const project = projects.find((item) => item.project_id === run.project_id);
  return (
    <TableRow className="group relative text-[13px] max-md:grid max-md:gap-1.5 max-md:p-3">
      <TableCell className="pl-4 max-md:order-2 max-md:p-0 max-md:pl-13">
        <StatusPill status={run.history_expired ? "expired" : run.status} />
      </TableCell>
      <TableCell className="whitespace-normal max-md:min-w-0 max-md:p-0">
        <div className="flex min-w-0 items-center gap-3">
          {run.has_post_card ? (
            <img src={client.cardUrl(run.workflow_id, "post")} alt="" className="size-10 shrink-0 rounded-lg bg-well object-cover object-top" />
          ) : (
            <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-raised text-muted-ink">
              <PlatformIcon platform={run.source.platform} />
            </span>
          )}
          <div className="min-w-0">
            <Link
              to={`/workflows/${encodeURIComponent(run.workflow_id)}`}
              title={title}
              className="block truncate text-sm font-medium text-ink group-hover:underline after:absolute after:inset-0"
            >
              {title}
            </Link>
            <p className="text-xs text-muted-ink max-md:break-words md:truncate">
              {displayHost(run.source.display_url)}
              {line && (
                <span className={cn(run.status === "failed" ? "text-status-failed" : run.status === "awaiting_approval" && "text-status-waiting")}>
                  {" · "}
                  {line}
                </span>
              )}
            </p>
          </div>
        </div>
      </TableCell>
      <TableCell className="text-muted-ink max-lg:hidden">
        <PlatformIcon platform={run.source.platform} label />
      </TableCell>
      {allProjects && (
        <TableCell className="relative z-10 whitespace-normal text-ink [overflow-wrap:anywhere] max-lg:hidden">
          {project ? (
            project.name
          ) : (
            <NativeSelect
              aria-label={t("runs.row.moveLabel", { name: title })}
              defaultValue=""
              onChange={(event) => event.target.value && onMove(run.workflow_id, event.target.value)}
            >
              <option value="">{t("runs.row.move")}</option>
              {projects.map((item) => (
                <option key={item.project_id} value={item.project_id}>
                  {item.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </TableCell>
      )}
      <TableCell className="max-lg:hidden">{stages.length > 0 && <SegmentedStageBar stages={stages} className="flex w-full [&>span]:w-auto [&>span]:flex-1" />}</TableCell>
      <TableCell className="text-muted-ink max-md:hidden">{day(run.created_at)}</TableCell>
      <TableCell className="pr-4 text-right font-mono text-xs text-muted-ink max-md:hidden">
        {run.status === "awaiting_approval" ? "–" : formatClock(seconds)}
      </TableCell>
    </TableRow>
  );
}

/** The run list of one project, or of all of them with a Project column (DESIGN §5.5). */
export function RunsPage({
  client,
  projectId,
  projects,
  onRuns,
}: {
  client: RunsClient;
  projectId: string | null;
  projects: Project[];
  onRuns?: (runs: WorkflowRun[]) => void;
}) {
  const { t, number, duration, locale } = useLocale();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("status") as Tab | null) ?? "all";
  const platform = params.get("platform") ?? "";
  const q = params.get("q") ?? "";
  const [draft, setDraft] = useState(q);
  const [runs, setRuns] = useState<WorkflowRun[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<RunMetrics | null | undefined>(undefined);
  const [error, setError] = useState<"load" | "move" | null>(null);
  const newRunButton = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<{ open: boolean; url: string }>({ open: false, url: "" });
  const [reload, setReload] = useState(0);
  const allProjects = projectId === ALL_PROJECTS;
  const scope = allProjects ? null : projectId;
  const live = (runs ?? []).some((run) => ACTIVE.has(run.status));
  const now = useNow(1_000, live);
  const query = useMemo(
    () => ({ projectId: scope, status: TABS[tab] ?? [], platform: platform || undefined, q: q || undefined }),
    [scope, tab, platform, q],
  );

  const generation = useRef(0);
  const load = useCallback(
    async (quiet: boolean) => {
      const currentGeneration = generation.current;
      try {
        const page = await client.listRuns(query);
        if (generation.current !== currentGeneration) return;
        setRuns((current) => {
          // A refresh keeps the pages loaded after the first one.
          if (!quiet || !current) return page.items;
          const fresh = new Set(page.items.map((run) => run.workflow_id));
          return [...page.items, ...current.slice(page.items.length).filter((run) => !fresh.has(run.workflow_id))];
        });
        if (!quiet) setNext(page.next_cursor ?? null);
        setError(null);
      } catch {
        if (!quiet && currentGeneration === generation.current) setError("load");
      }
    },
    [client, query],
  );

  useEffect(() => {
    setNext(null);
    setError(null);
    if (!projectId) {
      setRuns([]);
      return;
    }
    setRuns(null);
    void load(false);
    return () => { generation.current += 1; };
  }, [projectId, load, reload]);

  useEffect(() => {
    let active = true;
    setMetrics(undefined);
    if (projectId) {
      client.runMetrics(scope).then(
        (value) => { if (active) setMetrics(value); },
        () => { if (active) setMetrics(null); },
      );
    }
    return () => { active = false; };
  }, [client, projectId, scope, reload]);

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [live, load]);

  useEffect(() => {
    onRuns?.(runs ?? []);
  }, [runs, onRuns]);

  const setFilter = (key: string, value: string) => {
    const nextParams = new URLSearchParams(params);
    if (value) nextParams.set(key, value);
    else nextParams.delete(key);
    setParams(nextParams, { replace: true });
  };
  const search = (event: SyntheticEvent) => {
    event.preventDefault();
    setFilter("q", draft.trim());
  };
  const more = async () => {
    if (!next) return;
    const currentGeneration = generation.current;
    try {
      const page = await client.listRuns(query, next);
      if (generation.current !== currentGeneration) return;
      setRuns((current) => [...(current ?? []), ...page.items]);
      setNext(page.next_cursor ?? null);
    } catch {
      if (generation.current === currentGeneration) setError("load");
    }
  };
  const move = async (workflowId: string, target: string) => {
    try {
      await client.moveWorkflow(workflowId, target);
      setReload((n) => n + 1);
    } catch {
      setError("move");
    }
  };

  const filtered = tab !== "all" || platform !== "" || q !== "";
  const canCreate = Boolean(projectId && projects.length);
  const inlineCreate = canCreate && runs?.length === 0 && !filtered && error === null;
  const clearFilters = () => {
    const remaining = new URLSearchParams(params);
    for (const key of ["q", "status", "platform"]) remaining.delete(key);
    setDraft("");
    setParams(remaining, { replace: true });
  };
  const percent = (value: number) =>
    new Intl.NumberFormat(locale === "id" ? "id-ID" : "en-US", { style: "percent", maximumFractionDigits: 0 }).format(value);
  const tiles = metrics
    ? [
        metrics.runs_this_week > 0 ? { value: number(metrics.runs_this_week), label: t("runs.metric.week") } : null,
        metrics.median_run_seconds != null ? { value: duration(metrics.median_run_seconds), label: t("runs.metric.median") } : null,
        metrics.success_rate != null ? { value: percent(metrics.success_rate), label: t("runs.metric.success") } : null,
        metrics.content_sets > 0 ? { value: number(metrics.content_sets), label: t("runs.metric.contentSets") } : null,
      ].filter((tile) => tile !== null)
    : [];

  const platforms = [
    { value: "", label: t("runs.filter.platformAll") },
    ...PLATFORMS.map((value) => ({ value: value as string, label: PLATFORM_NAMES[value] })),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageActions>
        {!inlineCreate && (
          <Button ref={newRunButton} icon={<Plus aria-hidden="true" />} onClick={() => setDialog({ open: true, url: "" })} disabled={!canCreate}>
            {t("runs.new")}
          </Button>
        )}
      </PageActions>
      <NewRunDialog
        client={client}
        open={dialog.open}
        initialUrl={dialog.url}
        finalFocus={newRunButton}
        onOpenChange={(open) => setDialog((current) => ({ ...current, open }))}
        projectId={projectId}
        projects={projects}
        onStarted={(workflowId) => navigate(`/workflows/${encodeURIComponent(workflowId)}`)}
      />

      {/* The row holds its height while the figures load, so the list never jumps under the pointer. */}
      {(metrics === undefined || tiles.length > 0) && projectId && (
        <MetricStrip
          {...(metrics ? { role: "group", "aria-label": t("runs.performance") } : { "aria-hidden": true })}
          className="md:grid-cols-[repeat(auto-fit,minmax(0,1fr))]"
        >
          {metrics
            ? tiles.map((tile) => <MetricTile key={tile.label} value={tile.value} label={tile.label} />)
            : Array.from({ length: 4 }, (_, index) => <div key={index} className="-mr-px -mb-px flex h-[88px] flex-col justify-between border-r border-b border-hairline p-4 md:h-[102px] md:px-5"><SkeletonBar className="h-4 w-24 max-w-full" /><SkeletonBar className="h-5 w-12" /></div>)}
        </MetricStrip>
      )}

      <section aria-label={t("runs.queueTitle")} className="flex min-w-0 flex-col gap-3">
        <FilterBar
          search={
            <form onSubmit={search} role="search">
              <InputGroup>
                <InputGroupInput
                  type="search"
                  aria-label={t("runs.filter.search")}
                  placeholder={t("runs.filter.search")}
                  value={draft}
                  maxLength={100}
                  onChange={(event) => setDraft(event.target.value)}
                  onBlur={(event) => {
                    if (!event.currentTarget.form?.contains(event.relatedTarget) && draft.trim() !== q) setFilter("q", draft.trim());
                  }}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton type="submit" size="icon-xs" aria-label={t("runs.filter.submit")} title={t("runs.filter.submit")}>
                    <Search aria-hidden="true" />
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </form>
          }
        >
          <Segmented
            aria-label={t("runs.filter.label")}
            value={tab}
            onValueChange={(key) => setFilter("status", key === "all" ? "" : key)}
            items={(Object.keys(TABS) as Tab[]).map((key) => ({ value: key, label: t(`runs.filter.${key}`) }))}
          />
          <Select
            items={platforms}
            value={platform}
            onValueChange={(value) => value !== null && setFilter("platform", value)}
          >
            <SelectTrigger aria-label={t("runs.filter.platform")} className="w-full md:w-40"><SelectValue /></SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="start">
              <SelectGroup>
                {platforms.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
          {/* A filtered empty result carries its own reset; one on screen at a time. */}
          {filtered && runs?.length !== 0 && (
            <Button variant="ghost" icon={<X aria-hidden="true" />} onClick={clearFilters}>
              {t("common.clearFilters")}
            </Button>
          )}
        </FilterBar>

        {error === "move" && (
          <p role="alert" className="text-sm text-status-failed">
            {t("runs.moveFailed")}
          </p>
        )}
        {error === "load" && (
          <LoadError message={t("runs.error")} onRetry={() => setReload((n) => n + 1)} />
        )}
        {!projectId && <EmptyState icon={<FolderOpen aria-hidden="true" />}>{t("project.choose")}</EmptyState>}
        {projectId && runs === null && error === null && (
          <Skeleton rows={6} height={57} className="gap-px overflow-hidden rounded-xl [&>*]:rounded-none" />
        )}
        {projectId && runs?.length === 0 && error === null &&
          (filtered ? (
            <div role="status">
              <EmptyState
                icon={<SearchX aria-hidden="true" />}
                action={<Button variant="outline" onClick={clearFilters}>{t("common.clearFilters")}</Button>}
              >
                {t("runs.emptyFiltered")}
              </EmptyState>
            </div>
          ) : (
            <EmptyState
              icon={<Link2 aria-hidden="true" />}
              text={t("runs.empty")}
              action={inlineCreate && (
                <form
                  className="flex w-full gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const url = String(new FormData(event.currentTarget).get("url") ?? "");
                    setDialog({ open: true, url });
                  }}
                >
                  <Input name="url" type="url" aria-label={t("newRun.link")} placeholder={t("newRun.placeholder")} />
                  <Button ref={newRunButton} type="submit" icon={<Plus aria-hidden="true" />}>{t("runs.new")}</Button>
                </form>
              )}
            >
              {t("runs.emptyTitle")}
            </EmptyState>
          ))}
        {runs && runs.length > 0 && (
          <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
            <Table className="table-fixed max-md:block">
              <TableHeader className="max-md:sr-only">
                <TableRow className="text-xs hover:bg-transparent [&>th]:text-muted-ink">
                  <TableHead className="w-40 pl-4">{t("runs.col.status")}</TableHead>
                  <TableHead>{t("runs.col.post")}</TableHead>
                  <TableHead className="w-9 max-lg:hidden"><span className="sr-only">{t("runs.col.platform")}</span></TableHead>
                  {allProjects && <TableHead className="w-40 max-lg:hidden">{t("runs.col.project")}</TableHead>}
                  <TableHead className="w-28 max-lg:hidden xl:w-36">{t("runs.col.stage")}</TableHead>
                  <TableHead className="w-32">{t("runs.col.started")}</TableHead>
                  <TableHead className="w-24 pr-4 text-right">{t("runs.col.duration")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="max-md:block">
                {runs.map((run) => (
                  <RunRow key={run.workflow_id} run={run} client={client} now={now} projects={projects} allProjects={allProjects} onMove={(id, target) => void move(id, target)} />
                ))}
              </TableBody>
            </Table>
            {next && (
              <div className="flex justify-center border-t border-hairline p-2">
                <Button variant="ghost" onClick={() => void more()}>
                  {t("runs.more")}
                </Button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
