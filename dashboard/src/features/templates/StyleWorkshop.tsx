import { CultButton } from "@/components/ui/cult-controls";
// The style workshop: describe a style to a model, watch it work, review its slots (spec 5.7).
import { useCallback, useEffect, useState, type ComponentType } from "react";
import { useNavigate, useSearchParams } from "react-router";

import type { StyleHarnessRun, StyleTemplateView, TemplatesClient } from "@/api/templates-skills";
import { templatesClient } from "@/api/templates-skills";
import { useLocale } from "@/lib/locale";
import type { MessageKey } from "@/lib/i18n";
import { SlotReview } from "./SlotReview";
import { WorkshopChat } from "./WorkshopChat";
import { WorkshopPreview } from "./WorkshopPreview";

type Client = Pick<TemplatesClient, "getTemplate" | "listHarnessRuns" | "getHarnessRun"> & Parameters<typeof WorkshopChat>[0]["client"] & Parameters<typeof SlotReview>[0]["client"];
type Props = {
  client?: Client;
  canWrite: boolean;
  templateId: string | null;
  pollMs?: number;
  Preview?: ComponentType<{ modules?: Record<string, string> }>;
  onBack?: () => void;
  /** Create mode: told the new style's id once a run has made one. */
  onCreated?: (templateId: string) => void;
};

/** The `/templates/workshop` route: `?template=<id>` edits that style, no id creates one. */
export function StyleWorkshopRoute({ me }: { me: { scopes?: string[] } }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const onCreated = useCallback((id: string) => navigate(`?template=${encodeURIComponent(id)}`, { replace: true }), [navigate]);
  const templateId = params.get("template");
  return <StyleWorkshop key={templateId ?? ""} onBack={() => navigate("/templates")} onCreated={onCreated} canWrite={me.scopes?.some((scope) => scope !== "read") ?? false} templateId={templateId} />;
}

export function StyleWorkshop({ client = templatesClient, canWrite, templateId, pollMs = 2_000, Preview = WorkshopPreview, onBack, onCreated }: Props) {
  const { t } = useLocale();
  const [run, setRun] = useState<StyleHarnessRun | null>(null);
  const [history, setHistory] = useState<StyleHarnessRun[]>([]);
  const [template, setTemplate] = useState<StyleTemplateView | null>(null);
  const styleId = templateId ?? run?.template_id ?? null;
  const runId = run?.run_id;
  const status = run?.status;
  const revision = run?.result_revision;

  const createdId = templateId ? null : run?.template_id ?? null;
  useEffect(() => {
    if (createdId) onCreated?.(createdId);
  }, [createdId, onCreated]);

  const refreshHistory = useCallback(() => {
    if (styleId) void client.listHarnessRuns(styleId).then(setHistory, () => {});
  }, [client, styleId]);

  // Open on the style's last run, so a run that is still working is followed after a reload.
  useEffect(() => {
    if (!templateId) return;
    void client.listHarnessRuns(templateId).then((runs) => {
      setHistory(runs);
      const latest = runs[0];
      if (latest) setRun((current) => current ?? latest);
    }, () => {});
  }, [client, templateId]);

  useEffect(() => {
    if (runId === undefined || status !== "running") return;
    // A response that lands after the run ended (a slow poll after Cancel) must not undo the end.
    const timer = setInterval(
      () => void client.getHarnessRun(runId).then((next) => setRun((current) => (current?.run_id === runId && current.status !== "running" ? current : next)), () => {}),
      pollMs,
    );
    return () => clearInterval(timer);
  }, [client, runId, status, pollMs]);

  // The style as it stands: on open, whenever a run saves a revision and when a run ends.
  useEffect(() => {
    if (!styleId) return;
    void client.getTemplate(styleId).then(setTemplate, () => {});
  }, [client, styleId, revision, status === "running"]);
  useEffect(() => {
    if (status && status !== "running") refreshHistory();
  }, [status, refreshHistory]);

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-ink">
          {template && templateId ? t("workshop.titleEdit", { name: template.name }) : t(templateId ? "workshop.title" : "workshop.titleCreate")}
        </h2>
        {onBack && <CultButton type="button" className="text-sm text-muted-ink underline" onClick={onBack}>{t("workshop.back")}</CultButton>}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <WorkshopChat client={client} canWrite={canWrite} templateId={templateId} run={run} onRun={(next) => (setRun(next), refreshHistory())} />
        <div className="flex flex-col gap-4">
          <h3 className="text-sm font-semibold text-ink">{t("workshop.preview")}</h3>
          {run?.preview && Object.keys(run.preview).length > 0 ? (
            <Preview modules={run.preview} />
          ) : (
            <p className="rounded-xl border border-hairline bg-surface p-5 text-sm text-muted-ink">{t("workshop.preview.empty")}</p>
          )}
          {/* Each probe or approval saves a revision, which would end a working run on a conflict. */}
          {template?.editable && <SlotReview template={template} client={client} canWrite={canWrite && status !== "running"} onChanged={setTemplate} />}
          {template?.editable && canWrite && status === "running" && Object.keys(template.slots ?? {}).length > 0 && (
            <p role="status" className="text-xs text-muted-ink">{t("workshop.slotsLocked")}</p>
          )}
          <section aria-label={t("workshop.history")} className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-ink">{t("workshop.history")}</h3>
            {history.length === 0 ? <p className="text-sm text-muted-ink">{t("workshop.history.empty")}</p> : (
              <ul className="flex flex-col gap-2">
                {history.map((entry) => (
                  <li key={entry.run_id} className="rounded-md border border-hairline bg-surface p-3 text-sm">
                    <p className="text-ink">{entry.prompt}</p>
                    <p className="text-xs text-muted-ink">
                      {t(`workshop.status.${entry.status}` as MessageKey)} · {t(entry.result_revision == null ? "workshop.history.noRevision" : "workshop.history.row", { spent: entry.spent_usd.toFixed(2), revision: entry.result_revision ?? 0 })}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
