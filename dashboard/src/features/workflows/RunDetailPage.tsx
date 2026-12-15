// Run detail (DESIGN §8.3-8.6): a waiting decision first, then the plan and the activity; a finished run leads with its results.
import { Bell, Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";

import type { ArtifactRef, ControlPlaneClient, Project, WorkflowSummary } from "@/api/control-plane";
import { ConfirmDialog, EmptyState, Skeleton } from "@/components/Feedback";
import { PlatformIcon } from "@/components/PlatformIcon";
import { RunPanel } from "@/components/RunPanel";
import { StageStepper, StatusPill } from "@/components/RunProgress";
import { Button, buttonVariants } from "@/components/ui/button";
import { downloadName } from "@/lib/download-name";
import { messages, type MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { askPermission, dismissOffer, notifyOnce, offerWanted, type RunEvent } from "@/lib/notifications";
import { PLATFORM_NAMES } from "@/lib/platforms";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";
import { useActivity } from "@/features/activity/activity";

import { OpenInStudio, type OpenInStudioClient } from "./OpenInStudio";
import { RunDecision, type SourceReport } from "./RunDecision";
import { RunFeed } from "./RunFeed";
import { RunResults, type ContentSet } from "./RunResults";
import { finished, useReport, useRun, type RunClient } from "./useRun";

export type DetailClient = RunClient &
  OpenInStudioClient &
  Pick<
    ControlPlaneClient,
    "approveWorkflow" | "cancelWorkflow" | "listStylePresets" | "startProjectWorkflow" | "cardUrl" | "mediaUrl"
  >;

const EVENTS: Partial<Record<WorkflowSummary["status"], RunEvent>> = {
  awaiting_approval: "waiting",
  succeeded: "done",
  failed: "failed",
};

function artifact(summary: WorkflowSummary | null, kind: string): ArtifactRef | undefined {
  return summary?.artifacts?.find((item) => item.kind === kind);
}

function stageName(t: (key: MessageKey) => string, id: string, fallback: string): string {
  const key = `stage.${id}`;
  return key in messages.en ? t(key as MessageKey) : fallback;
}

export function RunDetailPage({
  client,
  workflowId,
  projects,
  onOpenStudio,
}: {
  client: DetailClient;
  workflowId: string;
  projects: Project[];
  onOpenStudio: (projectId: string, documentId: string, resolve: boolean) => void;
}) {
  const { locale, t, duration } = useLocale();
  const navigate = useNavigate();
  const { summary, steps, failed: unreachable, setSummary } = useRun(client, workflowId);
  const done = finished(summary);
  const now = useNow(1_000, !done);
  const report = useReport<SourceReport>(client, workflowId, artifact(summary, "source_report"));
  const contentSet = useReport<ContentSet>(client, workflowId, summary?.status === "succeeded" ? artifact(summary, "content_set") : undefined);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<MessageKey | null>(null);
  const [offer, setOffer] = useState(offerWanted);
  const [announcement, setAnnouncement] = useState("");
  const seen = useRef<{ status?: string; stages: Record<string, string> }>({ stages: {} });
  const activity = useActivity();
  const observe = activity?.observe;
  const runStatus = summary?.status;

  // The page reads its run every second and the tray every ten: the tray catches up with what
  // the page sees, both when the run starts and when it ends (e2e audit 2026-11-05).
  useEffect(() => {
    if (runStatus) observe?.(workflowId, runStatus);
  }, [observe, runStatus, workflowId]);

  // Stage changes go to the live region, one sentence each, never per tick (§7.6); run events
  // become a desktop notification when the person has allowed them and looks elsewhere (§12.3).
  useEffect(() => {
    if (!summary) return;
    const before = seen.current;
    for (const stage of summary.stages) {
      const previous = before.stages[stage.id];
      if (previous !== undefined && previous !== stage.status) {
        setAnnouncement(
          t("detail.announce", {
            stage: stageName(t, stage.id, stage.label),
            status: t(`status.${stage.status === "completed" ? "succeeded" : stage.status}` as MessageKey),
          }),
        );
      }
      before.stages[stage.id] = stage.status;
    }
    const event = EVENTS[summary.status];
    if (event && before.status !== undefined && before.status !== summary.status) {
      notifyOnce(workflowId, event, t(`notify.${event}`), summary.title || summary.source.display_url);
    }
    before.status = summary.status;
  }, [summary, t, workflowId]);

  if (!summary) {
    return unreachable ? (
      <EmptyState action={<Link to="/workflows" className={buttonVariants({ variant: "outline" })}>{t("tray.allRuns")}</Link>}>{t("detail.notFound")}</EmptyState>
    ) : (
      <Skeleton rows={8} />
    );
  }

  const act = async (action: () => Promise<WorkflowSummary>) => {
    setBusy(true);
    setActionError(null);
    try {
      setSummary(await action());
      activity?.refresh();
    } catch {
      setActionError("detail.actionFailed");
    } finally {
      setBusy(false);
    }
  };
  const retry = async () => {
    if (!summary.project_id) return;
    setBusy(true);
    setActionError(null);
    try {
      // Until per-stage retry exists, a retry is a new run of the same link (§7.5).
      const [preset] = await client.listStylePresets();
      const started = await client.startProjectWorkflow(
        summary.project_id,
        {
          source: { url: summary.source.display_url, intent: "produce_video" },
          style: { preset_id: preset?.preset_id ?? "" },
          output: { format: "mp4", language: "id" },
          review: { require_publish_approval: true },
        },
        crypto.randomUUID(),
      );
      navigate(`/workflows/${encodeURIComponent(started.workflow_id)}`);
    } catch {
      setActionError("detail.retryFailed");
    } finally {
      setBusy(false);
    }
  };
  const download = async (item: ArtifactRef) => {
    try {
      const url = URL.createObjectURL(await client.downloadWorkflowArtifact(workflowId, item.artifact_id));
      const link = document.createElement("a");
      link.href = url;
      link.download = downloadName(item);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      setActionError("detail.downloadFailed");
    }
  };

  const time = (iso: string) =>
    new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
      new Date(iso),
    );
  const status = summary.status;
  const active = status === "queued" || status === "running" || status === "awaiting_approval";
  const project = projects.find((item) => item.project_id === summary.project_id);
  const title = summary.title || summary.source.display_url;
  // The stage a person holds: the review, or footage during the subject stop (spec 10.12).
  const review = summary.stages.find((stage) => stage.status === "waiting") ?? summary.stages.find((stage) => stage.id === "approval");
  const failedStage = summary.stages.find((stage) => stage.status === "failed");
  const content = artifact(summary, "content_set");
  const kept = (summary.artifacts ?? []).map((item) => item.label);
  const totalSeconds = (new Date(summary.updated_at).getTime() - new Date(summary.created_at).getTime()) / 1_000;
  const minutes = summary.estimate_seconds_remaining == null ? null : Math.max(1, Math.ceil(summary.estimate_seconds_remaining / 60));
  const sourceReport = report !== "error" ? report : null;

  let statusLine: string | null = null;
  if (status === "queued" || status === "running") {
    statusLine = minutes === null ? t("estimate.fewMinutes") : t("estimate.minutes", { minutes });
  } else if (status === "awaiting_approval" && (review?.waiting_since ?? review?.started_at)) {
    statusLine = t("detail.waitingSince", { time: time((review!.waiting_since ?? review!.started_at)!) });
  } else if (status === "succeeded") {
    statusLine = t("detail.finishedIn", { duration: duration(totalSeconds) });
  } else if (status === "failed" && kept.length > 0) {
    statusLine = t("detail.kept", { items: kept.join(", ") });
  }

  const approval = status === "awaiting_approval" ? summary.approval : null;
  const decision = approval && (
    <RunDecision
      approval={approval}
      report={sourceReport}
      cardSrc={summary.has_post_card ? client.cardUrl(workflowId, "post") : null}
      busy={busy}
      onDecide={(choose, choice) =>
        void act(() => client.approveWorkflow(workflowId, { approval_id: approval.approval_id, decision: choose, ...(choice && { choice }) }))
      }
    />
  );
  // An expired run lost its artifacts list: say nothing about what it made.
  const showResults = Boolean(content) || !summary.history_expired;
  const waitingStage = summary.stages.find((stage) => stage.status === "waiting");
  const plan = (
    <RunPanel
      title={t("detail.progress")}
      footer={status === "succeeded" && <>{t("detail.total")}<span className="ml-auto font-mono text-ink">{duration(totalSeconds)}</span></>}
    >
      <StageStepper stages={summary.stages} now={now} slot={decision && waitingStage ? { stageId: waitingStage.id, content: decision } : undefined} />
    </RunPanel>
  );
  const feed = (
    <RunFeed
      title={t("detail.activity")}
      steps={steps}
      now={now}
      active={active && status !== "awaiting_approval"}
      failure={status === "failed" ? { stage: stageName(t, failedStage?.id ?? "", failedStage?.label ?? "") } : undefined}
      footer={active && (
        <>
          {t("detail.stepCount", { count: steps.length })}
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirming(true)} className="ml-auto">
            {t("detail.cancel")}
          </Button>
        </>
      )}
    />
  );

  return (
    <div className="flex max-w-[1200px] flex-col gap-4">
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {summary.has_post_card ? (
          <img src={client.cardUrl(workflowId, "post")} alt="" className="size-12 shrink-0 self-start rounded-lg border border-hairline bg-well object-cover object-top" />
        ) : (
          <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center self-start rounded-lg border border-hairline bg-surface text-muted-ink">
            <PlatformIcon platform={summary.source.platform} className="size-5" />
          </span>
        )}
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-xl leading-7 font-semibold text-ink [overflow-wrap:anywhere] md:line-clamp-2" title={title}>
            {title}
          </h1>
          <p className="text-sm text-muted-ink [overflow-wrap:anywhere]">
            {[
              PLATFORM_NAMES[summary.source.platform] ?? summary.source.platform,
              summary.owner_handle ? `@${summary.owner_handle}` : null,
              project ? t("project.current", { name: project.name }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-ink">
            <StatusPill status={summary.history_expired ? "expired" : status} />
            {statusLine && <span>{statusLine}</span>}
            {summary.has_post_card && status !== "succeeded" && (
              <span className="inline-flex items-center gap-1.5">
                <Check aria-hidden="true" className="size-4 text-status-done" />
                {t("detail.postCaptured")}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          {status === "failed" && summary.project_id && (
            <Button disabled={busy} onClick={() => void retry()}>
              {t("detail.retry")}
            </Button>
          )}
          {status === "succeeded" && content && (
            <Button variant="outline" onClick={() => void download(content)}>
              {t("detail.download")}
            </Button>
          )}
          {status === "succeeded" && (
            <OpenInStudio client={client} projectId={summary.project_id ?? null} workflowId={workflowId} summary={summary} onOpen={onOpenStudio} />
          )}
        </div>
      </header>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("detail.cancelTitle")}
        description={t("detail.cancelBody")}
        confirmLabel={t("detail.cancel")}
        cancelLabel={t("detail.keepRunning")}
        danger
        onConfirm={() => void act(() => client.cancelWorkflow(workflowId))}
      />
      {actionError && (
        <p role="alert" className="text-sm text-status-failed">
          {t(actionError)}
        </p>
      )}
      {unreachable && !done && <p className="text-sm text-status-waiting">{t("detail.stale")}</p>}
      {summary.history_expired && <p className="text-sm text-muted-ink">{t("detail.expired")}</p>}

      {decision && !waitingStage && <div className="rounded-xl border border-hairline bg-surface p-4 text-xs/5 text-muted-ink">{decision}</div>}

      {status === "succeeded" ? (
        <div className={cn("grid items-start gap-4", showResults && "lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]")}>
          {showResults && <RunPanel title={t("detail.results")}>
            <div className="p-4">
              {!content && <p className="text-sm">{t("results.none")}</p>}
              {content && contentSet === null && <Skeleton rows={4} />}
              {contentSet === "error" && <p className="text-sm text-status-failed">{t("results.unavailable")}</p>}
              {contentSet && contentSet !== "error" && <RunResults set={contentSet} workflowId={workflowId} client={client} />}
            </div>
          </RunPanel>}
          <div className="flex min-w-0 flex-col gap-4">
            {plan}
            {steps.length > 0 && <details>
              <summary className="w-fit cursor-pointer rounded-md py-1 text-sm text-muted-ink hover:text-ink">{t("detail.showActivity", { count: steps.length })}</summary>
              <div className="mt-3">{feed}</div>
            </details>}
          </div>
        </div>
      ) : (
        <div className={cn("grid items-start gap-4", !decision && "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]")}>
          {plan}
          {feed}
        </div>
      )}

      {offer && active && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-surface px-4 py-2.5 text-sm text-ink">
          <Bell aria-hidden="true" className="size-4 shrink-0 text-muted-ink" />
          <span className="min-w-0 flex-1 basis-48">{t("notify.offer")}</span>
          <Button
            variant="ghost"
            onClick={() => {
              dismissOffer();
              setOffer(false);
            }}
          >
            {t("notify.notNow")}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setOffer(false);
              void askPermission();
            }}
          >
            {t("notify.yes")}
          </Button>
        </div>
      )}
    </div>
  );
}
