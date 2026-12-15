// Billing (DESIGN §8.10): the plan and its limits, stated honestly while billing is not live.
import { Clapperboard, CreditCard, Hourglass, Infinity as Unlimited, ListVideo } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";

import { billingClient, BillingRequestError, type BillingClient, type BillingView } from "@/api/billing";
import { EmptyState, LoadError, Skeleton } from "@/components/Feedback";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { IconTile } from "@/components/Panel";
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

const CARD = "overflow-hidden rounded-xl border border-hairline bg-surface text-sm text-ink";

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <header>
        <h2 id={id} className="text-base font-semibold text-ink">{title}</h2>
        <p className="text-sm text-muted-ink">{description}</p>
      </header>
      {children}
    </section>
  );
}

function CardFoot({ children }: { children: ReactNode }) {
  return <footer className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-t border-hairline bg-raised/50 px-5 py-2.5 text-muted-ink">{children}</footer>;
}

function Limit({ icon, label, used, allowed }: { icon: ReactNode; label: string; used: number; allowed: number | null | undefined }) {
  const { t, number } = useLocale();
  const full = allowed != null && used >= allowed;
  return (
    <div className="flex flex-col gap-4 p-5 not-first:border-t not-first:border-hairline sm:not-first:border-t-0 sm:not-first:border-l">
      <div className="flex items-center gap-3">
        <IconTile>{icon}</IconTile>
        <div>
          <p className="font-medium">{label}</p>
          <p className="text-muted-ink">{t("billing.limits")}</p>
        </div>
      </div>
      <div>
        <p className={cn("text-lg font-semibold tracking-tight tabular-nums", full && "text-status-waiting")}>
          {number(used)} / {allowed == null ? "∞" : number(allowed)}
        </p>
        {allowed ? (
          <Progress aria-label={label} value={Math.min(used, allowed)} max={allowed} className={cn("mt-2 **:data-[slot=progress-track]:h-2", full && "**:data-[slot=progress-indicator]:bg-status-waiting")} />
        ) : null}
      </div>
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
  if (!view) return <Skeleton rows={2} height={152} />;
  if (view.unlimited) return <EmptyState icon={<Unlimited aria-hidden="true" />}>{t("billing.unlimited")}</EmptyState>;
  const live = Boolean(view.checkout_available);
  const price = view.plan && view.plans.find((plan) => plan.plan_id === view.plan?.plan_id);
  return (
    <div className="flex flex-col gap-10">
      {!live && (
        <div role="status" className="flex gap-3 rounded-xl border border-status-waiting/25 bg-status-waiting/10 p-4">
          <Hourglass aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-status-waiting" />
          <div>
            <p className="text-sm font-medium text-ink">{t("billing.notLiveTitle")}</p>
            <p className="mt-1 text-sm text-muted-ink">{t("billing.notLiveBody")}</p>
          </div>
        </div>
      )}
      <Section title={t("billing.plan")} description={t("billing.planHint")}>
        <div className={CARD}>
          <div className="flex flex-col gap-6 p-5 md:flex-row md:px-6">
            <div className="flex min-w-0 flex-1 gap-4">
              <IconTile className="size-10.5 [&_svg]:size-5"><CreditCard /></IconTile>
              <div className="min-w-0">
                <h3 className="flex flex-wrap items-center gap-2 text-base leading-snug font-medium">
                  {view.plan?.name ?? t("billing.free")}
                  <Badge tone="done">{t("billing.active")}</Badge>
                </h3>
                {price && <p className="mt-1.5 font-medium tabular-nums">{t("billing.planPrice", { price: rupiah(price.price_idr), days: price.period_days ?? 30 })}</p>}
                {view.plan && <p className="mt-1.5 text-muted-ink">{t("billing.planAllows", { workflows: view.plan.workflows_per_period, videos: view.plan.videos_per_period })}</p>}
              </div>
            </div>
            <dl className="flex gap-x-8 gap-y-4 max-md:flex-wrap md:w-44 md:flex-col">
              {view.period_end && (
                <div>
                  <dt className="text-xs text-muted-ink">{t("billing.periodEnds")}</dt>
                  <dd className="font-medium">{day(view.period_end)}</dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-muted-ink">{t("billing.invoices")}</dt>
                <dd className="font-medium tabular-nums">{view.invoices.length > 0 ? number(view.invoices.length) : t("billing.noInvoices")}</dd>
              </div>
            </dl>
          </div>
          {!live && <CardFoot>{t("billing.plansLater")}</CardFoot>}
        </div>
        <div className={CARD}>
          <div className="grid sm:grid-cols-2">
            <Limit icon={<ListVideo />} label={t("billing.workflows")} used={view.workflows_used} allowed={view.workflows_allowed} />
            <Limit icon={<Clapperboard />} label={t("billing.videos")} used={view.videos_used} allowed={view.videos_allowed} />
          </div>
          <CardFoot>
            <p>{t("billing.usageNote")}</p>
            <a href="/usage" className={buttonVariants({ variant: "outline", size: "sm" })}>{t("billing.viewUsage")}</a>
          </CardFoot>
        </div>
      </Section>
      {error && (
        <p role="alert" className="text-sm text-status-failed">
          {t(error)}
        </p>
      )}
      {live && (
        <Section title={t("billing.plans")} description={t("billing.plansHint")}>
          <ul className="grid gap-3 md:grid-cols-3">
            {view.plans.map((plan) => (
              <li key={plan.plan_id} className={cn("flex flex-col gap-2 rounded-xl border bg-surface p-4 text-sm", plan.plan_id === view.plan?.plan_id ? "border-copper/60" : "border-hairline")}>
                <strong className="text-base font-semibold text-ink">{plan.name}</strong>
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
        </Section>
      )}
      {view.invoices.length > 0 && (
        <Section title={t("billing.invoices")} description={t("billing.invoicesHint")}>
          <div className={cn(CARD, "px-2")}>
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
        </Section>
      )}
    </div>
  );
}
