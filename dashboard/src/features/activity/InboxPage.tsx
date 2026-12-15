// Inbox (DESIGN §8.7): approvals, failed runs and accounts, each with one action.
import { CircleAlert, CircleX, Hourglass, Inbox } from "lucide-react";
import { Link } from "react-router";
import { useState, type ReactNode } from "react";

import type { InboxRun, Project } from "@/api/control-plane";
import { EmptyState, LoadError, Skeleton } from "@/components/Feedback";
import { PlatformIcon } from "@/components/PlatformIcon";
import { Button, buttonVariants } from "@/components/ui/button";
import { useLocale } from "@/lib/locale";
import { PLATFORM_NAMES } from "@/lib/platforms";

import { useActivity } from "./activity";

/** One kind of thing that needs the person; its icon carries the colour of the status it stands for. */
function Group({ title, count, icon, children }: { title: string; count: number; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-hairline bg-raised/50">
      <h2 className="flex h-11 items-center gap-2 px-4 text-sm font-semibold text-ink [&>svg]:order-first [&>svg]:size-4">
        {title}
        {icon}
        <span aria-hidden="true" className="ml-auto text-xs font-normal text-muted-ink tabular-nums">{count}</span>
      </h2>
      <ul className="-mx-px -mb-px flex flex-col divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-surface">{children}</ul>
    </section>
  );
}

function Row({ lead, title, detail, action }: { lead: ReactNode; title: ReactNode; detail: string; action: ReactNode }) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-4 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-raised text-muted-ink">{lead}</span>
      <div className="min-w-0">
        <p className="line-clamp-2 text-sm font-medium text-ink [overflow-wrap:anywhere]">{title}</p>
        <p className="text-xs/5 text-muted-ink">{detail}</p>
      </div>
      <div className="col-start-2 justify-self-start sm:col-start-3">{action}</div>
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
      className={buttonVariants()}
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
    <div className="flex max-w-[1200px] flex-col gap-6">
      {failed && (
        <p role="alert" className="text-sm text-status-failed">
          {t("inbox.ackFailed")}
        </p>
      )}
      {approvals.length > 0 && (
        <Group title={t("inbox.approvals")} count={approvals.length} icon={<Hourglass aria-hidden="true" className="text-status-waiting" />}>
          {approvals.map((run) => (
            <Row
              key={run.workflow_id}
              lead={<PlatformIcon platform={run.platform} />}
              title={title(run)}
              detail={`${project(run)} · ${t("inbox.waitingSince", { time: day(run.updated_at) })}`}
              action={open(run, t("inbox.review"))}
            />
          ))}
        </Group>
      )}
      {failures.length > 0 && (
        <Group title={t("inbox.failures")} count={failures.length} icon={<CircleX aria-hidden="true" className="text-status-failed" />}>
          {failures.map((run) => (
            <Row
              key={run.workflow_id}
              lead={<PlatformIcon platform={run.platform} />}
              title={<Link to={`/workflows/${encodeURIComponent(run.workflow_id)}`} className="hover:underline">{title(run)}</Link>}
              detail={`${project(run)} · ${t("inbox.failedAt", { time: day(run.updated_at) })}`}
              action={
                <Button variant="outline" onClick={() => void acknowledge(run.workflow_id)}>
                  {t("inbox.acknowledge")}
                </Button>
              }
            />
          ))}
        </Group>
      )}
      {accounts.length > 0 && (
        <Group title={t("inbox.accounts")} count={accounts.length} icon={<CircleAlert aria-hidden="true" className="text-status-waiting" />}>
          {accounts.map((account) => (
            <Row
              key={account.account_id}
              lead={<PlatformIcon platform={account.platform} />}
              title={`${account.label} · ${PLATFORM_NAMES[account.platform] ?? account.platform}`}
              detail={
                account.status === "cooldown" && account.cooldown_until
                  ? t("inbox.cooldown", { time: day(account.cooldown_until) })
                  : account.status === "expired"
                    ? t("inbox.expired")
                    : t("inbox.attention")
              }
              action={
                <Link to="/accounts" className={buttonVariants({ variant: "outline" })}>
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
