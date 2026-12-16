// The run tray and the inbox bell in the top bar (DESIGN §4, §7.6).
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { ArrowRight, Bell } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import type { Project } from "@/api/control-plane";
import { StageStepper } from "@/components/RunProgress";
import { useLocale } from "@/lib/locale";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

import { useActivity } from "./activity";

/** "2 running · 1 waiting"; opened, every active run with its compact stepper. */
export function RunTray({ projects }: { projects: Project[] }) {
  const activity = useActivity();
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const now = useNow(1_000, open);
  if (!activity) return null;
  const waiting = activity.active.filter((run) => run.status === "awaiting_approval").length;
  const running = activity.active.length - waiting;
  const summary = t("tray.summary", { running, waiting });
  if (activity.active.length === 0) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" aria-label={summary} />}>
        <span aria-hidden="true" className={cn("size-1.5 rounded-full", running > 0 ? "animate-pulse bg-status-running" : "bg-status-waiting max-lg:bg-status-idle")} />
        <span className="max-lg:hidden">{summary}</span>
        <span aria-hidden="true" className="flex items-center gap-1.5 tabular-nums lg:hidden">
          {running}
          <span className="size-1.5 rounded-full bg-status-waiting" />
          {waiting}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[min(480px,calc(100vw-32px))] gap-1">
        <div className="flex items-baseline justify-between px-2 py-1">
          <PopoverTitle>{t("tray.title")}</PopoverTitle>
          <span className="text-xs text-muted-ink">{summary}</span>
        </div>
        <ul className="flex max-h-[60vh] flex-col overflow-y-auto">
          {activity.active.map((run) => (
            <li key={run.workflow_id} className="flex items-start gap-3 rounded-md p-2 hover:bg-raised/50">
              <div className="min-w-0 flex-1">
                <Link
                  to={`/workflows/${encodeURIComponent(run.workflow_id)}`}
                  onClick={() => setOpen(false)}
                  className="block truncate text-sm font-medium text-ink hover:underline"
                >
                  {run.title || run.source.display_url}
                </Link>
                <p className="text-xs text-muted-ink">
                  {projects.find((project) => project.project_id === run.project_id)?.name ?? t("inbox.noProject")}
                </p>
                <div className="mt-2">
                  <StageStepper stages={run.stages ?? []} variant="compact" now={now} />
                </div>
              </div>
              {run.status === "awaiting_approval" && (
                <Link
                  to={`/workflows/${encodeURIComponent(run.workflow_id)}`}
                  onClick={() => setOpen(false)}
                  className={buttonVariants({ size: "sm" })}
                >
                  {t("tray.review")}
                </Link>
              )}
            </li>
          ))}
        </ul>
        <Link
          to="/workflows"
          onClick={() => setOpen(false)}
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "self-start")}
        >
          {t("tray.allRuns")}
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      </PopoverContent>
    </Popover>
  );
}

/** The bell names how many decisions wait and opens the inbox. */
export function InboxBell() {
  const activity = useActivity();
  const { t, plural } = useLocale();
  if (!activity) return null;
  const count = activity.waiting;
  return (
    <Link
      to="/inbox"
      aria-label={count > 0 ? t("topbar.inboxWith", { waiting: plural("inbox.count", count) }) : t("topbar.inbox")}
      className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "relative")}
    >
      <Bell aria-hidden="true" className="size-4" />
      {count > 0 && (
        <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-status-waiting px-1 text-xs leading-none font-semibold text-bg">
          {count}
        </span>
      )}
    </Link>
  );
}
