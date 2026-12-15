// The run's activity feed (DESIGN §7.4): every step in order, the newest in view.
import { CircleX } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import type { WorkflowStep } from "@/api/control-plane";
import { RunPanel } from "@/components/RunPanel";
import { StepRow } from "@/components/RunProgress";
import { useLocale } from "@/lib/locale";

export function RunFeed({ title, steps, now, active, failure, footer }: {
  title: string;
  steps: WorkflowStep[];
  now: Date;
  /** The run is still going: its last step is the current one. */
  active: boolean;
  /** The name of the stage a failed run stopped at. */
  failure?: { stage: string };
  footer?: ReactNode;
}) {
  const { t } = useLocale();
  const log = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  // The list is capped, so it keeps the newest step in view until the person scrolls away from it.
  useEffect(() => {
    if (following.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [steps.length, failure]);
  return (
    <RunPanel title={title} footer={footer}>
      <div
        ref={log}
        tabIndex={0}
        role="group"
        aria-label={title}
        onScroll={({ currentTarget: box }) => { following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24; }}
        className="max-h-[440px] overflow-y-auto py-2 focus-visible:-outline-offset-2"
      >
        <ul>
          {steps.length === 0 && <li className="px-4 py-1.5 text-[13px]">{t("detail.emptyLog")}</li>}
          {steps.map((step, index) => (
            <StepRow key={step.seq} step={step} now={now} current={active && index === steps.length - 1} />
          ))}
          {failure && (
            <li className="mt-1 flex gap-2 border-t border-hairline px-4 pt-2.5 pb-1 text-[13px]">
              <CircleX aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-status-failed" />
              <div>
                <p className="font-medium text-ink">{t("detail.failedStep", { stage: failure.stage })}</p>
                <p>{t("detail.whatToDo")}</p>
              </div>
            </li>
          )}
        </ul>
      </div>
    </RunPanel>
  );
}
