
// Usage (DESIGN §8.10): this month's counts, bars per day, and today's source-account sessions.
import { ChartColumn, Clapperboard, HardDrive, ListVideo, Timer } from "lucide-react";
import { useEffect, useState } from "react";

import { usageClient, type UsageClient, type UsageView } from "@/api/usage";
import { EmptyState, LoadError, MetricStrip, MetricTile, Skeleton } from "@/components/Feedback";
import { Tray, TrayCard } from "@/components/Panel";
import { PlatformIcon } from "@/components/PlatformIcon";
import { Progress } from "@/components/ui/progress";
import { Skeleton as SkeletonBar } from "@/components/ui/skeleton";
import { useLocale } from "@/lib/locale";
import { PLATFORM_NAMES } from "@/lib/platforms";
import { cn } from "@/lib/utils";

type Day = { day: number; value: number };
type UsageDay = NonNullable<UsageView["days"]>[number];

/** Every day of the month so far, with zeros where nothing happened. */
function monthDays(month: string, days: UsageView["days"], pick: (day: UsageDay) => number, today: Date): Day[] {
  const [year, number] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const current = today.getUTCFullYear() === year && today.getUTCMonth() + 1 === number;
  const values = new Map((days ?? []).map((item) => [Number(item.day.slice(8, 10)), pick(item)]));
  return Array.from({ length: current ? today.getUTCDate() : last }, (_, index) => ({ day: index + 1, value: values.get(index + 1) ?? 0 }));
}

/** Hand-drawn SVG bars (no chart library, restyle R4): the last day shown is the brightest. */
function Bars({ title, days, total }: { title: string; days: Day[]; total: string }) {
  const { t, number } = useLocale();
  const top = Math.max(1, ...days.map((item) => item.value));
  const width = 100 / Math.max(days.length, 1);
  // A week mark right beside the last day would touch its number.
  const ticks = days.filter((_, index) => index === 0 || index === days.length - 1 || ((index + 1) % 7 === 0 && index < days.length - 3));
  return (
    <figure className="flex min-w-0 flex-1 flex-col gap-3 rounded-lg border border-hairline bg-surface p-4 shadow-xs">
      <figcaption className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-semibold text-ink">{title}</span>
        <span className="text-muted-ink tabular-nums">{t("usage.total", { count: total })}</span>
      </figcaption>
      <svg
        viewBox="0 0 100 40"
        preserveAspectRatio="none"
        className="h-32 w-full"
        role="img"
        aria-label={`${title}: ${days.map((item) => `${item.day}: ${item.value}`).join(", ")}`}
      >
        {days.map((item, index) => {
          const height = (item.value / top) * 38;
          return (
            <rect
              key={item.day}
              x={index * width + width * 0.15}
              y={40 - height}
              width={width * 0.7}
              height={height}
              rx={0.6}
              className={index === days.length - 1 ? "fill-copper" : "fill-copper/60 hover:fill-copper"}
            >
              <title>{`${number(item.day)}: ${number(item.value)}`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="relative h-4 text-xs text-muted-ink tabular-nums">
        {ticks.map((item) => (
          <span key={item.day} className="absolute -translate-x-1/2" style={{ left: `${(item.day - 0.5) * width}%` }}>
            {item.day}
          </span>
        ))}
      </div>
      <details className="border-t border-hairline pt-2 text-sm">
        <summary className="cursor-pointer rounded-sm py-1 text-muted-ink hover:text-ink">{t("usage.dailyDetails")}</summary>
        <table className="mt-2 w-full text-left" aria-label={title}>
          <thead>
            <tr>
              <th scope="col" className="pb-1 font-medium">{t("usage.day")}</th>
              <th scope="col" className="pb-1 font-medium">{t("usage.count")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline text-muted-ink tabular-nums">
            {days.map(({ day, value }) => <tr key={day}><td className="py-1">{number(day)}</td><td>{number(value)}</td></tr>)}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

export function UsagePage({ client = usageClient, now }: { client?: Pick<UsageClient, "get">; now?: Date }) {
  const { t, number, duration, locale } = useLocale();
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [today] = useState(() => now ?? new Date());

  useEffect(() => {
    setError(false);
    client.get().then(setUsage, () => setError(true));
  }, [client, attempt]);

  if (error) return <LoadError message={t("usage.error")} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!usage) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton rows={4} height={84} className="grid grid-cols-2 lg:grid-cols-4" />
        <SkeletonBar className="h-64" />
      </div>
    );
  }
  const month = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${usage.month}-01T00:00:00Z`));
  const gigabytes = usage.stored_bytes >= 1_000_000_000;
  const stored = `${number(Math.round(usage.stored_bytes / (gigabytes ? 100_000_000 : 100_000)) / 10)} ${gigabytes ? "GB" : "MB"}`;
  const workflows = monthDays(usage.month, usage.days, (item) => item.workflows, today);
  const videos = monthDays(usage.month, usage.days, (item) => item.videos, today);
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="usage-month" className="flex flex-col gap-3">
      <h2 id="usage-month" className="text-base font-semibold text-ink">{t("usage.subtitle", { month })}</h2>
      <MetricStrip className="lg:grid-cols-4">
        <MetricTile value={number(usage.workflows)} label={t("usage.workflows")} icon={<ListVideo />} />
        <MetricTile value={number(usage.videos)} label={t("usage.videos")} icon={<Clapperboard />} />
        <MetricTile value={duration(usage.rendered_seconds)} label={t("usage.renderTime")} icon={<Timer />} />
        <MetricTile value={stored} label={t("usage.stored")} icon={<HardDrive />} />
      </MetricStrip>
      {(usage.days ?? []).length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2">
          <Tray><Bars title={t("usage.workflows")} days={workflows} total={number(usage.workflows)} /></Tray>
          <Tray><Bars title={t("usage.videos")} days={videos} total={number(usage.videos)} /></Tray>
        </div>
      ) : (
        <EmptyState icon={<ChartColumn aria-hidden="true" />}>{t("usage.noDays")}</EmptyState>
      )}
      </section>
      <section aria-labelledby="usage-sessions" className="flex flex-col gap-3">
        <div>
          <h2 id="usage-sessions" className="text-base font-semibold text-ink">{t("usage.sessions")}</h2>
          <p className="max-w-prose text-sm text-muted-ink">{t("usage.poolNote")}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {usage.quotas.map((quota) => {
            const name = PLATFORM_NAMES[quota.platform] ?? quota.platform;
            const limit = quota.daily_leases;
            const left = quota.remaining_today ?? 0;
            return (
              <Tray key={quota.platform}>
                <TrayCard
                  title={<span className="flex items-center gap-2"><PlatformIcon platform={quota.platform} className="size-4" />{name}</span>}
                >
                  <p className="mt-3 flex items-baseline justify-between gap-2">
                    <span className="text-muted-ink">{t("usage.col.used")}</span>
                    <span className="text-base font-semibold tabular-nums">{number(quota.used_today)}</span>
                  </p>
                  {limit ? (
                    <Progress
                      aria-label={name}
                      value={Math.min(quota.used_today, limit)}
                      max={limit}
                      className={cn("mt-2 **:data-[slot=progress-track]:h-2", left === 0 && "**:data-[slot=progress-indicator]:bg-status-waiting")}
                    />
                  ) : null}
                  <p className="mt-2 flex items-baseline justify-between gap-2 tabular-nums">
                    {limit == null ? <span className="text-muted-ink">{t("usage.noLimit")}</span> : (
                      <>
                        <span className={cn("font-semibold", left === 0 ? "text-status-waiting" : "text-status-done")}>{t("usage.left", { left: number(left) })}</span>
                        <span className="text-xs text-muted-ink">{t("usage.ofLimit", { limit: number(limit) })}</span>
                      </>
                    )}
                  </p>
                </TrayCard>
              </Tray>
            );
          })}
        </div>
      </section>
      <p className="text-xs text-muted-ink">{t("usage.pricesNote")}</p>
    </div>
  );
}
