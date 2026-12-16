// Metric tile, empty state, load error, skeleton and confirm dialog (DESIGN §6).
import type { ComponentProps, ReactNode } from "react";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton as SkeletonBar } from "@/components/ui/skeleton";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

/** Figures side by side on one card, divided by lines. */
export function MetricStrip({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <div className={cn("grid grid-cols-2 overflow-hidden rounded-xl border border-hairline bg-card", className)} {...props}>
      {children}
    </div>
  );
}

/** Only real numbers: with no value there is no tile. */
export function MetricTile({ value, label, delta, icon }: { value: string | null; label: string; delta?: string; icon?: ReactNode }) {
  if (value === null) return null;
  return (
    <div className="flex flex-col justify-between gap-3 -mr-px -mb-px border-r border-b border-hairline p-4 md:gap-4 md:px-5">
      <p className="flex items-center gap-3 text-xs text-muted-ink md:text-sm">
        {icon && <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg border border-hairline bg-raised text-ink shadow-sm max-md:hidden [&_svg]:size-4">{icon}</span>}
        <span>
          {label}
          {delta && <span className="ml-2 text-faint">{delta}</span>}
        </span>
      </p>
      <p className="text-lg font-semibold tracking-tight whitespace-nowrap text-ink tabular-nums">{value}</p>
    </div>
  );
}

/** One sentence and one action; `text` says what to do when the sentence alone does not. */
export function EmptyState({ children, icon, text, action }: { children: ReactNode; icon?: ReactNode; text?: ReactNode; action?: ReactNode }) {
  return (
    <Empty>
      <EmptyHeader>
        {icon && <EmptyMedia variant="icon">{icon}</EmptyMedia>}
        <EmptyTitle>{children}</EmptyTitle>
        {text && <EmptyDescription>{text}</EmptyDescription>}
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

/** What could not load, and the way to try again. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useLocale();
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-failed/25 bg-status-failed/10 px-4 py-3 text-sm text-status-failed">
      <p>{message}</p>
      <Button variant="outline" onClick={onRetry}>{t("common.retry")}</Button>
    </div>
  );
}

/** Loading rows in the shape of what is coming; never a full-page spinner. */
export function Skeleton({ rows = 3, height = 40, className }: { rows?: number; height?: number; className?: string }) {
  const { t } = useLocale();
  return (
    <div role="status" aria-label={t("common.loading")} className={cn("flex flex-col gap-3", className)}>
      {Array.from({ length: rows }, (_, index) => <SkeletonBar key={index} style={{ height }} />)}
    </div>
  );
}

/**
 * Asks before an action that cannot be undone, saying what happens and what is kept. The
 * confirm label is a verb and an object ("Cancel run"); `danger` paints it red.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  danger = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  /** Names what staying means when "Cancel" would be ambiguous ("Keep running"). */
  cancelLabel?: string;
  onConfirm: () => void;
  danger?: boolean;
}) {
  const { t } = useLocale();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel ?? t("common.cancel")}</AlertDialogCancel>
          <Button
            variant={danger ? "destructive" : "default"}
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
