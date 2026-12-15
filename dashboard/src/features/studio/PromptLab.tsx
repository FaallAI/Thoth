import { PlainButton, PlainInput, PlainTextarea } from "@/components/ui/plain";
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

const toolbarButton =
  "rounded-md bg-raised px-3 py-1.5 text-sm text-ink transition-colors hover:bg-well focus-visible:outline-2 focus-visible:outline-copper disabled:cursor-not-allowed disabled:opacity-40 aria-[pressed=true]:bg-copper aria-[pressed=true]:text-primary-foreground";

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
    <section className="studio-prompt-lab flex min-h-0 flex-1 flex-col text-ink" aria-label={t("studio.prompt.title")}>
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-2">
        <div>
          <h2 className="text-sm font-semibold">{t("studio.prompt.title")}</h2>
          <p className="studio-prompt-subtitle">{t("studio.prompt.subtitle")}</p>
        </div>
        <div className="ml-auto font-mono text-xs text-muted-foreground" aria-live="polite">
          {t(`studio.prompt.status.${state.saveStatus}`)}
        </div>
      </header>

      {state.saveStatus === "failed" && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 border-b border-destructive/50 bg-destructive/10 px-4 py-2 text-sm"
        >
          <p>{t("studio.prompt.failed")}</p>
          <PlainButton type="button" className={toolbarButton} onClick={retry}>
            {t("studio.prompt.retry")}
          </PlainButton>
        </div>
      )}
      {state.saveStatus === "conflict" && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 border-b border-primary/40 bg-primary/10 px-4 py-2 text-sm"
        >
          <p>{t("studio.prompt.conflict")}</p>
          <PlainButton type="button" className={toolbarButton} onClick={reloadLatest}>
            {t("studio.prompt.reloadLatest")}
          </PlainButton>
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
          <PlainButton
            type="button"
            className={toolbarButton}
            disabled={state.saveStatus === "recovering"}
            onClick={recover}
          >
            {t(state.saveStatus === "recovering" ? "studio.prompt.retrying" : "studio.prompt.retry")}
          </PlainButton>
        </div>
      )}

      <div className="studio-prompt-columns grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-auto p-4 lg:grid-cols-[16rem_minmax(0,1fr)_24rem] lg:overflow-hidden">
        <nav aria-label={t("studio.prompt.stages")} className="flex flex-col gap-2">
          <h3>{t("studio.prompt.stages")}</h3>
          {state.stages.map((stage) => (
            <PlainButton
              key={stageKey(stage)}
              type="button"
              className={toolbarButton}
              disabled={state.saveStatus === "recovering"}
              aria-pressed={state.selectedStageId === stageKey(stage)}
              onClick={() => dispatch({ type: "select_stage", stageId: stageKey(stage) })}
            >
              {stage.label}
            </PlainButton>
          ))}
          <span className="studio-prompt-stage-count">{plural("studio.prompt.stageCount", state.stages.length)}</span>
        </nav>

        <div className="studio-prompt-template-editor flex min-h-0 min-w-0 flex-col gap-4">
          <header>
            <h3>{state.stages.find((stage) => stageKey(stage) === state.selectedStageId)?.label ?? t("studio.prompt.selectStage")}</h3>
            <p>{t("studio.prompt.stageIntro")}</p>
          </header>
          <nav aria-label={t("studio.prompt.templates")} className="flex flex-wrap gap-2">
            {state.templates.map((template) => (
              <PlainButton
                key={template.template_id}
                type="button"
                className={toolbarButton}
                aria-pressed={state.templateIdDraft === template.template_id}
                onClick={() =>
                  dispatch({ type: "select_template", templateId: template.template_id })
                }
              >
                {t("studio.prompt.templateRevision", { template: template.template_id, revision: template.revision })}
              </PlainButton>
            ))}
            <PlainButton
              type="button"
              className={toolbarButton}
              onClick={() => dispatch({ type: "new_template" })}
            >
              {t("studio.prompt.newTemplate")}
            </PlainButton>
          </nav>

          <div className="flex flex-col gap-2">
            <label htmlFor={languageId}>{t("studio.prompt.language")}</label>
            <PlainInput
              id={languageId}
              className="rounded-md border border-border bg-background px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={state.languageDraft}
              onChange={(event) => dispatch({ type: "edit_language", value: event.target.value })}
            />
            <label htmlFor={bodyId}>{t("studio.prompt.body")}</label>
            <PlainTextarea
              id={bodyId}
              className="min-h-32 rounded-md border border-border bg-background px-3 py-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              maxLength={PROMPT_TEXT_MAX_LENGTH}
              value={state.templateBodyDraft}
              onChange={(event) => dispatch({ type: "edit_template_body", value: event.target.value })}
            />
            <PlainButton
              type="button"
              className={toolbarButton}
              disabled={!templateSavable}
              onClick={() => void saveTemplate()}
            >
              {t("studio.prompt.saveTemplate")}
            </PlainButton>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor={overrideId}>{t("studio.prompt.override")}</label>
            <PlainTextarea
              id={overrideId}
              className="min-h-24 rounded-md border border-border bg-background px-3 py-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              maxLength={PROMPT_TEXT_MAX_LENGTH}
              value={state.projectOverrideDraft}
              onChange={(event) =>
                dispatch({ type: "edit_project_override", value: event.target.value })
              }
            />
            <PlainButton
              type="button"
              className={toolbarButton}
              disabled={!bindingSavable}
              onClick={() => void saveBinding()}
            >
              {t(state.binding === null ? "studio.prompt.createBinding" : "studio.prompt.saveBinding")}
            </PlainButton>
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

        <aside className="flex min-h-0 min-w-0 flex-col gap-2">
          <span className="studio-prompt-eyebrow">{t("studio.prompt.resolvedEyebrow")}</span>
          <h3 className="text-sm font-semibold">{t("studio.prompt.resolvedTitle")}</h3>
          <p className="studio-prompt-context">
            {state.stages.find((stage) => stageKey(stage) === state.selectedStageId)?.label ?? t("studio.prompt.noStage")} ·{" "}
            {t(state.binding ? "studio.prompt.savedBinding" : "studio.prompt.noBindingShort")}
          </p>
          {state.resolved === null ? (
            <p className="text-xs text-muted-ink">{t("studio.prompt.noResolved")}</p>
          ) : (
            <pre
              aria-label={t("studio.prompt.resolvedTitle")}
              className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-card p-3 text-sm"
            >
              {state.resolved.visible_text}
            </pre>
          )}
          <p className="studio-prompt-update-note">{t("studio.prompt.updateNote")}</p>
        </aside>
      </div>
    </section>
  );
}
