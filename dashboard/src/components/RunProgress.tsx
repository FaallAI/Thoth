// Run progress pieces: status pill, stage bar, stage stepper and step row (DESIGN §6, §7).
import { Check, CircleCheck, CircleMinus, CircleX, Hourglass, LoaderCircle, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import type { components } from "@/api/generated/control-plane";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { messages, type MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { stepText } from "@/lib/steps";
import { cn } from "@/lib/utils";

type Stage = components["schemas"]["StageSummary"];
type Step = components["schemas"]["WorkflowStep"];
type RunStatus = components["schemas"]["WorkflowStatus"] | "unknown";
export type Status = RunStatus | Stage["status"] | "expired";

type Tone = "running" | "waiting" | "done" | "failed" | "idle";

/** Runs and stages name their states differently; both read through one tone (§5.1). */
function tone(status: Status): Tone {
  if (status === "running") return "running";
  if (status === "waiting" || status === "awaiting_approval") return "waiting";
  if (status === "succeeded" || status === "completed") return "done";
  if (status === "failed") return "failed";
  return "idle";
}

const DOT: Record<Tone, string> = {
  running: "bg-status-running",
  waiting: "bg-status-waiting",
  done: "bg-status-done",
  failed: "bg-status-failed",
  idle: "bg-status-idle",
};

const LABEL: Record<Status, MessageKey> = {
  queued: "status.queued",
  running: "status.running",
  awaiting_approval: "status.waiting",
  waiting: "status.waiting",
  succeeded: "status.succeeded",
  completed: "status.succeeded",
  failed: "status.failed",
  cancelled: "status.cancelled",
  skipped: "status.skipped",
  expired: "status.expired",
  unknown: "common.unavailable",
};

/** The badge tone of each state; running pulses, failed and waiting carry an icon too. */
const BADGE: Record<Tone, BadgeTone> = { running: "running", waiting: "waiting", done: "done", failed: "failed", idle: "neutral" };

/** A status badge with its word; `muted` de-emphasises it in a quiet row. */
export function StatusPill({ status, muted = false }: { status: Status; muted?: boolean }) {
  const { t } = useLocale();
  const shade = muted ? "idle" : tone(status);
  const icon = shade === "failed" ? <CircleX aria-hidden="true" /> : shade === "waiting" ? <Hourglass aria-hidden="true" /> : undefined;
  return (
    <Badge tone={BADGE[shade]} dot={icon || shade === "idle" ? undefined : shade === "running" ? "live" : "still"}>
      {icon}
      {t(LABEL[status])}
    </Badge>
  );
}

/** This dashboard's label for a stage, or the server's for a stage it does not know yet. */
function stageLabel(t: (key: MessageKey) => string, stage: Stage): string {
  const key = `stage.${stage.id}`;
  return key in messages.en ? t(key as MessageKey) : stage.label;
}

/** One segment per stage, coloured by its state; a skipped stage stays dim (§7.6). */
export function SegmentedStageBar({ stages, className }: { stages: Stage[]; className?: string }) {
  const { t } = useLocale();
  const summary = stages.map((stage) => `${stageLabel(t, stage)}: ${t(LABEL[stage.status])}`).join(", ");
  return (
    <span role="img" aria-label={summary} className={cn("inline-flex gap-1", className)}>
      {stages.map((stage) => (
        <span
          key={stage.id}
          className={cn("h-1 w-7 rounded-full", DOT[tone(stage.status)], stage.status === "skipped" && "opacity-40")}
        />
      ))}
    </span>
  );
}

function seconds(from: string, to: Date): number {
  return (to.getTime() - new Date(from).getTime()) / 1_000;
}

/** The line under a stage: its current or last step, why it was skipped, or "not started". */
function stageLine(locale: "en" | "id", t: (key: MessageKey) => string, stage: Stage & { detail?: string }): string {
  if (stage.detail) return stage.detail;
  if (stage.status === "skipped" && stage.skip_reason) return t(`skip.${stage.skip_reason}`);
  if (stage.current_step) {
    return stepText(locale, stage.current_step, stage.status !== "running" && stage.status !== "waiting");
  }
  if (stage.status === "queued") return t("stage.notStarted");
  return t(LABEL[stage.status]);
}

/**
 * The whole plan of a run. Vertical (run detail): every stage with its duration, or the time
 * elapsed for the current one, and a one-line step. Compact (list rows, run tray): the stage
 * bar with the current stage and its step.
 */
export function StageStepper({
  stages,
  variant = "vertical",
  now,
  label,
  slot,
  className,
}: {
  /** `detail` replaces the stage's one-line step, for progress the step catalogue does not cover. */
  stages: (Stage & { detail?: string })[];
  variant?: "vertical" | "compact";
  /** The list's name for assistive tech; a run's progress by default. */
  label?: string;
  /** The caller's clock, ticking once a second while the run is live. */
  now: Date;
  /** What opens inside one stage's row: the decision a waiting stage holds. */
  slot?: { stageId: string; content: ReactNode };
  className?: string;
}) {
  const { locale, t, duration } = useLocale();
  if (variant === "compact") {
    const current =
      stages.find((stage) => ["running", "waiting", "failed"].includes(stage.status)) ?? null;
    return (
      <span className="inline-flex min-w-0 items-center gap-2.5 text-[13px] text-muted-ink">
        <SegmentedStageBar stages={stages} className="shrink-0" />
        {current && (
          <span className={cn("truncate", current.status === "waiting" && "text-status-waiting")}>
            {stageLabel(t, current)} · {stageLine(locale, t, current)}
          </span>
        )}
      </span>
    );
  }
  return (
    <ol aria-label={label ?? t("stage.progress")} className={cn("text-xs/5 text-muted-ink", className)}>
      {stages.map((stage) => {
        const shade = tone(stage.status);
        const open = slot?.stageId === stage.id;
        const current = open || shade === "running" || shade === "waiting" || shade === "failed";
        const line = stageLine(locale, t, stage);
        const time = stage.started_at
          ? stage.finished_at
            ? duration(seconds(stage.started_at, new Date(stage.finished_at)))
            : stage.status === "running"
              ? t("stage.elapsed", { time: duration(seconds(stage.started_at, now)) })
              : null
          : null;
        return (
          <li key={stage.id} className={cn("border-hairline px-4 py-2 not-first:border-t", current && "bg-raised/50")}>
            <div className="flex gap-2.5">
              <StageIcon status={stage.status} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className={cn("text-[13px] text-ink", current && "font-medium", (stage.status === "skipped" || stage.status === "queued") && "text-muted-ink")}>
                    {stageLabel(t, stage)}
                  </span>
                  {time && <span className="shrink-0 font-mono text-xs tabular-nums">{time}</span>}
                </div>
                <p title={line} className={cn("[overflow-wrap:anywhere] sm:truncate", shade === "failed" && "text-status-failed", shade === "waiting" && "text-status-waiting")}>
                  {line}
                </p>
              </div>
            </div>
            {open && <div className="pt-3 pb-2 sm:pl-[26px]">{slot.content}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/** A stage's state as a shape, so colour never stands alone. */
function StageIcon({ status }: { status: Stage["status"] }) {
  const className = "mt-0.5 size-4 shrink-0";
  if (status === "queued") return <span aria-hidden="true" className={cn(className, "rounded-full border border-dashed border-faint")} />;
  if (status === "completed") return <CircleCheck aria-hidden="true" className={cn(className, "text-status-done")} />;
  if (status === "running") return <LoaderCircle aria-hidden="true" className={cn(className, "text-status-running motion-safe:animate-spin")} />;
  if (status === "waiting") return <Hourglass aria-hidden="true" className={cn(className, "text-status-waiting")} />;
  if (status === "failed") return <CircleX aria-hidden="true" className={cn(className, "text-status-failed")} />;
  return <CircleMinus aria-hidden="true" className={cn(className, "text-faint")} />;
}

const ICON = {
  info: Check,
  progress: Check,
  done: Check,
  wait: Hourglass,
  warning: TriangleAlert,
  error: CircleX,
} as const;

const ICON_TONE: Record<Step["kind"], string> = {
  info: "text-status-done",
  progress: "text-status-done",
  done: "text-status-done",
  wait: "text-status-waiting",
  warning: "text-status-waiting",
  error: "text-status-failed",
};

/**
 * One line of the activity log: time, icon, sentence, and on the right the count with its bar
 * or the countdown of a wait (§7.4). `current` marks the step the stage is on now.
 */
export function StepRow({ step, current = false, now }: { step: Step; current?: boolean; now: Date }) {
  const { locale, t, duration } = useLocale();
  const spins = current && (step.kind === "info" || step.kind === "progress");
  const Icon = spins ? LoaderCircle : ICON[step.kind];
  const time = new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(new Date(step.at));
  const left = step.wait_until ? Math.ceil(seconds(now.toISOString(), new Date(step.wait_until))) : 0;
  const sentence = stepText(locale, step, !current && left <= 0 && step.kind !== "error");
  const counted = step.n != null && step.total != null && step.total > 0;
  return (
    <li
      className={cn(
        "flex min-h-[34px] items-start gap-2 border-y border-transparent px-4 py-1.5 text-[13px]/5 last:border-b-0 max-sm:flex-wrap",
        current && "border-hairline bg-raised/50",
      )}
    >
      <time dateTime={step.at} className="w-[58px] shrink-0 font-mono text-xs/5 text-faint">
        {time}
      </time>
      <Icon
        aria-hidden="true"
        className={cn("mt-0.5 size-4 shrink-0", spins ? "text-status-running motion-safe:animate-spin" : ICON_TONE[step.kind])}
      />
      <span
        title={sentence}
        className={cn(
          "min-w-0 flex-1 basis-40 [overflow-wrap:anywhere] text-ink sm:truncate",
          step.kind === "warning" && "text-status-waiting",
          step.kind === "error" && "text-status-failed",
        )}
      >
        {sentence}
      </span>
      {counted && (
        <span className="flex shrink-0 items-center gap-2 font-mono text-xs/5 text-muted-ink tabular-nums">
          {step.n} / {step.total}
          <span className="h-1 w-16 overflow-hidden rounded-full bg-hairline max-sm:hidden">
            <span
              className={cn("block h-full rounded-full", current ? DOT.running : DOT.done)}
              style={{ width: `${Math.min(100, (100 * (step.n ?? 0)) / (step.total ?? 1))}%` }}
            />
          </span>
        </span>
      )}
      {left > 0 && (
        <span className="ml-auto shrink-0 rounded-md bg-status-waiting/15 px-1.5 text-xs/5 text-status-waiting tabular-nums">
          {t("step.waitNext", { time: duration(left) })}
        </span>
      )}
    </li>
  );
}
