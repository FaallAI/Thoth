import { PlainInput } from "@/components/ui/plain";
// The Studio documents list (DESIGN §13.5, screen 1): one card per draft, by state.
import { Dialog } from "@/components/ui/halo-overlays";
import { Clapperboard, FileSearch, Info, Search, SearchX, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";

import type { ControlPlaneClient, EditDocumentListItem, WorkflowRun } from "@/api/control-plane";
import { PageActions } from "@/components/PageActions";
import { PlatformIcon } from "@/components/PlatformIcon";
import { Badge, type BadgeTone } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/halo-feedback";
import { HaloCard } from "@/components/ui/halo-card";
import { HaloSegmented } from "@/components/ui/halo-segmented";
import { Loading, Skeleton } from "@/components/ui/halo-feedback";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { useStudioOpener, type OpenInStudioClient } from "@/features/workflows/OpenInStudio";
import { formatDay, type MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { PLATFORM_NAMES } from "@/lib/platforms";
import { cn } from "@/lib/utils";

export type DocumentsClient = OpenInStudioClient &
  Pick<ControlPlaneClient, "listEditDocuments" | "createBlankDocument" | "listRuns" | "cardUrl">;

type State = EditDocumentListItem["state"];
const STATES: State[] = ["draft", "in_review", "approved", "rendering", "rendered"];

/** The badge of each state: review waits on a person, rendering runs right now. */
const TONE: Record<State, { tone: BadgeTone; dot?: boolean; live?: boolean }> = {
  draft: { tone: "neutral" },
  in_review: { tone: "warning", dot: true },
  approved: { tone: "success", dot: true },
  rendering: { tone: "info", live: true },
  rendered: { tone: "success" },
};

/** An older API sends no state: such a draft reads as a draft. */
const stateOf = (item: EditDocumentListItem): State => (STATES.includes(item.state) ? item.state : "draft");

function StatePill({ item }: { item: EditDocumentListItem }) {
  const { t } = useLocale();
  const state = stateOf(item);
  const label =
    state === "rendering" && item.render_percent != null
      ? t("studio.docs.state.renderingPercent", { percent: item.render_percent })
      : t(`studio.docs.state.${state}` as MessageKey);
  return (
    <Badge size="md" {...TONE[state]}>
      {label}
    </Badge>
  );
}

/** The run's post card when it has one; a plain panel otherwise (or when the card is not ours to see). */
export function Thumbnail({ src, platform }: { src: string | null; platform: string | null | undefined }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className="document-cover flex aspect-square w-[88px] shrink-0 items-center justify-center overflow-hidden rounded-md bg-well md:aspect-video md:w-full md:rounded-[10px] md:bg-surface">
      {src && !broken ? (
        <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} className="size-full object-cover object-left-top" />
      ) : platform ? (
        <PlatformIcon platform={platform} className="size-8 text-faint" />
      ) : (
        <Clapperboard aria-hidden="true" className="size-8 text-faint" />
      )}
    </div>
  );
}

function DocumentCard({ item, projectId, client, featured }: { item: EditDocumentListItem; projectId: string; client: DocumentsClient; featured: boolean }) {
  const { t, locale } = useLocale();
  const platform = item.source_platform ? (PLATFORM_NAMES[item.source_platform] ?? item.source_platform) : null;
  const card = item.source_has_post_card && item.source_workflow_id ? client.cardUrl(item.source_workflow_id, "post") : null;
  return (
    <HaloCard className={cn("document-tile", featured && "document-tile-featured")} translucent={false} padding="none" role="presentation">
      <Link
        to={`/studio/${encodeURIComponent(projectId)}/${encodeURIComponent(item.document_id)}`}
        aria-label={item.label}
        className="document-card group flex min-w-0 gap-3 rounded-2xl p-3 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-copper md:flex-col"
      >
        <Thumbnail src={card} platform={item.source_platform} />
        <div className="document-details flex min-w-0 flex-col gap-2">
          {featured && <span className="document-kicker">{t("studio.docs.latestUpdated")}</span>}
          <p className="document-title text-ink group-hover:underline">{item.label}</p>
          {platform && (
            <p className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-ink">
              <PlatformIcon platform={item.source_platform ?? ""} className="size-3.5 shrink-0" />
              <span className="truncate">
                {item.source_owner_handle
                  ? t("studio.docs.source", { platform, owner: item.source_owner_handle })
                  : t("studio.docs.sourceNoOwner", { platform })}
              </span>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <StatePill item={item} />
            <span className="text-[13px] text-faint">
              {Number.isNaN(Date.parse(item.updated_at))
                ? t("studio.docs.revisionOnly", { revision: item.revision })
                : t("studio.docs.revision", { revision: item.revision, when: formatDay(locale, item.updated_at) })}
            </span>
          </div>
        </div>
      </Link>
    </HaloCard>
  );
}

/** Pick one finished run of the project; Studio then imports it as `useStudioOpener` does. */
function NewFromRunDialog({
  client,
  projectId,
  open,
  onOpenChange,
  onPick,
}: {
  client: DocumentsClient;
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (workflowId: string, title: string | null) => void;
}) {
  const { t, locale } = useLocale();
  const [query, setQuery] = useState("");
  const [runs, setRuns] = useState<WorkflowRun[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const q = query.trim() || undefined;
    client.listRuns({ projectId, status: ["succeeded"], q }).then(
      (page) => live && setRuns(page.items),
      () => live && setRuns([]),
    );
    return () => {
      live = false;
    };
  }, [client, projectId, open, query]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-black/60" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 flex max-h-[calc(100vh-64px)] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[10px] bg-raised p-6 shadow-xl">
          <Dialog.Title className="text-lg font-semibold text-ink">{t("studio.docs.fromRun")}</Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted-ink">{t("studio.fromRun.intro")}</Dialog.Description>
          <div className="relative mt-4">
            <Search aria-hidden="true" className="absolute top-3 left-3 size-4 text-faint" />
            <PlainInput
              type="search"
              aria-label={t("studio.fromRun.search")}
              placeholder={t("studio.fromRun.search")}
              value={query}
              maxLength={100}
              onChange={(event) => setQuery(event.target.value)}
              className="h-10 w-full rounded-md border border-hairline bg-well pr-3 pl-9 text-sm text-ink"
            />
          </div>
          <div role="radiogroup" aria-label={t("studio.docs.fromRun")} className="mt-3 flex min-h-0 flex-col gap-1 overflow-y-auto">
            {runs === null && (
              <Loading label={t("common.loading")} className="run-loading">
                {Array.from({ length: 4 }, (_, row) => <Skeleton key={row} height={56} radius={8} />)}
              </Loading>
            )}
            {runs?.length === 0 && <p className="py-6 text-center text-sm text-muted-ink">{t("studio.fromRun.none")}</p>}
            {runs?.map((run) => (
              <label
                key={run.workflow_id}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 hover:bg-surface",
                  chosen === run.workflow_id && "bg-surface",
                )}
              >
                <PlainInput
                  type="radio"
                  name="run"
                  value={run.workflow_id}
                  checked={chosen === run.workflow_id}
                  onChange={() => setChosen(run.workflow_id)}
                  className="size-4 accent-[var(--copper)]"
                />
                {run.has_post_card ? (
                  <img src={client.cardUrl(run.workflow_id, "post")} alt="" className="size-12 shrink-0 rounded-md bg-well object-cover object-top" />
                ) : (
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-well">
                    <PlatformIcon platform={run.source.platform} className="size-5 text-faint" />
                  </span>
                )}
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-sm text-ink">{run.title || t("studio.fromRun.untitled")}</span>
                  <span className="flex items-center gap-1.5 text-[13px] text-muted-ink">
                    <PlatformIcon platform={run.source.platform} className="size-3.5" />
                    {!Number.isNaN(Date.parse(run.updated_at)) &&
                      t("studio.fromRun.finished", { when: formatDay(locale, run.updated_at) })}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <div className="mt-4 flex justify-end gap-2 border-t border-hairline pt-4">
            <Dialog.Close render={<Button variant="ghost" />}>{t("common.cancel")}</Dialog.Close>
            <Button disabled={!chosen} onClick={() => chosen && onPick(chosen, runs?.find((run) => run.workflow_id === chosen)?.title ?? null)}>
              {t("studio.open")}
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Every Studio draft of the active project, newest first; each opens by URL. */
export function StudioDocumentsPage({ client, projectId }: { client: DocumentsClient; projectId: string }) {
  const { t } = useLocale();
  const navigate = useNavigate();
  const [items, setItems] = useState<EditDocumentListItem[]>();
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState<State | "all">("all");
  const [query, setQuery] = useState("");
  // Whether the project has any finished run to start from; null while unknown.
  const [hasFinished, setHasFinished] = useState<boolean | null>(null);
  const [picking, setPicking] = useState(false);
  const [blankBusy, setBlankBusy] = useState(false);
  const [paging, setPaging] = useState(false);
  // The project the list on screen belongs to: a page fetched for another one is dropped.
  const shownProject = useRef(projectId);
  const open = (project: string, documentId: string, resolve = false) =>
    navigate(`/studio/${encodeURIComponent(project)}/${encodeURIComponent(documentId)}${resolve ? "?resolve=1" : ""}`);
  const opener = useStudioOpener(client, open);

  useEffect(() => {
    let live = true;
    shownProject.current = projectId;
    setItems(undefined);
    setNext(null);
    setPaging(false);
    setError(null);
    client.listEditDocuments(projectId).then(
      (page) => {
        if (!live) return;
        setItems(page.items);
        setNext(page.next_cursor ?? null);
      },
      () => live && setError("studio.docs.error"),
    );
    return () => {
      live = false;
    };
  }, [client, projectId, reload]);

  useEffect(() => {
    let live = true;
    setHasFinished(null);
    client.listRuns({ projectId, status: ["succeeded"], q: undefined }).then(
      (page) => live && setHasFinished(page.items.length > 0),
      // Unknown is not "none": the dialog says so itself if the list fails again.
      () => live && setHasFinished(true),
    );
    return () => {
      live = false;
    };
  }, [client, projectId]);

  const filtered = Boolean(query.trim()) || tab !== "all";
  const more = async () => {
    if (!next || paging) return;
    setPaging(true);
    setError(null);
    const asked = projectId;
    try {
      const page = await client.listEditDocuments(asked, next);
      if (shownProject.current !== asked) return;
      setItems((current) => [...(current ?? []), ...page.items]);
      setNext(page.next_cursor ?? null);
    } catch {
      // The cursor stays, so the same button retries the same page.
      if (shownProject.current === asked) setError("studio.docs.error");
    } finally {
      if (shownProject.current === asked) setPaging(false);
    }
  };

  const blank = async () => {
    setBlankBusy(true);
    setError(null);
    try {
      const created = await client.createBlankDocument(projectId);
      open(projectId, created.document_id);
    } catch {
      setError("studio.docs.blankFailed");
      setBlankBusy(false);
    }
  };

  // ponytail: filters the loaded pages only; a server-side state filter when projects grow past a few pages.
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (items ?? []).filter(
      (item) =>
        (tab === "all" || stateOf(item) === tab) &&
        (!words ||
          [item.label, item.source_title, item.source_owner_handle].some((text) => text?.toLowerCase().includes(words))),
    );
  }, [items, tab, query]);

  return (
    <section className="flex flex-col gap-6">
      <PageActions>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {hasFinished === false && (
            <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-ink">
              <Info aria-hidden="true" className="size-3.5" />
              {t("studio.docs.noFinished")}
            </span>
          )}
          {/* A phone watches and makes light edits; a blank draft starts on a wider screen (§13.5). */}
          <Link
            to="/studio/presets"
            className="inline-flex h-10 items-center rounded-md px-3 text-sm text-muted-ink hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-copper"
          >
            {t("studio.presets.title")}
          </Link>
          {/* A wrapper hides it: affectUI's own display rule outranks a utility class on the button. */}
          <span className="max-md:hidden">
            <Button variant="secondary" size="lg" loading={blankBusy} onClick={() => void blank()}>
              {t("studio.docs.blank")}
            </Button>
          </span>
          <Button size="lg" disabled={!hasFinished || opener.busy !== null} onClick={() => setPicking(true)}>
            {t("studio.docs.fromRun")}
          </Button>
        </div>
      </PageActions>
      <NewFromRunDialog
        client={client}
        projectId={projectId}
        open={picking}
        onOpenChange={setPicking}
        onPick={(workflowId, title) => {
          setPicking(false);
          void opener.start(projectId, workflowId, title);
        }}
      />
      {opener.dialog}
      {opener.error && (
        <p role="alert" className="text-sm text-status-failed">
          {t(opener.error)}
        </p>
      )}

      {items && (items.length > 0 || next || filtered) && (
        <div className="run-filters">
          <HaloSegmented
            aria-label={t("studio.docs.filter")}
            translucent={false}
            value={tab}
            onValueChange={(key) => setTab(key)}
            items={(["all", ...STATES] as const).map((key) => ({ value: key, label: t(`studio.docs.state.${key}` as MessageKey) }))}
          />
          <div className="run-search" role="search">
            <InputGroup>
              <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={t("studio.docs.search")}
                placeholder={t("studio.docs.search")}
                value={query}
                maxLength={100}
                onChange={(event) => setQuery(event.target.value)}
              />
            </InputGroup>
          </div>
          {filtered && shown.length > 0 && (
            <Button variant="ghost" icon={<X aria-hidden="true" />} onClick={() => { setQuery(""); setTab("all"); }}>
              {t("common.clearFilters")}
            </Button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-status-failed">
          {t(error)}
        </p>
      )}
      {error === "studio.docs.error" && !items && (
        <Button variant="secondary" className="self-start" onClick={() => setReload((n) => n + 1)}>
          {t("common.retry")}
        </Button>
      )}
      {!items && !error && (
        <Loading label={t("common.loading")} className="document-shelf">
          {Array.from({ length: 4 }, (_, card) => <Skeleton key={card} height={200} radius={12} />)}
        </Loading>
      )}
      {items?.length === 0 && !filtered && !next && (
        <EmptyState
          icon={<Clapperboard aria-hidden="true" />}
          title={t("studio.docs.emptyTitle")}
          text={t("studio.docs.empty")}
          action={<Button variant="secondary" onClick={() => navigate("/workflows")}>{t("studio.docs.goRuns")}</Button>}
        />
      )}
      {items && filtered && shown.length === 0 && (
        <div role="status">
          <EmptyState
            icon={next ? <FileSearch aria-hidden="true" /> : <SearchX aria-hidden="true" />}
            title={t(next ? "studio.docs.partial" : "studio.docs.emptyFiltered")}
            action={<Button variant="secondary" onClick={() => { setQuery(""); setTab("all"); }}>{t("common.clearFilters")}</Button>}
          />
        </div>
      )}
      {shown.length > 0 && (
        <div className="document-shelf">
          {shown.map((item, index) => (
            <DocumentCard key={item.document_id} item={item} projectId={projectId} client={client} featured={!filtered && index === 0} />
          ))}
        </div>
      )}
      {next && (
        <Button variant="secondary" className="self-center" loading={paging} onClick={() => void more()}>
          {t(filtered ? "studio.docs.searchNext" : "runs.more")}
        </Button>
      )}
    </section>
  );
}
