// Workspace style templates, skills and the gallery (spec 2026-11-29, 5).
import type { components } from "@/api/generated/control-plane";

type Schemas = components["schemas"];
export type StyleTemplateView = Schemas["StyleTemplateView"];
export type StyleTemplateBody = Schemas["CreateStyleTemplateRequest"];
export type StyleGenerateResult = Schemas["StyleGenerateResult"];
export type SlotCheck = Schemas["SlotCheck"];
export type SlotModule = Schemas["SlotModule"];
export type WorkspaceSkill = Schemas["WorkspaceSkill"];
export type SkillView = Schemas["SkillView"];
export type SkillCreate = Schemas["SkillCreate"];
export type SkillPatch = Schemas["SkillPatch"];
export type SkillTarget = NonNullable<WorkspaceSkill["targets"]>[number];
export type GalleryItem = Schemas["GalleryItem"];
export type GalleryKind = GalleryItem["kind"];
export type GalleryInstallResult = Schemas["GalleryInstallResult"];
export type GalleryPublishRequest = Schemas["GalleryPublishRequest"];
export type GalleryCandidate = Schemas["GalleryCandidate"];
export type PublishRequestCreate = Schemas["PublishRequestCreate"];
export type HarnessModel = Schemas["HarnessModel"];
export type HarnessEstimate = Schemas["HarnessEstimate"];
export type HarnessEstimateRequest = Schemas["HarnessEstimateRequest"];
export type HarnessRunRequest = Schemas["HarnessRunRequest"];
export type HarnessEvent = Schemas["HarnessEvent"];
export type StyleHarnessRun = Schemas["StyleHarnessRun"];

/** Why a request failed: the HTTP status and the server's fixed code; its own words are dropped. */
export class TemplatesRequestError extends Error {
  readonly status: number;
  readonly code: string | null;
  /** Only `style_harness_estimate_changed` carries it: the price the server now expects. */
  readonly estimateUsd: number | null;

  constructor(status: number, code: string | null, estimateUsd: number | null = null) {
    super(code ?? `templates_request_failed_${status}`);
    this.name = "TemplatesRequestError";
    this.status = status;
    this.code = code;
    this.estimateUsd = estimateUsd;
  }
}

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function createTemplatesClient(doFetch: Fetch = (input, init) => fetch(input, init)) {
  async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const response = await doFetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      const detail = await response.json().then((raw) => raw?.detail, () => null);
      // A 422 size refusal carries its code in the message text, not in `code`.
      const sized = JSON.stringify(detail ?? "").match(/slot_too_large|style_package_too_large/)?.[0];
      throw new TemplatesRequestError(response.status, typeof detail?.code === "string" ? detail.code : sized ?? null, typeof detail?.estimate_usd === "number" ? detail.estimate_usd : null);
    }
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
  const id = encodeURIComponent;

  return {
    listTemplates: () => call<StyleTemplateView[]>("/api/v1/styles"),
    getTemplate: (templateId: string) => call<StyleTemplateView>(`/api/v1/styles/${id(templateId)}`),
    /** The gate over one revision's approved slots: what a render of a draft that applied it carries. */
    checkRevision: (templateId: string, revision: number) =>
      call<Record<string, SlotCheck>>(`/api/v1/styles/${id(templateId)}/check?revision=${revision}`, "POST", {}),
    probeSlot: (templateId: string, slot: string) => call<StyleTemplateView>(`/api/v1/styles/${id(templateId)}/slots/${id(slot)}/probe`, "POST"),
    approveSlot: (templateId: string, slot: string) => call<StyleTemplateView>(`/api/v1/styles/${id(templateId)}/slots/${id(slot)}/approve`, "POST"),
    /** One probe clip or still, fetched with the session so it can be shown through an object URL. */
    probeEvidence: async (templateId: string, slot: string, name: string) => {
      const response = await doFetch(`/api/v1/styles/${id(templateId)}/slots/${id(slot)}/probe/${id(name)}`);
      if (!response.ok) throw new TemplatesRequestError(response.status, null);
      return response.blob();
    },
    createTemplate: (body: StyleTemplateBody) => call<StyleTemplateView>("/api/v1/styles", "POST", body),
    duplicateTemplate: (templateId: string) => call<StyleTemplateView>(`/api/v1/styles/${id(templateId)}/duplicate`, "POST"),
    updateTemplate: (templateId: string, body: StyleTemplateBody & { base_revision: number }) => {
      const { origin: _origin, ...fields } = body;
      return call<StyleTemplateView>(`/api/v1/styles/${id(templateId)}`, "PUT", fields);
    },
    archiveTemplate: (templateId: string) => call<void>(`/api/v1/styles/${id(templateId)}`, "DELETE"),
    generateTemplate: (projectId: string, prompt: string, baseTemplateId?: string) =>
      call<StyleGenerateResult>("/api/v1/styles/generate", "POST", {
        project_id: projectId,
        prompt,
        ...(baseTemplateId ? { base_template_id: baseTemplateId } : {}),
      }),
    harnessModels: () => call<HarnessModel[]>("/api/v1/styles/harness/models"),
    harnessEstimate: (body: HarnessEstimateRequest) => call<HarnessEstimate>("/api/v1/styles/harness/estimate", "POST", body),
    startHarnessRun: (body: HarnessRunRequest) => call<StyleHarnessRun>("/api/v1/styles/harness/runs", "POST", body),
    getHarnessRun: (runId: string) => call<StyleHarnessRun>(`/api/v1/styles/harness/runs/${id(runId)}`),
    cancelHarnessRun: (runId: string) => call<StyleHarnessRun>(`/api/v1/styles/harness/runs/${id(runId)}/cancel`, "POST"),
    listHarnessRuns: (templateId: string) => call<StyleHarnessRun[]>(`/api/v1/styles/${id(templateId)}/harness/runs`),
    listSkills: () => call<WorkspaceSkill[]>("/api/v1/skills"),
    getSkill: (skillId: string) => call<SkillView>(`/api/v1/skills/${id(skillId)}`),
    createSkill: (body: SkillCreate) => call<WorkspaceSkill>("/api/v1/skills", "POST", body),
    importSkill: (markdown: string) => call<WorkspaceSkill>("/api/v1/skills/import", "POST", { markdown }),
    patchSkill: (skillId: string, patch: SkillPatch) => call<WorkspaceSkill>(`/api/v1/skills/${id(skillId)}`, "PATCH", patch),
    deleteSkill: (skillId: string) => call<void>(`/api/v1/skills/${id(skillId)}`, "DELETE"),
    listGallery: (kind?: GalleryKind) => call<GalleryItem[]>(`/api/v1/gallery${kind ? `?kind=${kind}` : ""}`),
    installGalleryItem: (galleryId: string) => call<GalleryInstallResult>(`/api/v1/gallery/${id(galleryId)}/install`, "POST"),
    listPublishRequests: () => call<GalleryPublishRequest[]>("/api/v1/gallery/publish-requests"),
    requestPublish: (body: Omit<PublishRequestCreate, "note"> & { note?: string }) => call<GalleryPublishRequest>("/api/v1/gallery/publish-requests", "POST", body),
    decidePublishRequest: (requestId: string, decision: "approve" | "decline", creatorCredit?: string) =>
      call<GalleryPublishRequest>(`/api/v1/gallery/publish-requests/${id(requestId)}/decide`, "POST", {
        decision,
        ...(creatorCredit ? { creator_credit: creatorCredit } : {}),
      }),
    listCandidates: () => call<GalleryCandidate[]>("/api/v1/admin/gallery/candidates"),
  };
}

export type TemplatesClient = ReturnType<typeof createTemplatesClient>;
export const templatesClient = createTemplatesClient();
