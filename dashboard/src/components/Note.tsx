import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, LockKeyhole, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const TONES: Record<"info" | "ok" | "warning" | "error" | "private", { icon: LucideIcon; box: string; mark: string }> = {
  info: { icon: Info, box: "border-hairline bg-surface text-ink", mark: "text-muted-ink" },
  private: { icon: LockKeyhole, box: "border-hairline bg-raised/50 text-muted-ink", mark: "text-muted-ink" },
  ok: { icon: CircleCheck, box: "border-status-done/25 bg-status-done/10 text-ink", mark: "text-status-done" },
  warning: { icon: CircleAlert, box: "border-status-waiting/25 bg-status-waiting/10 text-ink", mark: "text-status-waiting" },
  error: { icon: CircleAlert, box: "border-status-failed/25 bg-status-failed/10 text-status-failed", mark: "text-status-failed" },
};

/** One thing to know, beside what it is about. The icon repeats the colour's meaning. */
export function Note({ tone = "info", role, className, children }: {
  tone?: keyof typeof TONES;
  role?: "status" | "alert";
  className?: string;
  children: ReactNode;
}) {
  const { icon: Icon, box, mark } = TONES[tone];
  return <div role={role} className={cn("flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm", box, className)}>
    <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", mark)} />
    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div>
  </div>;
}
