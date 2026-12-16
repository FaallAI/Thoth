// Inbox (DESIGN §8.7): approvals, failed runs and accounts, each with one action.
import { CircleAlert, CircleX, Hourglass, Inbox } from "lucide-react";
import { Link } from "react-router";
import { useState, type ReactNode } from "react";

import type { InboxRun, Project } from "@/api/control-plane";
import { EmptyState, LoadError, Skeleton } from "@/components/Feedback";
import { PlatformIcon } from "@/components/PlatformIcon";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { useLocale } from "@/lib/locale";
import { PLATFORM_NAMES } from "@/lib/platforms";

import { useActivity } from "./activity";

/** One kind of thing that needs the person. */
function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-hairline bg-raised/50">
      <h2 className="flex h-11 items-center gap-2 px-4 text-sm font-semibold text-ink">
        {title}
        <Badge tone="neutral" aria-hidden="true" className="tabular-nums">{count}</Badge>
      </h2>
      <ul className="-mx-px -mb-px divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-surface shadow-xs">{children}</ul>
    </section>
  );
}

/** One notice: the icon carries the colour of the status, the action sits under the text. */
function Row({ icon, title, detail, platform, action }: { icon: ReactNode; title: ReactNode; detail: string; platform?: string; action: ReactNode }) {
  return (
    <li className="flex gap-3 px-4 py-3.5 text-sm transition-colors hover:bg-raised/40">
      <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 font-medium text-ink [overflow-wrap:anywhere]">{title}</p>
        <p className="text-muted-ink">{detail}</p>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {action}
          {platform && <Badge variant="outline"><PlatformIcon platform={platform} />{PLATFORM_NAMES[platform] ?? platform}</Badge>}
        </div>
      </div>
    </li>
  );
}

export function InboxPage({ projects }: { projects: Project[] }) {
  const activity = useActivity();
  const { t, day } = useLocale();
  const [failed, setFailed] = useState(false);
  if (!activity) return null;
  const inbox = activity.inbox;
  if (inbox === null) {
    return activity.inboxFailed ? <LoadError message={t("inbox.error")} onRetry={activity.refresh} /> : <Skeleton rows={4} height={60} />;
  }
  const approvals = inbox.approvals ?? [];
  const failures = inbox.failures ?? [];
  const accounts = inbox.accounts ?? [];
  const project = (run: InboxRun) => projects.find((item) => item.project_id === run.project_id)?.name ?? t("inbox.noProject");
  const title = (run: InboxRun) => run.title || run.display_url;
  const open = (run: InboxRun, label: string) => (
    <Link
      to={`/workflows/${encodeURIComponent(run.workflow_id)}`}
      className={buttonVariants({ size: "sm" })}
    >
      {label}
    </Link>
  );
  const acknowledge = async (workflowId: string) => {
    setFailed(false);
    try {
      await activity.acknowledge(workflowId);
    } catch {
      setFailed(true);
    }
  };

  if (approvals.length + failures.length + accounts.length === 0) return <EmptyState icon={<Inbox aria-hidden="true" />}>{t("inbox.empty")}</EmptyState>;
  return (
    <div className="flex flex-col gap-6">
      {failed && (
        <p role="alert" className="text-sm text-status-failed">
          {t("inbox.ackFailed")}
        </p>
      )}
      {approvals.length > 0 && (
        <Group title={t("inbox.approvals")} count={approvals.length}>
          {approvals.map((run) => (
            <Row
              key={run.workflow_id}
              icon={<Hourglass aria-hidden="true" className="text-status-waiting" />}
              platform={run.platform}
              title={title(run)}
              detail={`${project(run)} · ${t("inbox.waitingSince", { time: day(run.updated_at) })}`}
              action={open(run, t("inbox.review"))}
            />
          ))}
        </Group>
      )}
      {failures.length > 0 && (
        <Group title={t("inbox.failures")} count={failures.length}>
          {failures.map((run) => (
            <Row
              key={run.workflow_id}
              icon={<CircleX aria-hidden="true" className="text-status-failed" />}
              platform={run.platform}
              title={<Link to={`/workflows/${encodeURIComponent(run.workflow_id)}`} className="hover:underline">{title(run)}</Link>}
              detail={`${project(run)} · ${t("inbox.failedAt", { time: day(run.updated_at) })}`}
              action={
                <Button variant="outline" size="sm" onClick={() => void acknowledge(run.workflow_id)}>
                  {t("inbox.acknowledge")}
                </Button>
              }
            />
          ))}
        </Group>
      )}
      {accounts.length > 0 && (
        <Group title={t("inbox.accounts")} count={accounts.length}>
          {accounts.map((account) => (
            <Row
              key={account.account_id}
              icon={<CircleAlert aria-hidden="true" className="text-status-waiting" />}
              title={`${account.label} · ${PLATFORM_NAMES[account.platform] ?? account.platform}`}
              detail={
                account.status === "cooldown" && account.cooldown_until
                  ? t("inbox.cooldown", { time: day(account.cooldown_until) })
                  : account.status === "expired"
                    ? t("inbox.expired")
                    : t("inbox.attention")
              }
              action={
                <Link to="/accounts" className={buttonVariants({ variant: "outline", size: "sm" })}>
                  {t("inbox.openAccounts")}
                </Link>
              }
            />
          ))}
        </Group>
      )}
    </div>
  );
}
