// The workshop's chat column: ask a model for a style, see what it costs, confirm, and follow the
// run. Event text is model-written: always rendered as text.
import { Calculator, Contrast, MoveDiagonal, PanelTop, Type } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { TemplatesRequestError, type HarnessEstimate, type HarnessModel, type StyleHarnessRun, type TemplatesClient } from "@/api/templates-skills";
import { Note } from "@/components/Note";
import { Panel } from "@/components/Panel";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, NativeSelect } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

import { PromptComposer, PromptExamples, PromptSetting } from "./PromptComposer";

const PROMPT_LIMIT = 4_000;
/** One for each part a model can write: captions, heading, transition and background. */
const EXAMPLES = [
  { id: "captions", icon: <Type /> },
  { id: "heading", icon: <PanelTop /> },
  { id: "transition", icon: <MoveDiagonal /> },
  { id: "background", icon: <Contrast /> },
] as const;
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
const KIND_TONE: Record<string, BadgeTone> = { saved: "done", finish: "done", error: "failed", critique: "waiting" };
export const RUN_TONE: Record<StyleHarnessRun["status"], BadgeTone> = { running: "running", finished: "done", stopped_cap: "waiting", failed: "failed", cancelled: "neutral" };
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
  const composer = useRef<HTMLTextAreaElement>(null);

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

  const ready = !busy && prompt.trim() !== "" && modelId !== "";
  const write = (value: string) => (setPrompt(value), reset());
  const examples = EXAMPLES.map(({ id, icon }) => ({ id, icon, title: t(`workshop.example.${id}`), text: t(`workshop.example.${id}.prompt`) }));

  async function ask() {
    if (!ready) return;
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
  const problem = error && <Note tone="error" role="alert">{t(error)}</Note>;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {!canWrite && <Note>{t("workshop.readOnly")}</Note>}
      {canWrite && !running && (
        <Panel title={t("workshop.brief")}>
          <form className="flex flex-col gap-5 p-4 text-sm text-ink" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
            {!run && <PromptExamples examples={examples} prompt={prompt} limit={PROMPT_LIMIT} onPick={(text) => { write(text); composer.current?.focus(); }} />}
            <div className="flex flex-col gap-2">
              {problem}
              <PromptComposer
                ref={composer}
                label={t("workshop.prompt")}
                placeholder={t("workshop.placeholder")}
                limit={PROMPT_LIMIT}
                value={prompt}
                onChange={write}
                onSend={() => void ask()}
                sendHint={t("workshop.send")}
                readOnly={busy}
                settings={models.length > 1 && (
                  <PromptSetting label={t("workshop.model")}>
                    <NativeSelect className="flex-1" aria-label={t("workshop.model")} value={modelKey} onChange={(event) => (setModelKey(event.target.value), reset())}>
                      {models.map((model) => (
                        <option key={`${model.provider_id}\n${model.model_id}`} value={`${model.provider_id}\n${model.model_id}`}>{model.label}</option>
                      ))}
                    </NativeSelect>
                  </PromptSetting>
                )}
                action={<Button type="submit" variant={estimate ? "outline" : "default"} icon={<Calculator aria-hidden="true" />} disabled={!ready}>{t("workshop.estimate")}</Button>}
              />
            </div>
          </form>
          {estimate && (
            <div className="flex flex-col gap-3 border-t border-hairline bg-raised/50 p-4 text-sm text-ink">
              {changed && <Note tone="warning" role="status">{t("workshop.estimateChanged", { usd: usd(price) })}</Note>}
              <div className="flex flex-wrap items-end justify-between gap-3">
                <p className="font-medium tabular-nums sm:self-center">{t("workshop.estimateIs", { usd: usd(price) })}</p>
                <div className="flex flex-wrap items-end gap-3">
                  <Field label={t("workshop.cap")} className="w-40">
                    <Input type="number" step="0.5" min={estimate.min_cap_usd} max={estimate.max_cap_usd} aria-invalid={!capOk} value={cap} onChange={(event) => setCap(event.target.value)} />
                  </Field>
                  <Button type="button" disabled={busy || !capOk} onClick={() => void start()}>{t("workshop.go")}</Button>
                </div>
              </div>
            </div>
          )}
        </Panel>
      )}
      {(!canWrite || running) && problem}
      {run && (
        <Panel
          title={t("workshop.activity")}
          aside={<Badge tone={RUN_TONE[run.status]} dot={running ? "live" : undefined}>{t(`workshop.status.${run.status}` as MessageKey)}</Badge>}
          footer={
            <>
              <span>{t("workshop.spent", { spent: usd(run.spent_usd), cap: usd(run.cap_usd) })}</span>
              <span aria-hidden="true">·</span>
              <span>{t("workshop.round", { n: run.rounds })}</span>
              {running && canWrite && (
                <Button variant="outline" size="sm" className="ml-auto" onClick={() => void client.cancelHarnessRun(run.run_id).then(onRun, () => setError("workshop.error.generic"))}>{t("workshop.cancel")}</Button>
              )}
            </>
          }
        >
          {run.events.length === 0 && <p className="px-4 py-3 text-sm">{t("workshop.activity.empty")}</p>}
          <ul className="divide-y divide-hairline">
            {run.events.map((event, index) => (
              <li key={index} data-kind={event.kind} className="grid gap-x-3 gap-y-1 px-4 py-2 text-sm sm:grid-cols-[6.5rem_minmax(0,1fr)]">
                <span className="pt-px"><Badge tone={KIND_TONE[event.kind] ?? "neutral"}>{t(`workshop.event.${event.kind}` as MessageKey)}</Badge></span>
                <span className={cn("whitespace-pre-wrap [overflow-wrap:anywhere]", event.kind === "error" ? "text-status-failed" : event.kind === "tool" || event.kind === "check" || event.kind === "probe" ? "text-muted-ink" : "text-ink")}>{event.text}</span>
              </li>
            ))}
          </ul>
          <Ending run={run} />
        </Panel>
      )}
    </div>
  );
}

function errorKey(failure: unknown): MessageKey {
  return (failure instanceof TemplatesRequestError && failure.code && ERRORS[failure.code]) || "workshop.error.generic";
}

function Ending({ run }: { run: StyleHarnessRun }) {
  const { t } = useLocale();
  const box = "border-t border-hairline p-4";
  if (run.status === "finished") {
    return (
      <div className={`${box} text-sm text-ink`}>
        <h3 className="font-semibold">{t("workshop.summary")}</h3>
        <p className="whitespace-pre-line [overflow-wrap:anywhere]">{run.summary}</p>
      </div>
    );
  }
  if (run.status === "stopped_cap") {
    const values = { spent: usd(run.spent_usd), revision: run.result_revision ?? 0 };
    return <div className={box}><Note tone="warning" role="status">{t(run.result_revision == null ? "workshop.stoppedNoSave" : "workshop.stopped", values)}</Note></div>;
  }
  if (run.status === "failed") {
    const known = run.failure_code ? RUN_FAILURES[run.failure_code] : undefined;
    return <div className={box}><Note tone="error" role="alert">{known ? t(known) : t("workshop.failed", { code: run.failure_code ?? "unknown" })}</Note></div>;
  }
  return null;
}
