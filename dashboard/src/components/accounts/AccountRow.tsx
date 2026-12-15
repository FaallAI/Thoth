import { useEffect, useState } from "react";
import { Ellipsis } from "lucide-react";
import { ConfirmDialog } from "@/components/Feedback";
import { STACKED } from "@/components/accounts/table";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { NativeSelect } from "@/components/ui/field";
import { Progress } from "@/components/ui/progress";
import { TableCell, TableRow } from "@/components/ui/table";
import {
  errorKey,
  platformLabel,
  type SourceAccount,
  type SourceAccountsClient,
  type SourceProxy,
} from "@/api/source-accounts";
import { formatClock } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<SourceAccount["status"], BadgeTone> = { healthy: "done", cooldown: "waiting", expired: "failed", disabled: "neutral" };
const DAY_MS = 86_400_000;
// Spec 2026-11-30: releasing after the platform blocked or challenged the account asks first.
const RISKY = new Set(["blocked", "challenge"]);
const REASONS = new Set(["blocked", "challenge", "rate_limited"]);
// The dropdown's last entry opens the proxy import instead of choosing a proxy.
const IMPORT = "__import__";

export type Notify = (tone: "ok" | "error", text: string) => void;

/** One account: health and why, the proxy chosen in place, and every action on it. */
export function AccountRow({ account, proxies, budget, now, client, onChanged, notify, onReimport, onEdit, onImportProxies }: {
  account: SourceAccount;
  proxies: SourceProxy[];
  budget: number;
  now: number;
  client: SourceAccountsClient;
  onChanged: () => void;
  notify: Notify;
  onReimport: () => void;
  onEdit: () => void;
  onImportProxies: () => void;
}) {
  const { t, plural, day } = useLocale();
  const [proxyId, setProxyId] = useState(account.proxy_id ?? "");
  const [testing, setTesting] = useState(false);
  const [confirm, setConfirm] = useState<"release" | "delete" | null>(null);
  useEffect(() => setProxyId(account.proxy_id ?? ""), [account.proxy_id]);

  const name = platformLabel(account.platform);
  const left = account.cooldown_until ? (Date.parse(account.cooldown_until) - now) / 1_000 : 0;
  const cooling = account.status === "cooldown" && left > 0;
  const expiry = account.cookies_earliest_expiry
    ? Math.ceil((Date.parse(account.cookies_earliest_expiry) - now) / DAY_MS)
    : null;
  const outcome = account.last_outcome ? t(`sa.outcome.${account.last_outcome}`) : t("sa.outcome.none");
  const bad = account.last_outcome !== null && account.last_outcome !== "success";
  const since = account.cooldown_started_at ? t("sa.since", { date: day(account.cooldown_started_at) }) : "";
  const reason = cooling && account.last_outcome && REASONS.has(account.last_outcome)
    ? t(`sa.because.${account.last_outcome as "blocked"}`, { platform: name })
    : null;
  const label = { label: account.label };

  async function act(action: () => Promise<unknown>, done?: string) {
    try {
      await action();
      if (done) notify("ok", done);
      onChanged();
    } catch (failure) {
      notify("error", t(errorKey(failure)));
    }
  }

  async function pickProxy(next: string) {
    const before = proxyId;
    setProxyId(next);
    try {
      await client.update(account.id, { proxy_id: next || null });
      notify("ok", t("sa.proxySaved", label));
      onChanged();
    } catch (failure) {
      setProxyId(before);
      notify("error", t(errorKey(failure)));
    }
  }

  async function test() {
    setTesting(true);
    try {
      const checked = await client.test(account.id);
      notify(checked.result === "expired" ? "error" : "ok", t(`sa.test.${checked.result}`, label));
      onChanged();
    } catch (failure) {
      notify("error", t(errorKey(failure)));
    } finally {
      setTesting(false);
    }
  }

  const release = () => act(() => client.releaseCooldown(account.id), t("sa.released", label));
  const listed = proxies.some((proxy) => proxy.id === account.proxy_id);

  return <TableRow className={STACKED.row}>
    <TableCell className={cn(STACKED.cell, STACKED.wide)}>
      <p className="min-w-32 font-medium text-ink [overflow-wrap:anywhere]">{account.label}</p>
    </TableCell>
    <TableCell data-label={t("sa.col.health")} className={STACKED.cell}>
      <span className="flex flex-wrap gap-1">
        <Badge tone={STATUS_TONE[account.status]} dot="still">{t(`sa.status.${account.status}`)}</Badge>
        {account.proxy_failing && <Badge tone="failed">{t("sa.proxyFailing")}</Badge>}
      </span>
      {reason && <p className="mt-1 text-xs text-muted-ink">{reason}{since ? ` · ${since}` : ""}</p>}
    </TableCell>
    <TableCell data-label={t("sa.col.cooldown")} className={cn(STACKED.cell, "text-status-waiting tabular-nums")}>{cooling ? formatClock(left) : <span className="text-muted-ink">—</span>}</TableCell>
    <TableCell data-label={t("sa.col.proxy")} className={cn(STACKED.cell, "@max-xl:col-span-full")}>
      <NativeSelect className="w-40 @max-5xl:w-full" aria-label={t("sa.proxyFor", label)} value={proxyId}
        onChange={(event) => (event.target.value === IMPORT ? onImportProxies() : void pickProxy(event.target.value))}>
        <option value="">{t("sa.direct")}</option>
        {!listed && account.proxy_id && <option value={account.proxy_id}>{account.proxy_display ?? t("sa.unlisted")}</option>}
        {proxies.map((proxy) => {
          const held = proxy.account_id != null && proxy.account_id !== account.id;
          const failing = proxy.last_check_result != null && proxy.last_check_result !== "ok";
          return <option key={proxy.id} value={proxy.id} disabled={held}>
            {proxy.display}
            {held ? ` · ${t("sa.inUse", { platform: platformLabel(proxy.account_platform ?? ""), label: proxy.account_label ?? "" })}` : ""}
            {failing ? ` · ${t("sa.proxyFailing")}` : ""}
          </option>;
        })}
        <option value={IMPORT}>+ {t("px.import")}</option>
      </NativeSelect>
    </TableCell>
    <TableCell data-label={t("sa.col.leases")} className={STACKED.cell}>
      <span className="whitespace-nowrap text-ink tabular-nums">{budget ? `${account.uses_today} / ${budget}` : String(account.uses_today)}</span>
      {budget > 0 && <Progress aria-label={t("sa.col.leases")} value={Math.min(account.uses_today, budget)} max={budget} className="mt-1.5 max-w-24" />}
    </TableCell>
    <TableCell data-label={t("sa.col.outcome")} className={cn(STACKED.cell, bad ? "text-status-failed" : "text-ink")}>
      {outcome}{account.last_used_at ? ` · ${day(account.last_used_at)}` : ""}
    </TableCell>
    <TableCell data-label={t("sa.col.cookies")} className={cn(STACKED.cell, expiry !== null && expiry <= 0 ? "text-status-failed" : "text-muted-ink")}>
      {expiry === null ? t("sa.sessionOnly") : expiry <= 0 ? t("sa.cookiesExpired") : plural("sa.expiresIn", expiry)}
    </TableCell>
    <TableCell className={cn(STACKED.cell, STACKED.wide)}><div className="flex flex-wrap items-center gap-1.5 @5xl:flex-nowrap">
      <Button variant="outline" size="sm" disabled={testing} aria-label={t("sa.testLabel", label)}
        onClick={() => void test()}>{testing ? t("sa.testing") : t("sa.test")}</Button>
      {cooling && <Button variant="outline" size="sm" aria-label={t("sa.releaseLabel", label)}
        onClick={() => (RISKY.has(account.last_outcome ?? "") ? setConfirm("release") : void release())}>{t("sa.release")}</Button>}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("sa.moreActions", label)} />}>
          <Ellipsis aria-hidden="true" /></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-44">
          <DropdownMenuItem aria-label={t("sa.reimportLabel", label)} onClick={onReimport}>{t("sa.reimport")}</DropdownMenuItem>
          <DropdownMenuItem aria-label={t("sa.editLabel", label)} onClick={onEdit}>{t("sa.edit")}</DropdownMenuItem>
          {account.status === "disabled"
            ? <DropdownMenuItem aria-label={t("sa.enableLabel", label)} onClick={() => void act(() => client.update(account.id, { disabled: false }), t("sa.enabledDone", label))}>{t("sa.enable")}</DropdownMenuItem>
            : <DropdownMenuItem aria-label={t("sa.disableLabel", label)} onClick={() => void act(() => client.update(account.id, { disabled: true }), t("sa.disabledDone", label))}>{t("sa.disable")}</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" aria-label={t("sa.deleteLabel", label)} onClick={() => setConfirm("delete")}>{t("sa.delete")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog open={confirm === "release"} onOpenChange={(open) => !open && setConfirm(null)}
        title={t("sa.releaseTitle")} confirmLabel={t("sa.releaseAnyway")} danger
        description={t(account.last_outcome === "challenge" ? "sa.releaseChallenge" : "sa.releaseBlocked", { platform: name, label: account.label, since })}
        onConfirm={() => { setConfirm(null); void release(); }} />
      <ConfirmDialog open={confirm === "delete"} onOpenChange={(open) => !open && setConfirm(null)}
        title={t("sa.deleteLabel", label)} confirmLabel={t("sa.deleteAccount")} danger
        description={t("sa.deleteConfirmText", label)}
        onConfirm={() => { setConfirm(null); void act(() => client.remove(account.id), t("sa.deleted", label)); }} />
    </div></TableCell>
  </TableRow>;
}
