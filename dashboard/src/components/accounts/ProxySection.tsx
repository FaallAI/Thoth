import { CultButton, CultInput, CultTable } from "@/components/ui/cult-controls";
import { useEffect, useState } from "react";
import { CircleAlert, CircleCheck, LockKeyhole, Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/Feedback";
import { PenDialog } from "@/components/PenDialog";
import { errorKey, platformLabel, type ProxyImportSummary, type SourceAccountsClient, type SourceProxy } from "@/api/source-accounts";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

export function ImportProxiesDialog({ open, onOpenChange, client, onImported }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client: SourceAccountsClient;
  onImported: () => void;
}) {
  const { t, plural } = useLocale();
  const [text, setText] = useState("");
  const [summary, setSummary] = useState<ProxyImportSummary | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState(false);
  const reset = () => { setText(""); setSummary(null); setError(null); };
  useEffect(() => { if (open) reset(); }, [open]);
  const lines = text.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith("#")).length;

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      setSummary(await client.importProxies(text));
      setText("");
      onImported();
    } catch (failure) {
      setError(errorKey(failure));
    } finally {
      setSaving(false);
    }
  }

  const summaryText = (done: ProxyImportSummary) => [
    t("px.added", { count: done.added }),
    done.duplicates ? plural("px.duplicates", done.duplicates) : null,
    done.invalid_lines.length ? plural("px.invalid", done.invalid_lines.length, { lines: done.invalid_lines.join(", ") }) : null,
  ].filter(Boolean).join(", ");

  return <PenDialog open={open} onOpenChange={onOpenChange} eyebrow={t("px.poolEyebrow")} title={t("px.import")}
    description={t("px.importDescription")} className="sa-dialog">
    <div className="sa-dialog-body">
      <div className="sa-field">
        <label htmlFor="sa-proxy-lines">{t("px.lines")}</label>
        <Textarea id="sa-proxy-lines" className="sa-secret-text" placeholder="http://user:pass@host:port"
          value={text} onChange={(event) => setText(event.target.value)} />
        <p className="sa-field-hint">{lines ? t("px.linesReady", { count: lines }) : t("px.onePerLine")} · {t("px.linesHint")}</p>
      </div>
      {summary && <p role="status" className="sa-validation sa-validation--ok"><CircleCheck aria-hidden="true" />{summaryText(summary)}</p>}
      {error && <p role="alert" className="sa-validation sa-validation--error">{t(error)}</p>}
      <label className="sa-upload-row"><Upload aria-hidden="true" />{t("px.upload")}
        <CultInput type="file" accept=".txt,text/plain" aria-label={t("px.fileLabel")}
          onChange={async (event) => { const file = event.target.files?.[0]; if (file) setText(await file.text()); }} />
      </label>
      <p className="sa-lock-note"><LockKeyhole aria-hidden="true" />{t("px.lockNote")}</p>
    </div>
    <footer className="sa-dialog-footer">
      {summary ? <>
        <Button variant="ghost" onClick={reset}>{t("px.another")}</Button>
        <Button onClick={() => onOpenChange(false)}>{t("px.done")}</Button>
      </> : <>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
        <Button disabled={saving || !lines} onClick={submit}>{t("px.import")}</Button>
      </>}
    </footer>
  </PenDialog>;
}

/** New address or credentials for one proxy; its account keeps it (spec 2026-11-30). */
function ReplaceProxyDialog({ proxy, name, onOpenChange, client, onSaved }: {
  proxy: SourceProxy | null;
  name: string;
  onOpenChange: (open: boolean) => void;
  client: SourceAccountsClient;
  onSaved: () => void;
}) {
  const { t } = useLocale();
  const [line, setLine] = useState("");
  const [error, setError] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setLine(""); setError(null); }, [proxy]);
  if (!proxy) return null;

  async function save() {
    if (!proxy) return;
    setSaving(true);
    setError(null);
    try {
      await client.replaceProxy(proxy.id, line.trim());
      onSaved();
      onOpenChange(false);
    } catch (failure) {
      setError(errorKey(failure));
    } finally {
      setSaving(false);
    }
  }

  return <PenDialog open onOpenChange={onOpenChange} eyebrow={t("px.poolEyebrow")} title={t("px.replaceTitle")}
    description={t("px.replaceDescription", { name })} className="sa-dialog">
    <div className="sa-dialog-body">
      <div className="sa-field">
        <label htmlFor="sa-proxy-line">{t("px.line")}</label>
        <Input id="sa-proxy-line" className="sa-secret-text" placeholder="http://user:pass@host:port" autoComplete="off"
          value={line} onChange={(event) => setLine(event.target.value)} />
      </div>
      {error && <p role="alert" className="sa-validation sa-validation--error">{t(error)}</p>}
      <p className="sa-lock-note"><LockKeyhole aria-hidden="true" />{t("px.lockNote")}</p>
    </div>
    <footer className="sa-dialog-footer">
      <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
      <Button disabled={saving || !line.trim()} onClick={() => void save()}>{t("px.save")}</Button>
    </footer>
  </PenDialog>;
}

const CHECKS = new Set(["ok", "auth_failed", "unreachable", "timeout"]);

/** The proxy pool on the Accounts page: who uses each proxy, its last test, and its actions. */
export function ProxySection({ client, proxies, onChanged, importing, onImportingChange }: {
  client: SourceAccountsClient;
  proxies: SourceProxy[];
  onChanged: () => void;
  importing: boolean;
  onImportingChange: (open: boolean) => void;
}) {
  const { t, plural, day } = useLocale();
  const [confirming, setConfirming] = useState<SourceProxy | null>(null);
  const [replacing, setReplacing] = useState<SourceProxy | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  // The position keeps two proxies on one host and port apart for a screen reader.
  const nameOf = (proxy: SourceProxy) => t("px.name", { index: proxies.indexOf(proxy) + 1, display: proxy.display });

  async function run(key: string, action: () => Promise<unknown>) {
    setTesting(key);
    setError(null);
    try {
      await action();
      onChanged();
    } catch (failure) {
      setError(errorKey(failure));
    } finally {
      setTesting(null);
    }
  }

  const check = (proxy: SourceProxy) => {
    const result = proxy.last_check_result;
    if (!result || !CHECKS.has(result)) return <span className="text-faint">{t("px.check.none")}</span>;
    const when = proxy.last_check_at ? ` · ${day(proxy.last_check_at)}` : "";
    return <span className={result === "ok" ? "text-status-done" : "text-status-failed"}>{t(`px.check.${result}`)}{when}</span>;
  };

  return <section id="proxies" className="sa-card sa-table" aria-label={t("px.pool")}>
    <header>
      <h2>{t("px.pool")}</h2>
      <div className="sa-row-actions">
        <span>{plural("px.count", proxies.length)}</span>
        {proxies.length > 0 && <CultButton type="button" disabled={testing !== null}
          onClick={() => void run("all", () => client.testAllProxies())}>{t("px.testAll")}</CultButton>}
        <CultButton type="button" onClick={() => onImportingChange(true)}>{t("px.import")}</CultButton>
      </div>
    </header>
    {error && <p role="alert" className="sa-banner sa-banner--error"><CircleAlert aria-hidden="true" />{t(error)}</p>}
    {proxies.length ? <CultTable className="sa-proxies-table">
      <thead><tr>{(["px.col.proxy", "px.col.assigned", "px.col.check", "px.col.actions"] as const).map((name) => <th key={name}>{t(name)}</th>)}</tr></thead>
      <tbody>{proxies.map((proxy) => {
        const held = proxy.account_label !== null;
        const name = nameOf(proxy);
        return <tr key={proxy.id}>
          <td className="sa-label">{proxy.display}</td>
          <td>{held ? `${platformLabel(proxy.account_platform ?? "")} · ${proxy.account_label}` : t("px.free")}</td>
          <td>{check(proxy)}</td>
          <td><div className="sa-row-actions">
            <CultButton type="button" disabled={testing !== null} aria-label={t("px.testLabel", { name })}
              onClick={() => void run(proxy.id, () => client.testProxy(proxy.id))}>{testing === proxy.id ? t("sa.testing") : t("px.test")}</CultButton>
            <CultButton type="button" aria-label={t("px.replaceLabel", { name })} onClick={() => setReplacing(proxy)}>{t("px.replace")}</CultButton>
            <CultButton type="button" disabled={held} title={held ? t("px.held") : undefined}
              aria-label={t("px.deleteLabel", { name })} onClick={() => setConfirming(proxy)}>{t("px.delete")}</CultButton>
          </div></td>
        </tr>;
      })}</tbody>
    </CultTable> : <div className="sa-empty">
      <strong>{t("px.empty")}</strong>
      <p>{t("px.emptyHint")}</p>
      <Button onClick={() => onImportingChange(true)}>{t("px.import")}<Plus aria-hidden="true" /></Button>
    </div>}
    <p className="sa-footnote">{t("px.footnote")}</p>
    <ImportProxiesDialog open={importing} onOpenChange={onImportingChange} client={client} onImported={onChanged} />
    <ReplaceProxyDialog proxy={replacing} name={replacing ? nameOf(replacing) : ""}
      onOpenChange={(open) => !open && setReplacing(null)} client={client} onSaved={onChanged} />
    <ConfirmDialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}
      title={t("px.deleteLabel", { name: confirming ? nameOf(confirming) : "" })} confirmLabel={t("px.confirmDelete")} danger
      description={t("px.deleteConfirmText")}
      onConfirm={() => { const proxy = confirming; setConfirming(null); if (proxy) void run(proxy.id, () => client.removeProxy(proxy.id)); }} />
  </section>;
}
