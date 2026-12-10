import { CultInput, CultTextarea, CultNativeSelect } from "@/components/ui/cult-controls";
// The workshop's chat column: ask a model for a style, see what it costs, confirm, and follow the
// run. Event text is model-written: always rendered as text.
import { useEffect, useState } from "react";

import { TemplatesRequestError, type HarnessEstimate, type HarnessModel, type StyleHarnessRun, type TemplatesClient } from "@/api/templates-skills";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

const PROMPT_LIMIT = 4_000;
const ERRORS: Record<string, MessageKey> = {
  style_harness_not_configured: "workshop.error.notConfigured",
  style_harness_unpriced: "workshop.error.unpriced",
  style_harness_unavailable: "workshop.error.unavailable",
  style_probe_unavailable: "workshop.error.unavailable",
  style_harness_busy: "workshop.error.busy",
  built_in_style: "workshop.error.builtIn",
};
/** Every failure code a run can end with (loop, activity, workflow, service, save); others show raw. */
const RUN_FAILURES: Record<string, MessageKey> = {
  turn_limit: "workshop.failure.turnLimit",
  style_revision_conflict: "workshop.failure.conflict",
  style_probe_unavailable: "workshop.failure.probeUnavailable",
  provider_timeout: "workshop.failure.providerTimeout",
  provider_rate_limited: "workshop.failure.rateLimited",
  provider_unavailable: "workshop.failure.providerUnavailable",
  invalid_provider_output: "workshop.failure.invalidOutput",
  style_harness_unpriced: "workshop.error.unpriced",
  harness_interrupted: "workshop.failure.interrupted",
  style_harness_unavailable: "workshop.failure.unavailable",
  built_in_style: "workshop.error.builtIn",
  slot_too_large: "workshop.failure.tooLarge",
  style_package_too_large: "workshop.failure.tooLarge",
  slot_not_found: "workshop.failure.noSlots",
};
const KIND_LOOK: Record<string, string> = {
  message: "border-hairline bg-surface",
  tool: "border-hairline bg-well text-muted-ink",
  check: "border-hairline bg-well text-muted-ink",
  probe: "border-hairline bg-well text-muted-ink",
  critique: "border-copper bg-surface",
  saved: "border-hairline bg-raised",
  error: "border-red-500 bg-surface text-red-600",
  finish: "border-copper bg-raised",
};
const usd = (value: number) => value.toFixed(2);

type Client = Pick<TemplatesClient, "harnessModels" | "harnessEstimate" | "startHarnessRun" | "cancelHarnessRun">;
type Props = {
  client: Client;
  canWrite: boolean;
  /** The style an edit starts from; null creates a new one. */
  templateId: string | null;
  run: StyleHarnessRun | null;
  onRun: (run: StyleHarnessRun) => void;
};

export function WorkshopChat({ client, canWrite, templateId, run, onRun }: Props) {
  const { t } = useLocale();
  const [models, setModels] = useState<HarnessModel[]>([]);
  const [modelKey, setModelKey] = useState("");
  const [prompt, setPrompt] = useState("");
  const [estimate, setEstimate] = useState<HarnessEstimate | null>(null);
  const [price, setPrice] = useState(0);
  const [cap, setCap] = useState("5");
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canWrite) return;
    client.harnessModels().then(
      (list) => {
        setModels(list);
        setModelKey(list[0] ? `${list[0].provider_id}\n${list[0].model_id}` : "");
        if (list.length === 0) setError("workshop.error.notConfigured");
      },
      (failure) => setError(errorKey(failure)),
    );
  }, [client, canWrite]);

  const [providerId = "", modelId = ""] = modelKey.split("\n");
  const base = { kind: templateId ? ("edit" as const) : ("create" as const), ...(templateId ? { template_id: templateId } : {}), provider_id: providerId, model_id: modelId, prompt };
  const capValue = Number(cap);
  const capOk = estimate !== null && capValue >= estimate.min_cap_usd && capValue <= estimate.max_cap_usd;
  const reset = () => (setEstimate(null), setChanged(false), setError(null));

  async function ask() {
    setBusy(true);
    reset();
    try {
      const answer = await client.harnessEstimate(base);
      setEstimate(answer);
      setPrice(answer.estimate_usd);
      setCap(String(answer.default_cap_usd));
    } catch (failure) {
      setError(errorKey(failure));
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    setBusy(true);
    setError(null);
    setChanged(false);
    try {
      onRun(await client.startHarnessRun({ ...base, cap_usd: capValue, confirmed_estimate_usd: price }));
      setEstimate(null);
      setPrompt("");
    } catch (failure) {
      if (failure instanceof TemplatesRequestError && failure.code === "style_harness_estimate_changed" && failure.estimateUsd !== null) {
        setPrice(failure.estimateUsd);
        setChanged(true);
      } else setError(errorKey(failure));
    } finally {
      setBusy(false);
    }
  }

  const running = run?.status === "running";
  return (
    <div className="flex flex-col gap-4">
      {canWrite ? (
        !running && (
          <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
            {models.length > 1 && (
              <label className="flex flex-col gap-1 text-sm text-muted-ink">{t("workshop.model")}
                <CultNativeSelect className={control} value={modelKey} onChange={(event) => (setModelKey(event.target.value), reset())}>
                  {models.map((model) => (
                    <option key={`${model.provider_id}\n${model.model_id}`} value={`${model.provider_id}\n${model.model_id}`}>{model.label}</option>
                  ))}
                </CultNativeSelect>
              </label>
            )}
            <label className="flex flex-col gap-1 text-sm text-muted-ink">{t("workshop.prompt")}
              <CultTextarea className={control} rows={5} maxLength={PROMPT_LIMIT} value={prompt} onChange={(event) => (setPrompt(event.target.value), reset())} />
            </label>
            <div>
              <Button type="submit" variant="outline" disabled={busy || !prompt.trim() || !modelId}>{t("workshop.estimate")}</Button>
            </div>
            {estimate && (
              <div className="flex flex-col gap-2 rounded-md border border-hairline bg-well p-3">
                {changed && <p role="status" className="text-sm text-copper">{t("workshop.estimateChanged", { usd: usd(price) })}</p>}
                <p className="text-sm text-ink">{t("workshop.estimateIs", { usd: usd(price) })}</p>
                <label className="flex flex-col gap-1 text-sm text-muted-ink">{t("workshop.cap")}
                  <CultInput className={control} type="number" step="0.5" min={estimate.min_cap_usd} max={estimate.max_cap_usd} value={cap} onChange={(event) => setCap(event.target.value)} />
                </label>
                <div>
                  <Button type="button" disabled={busy || !capOk} onClick={() => void start()}>{t("workshop.go")}</Button>
                </div>
              </div>
            )}
          </form>
        )
      ) : (
        <p className="text-sm text-muted-ink">{t("workshop.readOnly")}</p>
      )}
      {error && <p role="alert" className="text-sm text-copper">{t(error)}</p>}
      {run && (
        <section aria-label={t("workshop.title")} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-ink">
            <span>{t(`workshop.status.${run.status}` as MessageKey)}</span>
            <span>{t("workshop.spent", { spent: usd(run.spent_usd), cap: usd(run.cap_usd) })}</span>
            <span>{t("workshop.round", { n: run.rounds })}</span>
            {running && canWrite && (
              <Button variant="outline" onClick={() => void client.cancelHarnessRun(run.run_id).then(onRun, () => setError("workshop.error.generic"))}>{t("workshop.cancel")}</Button>
            )}
          </div>
          <ul className="flex flex-col gap-2">
            {run.events.map((event, index) => (
              <li key={index} data-kind={event.kind} className={`rounded-md border px-3 py-2 text-sm ${KIND_LOOK[event.kind] ?? KIND_LOOK.message}`}>
                <span className="mr-2 text-xs uppercase text-faint">{t(`workshop.event.${event.kind}` as MessageKey)}</span>
                <span className="whitespace-pre-wrap">{event.text}</span>
              </li>
            ))}
          </ul>
          <Ending run={run} />
        </section>
      )}
    </div>
  );
}

const control = "rounded-md border border-hairline bg-well px-3 py-2 text-sm text-ink";

function errorKey(failure: unknown): MessageKey {
  return (failure instanceof TemplatesRequestError && failure.code && ERRORS[failure.code]) || "workshop.error.generic";
}

function Ending({ run }: { run: StyleHarnessRun }) {
  const { t } = useLocale();
  if (run.status === "finished") {
    return (
      <div className="rounded-md border border-hairline bg-surface p-3">
        <h4 className="text-sm font-semibold text-ink">{t("workshop.summary")}</h4>
        <p className="whitespace-pre-line text-sm text-ink">{run.summary}</p>
      </div>
    );
  }
  if (run.status === "stopped_cap") {
    const values = { spent: usd(run.spent_usd), revision: run.result_revision ?? 0 };
    return <p role="status" className="text-sm text-copper">{t(run.result_revision == null ? "workshop.stoppedNoSave" : "workshop.stopped", values)}</p>;
  }
  if (run.status === "failed") {
    const known = run.failure_code ? RUN_FAILURES[run.failure_code] : undefined;
    return <p role="alert" className="text-sm text-copper">{known ? t(known) : t("workshop.failed", { code: run.failure_code ?? "unknown" })}</p>;
  }
  return null;
}
