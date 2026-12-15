// The style workshop: describe a style to a model, watch it work, review its slots (spec 5.7).
import { ArrowLeft, Film } from "lucide-react";
import { useCallback, useEffect, useState, type ComponentType } from "react";
import { useNavigate, useSearchParams } from "react-router";

import type { StyleHarnessRun, StyleTemplateView, TemplatesClient } from "@/api/templates-skills";
import { templatesClient } from "@/api/templates-skills";
import { EmptyState, LoadError } from "@/components/Feedback";
import { Panel } from "@/components/Panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale";
import type { MessageKey } from "@/lib/i18n";
import { SlotReview } from "./SlotReview";
import { RUN_TONE, WorkshopChat } from "./WorkshopChat";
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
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
    setLoadFailed(false);
    void client.listHarnessRuns(templateId).then((runs) => {
      setHistory(runs);
      const latest = runs[0];
      if (latest) setRun((current) => current ?? latest);
    }, () => setLoadFailed(true));
  }, [client, templateId, attempt]);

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
    void client.getTemplate(styleId).then(setTemplate, () => setLoadFailed(true));
  }, [client, styleId, revision, status === "running", attempt]);
  useEffect(() => {
    if (status && status !== "running") refreshHistory();
  }, [status, refreshHistory]);

  const hasPreview = run?.preview && Object.keys(run.preview).length > 0;
  return (
    <div className="flex flex-col gap-4">
      {(template && templateId || onBack) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="min-w-0 text-base font-semibold text-ink [overflow-wrap:anywhere]">
            {template && templateId ? t("workshop.titleEdit", { name: template.name }) : t(templateId ? "workshop.title" : "workshop.titleCreate")}
          </h2>
          {onBack && <Button variant="outline" icon={<ArrowLeft aria-hidden="true" />} onClick={onBack}>{t("workshop.back")}</Button>}
        </div>
      )}
      {loadFailed && <LoadError message={t("workshop.error.load")} onRetry={() => setAttempt((n) => n + 1)} />}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
        <WorkshopChat client={client} canWrite={canWrite} templateId={templateId} run={run} onRun={(next) => (setRun(next), refreshHistory())} />
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title={t("workshop.preview")} aside={revision != null && <Badge tone="neutral">{t("workshop.revision", { revision })}</Badge>}>
            <div className="grid place-items-center bg-well p-4">
              {hasPreview ? <Preview modules={run.preview} /> : <EmptyState icon={<Film aria-hidden="true" />}>{t("workshop.preview.empty")}</EmptyState>}
            </div>
          </Panel>
          {/* Each probe or approval saves a revision, which would end a working run on a conflict. */}
          {template?.editable && <SlotReview template={template} client={client} canWrite={canWrite && status !== "running"} onChanged={setTemplate} />}
          {template?.editable && canWrite && status === "running" && Object.keys(template.slots ?? {}).length > 0 && (
            <p role="status" className="text-xs text-muted-ink">{t("workshop.slotsLocked")}</p>
          )}
          <Panel title={t("workshop.history")}>
            {history.length === 0 ? <p className="px-4 py-3 text-sm text-muted-ink">{t("workshop.history.empty")}</p> : (
              <ul className="divide-y divide-hairline">
                {history.map((entry) => (
                  <li key={entry.run_id} className="flex flex-col gap-1.5 px-4 py-3">
                    <p className="line-clamp-3 text-sm text-ink [overflow-wrap:anywhere]">{entry.prompt}</p>
                    <div className="flex flex-wrap items-center gap-2 tabular-nums">
                      <Badge tone={RUN_TONE[entry.status]}>{t(`workshop.status.${entry.status}` as MessageKey)}</Badge>
                      {t(entry.result_revision == null ? "workshop.history.noRevision" : "workshop.history.row", { spent: entry.spent_usd.toFixed(2), revision: entry.result_revision ?? 0 })}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
