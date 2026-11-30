import { useCallback, useEffect, useState } from "react";
import { CircleAlert, Info, Network } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageActions } from "@/components/PageActions";
import { AddAccountDialog, EditAccountDialog, ReimportDialog } from "@/components/SourceAccountDialogs";
import { PlatformCard } from "@/components/accounts/PlatformCard";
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
export function SourceAccounts({ client, onManageProxies }: {
  client: SourceAccountsClient;
  onManageProxies: () => void;
}) {
  const { t } = useLocale();
  const [overview, setOverview] = useState<SourceAccountsOverview | null>(null);
  const [proxies, setProxies] = useState<SourceProxy[]>([]);
  const [adding, setAdding] = useState<SourcePlatform | null>(null);
  const [reimporting, setReimporting] = useState<SourceAccount | null>(null);
  const [editing, setEditing] = useState<SourceAccount | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [loadError, setLoadError] = useState<MessageKey | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await client.overview();
      setOverview(next);
      setProxies(next.available ? await client.proxies().catch(() => []) : []);
      setLoadError(null);
    } catch (failure) {
      setLoadError(errorKey(failure));
    }
  }, [client]);

  useEffect(() => { void load(); }, [load]);

  const available = overview?.available ?? false;
  // The cooldown columns count down while any account cools down.
  const cooling = overview?.platforms.some((group) => group.accounts.some((entry) => entry.cooldown_until !== null)) ?? false;
  const now = useNow(1_000, cooling).getTime();
  const changed = () => { void load(); };
  const notify = (tone: "ok" | "error", text: string) => setNotice({ tone, text });

  return <div className="sa-page">
    <PageActions>
      <Button variant="secondary" onClick={onManageProxies}><Network aria-hidden="true" />{t("sa.manageProxies")}</Button>
    </PageActions>
    {loadError && <p role="alert" className="sa-banner sa-banner--error"><CircleAlert aria-hidden="true" />{t(loadError)}</p>}
    {overview && !available && <p role="status" className="sa-banner"><Info aria-hidden="true" />{t("sa.notConfigured")}</p>}
    {notice && <p role="status" className={`sa-toast sa-toast--${notice.tone}`}>{notice.text}
      <button type="button" aria-label={t("sa.dismiss")} onClick={() => setNotice(null)}>×</button></p>}
    {overview?.platforms.map((group) => <PlatformCard key={group.platform} group={group} proxies={proxies}
      available={available} now={now} client={client} onChanged={changed} notify={notify}
      onAdd={() => setAdding(group.platform)} onReimport={setReimporting} onEdit={setEditing} />)}
    {available && <p className="sa-footnote"><Info aria-hidden="true" />{t("sa.testNote")}</p>}
    <AddAccountDialog open={adding !== null} onOpenChange={(open) => !open && setAdding(null)} client={client}
      platform={adding ?? "tiktok"} proxies={proxies} onSaved={changed}
      onImportProxies={() => { setAdding(null); onManageProxies(); }} />
    <ReimportDialog account={reimporting} onOpenChange={(open) => !open && setReimporting(null)} client={client} onSaved={changed} />
    <EditAccountDialog account={editing} onOpenChange={(open) => !open && setEditing(null)} client={client} proxies={proxies}
      onSaved={changed} onDeleted={changed} onImportProxies={() => { setEditing(null); onManageProxies(); }} />
  </div>;
}
