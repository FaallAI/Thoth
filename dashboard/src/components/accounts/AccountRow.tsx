import { CultButton, CultNativeSelect } from "@/components/ui/cult-controls";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/Feedback";
import { PlatformIcon } from "@/components/PlatformIcon";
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

const STATUS_DOT = { healthy: "bg-status-done", cooldown: "bg-status-waiting", expired: "bg-status-failed", disabled: "bg-status-idle" };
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
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => setProxyId(account.proxy_id ?? ""), [account.proxy_id]);
  // The native menu stays open on its own; Escape or a click elsewhere closes it, as a menu does.
  useEffect(() => {
    const close = (event: Event) => {
      const element = menu.current;
      if (!element?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        element.querySelector("summary")?.focus();
      } else if (element.contains(event.target as Node)) return;
      element.open = false;
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, []);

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
    if (menu.current) menu.current.open = false;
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

  return <tr className="border-b border-hairline">
    <td className="py-3 pl-3">
      <div className="flex min-w-0 items-center gap-3">
        <PlatformIcon platform={account.platform} className="size-5 text-ink" />
        <p className="text-ink [overflow-wrap:anywhere]">{account.label}</p>
      </div>
    </td>
    <td data-label={t("sa.col.health")} className="py-3">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-raised px-2.5 py-0.5 text-[13px] whitespace-nowrap text-ink">
        <span aria-hidden="true" className={cn("size-2 rounded-full", STATUS_DOT[account.status])} />
        {t(`sa.status.${account.status}`)}
      </span>
      {account.proxy_failing && <span className="sa-chip-warn">{t("sa.proxyFailing")}</span>}
      {reason && <p className="mt-1 text-xs text-muted-ink">{reason}{since ? ` · ${since}` : ""}</p>}
    </td>
    <td data-label={t("sa.col.cooldown")} className="py-3 font-mono text-[13px] text-status-waiting">{cooling ? formatClock(left) : <span className="text-faint">—</span>}</td>
    <td data-label={t("sa.col.proxy")} className="py-3">
      <CultNativeSelect className="sa-proxy-select" aria-label={t("sa.proxyFor", label)} value={proxyId}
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
      </CultNativeSelect>
    </td>
    <td data-label={t("sa.col.leases")} className="py-3">
      <span className="flex items-center gap-2 font-mono text-[13px] whitespace-nowrap text-ink">
        {budget ? `${account.uses_today} / ${budget}` : String(account.uses_today)}
        {budget > 0 && <span aria-hidden="true" className="h-1 w-14 min-w-0 overflow-hidden rounded-full bg-well">
          <span className="block h-full rounded-full bg-copper" style={{ width: `${Math.min(100, (100 * account.uses_today) / budget)}%` }} />
        </span>}
      </span>
    </td>
    <td data-label={t("sa.col.outcome")} className={cn("py-3 text-[13px]", bad ? "text-status-failed" : "text-ink")}>
      {outcome}{account.last_used_at ? ` · ${day(account.last_used_at)}` : ""}
    </td>
    <td data-label={t("sa.col.cookies")} className="py-3 text-[13px] text-muted-ink">
      {expiry === null ? t("sa.sessionOnly") : expiry <= 0 ? t("sa.cookiesExpired") : plural("sa.expiresIn", expiry)}
    </td>
    <td className="py-3 pr-3"><div className="sa-row-actions">
      <CultButton type="button" disabled={testing} aria-label={t("sa.testLabel", label)}
        onClick={() => void test()}>{testing ? t("sa.testing") : t("sa.test")}</CultButton>
      {cooling && <CultButton type="button" aria-label={t("sa.releaseLabel", label)}
        onClick={() => (RISKY.has(account.last_outcome ?? "") ? setConfirm("release") : void release())}>{t("sa.release")}</CultButton>}
      <details ref={menu} className="sa-menu">
        <summary><span aria-hidden="true">⋯</span><span className="sr-only">{t("sa.moreActions", label)}</span></summary>
        <div className="sa-menu-list">
          <CultButton type="button" aria-label={t("sa.reimportLabel", label)} onClick={() => { if (menu.current) menu.current.open = false; onReimport(); }}>{t("sa.reimport")}</CultButton>
          <CultButton type="button" aria-label={t("sa.editLabel", label)} onClick={() => { if (menu.current) menu.current.open = false; onEdit(); }}>{t("sa.edit")}</CultButton>
          {account.status === "disabled"
            ? <CultButton type="button" aria-label={t("sa.enableLabel", label)} onClick={() => void act(() => client.update(account.id, { disabled: false }), t("sa.enabledDone", label))}>{t("sa.enable")}</CultButton>
            : <CultButton type="button" aria-label={t("sa.disableLabel", label)} onClick={() => void act(() => client.update(account.id, { disabled: true }), t("sa.disabledDone", label))}>{t("sa.disable")}</CultButton>}
          <CultButton type="button" className="sa-danger" aria-label={t("sa.deleteLabel", label)}
            onClick={() => { if (menu.current) menu.current.open = false; setConfirm("delete"); }}>{t("sa.delete")}</CultButton>
        </div>
      </details>
      <ConfirmDialog open={confirm === "release"} onOpenChange={(open) => !open && setConfirm(null)}
        title={t("sa.releaseTitle")} confirmLabel={t("sa.releaseAnyway")} danger
        description={t(account.last_outcome === "challenge" ? "sa.releaseChallenge" : "sa.releaseBlocked", { platform: name, label: account.label, since })}
        onConfirm={() => { setConfirm(null); void release(); }} />
      <ConfirmDialog open={confirm === "delete"} onOpenChange={(open) => !open && setConfirm(null)}
        title={t("sa.deleteLabel", label)} confirmLabel={t("sa.deleteAccount")} danger
        description={t("sa.deleteConfirmText", label)}
        onConfirm={() => { setConfirm(null); void act(() => client.remove(account.id), t("sa.deleted", label)); }} />
    </div></td>
  </tr>;
}
