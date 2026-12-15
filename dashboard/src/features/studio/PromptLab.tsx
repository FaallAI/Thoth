import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useEffect, useId, useReducer, useRef, useState } from "react";

import type {
  ControlPlaneClient,
  ProjectPromptBinding,
  SavePromptTemplateRequest,
} from "@/api/control-plane";
import {
  createPromptLabState,
  promptLabReducer,
  type PromptLabSaveKind,
  type PromptLabState,
  splitStageKey,
  stageKey,
} from "./prompt_lab_state";
import { useLocale } from "@/lib/locale";
import { PromptProposalPanel } from "./PromptProposalPanel";

export type PromptLabClient = Pick<
  ControlPlaneClient,
  | "listPromptStages"
  | "listPromptTemplates"
  | "savePromptTemplate"
  | "getPromptBinding"
  | "savePromptBinding"
  | "getResolvedPrompt"
  | "listPromptProviders"
  | "getPromptStarter"
  | "getPromptPreference"
  | "savePromptPreference"
  | "getPromptLocks"
  | "savePromptLock"
  | "createPromptProposal"
  | "listPromptProposals"
  | "getPromptProposal"
  | "applyPromptProposal"
  | "rejectPromptProposal"
>;

type Props = {
  client: PromptLabClient;
  projectId: string;
  /** Phone surface: saved template and override text only; proposals stay mounted but hidden. */
  compactTextOnly?: boolean;
};

/** What a saving state means to the person: only trouble and unsaved work take a colour. */
const SAVE_TONE: Partial<Record<PromptLabState["saveStatus"], BadgeTone>> = {
  dirty: "waiting",
  saved: "done",
  failed: "failed",
  conflict: "failed",
  offline: "waiting",
};

const LANGUAGE_PATTERN = /^[a-z]{2}(?:-[A-Z]{2})?$/;
const PROMPT_TEXT_MAX_LENGTH = 12_000;


export function PromptLab({ client, projectId, compactTextOnly = false }: Props) {
  const { t, plural } = useLocale();
  const [state, dispatch] = useReducer(
    promptLabReducer,
    undefined,
    () => createPromptLabState({ selectedStageId: "" }),
  );
  const [attempt, setAttempt] = useState(0);
  const hasDirtyDraft = (candidate: PromptLabState) =>
    candidate.templateDirty || candidate.bindingDirty;
  const languageId = useId();
  const bodyId = useId();
  const overrideId = useId();
  const [serverBinding, setServerBinding] = useState<ProjectPromptBinding | null>(null);
  const selectedStageIdRef = useRef(state.selectedStageId);
  const isOfflineRef = useRef(state.isOffline);
  const recoveryStageIdRef = useRef<string | null>(null);
  selectedStageIdRef.current = state.selectedStageId;
  isOfflineRef.current = state.isOffline;
  const isRecovering = state.saveStatus === "recovering";

  useEffect(() => {
    let active = true;
    void client
      .listPromptStages()
      .then((stages) => {
        if (!active) return;
        dispatch({ type: "stages_loaded", stages });
      })
      .catch(() => {
        if (active) dispatch({ type: "went_offline" });
      });
    return () => {
      active = false;
    };
  }, [client, projectId]);

  useEffect(() => {
    if (!state.selectedStageId) return;
    if (isRecovering) return;
    if (recoveryStageIdRef.current === state.selectedStageId) {
      recoveryStageIdRef.current = null;
      return;
    }
    let active = true;
    void Promise.all([
      client.listPromptTemplates(projectId, splitStageKey(state.selectedStageId).stageId),
      client.getPromptBinding(projectId, splitStageKey(state.selectedStageId).stageId, splitStageKey(state.selectedStageId).variant),
    ])
      .then(([templates, binding]) => {
        if (!active) return;
        setServerBinding(binding);
        dispatch({ type: "stage_data_loaded", templates, binding });
      })
      .then(async () => {
        if (!active) return;
        try {
          const resolved = await client.getResolvedPrompt(projectId, splitStageKey(state.selectedStageId).stageId, splitStageKey(state.selectedStageId).variant);
          if (active) dispatch({ type: "resolved_loaded", resolved });
        } catch {
          if (active) dispatch({ type: "resolved_loaded", resolved: null });
        }
      })
      .catch(() => {
        if (active) dispatch({ type: "went_offline" });
      });
    return () => {
      active = false;
    };
  }, [client, isRecovering, projectId, state.selectedStageId]);

  useEffect(() => {
    if (attempt === 0) return;
    let active = true;
    dispatch({ type: "recovery_started" });
    recoveryStageIdRef.current = selectedStageIdRef.current || null;

    void (async () => {
      try {
        const stages = await client.listPromptStages();
        if (!active) return;
        const selectedStageId = stages.some(
          (stage) => stageKey(stage) === selectedStageIdRef.current,
        )
          ? selectedStageIdRef.current
          : (stages[0]?.stage_id ?? "");
        recoveryStageIdRef.current = selectedStageId || null;
        dispatch({ type: "stages_loaded", stages });

        if (!selectedStageId) {
          dispatch({ type: "went_online" });
          return;
        }

        const [templates, binding] = await Promise.all([
          client.listPromptTemplates(projectId, splitStageKey(selectedStageId).stageId),
          client.getPromptBinding(projectId, splitStageKey(selectedStageId).stageId, splitStageKey(selectedStageId).variant),
        ]);
        if (!active) return;

        let resolved = null;
        try {
          resolved = await client.getResolvedPrompt(projectId, splitStageKey(selectedStageId).stageId, splitStageKey(selectedStageId).variant);
        } catch {
          // A missing resolved preview is an expected empty state, not a connectivity failure.
        }
        if (!active) return;

        setServerBinding(binding);
        dispatch({ type: "stage_data_loaded", templates, binding });
        dispatch({ type: "resolved_loaded", resolved });
        dispatch({ type: "went_online" });
      } catch {
        if (active) dispatch({ type: "went_offline" });
      }
    })();

    return () => {
      active = false;
    };
  }, [attempt, client, projectId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOffline = () => dispatch({ type: "went_offline" });
    const handleOnline = () => {
      if (isOfflineRef.current) setAttempt((value) => value + 1);
    };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  const recover = () => {
    setAttempt((value) => value + 1);
  };

  const languageValid = LANGUAGE_PATTERN.test(state.languageDraft);
  const bodyValid =
    state.templateBodyDraft.trim().length > 0 &&
    state.templateBodyDraft.length <= PROMPT_TEXT_MAX_LENGTH;
  const templateSavable =
    languageValid && bodyValid && !state.isOffline && state.saveStatus !== "loading";
  const bindingSavable =
    templateSavable &&
    state.bindingTemplateIdDraft !== null &&
    state.bindingTemplateRevisionDraft !== null;

  const refreshResolved = async () => {
    if (!state.selectedStageId) return;
    try {
      const resolved = await client.getResolvedPrompt(projectId, splitStageKey(state.selectedStageId).stageId, splitStageKey(state.selectedStageId).variant);
      dispatch({ type: "resolved_loaded", resolved });
    } catch {
      dispatch({ type: "resolved_loaded", resolved: null });
    }
  };

  const saveTemplate = async () => {
    dispatch({ type: "save_started", kind: "template" });
    try {
      const result = await client.savePromptTemplate(projectId, {
        stage_id: splitStageKey(state.selectedStageId).stageId as SavePromptTemplateRequest["stage_id"],
        language: state.languageDraft,
        body: state.templateBodyDraft,
        template_id: state.templateIdDraft,
        base_revision: state.templateBaseRevision,
      });
      if (result.kind === "saved") {
        dispatch({ type: "template_save_succeeded", saved: result.value });
      } else {
        dispatch({ type: "template_save_conflicted", latest: result.latest });
      }
    } catch {
      dispatch({ type: "template_save_failed" });
    }
  };

  const saveBinding = async () => {
    if (state.bindingTemplateIdDraft === null || state.bindingTemplateRevisionDraft === null) return;
    dispatch({ type: "save_started", kind: "binding" });
    try {
      const target = splitStageKey(state.selectedStageId);
      const result = await client.savePromptBinding(projectId, target.stageId, {
        template_id: state.bindingTemplateIdDraft,
        template_revision: state.bindingTemplateRevisionDraft,
        project_override: state.projectOverrideDraft.trim() ? state.projectOverrideDraft : null,
        base_revision: state.bindingBaseRevision,
      }, target.variant);
      if (result.kind === "saved") {
        dispatch({ type: "binding_save_succeeded", saved: result.value });
        await refreshResolved();
      } else {
        dispatch({ type: "binding_save_conflicted", latest: result.latest });
        await refreshResolved();
      }
    } catch {
      dispatch({ type: "binding_save_failed" });
    }
  };

  const retry = () => {
    const kind: PromptLabSaveKind = state.lastFailedSave ?? "template";
    dispatch({ type: "retry_save" });
    void (kind === "template" ? saveTemplate() : saveBinding());
  };

  const reloadLatest = () => {
    dispatch({ type: "reload_latest" });
    void refreshResolved();
  };

  return (
    <section className="flex min-w-0 flex-col text-ink" aria-label={t("studio.prompt.title")}>
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-base font-medium">{t("studio.prompt.title")}</h2>
          <p className="text-sm text-muted-ink">{t("studio.prompt.subtitle")}</p>
        </div>
        <div className="ml-auto" aria-live="polite">
          <Badge tone={SAVE_TONE[state.saveStatus] ?? "neutral"}>{t(`studio.prompt.status.${state.saveStatus}`)}</Badge>
        </div>
      </header>

      {state.saveStatus === "failed" && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 border-b border-status-failed/25 bg-status-failed/10 px-4 py-2 text-sm"
        >
          <p>{t("studio.prompt.failed")}</p>
          <Button variant="outline" onClick={retry}>
            {t("studio.prompt.retry")}
          </Button>
        </div>
      )}
      {state.saveStatus === "conflict" && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 border-b border-status-waiting/25 bg-status-waiting/10 px-4 py-2 text-sm"
        >
          <p>{t("studio.prompt.conflict")}</p>
          <Button variant="outline" onClick={reloadLatest}>
            {t("studio.prompt.reloadLatest")}
          </Button>
        </div>
      )}
      {state.isOffline && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 border-b border-border bg-muted px-4 py-2 text-sm"
        >
          <p>
            {state.saveStatus === "recovering"
              ? t("studio.prompt.reconnecting")
              : t("studio.prompt.offline")}
          </p>
          <Button
            variant="outline"
            disabled={state.saveStatus === "recovering"}
            onClick={recover}
          >
            {t(state.saveStatus === "recovering" ? "studio.prompt.retrying" : "studio.prompt.retry")}
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 p-4 lg:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[13rem_minmax(0,1fr)_20rem]">
        <nav aria-label={t("studio.prompt.stages")} className="flex flex-wrap gap-1 lg:flex-col">
          <h3 className="mb-1 w-full text-sm font-medium">{t("studio.prompt.stages")}</h3>
          {state.stages.map((stage) => (
            <Button
              key={stageKey(stage)}
              variant="ghost"
              className="h-auto min-h-8 justify-start py-1.5 text-left whitespace-normal text-muted-ink aria-pressed:bg-raised aria-pressed:text-ink"
              disabled={state.saveStatus === "recovering"}
              aria-pressed={state.selectedStageId === stageKey(stage)}
              onClick={() => dispatch({ type: "select_stage", stageId: stageKey(stage) })}
            >
              {stage.label}
            </Button>
          ))}
          <span className="w-full text-xs text-muted-ink lg:mt-1 lg:px-2.5">{plural("studio.prompt.stageCount", state.stages.length)}</span>
        </nav>

        <div className="flex min-w-0 flex-col gap-5">
          <header>
            <h3 className="text-sm font-medium">{state.stages.find((stage) => stageKey(stage) === state.selectedStageId)?.label ?? t("studio.prompt.selectStage")}</h3>
            <p className="text-sm text-muted-ink">{t("studio.prompt.stageIntro")}</p>
          </header>
          <nav aria-label={t("studio.prompt.templates")} className="flex flex-wrap gap-2">
            {state.templates.map((template) => (
              <Button
                key={template.template_id}
                variant="outline"
                className="h-auto min-h-8 max-w-full py-1 text-left whitespace-normal [overflow-wrap:anywhere] aria-pressed:border-copper aria-pressed:text-copper"
                aria-pressed={state.templateIdDraft === template.template_id}
                onClick={() =>
                  dispatch({ type: "select_template", templateId: template.template_id })
                }
              >
                {t("studio.prompt.templateRevision", { template: template.template_id, revision: template.revision })}
              </Button>
            ))}
            <Button
              variant="ghost"
              onClick={() => dispatch({ type: "new_template" })}
            >
              {t("studio.prompt.newTemplate")}
            </Button>
          </nav>

          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium" htmlFor={languageId}>{t("studio.prompt.language")}</label>
            <Input
              id={languageId}
              className="max-w-40"
              value={state.languageDraft}
              onChange={(event) => dispatch({ type: "edit_language", value: event.target.value })}
            />
            <label className="text-sm font-medium" htmlFor={bodyId}>{t("studio.prompt.body")}</label>
            <Textarea
              id={bodyId}
              className="min-h-40"
              maxLength={PROMPT_TEXT_MAX_LENGTH}
              value={state.templateBodyDraft}
              onChange={(event) => dispatch({ type: "edit_template_body", value: event.target.value })}
            />
            <Button
              className="self-start"
              disabled={!templateSavable}
              onClick={() => void saveTemplate()}
            >
              {t("studio.prompt.saveTemplate")}
            </Button>
          </div>

          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium" htmlFor={overrideId}>{t("studio.prompt.override")}</label>
            <Textarea
              id={overrideId}
              className="min-h-24"
              maxLength={PROMPT_TEXT_MAX_LENGTH}
              value={state.projectOverrideDraft}
              onChange={(event) =>
                dispatch({ type: "edit_project_override", value: event.target.value })
              }
            />
            <Button
              variant="outline"
              className="self-start"
              disabled={!bindingSavable}
              onClick={() => void saveBinding()}
            >
              {t(state.binding === null ? "studio.prompt.createBinding" : "studio.prompt.saveBinding")}
            </Button>
            {state.binding === null && (
              <p className="text-xs text-muted-ink">{t("studio.prompt.noBinding")}</p>
            )}
          </div>

          {compactTextOnly ? (
            <p className="text-xs text-muted-ink">{t("studio.prompt.compact")}</p>
          ) : null}
          <div className="contents" hidden={compactTextOnly}>
            <PromptProposalPanel
              client={client}
              projectId={projectId}
              stageId={splitStageKey(state.selectedStageId).stageId}
              variant={splitStageKey(state.selectedStageId).variant}
              savedTemplateId={serverBinding?.template_id ?? null}
              savedTemplateRevision={serverBinding?.template_revision ?? null}
              savedBindingRevision={serverBinding?.revision ?? null}
              savedOverrideText={serverBinding?.project_override ?? ""}
              formDirty={hasDirtyDraft(state)}
              online={!state.isOffline}
              hasBinding={state.binding !== null}
              onApplied={() => setAttempt((value) => value + 1)}
              onUseStarter={(body, language) => {
                dispatch({ type: "new_template" });
                dispatch({ type: "edit_language", value: language });
                dispatch({ type: "edit_template_body", value: body });
              }}
              onCreateScratch={() => dispatch({ type: "new_template" })}
            />
          </div>
        </div>

        <aside className="flex min-w-0 flex-col gap-2 lg:col-start-2 xl:col-start-3">
          <h3 className="text-sm font-medium">{t("studio.prompt.resolvedTitle")}</h3>
          <p className="text-xs text-muted-ink">
            {state.stages.find((stage) => stageKey(stage) === state.selectedStageId)?.label ?? t("studio.prompt.noStage")} ·{" "}
            {t(state.binding ? "studio.prompt.savedBinding" : "studio.prompt.noBindingShort")}
          </p>
          {state.resolved === null ? (
            <p className="text-xs text-muted-ink">{t("studio.prompt.noResolved")}</p>
          ) : (
            <pre
              aria-label={t("studio.prompt.resolvedTitle")}
              className="max-h-[32rem] overflow-auto rounded-lg border border-border bg-well p-3 font-sans text-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
            >
              {state.resolved.visible_text}
            </pre>
          )}
          <p className="text-xs text-muted-ink">{t("studio.prompt.updateNote")}</p>
        </aside>
      </div>
    </section>
  );
}
