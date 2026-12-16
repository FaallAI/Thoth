import { PlainInput } from "@/components/ui/plain";
import { useEffect, useState } from "react";
import { Network, Upload } from "lucide-react";
import { IconTile } from "@/components/Panel";
import { Note } from "@/components/Note";
import { STACKED } from "@/components/accounts/table";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog, EmptyState } from "@/components/Feedback";
import { FormDialog } from "@/components/FormDialog";
import { errorKey, platformLabel, type ProxyImportSummary, type SourceAccountsClient, type SourceProxy } from "@/api/source-accounts";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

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

  return <FormDialog open={open} onOpenChange={onOpenChange} title={t("px.import")}
    description={t("px.importDescription")}>
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Field label={t("px.lines")}>
          <Textarea className="min-h-36 max-h-72 font-mono [-webkit-text-security:disc]" placeholder="http://user:pass@host:port"
          value={text} onChange={(event) => setText(event.target.value)} />
        </Field>
        <p className="text-xs text-muted-ink">{lines ? t("px.linesReady", { count: lines }) : t("px.onePerLine")} · {t("px.linesHint")}</p>
      </div>
      {summary && <Note tone="ok" role="status">{summaryText(summary)}</Note>}
      {error && <Note tone="error" role="alert">{t(error)}</Note>}
      <label className={cn(buttonVariants({ variant: "outline" }), "relative self-start")}><Upload aria-hidden="true" />{t("px.upload")}
        <PlainInput type="file" className="absolute inset-0 cursor-pointer opacity-0" accept=".txt,text/plain" aria-label={t("px.fileLabel")}
          onChange={async (event) => { const file = event.target.files?.[0]; if (file) setText(await file.text()); }} />
      </label>
      <Note tone="private">{t("px.lockNote")}</Note>
    </div>
    <DialogFooter>
      {summary ? <>
        <Button variant="outline" onClick={reset}>{t("px.another")}</Button>
        <Button onClick={() => onOpenChange(false)}>{t("px.done")}</Button>
      </> : <>
        <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
        <Button disabled={saving || !lines} onClick={submit}>{t("px.import")}</Button>
      </>}
    </DialogFooter>
  </FormDialog>;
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

  return <FormDialog open onOpenChange={onOpenChange} title={t("px.replaceTitle")}
    description={t("px.replaceDescription", { name })}>
    <div className="flex flex-col gap-4">
      <Field label={t("px.line")}>
        <Input className="font-mono [-webkit-text-security:disc]" placeholder="http://user:pass@host:port" autoComplete="off"
          value={line} onChange={(event) => setLine(event.target.value)} />
      </Field>
      {error && <Note tone="error" role="alert">{t(error)}</Note>}
      <Note tone="private">{t("px.lockNote")}</Note>
    </div>
    <DialogFooter>
      <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
      <Button disabled={saving || !line.trim()} onClick={() => void save()}>{t("px.save")}</Button>
    </DialogFooter>
  </FormDialog>;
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
    if (!result || !CHECKS.has(result)) return <span className="text-muted-ink">{t("px.check.none")}</span>;
    const when = proxy.last_check_at ? ` · ${day(proxy.last_check_at)}` : "";
    return <span className={result === "ok" ? "text-status-done" : "text-status-failed"}>{t(`px.check.${result}`)}{when}</span>;
  };

  const columns = ["px.col.proxy", "px.col.assigned", "px.col.check", "px.col.actions"] as const;
  return <section id="proxies" className="@container flex flex-col gap-5 rounded-lg border border-hairline bg-surface p-4 shadow-xs sm:p-5" aria-label={t("px.pool")}>
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <IconTile className="size-10 [&_svg]:size-5"><Network /></IconTile>
      <div className="min-w-28 flex-1">
        <h2 className="text-base font-semibold text-ink">{t("px.pool")}</h2>
        <p className="text-sm text-muted-ink">{plural("px.count", proxies.length)}</p>
      </div>
      {proxies.length > 0 && <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={testing !== null}
          onClick={() => void run("all", () => client.testAllProxies())}>{t("px.testAll")}</Button>
        <Button variant="outline" onClick={() => onImportingChange(true)}>{t("px.import")}</Button>
      </div>}
    </header>
    {error && <Note tone="error" role="alert">{t(error)}</Note>}
    {proxies.length ? <Table className={STACKED.table} aria-label={t("px.pool")}>
      <TableHeader className={STACKED.head}><TableRow>{columns.map((name) => <TableHead key={name}>{t(name)}</TableHead>)}</TableRow></TableHeader>
      <TableBody className={STACKED.body}>{proxies.map((proxy) => {
        const held = proxy.account_label !== null;
        const name = nameOf(proxy);
        return <TableRow key={proxy.id} className={STACKED.row}>
          <TableCell className={cn(STACKED.cell, STACKED.wide, "font-medium text-ink [overflow-wrap:anywhere]")}>{proxy.display}</TableCell>
          <TableCell data-label={t("px.col.assigned")} className={cn(STACKED.cell, held ? "text-ink [overflow-wrap:anywhere]" : "text-muted-ink")}>{held ? `${platformLabel(proxy.account_platform ?? "")} · ${proxy.account_label}` : t("px.free")}</TableCell>
          <TableCell data-label={t("px.col.check")} className={STACKED.cell}>{check(proxy)}</TableCell>
          <TableCell className={cn(STACKED.cell, STACKED.wide)}><div className="flex flex-wrap gap-1.5">
            <Button variant="outline" size="sm" disabled={testing !== null} aria-label={t("px.testLabel", { name })}
              onClick={() => void run(proxy.id, () => client.testProxy(proxy.id))}>{testing === proxy.id ? t("sa.testing") : t("px.test")}</Button>
            <Button variant="outline" size="sm" aria-label={t("px.replaceLabel", { name })} onClick={() => setReplacing(proxy)}>{t("px.replace")}</Button>
            <Button variant="ghost" size="sm" disabled={held} title={held ? t("px.held") : undefined}
              aria-label={t("px.deleteLabel", { name })} onClick={() => setConfirming(proxy)}>{t("px.delete")}</Button>
          </div></TableCell>
        </TableRow>;
      })}</TableBody>
    </Table> : <EmptyState icon={<Network aria-hidden="true" />} text={t("px.emptyHint")}
      action={<Button variant="outline" onClick={() => onImportingChange(true)}>{t("px.import")}</Button>}>{t("px.empty")}</EmptyState>}
    <p className="text-xs text-muted-ink">{t("px.footnote")}</p>
    <ImportProxiesDialog open={importing} onOpenChange={onImportingChange} client={client} onImported={onChanged} />
    <ReplaceProxyDialog proxy={replacing} name={replacing ? nameOf(replacing) : ""}
      onOpenChange={(open) => !open && setReplacing(null)} client={client} onSaved={onChanged} />
    <ConfirmDialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}
      title={t("px.deleteLabel", { name: confirming ? nameOf(confirming) : "" })} confirmLabel={t("px.confirmDelete")} danger
      description={t("px.deleteConfirmText")}
      onConfirm={() => { const proxy = confirming; setConfirming(null); if (proxy) void run(proxy.id, () => client.removeProxy(proxy.id)); }} />
  </section>;
}
