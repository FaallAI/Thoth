import { CultButton } from "@/components/ui/cult-controls";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { CircleAlert, Info } from "lucide-react";
import { AddAccountDialog, EditAccountDialog, ReimportDialog } from "@/components/SourceAccountDialogs";
import { PlatformCard } from "@/components/accounts/PlatformCard";
import { ProxySection } from "@/components/accounts/ProxySection";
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
  return <div className="sa-page">
    {failing && <p role="status" className="sa-banner sa-banner--warning"><CircleAlert aria-hidden="true" />
      {t("sa.proxyBanner")} <a className="sa-link" href="#proxies">{t("sa.seeProxies")}</a></p>}
    {error && <div role="alert" className="sa-banner sa-banner--error flex-wrap">
      <CircleAlert aria-hidden="true" />
      {t(error)}
      {error === "sa.error.signIn" || error === "sa.error.forbidden" ? (
        <Link className="sa-link" to={`/login?next=${encodeURIComponent(window.location.pathname + window.location.hash)}`}>{t("signin.back")}</Link>
      ) : (
        <CultButton type="button" className="sa-link" onClick={changed}>{t("common.retry")}</CultButton>
      )}
    </div>}
    {overview && !available && <p role="status" className="sa-banner"><Info aria-hidden="true" />{t("sa.notConfigured")}</p>}
    {notice && <p role="status" className={`sa-toast sa-toast--${notice.tone}`}>{notice.text}
      <CultButton type="button" aria-label={t("sa.dismiss")} onClick={() => setNotice(null)}>×</CultButton></p>}
    {overview?.platforms.map((group) => <PlatformCard key={group.platform} group={group} proxies={proxies}
      available={available} now={now} client={client} onChanged={changed} notify={notify}
      onAdd={() => setAdding(group.platform)} onReimport={setReimporting} onEdit={setEditing}
      onImportProxies={importProxies} />)}
    {available && <p className="sa-footnote"><Info aria-hidden="true" />{t("sa.testNote")}</p>}
    {available && !proxiesError && <ProxySection client={client} proxies={proxies} onChanged={changed}
      importing={importing} onImportingChange={setImporting} />}
    <AddAccountDialog open={adding !== null} onOpenChange={(open) => !open && setAdding(null)} client={client}
      platform={adding ?? "tiktok"} proxies={proxies} onSaved={changed}
      onImportProxies={importProxies} />
    <ReimportDialog account={reimporting} onOpenChange={(open) => !open && setReimporting(null)} client={client} onSaved={changed} />
    <EditAccountDialog account={editing} onOpenChange={(open) => !open && setEditing(null)} client={client} proxies={proxies}
      onSaved={changed} onDeleted={changed} onImportProxies={importProxies} />
  </div>;
}
