// Billing (DESIGN §8.10): the plan and its limits, stated honestly while billing is not live.
import { Hourglass, Infinity as Unlimited } from "lucide-react";
import { useEffect, useState } from "react";

import { billingClient, BillingRequestError, type BillingClient, type BillingView } from "@/api/billing";
import { EmptyState, LoadError, Skeleton } from "@/components/Feedback";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

/** Rp99.000: dots between thousands, fixed whatever the runtime's locale data says. */
const rupiah = (value: number) => `Rp${String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
const REFUSALS = new Set(["already_on_plan", "plan_active", "unknown_plan"]);

const INVOICES: Record<string, { label: MessageKey; tone: BadgeTone }> = {
  pending: { label: "billing.invoice.pending", tone: "waiting" },
  paid: { label: "billing.invoice.paid", tone: "done" },
  failed: { label: "billing.invoice.failed", tone: "failed" },
  expired: { label: "billing.invoice.expired", tone: "neutral" },
};

function refusal(failure: unknown): MessageKey {
  if (!(failure instanceof BillingRequestError)) return "billing.refusal.unavailable";
  if (failure.status === 403) return "billing.refusal.forbidden";
  return failure.code && REFUSALS.has(failure.code) ? (`billing.refusal.${failure.code}` as MessageKey) : "billing.refusal.unavailable";
}

function Limit({ label, used, allowed }: { label: string; used: number; allowed: number | null | undefined }) {
  const { number } = useLocale();
  const full = allowed != null && used >= allowed;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-ink">{label}</span>
        <span className={cn("tabular-nums", full ? "text-status-waiting" : "text-muted-ink")}>
          {number(used)} / {allowed == null ? "∞" : number(allowed)}
        </span>
      </div>
      {allowed ? (
        <Progress aria-label={label} value={Math.min(used, allowed)} max={allowed} className={cn(full && "[&_[data-slot=progress-indicator]]:bg-status-waiting")} />
      ) : null}
    </div>
  );
}

export function BillingPage({
  client = billingClient,
  navigate = (url: string) => window.location.assign(url),
}: { client?: Pick<BillingClient, "get" | "checkout">; navigate?: (url: string) => void }) {
  const { t, day, number } = useLocale();
  const [view, setView] = useState<BillingView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const load = () => {
    setLoadFailed(false);
    return client.get().then(setView, () => setLoadFailed(true));
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  async function choose(planId: string) {
    setError(null);
    try {
      const made = await client.checkout(planId);
      if (made.invoice_url) navigate(made.invoice_url);
      else await load();
    } catch (failure) {
      setError(refusal(failure));
    }
  }

  if (loadFailed && !view) return <LoadError message={t("billing.error")} onRetry={() => void load()} />;
  if (!view) return <Skeleton rows={2} height={152} className="grid lg:grid-cols-2" />;
  if (view.unlimited) return <EmptyState icon={<Unlimited aria-hidden="true" />}>{t("billing.unlimited")}</EmptyState>;
  const live = Boolean(view.checkout_available);
  return (
    <div className="flex flex-col gap-6">
      {!live && (
        <div role="status" className="flex gap-3 rounded-xl border border-status-waiting/25 bg-status-waiting/10 p-4">
          <Hourglass aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-status-waiting" />
          <div>
            <p className="text-sm font-medium text-ink">{t("billing.notLiveTitle")}</p>
            <p className="mt-1 text-sm text-muted-ink">{t("billing.notLiveBody")}</p>
          </div>
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardDescription>{t("billing.currentPlan")}</CardDescription>
            <CardTitle className="text-2xl font-semibold">{view.plan?.name ?? t("billing.free")}</CardTitle>
            <CardAction><Badge tone="done" dot="still">{t("billing.active")}</Badge></CardAction>
          </CardHeader>
          <CardContent>
            <dl className="flex flex-col divide-y divide-hairline border-t border-hairline">
              {view.period_end && (
                <div className="flex justify-between gap-3 py-2.5">
                  <dt className="text-muted-ink">{t("billing.periodEnds")}</dt>
                  <dd className="text-ink">{day(view.period_end)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3 py-2.5">
                <dt className="text-muted-ink">{t("billing.invoices")}</dt>
                <dd className="text-ink tabular-nums">{view.invoices.length > 0 ? number(view.invoices.length) : t("billing.noInvoices")}</dd>
              </div>
            </dl>
            {!live && <p className="mt-2 text-muted-ink">{t("billing.plansLater")}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t("billing.limits")}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-5">
            <Limit label={t("billing.workflows")} used={view.workflows_used} allowed={view.workflows_allowed} />
            <Limit label={t("billing.videos")} used={view.videos_used} allowed={view.videos_allowed} />
          </CardContent>
        </Card>
      </div>
      {error && (
        <p role="alert" className="text-sm text-status-failed">
          {t(error)}
        </p>
      )}
      {live && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-medium text-ink">{t("billing.plans")}</h2>
          <ul className="grid gap-3 md:grid-cols-3">
            {view.plans.map((plan) => (
              <li key={plan.plan_id} className={cn("flex flex-col gap-2 rounded-xl border bg-surface p-4 text-sm", plan.plan_id === view.plan?.plan_id ? "border-copper/60" : "border-hairline")}>
                <strong className="text-base font-medium text-ink">{plan.name}</strong>
                <span className="text-ink tabular-nums">{t("billing.planPrice", { price: rupiah(plan.price_idr), days: plan.period_days ?? 30 })}</span>
                <span className="text-muted-ink">
                  {t("billing.planAllows", { workflows: plan.workflows_per_period, videos: plan.videos_per_period })}
                </span>
                {plan.plan_id === view.plan?.plan_id ? (
                  <span className="mt-auto flex min-h-8 items-center text-muted-ink">{t("billing.currentPlan")}</span>
                ) : (
                  <Button className="mt-auto" variant="outline" onClick={() => void choose(plan.plan_id)}>
                    {t("billing.choose", { name: plan.name })}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {view.invoices.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-base font-medium text-ink">{t("billing.invoices")}</h2>
          <div className="rounded-xl border border-hairline bg-surface px-2">
            <Table aria-label={t("billing.invoices")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("billing.col.date")}</TableHead>
                  <TableHead className="text-right">{t("billing.col.amount")}</TableHead>
                  <TableHead>{t("billing.col.status")}</TableHead>
                  <TableHead><span className="sr-only">{t("billing.pay")}</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.invoices.map((invoice) => {
                  const state = INVOICES[invoice.status];
                  return (
                    <TableRow key={invoice.invoice_id}>
                      <TableCell className="whitespace-normal">{day(invoice.created_at)}</TableCell>
                      <TableCell className="text-right tabular-nums">{rupiah(invoice.amount_idr)}</TableCell>
                      <TableCell><Badge tone={state?.tone ?? "neutral"}>{state ? t(state.label) : invoice.status}</Badge></TableCell>
                      <TableCell className="text-right">
                        {invoice.invoice_url && (
                          <a className={buttonVariants({ variant: "outline", size: "sm" })} href={invoice.invoice_url}>
                            {t("billing.pay")}
                          </a>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </section>
      )}
    </div>
  );
}
