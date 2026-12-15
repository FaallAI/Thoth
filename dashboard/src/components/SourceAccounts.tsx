import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { X } from "lucide-react";
import { LoadError, Skeleton } from "@/components/Feedback";
import { AddAccountDialog, EditAccountDialog, ReimportDialog } from "@/components/SourceAccountDialogs";
import { Tray } from "@/components/Panel";
import { Note } from "@/components/Note";
import { PlatformCard } from "@/components/accounts/PlatformCard";
import { ProxySection } from "@/components/accounts/ProxySection";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  errorKey,
  type SourceAccount,
  type SourceAccountsClient,
  type SourceAccountsOverview,
  type SourcePlatform,
  type SourceProxy,
} from "@/api/source-accounts";
import { type MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

/** Source accounts and their proxies, one card per platform (spec 2026-11-30, layout B). */
export function SourceAccounts({ client }: { client: SourceAccountsClient }) {
  const { t } = useLocale();
  const [overview, setOverview] = useState<SourceAccountsOverview | null>(null);
  const [proxies, setProxies] = useState<SourceProxy[]>([]);
  const [adding, setAdding] = useState<SourcePlatform | null>(null);
  const [reimporting, setReimporting] = useState<SourceAccount | null>(null);
  const [editing, setEditing] = useState<SourceAccount | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [loadError, setLoadError] = useState<MessageKey | null>(null);
  const [proxiesError, setProxiesError] = useState<MessageKey | null>(null);
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await client.overview();
      setOverview(next);
      setLoadError(null);
      setProxiesError(null);
      setProxies(next.available ? await client.proxies().catch((failure) => {
        setProxiesError(errorKey(failure));
        return [];
      }) : []);
    } catch (failure) {
      setLoadError(errorKey(failure));
    }
  }, [client]);

  useEffect(() => { void load(); }, [load]);
  // /accounts/proxies now lands here (spec 2026-11-30): bring the pool into view once it renders.
  useEffect(() => {
    if (overview && window.location.hash === "#proxies") document.getElementById("proxies")?.scrollIntoView();
  }, [overview]);

  const available = overview?.available ?? false;
  // The cooldown columns count down while any account cools down.
  const cooling = overview?.platforms.some((group) => group.accounts.some((entry) => entry.cooldown_until !== null)) ?? false;
  const now = useNow(1_000, cooling).getTime();
  const changed = () => { void load(); };
  const notify = (tone: "ok" | "error", text: string) => setNotice({ tone, text });
  const failing = proxies.some((proxy) => proxy.last_check_result != null && proxy.last_check_result !== "ok");
  const importProxies = () => { setAdding(null); setEditing(null); setImporting(true); };

  const error = loadError ?? proxiesError;
  const signedOut = error === "sa.error.signIn" || error === "sa.error.forbidden";
  return <div className="flex flex-col gap-4">
    {failing && <Note tone="warning" role="status">
      {t("sa.proxyBanner")} <a className="text-copper underline" href="#proxies">{t("sa.seeProxies")}</a></Note>}
    {error && (signedOut
      ? <Note tone="error" role="alert"><div className="flex flex-wrap items-center justify-between gap-3">{t(error)}
        <Link className={buttonVariants({ variant: "outline" })} to={`/login?next=${encodeURIComponent(window.location.pathname + window.location.hash)}`}>{t("signin.back")}</Link></div></Note>
      : <LoadError message={t(error)} onRetry={() => { setLoadError(null); setProxiesError(null); changed(); }} />)}
    {!overview && !error && <Skeleton rows={3} height={180} className="gap-4" />}
    {overview && !available && <Note role="status">{t("sa.notConfigured")}</Note>}
    {notice && <div role="status" className={cn("fixed inset-x-4 bottom-4 z-50 flex items-center gap-3 rounded-lg border bg-popover py-2 pr-2 pl-4 text-sm text-ink shadow-lg sm:left-auto sm:max-w-md",
      notice.tone === "ok" ? "border-status-done/40" : "border-status-failed/40")}>
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{notice.text}</p>
      <Button variant="ghost" size="icon-sm" aria-label={t("sa.dismiss")} onClick={() => setNotice(null)}><X aria-hidden="true" /></Button></div>}
    {overview && overview.platforms.length > 0 && <Tray>{overview.platforms.map((group) => <PlatformCard key={group.platform} group={group} proxies={proxies}
      available={available} now={now} client={client} onChanged={changed} notify={notify}
      onAdd={() => setAdding(group.platform)} onReimport={setReimporting} onEdit={setEditing}
      onImportProxies={importProxies} />)}</Tray>}
    {available && <p className="text-xs text-muted-ink">{t("sa.testNote")}</p>}
    {available && !proxiesError && <Tray><ProxySection client={client} proxies={proxies} onChanged={changed}
      importing={importing} onImportingChange={setImporting} /></Tray>}
    <AddAccountDialog open={adding !== null} onOpenChange={(open) => !open && setAdding(null)} client={client}
      platform={adding ?? "tiktok"} proxies={proxies} onSaved={changed}
      onImportProxies={importProxies} />
    <ReimportDialog account={reimporting} onOpenChange={(open) => !open && setReimporting(null)} client={client} onSaved={changed} />
    <EditAccountDialog account={editing} onOpenChange={(open) => !open && setEditing(null)} client={client} proxies={proxies}
      onSaved={changed} onDeleted={changed} onImportProxies={importProxies} />
  </div>;
}
