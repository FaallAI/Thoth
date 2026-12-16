import { Button } from "@/components/ui/button";
import { PlainButton, PlainInput } from "@/components/ui/plain";
import { useEffect, useId, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { PanelBottom, PanelLeft, PanelRight, Redo2, Sparkles, Undo2 } from "lucide-react";

import type {
  AssetGlance,
  ControlPlaneClient,
  EditDocument,
  EditDocumentOperation,
  EditDocumentV2,
  EditorAsset,
  StudioImportItem,
  StudioMaterials,
} from "@/api/control-plane";
import { documentLabel } from "@/lib/document-label";
import { useLocale } from "@/lib/locale";
import type { PreviewSources } from "./AdvancedTimelineComposition";
import { AssetLibrary } from "./AssetLibrary";
import { CaptionTextInspector } from "./CaptionTextInspector";
import { CompactStudioNav } from "./CompactStudioNav";
import {
  canStartUpgrade,
  createEditorState,
  editorReducer,
  restoreTarget,
  sceneTextClip,
  hasValidText,
  toEditDocumentPatch,
  type EditorState,
} from "./editor_state";
import { StyleControl } from "./StyleControl";
import { Inspector } from "./Inspector";
import { IssuesBar } from "./IssuesPanel";
import { PreviewControls } from "./PreviewControls";
import { TimelineDivider } from "./TimelineDivider";
import { readTimelineHeight, saveTimelineHeight, timelineRows } from "./timeline_height";
import { RenderPanel, type RenderPanelClient } from "./RenderPanel";
import { SceneAudioInspector } from "./SceneAudioInspector";
import { SceneBoard } from "./SceneBoard";
import { SceneMediaInspector } from "./SceneMediaInspector";
import { Timeline } from "./Timeline";
import { StudioHeader } from "./StudioHeader";
import { TimelineInspector } from "./TimelineInspector";
import { shuttleRate, useStudioShortcuts } from "./studio_keys";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { assetLabel, clipLabel, type LabelContext } from "./studio_labels";
import {
  createAddClipFromAssetOperation,
  isTimelineDocument,
  placementChanges,
  timelineIssues,
} from "./timeline_domain";
import { StudioPreview } from "./StudioPreview";
import { StudioJobNav } from "./StudioJobNav";
import { StudioReviewPanel, type StudioReviewClient } from "./StudioReviewPanel";
import { useStudioViewport, type StudioEditPane, type StudioJob } from "./studio_viewport";
import { usePlayerTimeline, type PlayerTimelineRef } from "./usePlayerTimeline";
import { AssistPanel } from "./story/AssistPanel";
import { BeatInspector } from "./story/BeatInspector";
import { BeatStrip } from "./story/BeatStrip";
import { MaterialsPanel } from "./story/MaterialsPanel";
import { NarrationChecking, NarrationStatus, narrationAttention } from "./script/NarrationStatus";
import { ScriptPanel } from "./script/ScriptPanel";
import { LibraryPanel } from "./LibraryPanel";
import { PanelHead, PanelTabs } from "./PanelHead";
import { adoptNarratedRevision, isNarrationActive, useNarration } from "./script/useNarration";
import { SafeZoneOverlay } from "./story/SafeZone";
import { ROLE_BEAT, beatOfClip, computeBeats, type BeatId } from "./story/story_beats";
import { BEAT_ROLE, addHook, addMaterialToBeat, addOutro, creditLine } from "./story/story_edits";

// ponytail: assumes the deployed five-minute THOTH_EDITOR_PREVIEW_TTL_SECONDS; read `expires_at` if it drops.
const PREVIEW_RENEW_MS = 180_000;

type Props = {
  client: Pick<ControlPlaneClient, "getEditDocument" | "patchEditDocument"> &
    // Advanced editing degrades to guided editing wherever these are absent.
    Partial<
      Pick<
        ControlPlaneClient,
        | "upgradeEditDocument"
        | "restoreEditDocument"
        | "listStyles"
        | "applyStyle"
        | "undoStyle"
        | "getNarrationPreview"
        | "uploadEditorAsset"
        | "listEditorAssets"
        | "createEditorPreviewCapability"
        | "getEditorAssetGlance"
        | "getRenderCapability"
        | "createRenderJob"
        | "listRenderJobs"
        | "getRenderJob"
        | "cancelRenderJob"
        | "retryRenderJob"
        | "downloadRenderOutput"
        | "cleanupRenderArtifacts"
        | "getStudioImportInventory"
        | "getStudioMaterials"
        | "attachStudioMaterial"
        | "resolveStudioImportItem"
        | "requestStoryAssist"
        | "startNarration"
        | "getNarration"
        | "decideNarration"
        | "editNarrationBeat"
        | "revoiceNarrationBeat"
        | "cancelNarration"
        | "restartNarration"
        | "listLibrary"
        | "addLibraryItemToProject"
        | "libraryMediaUrl"
        | "listStudioReviewComments"
        | "createStudioReviewComment"
        | "listStudioReviewDecisions"
        | "createStudioReviewDecision"
      >
    >;
  projectId: string;
  documentId: string;
  documentTitle?: string;
  projectName?: string;
  workspaceControls?: ReactNode;
  onBack: () => void;
  /** Reopen the source inventory of a draft opened from a Content Set. */
  onResolveImports?: () => void;
};

const toolbarButton =
  "inline-flex h-8 items-center rounded-lg border border-hairline px-3 text-sm font-medium transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:outline-copper disabled:cursor-not-allowed disabled:opacity-40";

function Editor({ client, projectId, documentId, documentTitle, projectName, workspaceControls, onBack, onResolveImports, document }: Props & { document: EditDocument }) {
  const { t } = useLocale();
  const [state, dispatch] = useReducer(editorReducer, document, createEditorState);
  // The job is the destination at every width; compact screens also pick one
  // Edit pane at a time.
  const [job, setJob] = useState<StudioJob>("edit");
  const [chosenPane, setEditPane] = useState<StudioEditPane>("preview");
  // Timeline's asset column shows the draft's assets or the workspace library, one at a time.
  const [assetTab, setAssetTab] = useState<"draft" | "library">("draft");
  const viewport = useStudioViewport();
  const compact = viewport === "phone" || viewport === "tablet";
  const [sceneBoardOpen, setSceneBoardOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [restoring, setRestoring] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [noRoom, setNoRoom] = useState(false);
  // J, K and L (spec 2026-11-08 §6): L raises the Player's speed, K brings it back to 1.
  const [playbackRate, setPlaybackRate] = useState(1);
  // L's speed lasts only while playing: a pause from anywhere (K, Space, the Player) brings it back to 1.
  useEffect(() => {
    if (!state.playing) setPlaybackRate(1);
  }, [state.playing]);
  const [placedNotice, setPlacedNotice] = useState<string | null>(null);
  const collapsible = viewport === "compact_desktop";
  const sceneRegionOpen = sceneBoardOpen;
  const inspectorRegionOpen = inspectorOpen;
  const sceneWidthId = useId();
  const inspectorWidthId = useId();
  const [sceneBoardWidth, setSceneBoardWidth] = useState(18);
  const [inspectorWidth, setInspectorWidth] = useState(20);
  const selectedScene = state.draft.scenes.find((scene) => scene.scene_id === state.selectedSceneId);
  const timeline = isTimelineDocument(state.draft) ? state.draft : undefined;
  const clipAssetIds = (timeline?.clips ?? []).flatMap((clip) => ("asset_id" in clip && clip.asset_id ? [clip.asset_id] : []));
  // Both modes project the same draft; only version 2 can show the advanced one. Every width
  // edits Story or Timeline; compact screens show them one pane at a time (spec 2026-11-01).
  const advanced = Boolean(timeline) && state.mode === "advanced";
  // At 1024 an empty Timeline Inspector folds to a rail so the lanes get the width (spec 2026-11-08 §5.1).
  const railInspector = advanced && collapsible && !state.selectedClipId && !state.selectedTrackId;
  // Story has no Timeline pane: a Timeline pane chosen before a mode switch shows the preview.
  const editPane: StudioEditPane = !advanced && chosenPane === "timeline" ? "preview" : chosenPane;
  const story = Boolean(timeline) && !advanced;
  // Below 1024 the Timeline is a view: its lanes show, edits happen on a larger screen.
  const timelineReadOnly = compact && advanced;
  const [safeZone, setSafeZone] = useState(false);
  const [selectedBeat, setSelectedBeat] = useState<BeatId | null>(null);
  // The keyboard shortcut list (spec 2026-11-08 §5.1).
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [inventory, setInventory] = useState<StudioImportItem[]>([]);
  const [materials, setMaterials] = useState<StudioMaterials | null>(null);
  const [materialsRead, setMaterialsRead] = useState(false);
  const [commentFocusRequest, setCommentFocusRequest] = useState(0);
  const [assistOn, setAssistOn] = useState(false);
  const [refusalsSeen, setRefusalsSeen] = useState(0);
  const selectedClip = sceneTextClip(state.draft, selectedScene);
  const [previewSources, setPreviewSources] = useState<PreviewSources>({});
  const upgradeReasonId = useId();
  // The Player lives in state, so replacing it re-binds the timeline listeners.
  const [attachedPlayer, setAttachedPlayer] = useState<PlayerTimelineRef | null>(null);
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  const [timelineHeight, setTimelineHeight] = useState(readTimelineHeight);
  const workstation = useRef<HTMLDivElement>(null);
  const player = usePlayerTimeline(
    attachedPlayer,
    (frame) => dispatch({ type: "set_playhead", frame }),
    (playing) => dispatch({ type: "set_playing", playing }),
  );
  /** Bumped on upgrade and unmount so a response that outlives this document is dropped. */
  const generation = useRef(0);
  useEffect(() => () => {
    generation.current += 1;
  }, []);
  const { base, draft, pendingOperations, saveStatus } = state;
  const backDisabled = saveStatus !== "saved";
  // An upgrade replaces the document, so nothing may edit it until it settles.
  const upgrading = state.upgradeStatus === "running";
  const editing = job === "edit";
  // Timeline editing at 1024 and wider: the timeline takes the whole bottom row (spec 2026-11-09).
  const wideTimeline = advanced && editing && !compact;
  // The controls under the video: every desktop view of a video the person works on.
  const playerBar = !compact && (job === "review" || wideTimeline || (story && editing));
  // Simple desktop editing lays the scenes out as a strip under the preview.
  const stripLayout = editing && !compact && !advanced && !story;
  const workstationStyle = compact
    ? // A phone's Story pane takes the height; the beats sit under it.
      story && editing
      ? ({ gridTemplateRows: "minmax(0,1fr) auto" } as CSSProperties)
      : undefined
    : ({
        "--scene-board-width": `${sceneBoardWidth}rem`,
        "--inspector-width": `${inspectorWidth}rem`,
        gridTemplateRows: wideTimeline
          ? timelineRows(timelineHeight)
          : stripLayout ? "minmax(0,1fr) 11.5rem" : story && editing ? "minmax(0,1fr) auto" : "minmax(0,1fr)",
        gridTemplateColumns: [
          editing && sceneRegionOpen && !stripLayout && (story ? "18rem" : "var(--scene-board-width)"),
          "minmax(0,1fr)",
          editing && inspectorRegionOpen && (railInspector ? "3rem" : "var(--inspector-width)"),
        ]
          .filter(Boolean)
          .join(" "),
      } as CSSProperties);
  const reviewing = job === "review";
  const previewVisible = reviewing || (editing && (!compact || editPane === "preview" || (advanced && editPane === "timeline")));
  const { pause } = player;
  // Kind and source, never an id (spec 2026-11-01, Studio shell v2).
  const labels: LabelContext | null = timeline
    ? { document: timeline, materials, t, inventory, materialsPending: Boolean(story && client.getStudioMaterials && !materialsRead) }
    : null;
  const labelOf = labels ? (clip: Parameters<typeof clipLabel>[0]) => clipLabel(clip, labels) : undefined;
  const describeAsset = labels
    ? (asset: EditorAsset) => {
        const named = assetLabel(asset.asset_id, labels, asset);
        const kind = t(`studio.label.kind.${asset.kind}`);
        return {
          label: named.label,
          kind: named.kind,
          detail: named.seconds == null ? kind : `${kind} · ${t("studio.story.seconds", { seconds: named.seconds.toFixed(1) })}`,
        };
      }
    : undefined;

  // A hidden preview must not keep playing; showing it again never resumes it.
  useEffect(() => {
    if (!previewVisible) pause();
  }, [pause, previewVisible]);

  const selectJob = (next: StudioJob) => setJob(next);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOffline = () => dispatch({ type: "went_offline" });
    const handleOnline = () => dispatch({ type: "went_online" });
    if (window.navigator.onLine === false) dispatch({ type: "went_offline" });
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  useEffect(() => {
    if (saveStatus !== "dirty" || !pendingOperations.length || !hasValidText(draft)) return;
    const patch = toEditDocumentPatch({ base, pendingOperations });
    const operationIds = patch.operations.map((operation) => operation.operation_id);
    const timeoutId = setTimeout(() => {
      const requestGeneration = generation.current;
      dispatch({ type: "save_started", operationIds });
      void client
        .patchEditDocument(projectId, documentId, patch)
        .then((result) => {
          if (requestGeneration !== generation.current) return;
          dispatch(
            result.kind === "saved"
              ? { type: "save_succeeded", document: result.document, operationIds }
              : { type: "save_conflicted", latest: result.latest },
          );
        })
        .catch((error: unknown) => {
          if (requestGeneration !== generation.current) return;
          dispatch({ type: "save_failed", refused: error instanceof Error && error.message === "edit_refused" });
        });
    }, 500);
    return () => clearTimeout(timeoutId);
  }, [base, client, documentId, draft, pendingOperations, projectId, saveStatus]);

  const makeOperationId = () => `op_${crypto.randomUUID()}`;

  const { listEditorAssets, createEditorPreviewCapability } = client;
  // A stable slice: a fresh object per render would restart the library's paged load.
  const assetClient = useMemo(
    () =>
      listEditorAssets && createEditorPreviewCapability
        ? { listEditorAssets, createEditorPreviewCapability }
        : undefined,
    [listEditorAssets, createEditorPreviewCapability],
  );

  const {
    getRenderCapability,
    createRenderJob,
    listRenderJobs,
    getRenderJob,
    cancelRenderJob,
    retryRenderJob,
    downloadRenderOutput,
    cleanupRenderArtifacts,
    getStudioImportInventory,
  } = client;
  // Rendering appears only where the whole render API is present, and the slice
  // is stable so the panel does not reload on every keystroke in the draft.
  const renderClient = useMemo<RenderPanelClient | undefined>(
    () =>
      getRenderCapability &&
      createRenderJob &&
      listRenderJobs &&
      getRenderJob &&
      cancelRenderJob &&
      retryRenderJob &&
      downloadRenderOutput &&
      cleanupRenderArtifacts
        ? {
            getRenderCapability,
            createRenderJob,
            listRenderJobs,
            getRenderJob,
            cancelRenderJob,
            retryRenderJob,
            downloadRenderOutput,
            cleanupRenderArtifacts,
            getStudioImportInventory,
          }
        : undefined,
    [
      getRenderCapability,
      createRenderJob,
      listRenderJobs,
      getRenderJob,
      cancelRenderJob,
      retryRenderJob,
      downloadRenderOutput,
      cleanupRenderArtifacts,
      getStudioImportInventory,
    ],
  );

  const {
    listStudioReviewComments,
    createStudioReviewComment,
    listStudioReviewDecisions,
    createStudioReviewDecision,
  } = client;
  // Review appears only where the whole review API is present, as a stable slice.
  const reviewClient = useMemo<StudioReviewClient | undefined>(
    () =>
      listStudioReviewComments && createStudioReviewComment && listStudioReviewDecisions && createStudioReviewDecision
        ? { listStudioReviewComments, createStudioReviewComment, listStudioReviewDecisions, createStudioReviewDecision }
        : undefined,
    [listStudioReviewComments, createStudioReviewComment, listStudioReviewDecisions, createStudioReviewDecision],
  );

  // A stale review write names a newer saved revision; fetching it hands the
  // choice to the existing conflict banner, so no local draft is ever dropped.
  const loadNewerRevision = () => {
    const requestGeneration = generation.current;
    void client
      .getEditDocument(projectId, documentId)
      .then((latest) => {
        if (requestGeneration === generation.current && latest.revision > base.revision) {
          dispatch({ type: "save_conflicted", latest });
        }
      })
      .catch(() => {});
  };

  // Simple mode attaches audio from the project's ready assets; Advanced loads them through its library.
  // ponytail: first page only (50 assets); page through when projects outgrow it.
  const [simpleAssetsFailed, setSimpleAssetsFailed] = useState(false);
  const hasTimeline = Boolean(timeline);
  useEffect(() => {
    if (!hasTimeline || advanced || !assetClient) return;
    const requestGeneration = generation.current;
    void assetClient.listEditorAssets(projectId, undefined, 50).then(
      (page) => {
        if (requestGeneration !== generation.current) return;
        setSimpleAssetsFailed(false);
        dispatch({ type: "assets_loaded", assets: page.assets, replace: true });
      },
      () => requestGeneration === generation.current && setSimpleAssetsFailed(true),
    );
  }, [hasTimeline, advanced, assetClient, projectId]);

  // Beats fall back to the import inventory for clips saved before Story mode (spec 4).
  useEffect(() => {
    if (!hasTimeline || !getStudioImportInventory) return;
    const requestGeneration = generation.current;
    void getStudioImportInventory(projectId, documentId).then(
      (loaded) => requestGeneration === generation.current && setInventory(loaded.items),
      // A draft made in Studio has no inventory; beats then come from `source_role` alone.
      () => {},
    );
  }, [hasTimeline, getStudioImportInventory, projectId, documentId]);
  const beats = useMemo(() => (timeline ? computeBeats(timeline, inventory) : []), [timeline, inventory]);

  const { getStudioMaterials } = client;
  useEffect(() => {
    if (!story || !getStudioMaterials) return;
    const requestGeneration = generation.current;
    void getStudioMaterials(projectId, documentId)
      .then(
        (loaded) => requestGeneration === generation.current && setMaterials(loaded),
        // A draft made in Studio has no materials route answer; the panel lists uploads only.
        () => {},
      )
      .finally(() => requestGeneration === generation.current && setMaterialsRead(true));
  }, [story, getStudioMaterials, projectId, documentId]);

  // Auto-draft narration (spec 2026-10-31): read and polled here; when it completes, the
  // revision the narration wrote is adopted like any newer saved revision.
  const narrationClient =
    client.startNarration && client.getNarration && client.decideNarration && client.editNarrationBeat && client.revoiceNarrationBeat && client.cancelNarration && client.restartNarration
      ? (client as Required<Pick<typeof client, "startNarration" | "getNarration" | "decideNarration" | "editNarrationBeat" | "revoiceNarrationBeat" | "cancelNarration" | "restartNarration">>)
      : undefined;
  const [narration, setNarration, narrationKnown] = useNarration(narrationClient, projectId, documentId, Boolean(timeline && narrationClient), () => {
    void client.getEditDocument(projectId, documentId).then(
      (latest) => adoptNarratedRevision(dispatch, latest),
      () => {},
    );
  });
  const [showScript, setShowScript] = useState(false);
  // While a styled draft's script waits for approval, the preview plays the draft as the style
  // will cut it, from the script's estimated timing; nothing is saved (spec 2026-11-10).
  const [cutPreview, setCutPreview] = useState<EditDocumentV2 | null>(null);
  const previewing = narration?.status === "awaiting_approval" && Boolean(timeline?.style) && Boolean(client.getNarrationPreview);
  useEffect(() => {
    if (!previewing || !client.getNarrationPreview) {
      setCutPreview(null);
      return;
    }
    let live = true;
    void client.getNarrationPreview(projectId, documentId).then(
      (preview) => live && setCutPreview(preview),
      () => live && setCutPreview(null),
    );
    return () => {
      live = false;
    };
    // The preview follows the waiting script: a rejected script writes a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewing, narration?.workflow_id, narration?.script, projectId, documentId]);
  // Beats with a narration voice, and those whose text changed after it (spec 2026-11-01, goal 6).
  const voicedBeats = new Set(
    (timeline?.clips ?? []).flatMap((clip) => (clip.clip_id.startsWith("clip_narration_") ? [clip.clip_id.slice("clip_narration_".length) as BeatId] : [])),
  );
  const staleBeats = new Set<BeatId>(narration?.status === "completed" ? (narration.stale_beats ?? []) : []);
  const narrationLocked = isNarrationActive(narration);

  // Story previews the draft's own media, its narration voices included; Timeline's library
  // is not mounted here.
  const mediaIds = useMemo(
    () => (timeline?.asset_refs ?? []).map((ref) => ref.asset_id).join(" "),
    [timeline],
  );
  // Tier 3b: each asset's filmstrip or peaks, asked for once; a refusal leaves the clip plain.
  const [glances, setGlances] = useState<Record<string, AssetGlance | null>>({});
  useEffect(() => {
    const getGlance = client.getEditorAssetGlance;
    if (!advanced || !getGlance || !mediaIds) return;
    const queue = mediaIds.split(" ").filter((assetId) => !(assetId in glances));
    if (!queue.length) return;
    setGlances((current) => ({ ...current, ...Object.fromEntries(queue.map((assetId) => [assetId, null])) }));
    // Two at a time, so a first look at a big draft never holds the browser's connections that
    // saves need (final review 2026-11-09).
    const next = () => {
      const assetId = queue.shift();
      if (!assetId) return;
      void getGlance(projectId, assetId)
        .then(
          (glance) => setGlances((current) => ({ ...current, [assetId]: glance })),
          () => {},
        )
        .finally(next);
    };
    next();
    next();
    // glances is read, not watched: each asset is asked for once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [advanced, client, mediaIds, projectId]);

  useEffect(() => {
    if (!story || !assetClient || !mediaIds) return;
    const requestGeneration = generation.current;
    for (const assetId of mediaIds.split(" ")) {
      if (assetId in previewSources) continue;
      void assetClient.createEditorPreviewCapability(projectId, assetId).then(
        (capability) =>
          requestGeneration === generation.current &&
          setPreviewSources((current) => ({ ...current, [assetId]: capability.preview_url })),
        () => {},
      );
    }
    // previewSources is read, not watched: each asset is asked for once per change of the media set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story, assetClient, mediaIds, projectId]);

  // Each piece of a video is read on the asset's cookie, which expires in minutes: renewing it
  // keeps the same address readable however long the draft stays open.
  const previewAssets = useRef<string[]>([]);
  useEffect(() => {
    previewAssets.current = Object.keys(previewSources);
  }, [previewSources]);
  useEffect(() => {
    if (!assetClient) return;
    let renewed = Date.now();
    const renew = () => {
      renewed = Date.now();
      for (const assetId of previewAssets.current) {
        void assetClient.createEditorPreviewCapability(projectId, assetId).catch(() => {});
      }
    };
    const timer = setInterval(renew, PREVIEW_RENEW_MS);
    // A hidden tab's timers slow down or stop, so a returning tab can be past its cookies.
    const onVisible = () => {
      if (window.document.visibilityState === "visible" && Date.now() - renewed >= PREVIEW_RENEW_MS) renew();
    };
    window.document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      window.document.removeEventListener("visibilitychange", onVisible);
    };
  }, [assetClient, projectId]);

  const selectBeat = (id: BeatId) => {
    const beat = beats.find((entry) => entry.id === id);
    if (!beat) return;
    setSelectedBeat(id);
    player.seekTo(beat.startFrame);
    dispatch({ type: "set_playhead", frame: beat.startFrame });
    // The text and captions below the beat follow the beat's own scene.
    const sceneId = timeline?.clips?.find((clip) => clip.clip_id === beat.clipIds[0])?.scene_id;
    if (sceneId) dispatch({ type: "select_scene", sceneId });
  };
  // Spec 2026-11-08 §5.2: Story's menus play from a frame, open the Timeline, or open the picker.
  const playFrom = (frame: number) => {
    player.seekTo(frame);
    dispatch({ type: "set_playhead", frame });
    player.play();
  };
  const showClipInTimeline = (clipId: string) => {
    dispatch({ type: "set_editor_mode", mode: "advanced" });
    dispatch({ type: "select_clip", clipId });
  };
  const showBeatInTimeline = (id: BeatId) => {
    selectBeat(id);
    dispatch({ type: "set_editor_mode", mode: "advanced" });
  };
  const [pickRequest, setPickRequest] = useState(0);
  const { attachStudioMaterial } = client;
  const attachMaterial = useMemo(
    () => (attachStudioMaterial ? (itemId: string) => attachStudioMaterial(projectId, documentId, itemId) : undefined),
    [attachStudioMaterial, projectId, documentId],
  );
  // The first beat is open until another is chosen, as the design shows.
  const shownBeat = beats.find((beat) => beat.id === selectedBeat) ?? beats[0];
  // Spec 8: Hook takes the run's title, Outro the credit line; each only while the draft lacks it.
  const mainMaterial = materials?.items.find((item) => item.role === "main");
  const hookTitle = mainMaterial?.label || documentTitle || "";
  // Only a confirmed original names its creator; "unresolved" may be a reposter (final review I2).
  const credit =
    mainMaterial?.verdict === "original" || mainMaterial?.verdict === "replaced"
      ? creditLine(mainMaterial.owner_handle, mainMaterial.platform)
      : "";
  const addable = (["hook", "outro"] as const).filter(
    (id) => !beats.some((beat) => beat.id === id) && (id === "hook" ? hookTitle : credit),
  );
  const addBeat = (id: "hook" | "outro") => {
    if (!timeline) return;
    const operations = id === "hook" ? addHook(timeline, hookTitle) : addOutro(timeline, credit);
    dispatch({ type: "commit_operations", operations });
  };
  const { requestStoryAssist } = client;
  const askAssist = useMemo(
    () =>
      requestStoryAssist
        ? (body: Parameters<typeof requestStoryAssist>[2]) => requestStoryAssist(projectId, documentId, body)
        : undefined,
    [requestStoryAssist, projectId, documentId],
  );

  // Spec 9: a material dropped on a tile joins that beat, taking the beat's role.
  const dropMaterial = async (beatId: BeatId, data: string) => {
    const beat = beats.find((entry) => entry.id === beatId);
    if (!beat || !timeline || !data) return;
    const upload = data.startsWith("upload:") ? state.assets[data.slice("upload:".length)] : undefined;
    const item = upload ? undefined : materials?.items.find((entry) => entry.item_id === data);
    const role = item?.role && ROLE_BEAT[item.role] === beatId ? item.role : BEAT_ROLE[beatId];
    if (!role || (!upload && !(item && attachMaterial))) return;
    try {
      const asset = upload ?? (await attachMaterial!(item!.item_id));
      if (!upload) dispatch({ type: "assets_loaded", assets: [asset], replace: false });
      dispatch({ type: "commit_operations", operations: addMaterialToBeat(timeline, beat, asset, role) });
    } catch {
      // The material stays in the panel; dropping it again retries.
    }
  };

  // Excluding is an import decision on the saved revision, as the import gate makes it.
  const { resolveStudioImportItem } = client;
  const removeMissing =
    resolveStudioImportItem && saveStatus === "saved"
      ? async (itemId: string) => {
          const requestGeneration = generation.current;
          const decided = await resolveStudioImportItem(projectId, documentId, itemId, {
            base_revision: base.revision,
            decision: { kind: "exclude" },
          });
          if (requestGeneration !== generation.current) return;
          setInventory(decided.items);
          // The decision recorded a new revision with the same content; adopt it.
          const latest = await client.getEditDocument(projectId, documentId);
          if (requestGeneration === generation.current) dispatch({ type: "save_succeeded", document: latest, operationIds: [] });
        }
      : undefined;

  const requestReview = () => {
    setJob("review");
    setCommentFocusRequest((value) => value + 1);
  };

  const commitSceneOperation = (operation: EditDocumentOperation) => {
    dispatch({ type: "commit_timeline_operation", operation });
    if (operation.kind !== "add_clip_from_asset" || !assetClient) return;
    // Attached audio should play in the preview without a trip to the Advanced library.
    const requestGeneration = generation.current;
    void assetClient.createEditorPreviewCapability(projectId, operation.asset_id).then(
      (capability) => {
        if (requestGeneration !== generation.current) return;
        setPreviewSources((current) => ({ ...current, [operation.asset_id]: capability.preview_url }));
      },
      () => {},
    );
  };

  const addAsset = (asset: EditorAsset, at?: { trackId: string; frame: number }) => {
    if (!timeline) return;
    const operation = createAddClipFromAssetOperation(
      timeline,
      asset,
      state.playheadFrame,
      { operationId: makeOperationId(), clipId: `clip_${crypto.randomUUID()}` },
      at,
    );
    setNoRoom(!operation);
    setPlacedNotice(null);
    if (!operation) return;
    commitSceneOperation(operation);
    // The person asked for the whole clip at the playhead: anything else is said out loud.
    // A drop placed it where they let go, so only a cut is news.
    const placed = placementChanges(timeline, asset, state.playheadFrame, operation);
    const { cut, later, otherTrack } = at ? { ...placed, later: false, otherTrack: false } : placed;
    const seconds = (frames: number) => (frames / timeline.canvas.fps).toFixed(1);
    const track = timeline.tracks.find((entry) => entry.track_id === operation.track_id)?.label ?? "";
    const said = [
      cut
        ? t("studio.assets.placedCut", {
            seconds: seconds(operation.duration_in_frames),
            total: seconds(asset.duration_in_frames ?? timeline.canvas.fps),
          })
        : "",
      later ? t("studio.assets.placedLater") : "",
      otherTrack ? t("studio.assets.placedTrack", { track }) : "",
    ].filter(Boolean);
    if (said.length) setPlacedNotice(said.join(" "));
  };

  /** A saved edit has no snapshot left, so Undo and Redo ask the server for its revision. A
   * style's undo goes through the style, which also stops its narration (spec 2026-11-10). */
  const restoreRevision = (direction: "undo" | "redo") => {
    const goal = restoreTarget(state, direction);
    if (goal?.template && client.applyStyle && !restoring) {
      const requestGeneration = generation.current;
      setRestoring(true);
      setRestoreFailed(false);
      void client
        .applyStyle(projectId, documentId, { template_id: goal.template, base_revision: base.revision })
        .then((result) => {
          if (requestGeneration !== generation.current) return;
          dispatch({ type: "style_applied", document: result.document, previousRevision: result.previous_revision });
          if (result.narration) {
            setNarration(result.narration);
            setShowScript(true);
          }
        })
        .catch(() => setRestoreFailed(true))
        .finally(() => setRestoring(false));
      return;
    }
    const target = goal?.revision;
    const restore = goal?.style && client.undoStyle ? client.undoStyle : client.restoreEditDocument;
    if (target === undefined || !restore || restoring) return;
    const requestGeneration = generation.current;
    setRestoring(true);
    setRestoreFailed(false);
    void restore(projectId, documentId, { base_revision: base.revision, revision: target })
      .then((result) => {
        if (requestGeneration !== generation.current) return;
        dispatch(
          result.kind === "saved"
            ? { type: "restored", document: result.document, direction }
            : { type: "save_conflicted", latest: result.latest },
        );
      })
      .catch(() => setRestoreFailed(true))
      .finally(() => setRestoring(false));
  };
  const undo = () => (state.history.length ? dispatch({ type: "undo" }) : restoreRevision("undo"));
  const redo = () => (state.future.length ? dispatch({ type: "redo" }) : restoreRevision("redo"));
  const historyBusy = state.inFlightOperationIds.length > 0 || upgrading || restoring;
  const restorable = saveStatus === "saved" && Boolean(client.restoreEditDocument);
  const undoDisabled = historyBusy || !(state.history.length || (restorable && state.savedUndo.length));
  const redoDisabled = historyBusy || !(state.future.length || (restorable && state.savedRedo.length));
  // Spec 2026-11-08 §5.1: Ctrl+Z and Ctrl+Y from anywhere in the editing Studio but a field.
  useStudioShortcuts({
    undo: () => !undoDisabled && undo(),
    redo: () => !redoDisabled && redo(),
    shortcuts: () => setShortcutsOpen(true),
    enabled: editing,
  });

  const upgradeDocument = () => {
    const upgrade = client.upgradeEditDocument;
    if (!upgrade || !canStartUpgrade(state)) return;
    // A replacement invalidates every response owned by the document it replaces.
    generation.current += 1;
    const requestGeneration = generation.current;
    dispatch({ type: "upgrade_started" });
    void upgrade(projectId, documentId, { base_revision: draft.revision }, makeOperationId())
      .then((result) => {
        if (requestGeneration !== generation.current) return;
        dispatch(
          result.kind === "conflict"
            ? { type: "upgrade_conflicted", latest: result.latest }
            : { type: "upgrade_succeeded", document: result.document },
        );
      })
      .catch(() => {
        if (requestGeneration === generation.current) dispatch({ type: "upgrade_failed" });
      });
  };

  const saveDot: Record<EditorState["saveStatus"], string> = {
    saved: "bg-status-done",
    dirty: "bg-status-waiting",
    saving: "bg-status-waiting animate-pulse",
    failed: "bg-status-failed",
    conflict: "bg-status-failed",
    offline: "bg-status-idle",
  };
  const banner = "flex shrink-0 flex-wrap items-center gap-3 border-b border-hairline px-4 py-2 text-sm";
  // Two icon buttons that share one outline: undo and redo, the left and the right panel.
  const joined = "flex shrink-0 divide-x divide-hairline overflow-hidden rounded-lg border border-hairline";
  const iconButton =
    "grid h-[30px] w-8 place-items-center text-muted-ink hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-copper disabled:cursor-not-allowed disabled:opacity-40";
  const modeGroup = "flex shrink-0 gap-0.5 rounded-lg bg-muted p-[3px]";
  const modeButton =
    "h-[26px] rounded-md border border-transparent px-2.5 text-[13px] font-medium text-muted-ink hover:text-ink focus-visible:outline-2 focus-visible:outline-copper disabled:text-faint aria-[pressed=true]:border-hairline aria-[pressed=true]:bg-ink/10 aria-[pressed=true]:text-ink";
  const leftPanel = t(story ? "studio.editor.materialsPanel" : advanced ? "studio.editor.assetsPanel" : "studio.editor.scenePanel");
  const LeftIcon = stripLayout ? PanelBottom : PanelLeft;
  // Script and Assist are the second tabs of the two side panels (visual parity §13.2).
  const script = Boolean(story && showScript && narration && narrationClient);
  const assisting = Boolean(story && shownBeat && assistOn && askAssist);

  const issuesBar = (inline: boolean) =>
    timeline ? (
      <IssuesBar
        document={timeline}
        selectedIssueId={state.selectedIssueId}
        mode={state.mode}
        dispatch={dispatch}
        labelOf={labelOf}
        inline={inline}
      />
    ) : null;

  return (
    <section className={`studio-shell studio-job-${job} ${advanced ? "studio-advanced" : ""}${wideTimeline ? " studio-wide-timeline" : ""} flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground`} aria-label={t("studio.region")}>
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      {/* DESIGN §13: back to the documents, the title, the destinations, and where saving stands. */}
      <StudioHeader
        title={documentLabel(draft)}
        viewport={viewport}
        onBack={onBack}
        backDisabled={backDisabled}
        jobs={<StudioJobNav selected={job} onSelect={selectJob} />}
        mode={
          <>
        {timeline ? (
          <div role="group" aria-label={t("studio.editor.mode")} className={modeGroup}>
            {(["simple", "advanced"] as const).map((mode) => (
              <PlainButton
                key={mode}
                type="button"
                className={modeButton}
                aria-pressed={state.mode === mode}
                onClick={() => dispatch({ type: "set_editor_mode", mode })}
              >
                {t(mode === "simple" ? "studio.editor.story" : "studio.editor.timeline")}
              </PlainButton>
            ))}
          </div>
        ) : null}
        {!compact && !timeline ? (
          <div className={modeGroup} role="group" aria-label={t("studio.editor.mode")}>
            <PlainButton type="button" aria-pressed="true" className={modeButton}>
              {t("studio.editor.story")}
            </PlainButton>
            <PlainButton
              type="button"
              disabled
              title={t("studio.editor.advancedDisabled")}
              className={modeButton}
            >
              {t("studio.editor.timeline")}
            </PlainButton>
          </div>
        ) : null}
          </>
        }
        view={
          compact || !editing ? null : (
            <div role="group" aria-label={t("studio.editor.layout")} className={joined}>
              <PlainButton
                type="button"
                className={`${iconButton} aria-expanded:bg-raised aria-expanded:text-ink`}
                aria-label={leftPanel}
                title={leftPanel}
                aria-expanded={sceneBoardOpen}
                aria-controls="studio-region-scenes"
                onClick={() => setSceneBoardOpen((open) => !open)}
              >
                <LeftIcon aria-hidden="true" size={16} />
              </PlainButton>
              <PlainButton
                type="button"
                className={`${iconButton} aria-expanded:bg-raised aria-expanded:text-ink`}
                aria-label={t("studio.editor.inspectorPanel")}
                title={t("studio.editor.inspectorPanel")}
                aria-expanded={inspectorOpen}
                aria-controls="studio-region-inspector"
                onClick={() => setInspectorOpen((open) => !open)}
              >
                <PanelRight aria-hidden="true" size={16} />
              </PlainButton>
            </div>
          )
        }
        extra={
          <>
        {compact && !timeline && client.upgradeEditDocument ? (
          <p className="text-xs text-muted-ink max-md:order-last">{t("studio.editor.compactEnable")}</p>
        ) : null}
          </>
        }
        history={
          <>
        {viewport === "phone" ? null : (
        <div className={joined}>
          <PlainButton
            type="button"
            className={iconButton}
            title={t("studio.editor.undo")}
            aria-label={t("studio.editor.undo")}
            disabled={undoDisabled}
            onClick={undo}
          >
            <Undo2 aria-hidden="true" size={16} />
          </PlainButton>
          <PlainButton
            type="button"
            className={iconButton}
            title={t("studio.editor.redo")}
            aria-label={t("studio.editor.redo")}
            disabled={redoDisabled}
            onClick={redo}
          >
            <Redo2 aria-hidden="true" size={16} />
          </PlainButton>
        </div>
        )}
          </>
        }
        save={
          <>
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${saveDot[state.saveStatus]}`} />
          {/* The document's own project, which the global project switcher may no longer show. */}
          <span aria-live="polite" className="min-w-0 truncate">{t(`studio.editor.status.${state.saveStatus}`)}</span>
          <span aria-hidden="true" className="font-mono text-faint max-md:hidden">
            · {t("studio.editor.rev", { revision: base.revision })}
          </span>
          <span className="sr-only">{t("studio.editor.savedRevision", { revision: base.revision })}</span>
          </>
        }
        primary={
        // Review and Render have their own primary action.
        <Button variant={editing ? "default" : "outline"} onClick={requestReview}>
          {t("studio.editor.requestReview")}
        </Button>
        }
        narration={
          <>
        {timeline && client.listStyles && client.applyStyle ? (
          <StyleControl
            client={{ listStyles: client.listStyles, applyStyle: client.applyStyle }}
            projectId={projectId}
            documentId={documentId}
            document={timeline}
            disabled={isNarrationActive(narration) || saveStatus !== "saved"}
            variant={viewport === "full_desktop" ? "chip" : "block"}
            onApplied={(result) => {
              dispatch({ type: "style_applied", document: result.document, previousRevision: result.previous_revision });
              if (result.narration) {
                setNarration(result.narration);
                setShowScript(true);
              }
            }}
          />
        ) : null}
        {story && timeline && narrationClient ? (
          <>
            {/* Until the first read answers, null means "not read yet": no Create on a narrated draft. */}
            {!narrationKnown ? <NarrationChecking variant={viewport === "full_desktop" ? "chip" : "block"} /> : <NarrationStatus
              client={narrationClient}
              projectId={projectId}
              documentId={documentId}
              state={narration}
              variant={viewport === "full_desktop" ? "chip" : "block"}
              onChange={setNarration}
              onStarted={() => setShowScript(true)}
              onOpenScript={() => setShowScript(true)}
              onCloseScript={() => setShowScript(false)}
              scriptOpen={showScript}
            />}
          </>
        ) : null}
          </>
        }
        menuAttention={narrationAttention(narration, viewport)}
        menu={
          <>
            <span className="text-muted-ink">{t("studio.editor.project", { name: projectName ?? base.project_id })}</span>
            {workspaceControls ?? <p className="text-muted-ink">{t("studio.editor.noSwitch")}</p>}
            <PlainButton
              type="button"
              aria-haspopup="dialog"
              className={`${toolbarButton} self-start`}
              onClick={(event) => {
                event.currentTarget.closest("details")?.removeAttribute("open");
                setShortcutsOpen(true);
              }}
            >
              {t("studio.shortcuts.open")}
            </PlainButton>
            {/* Phones hide the top bar's Undo and Redo; they stay reachable here (final review I5). */}
            {viewport === "phone" ? (
            <div className="flex flex-wrap gap-2 border-t border-hairline pt-3">
              <PlainButton
                type="button"
                className={toolbarButton}
                disabled={undoDisabled}
                onClick={undo}
              >
                {t("studio.editor.undo")}
              </PlainButton>
              <PlainButton
                type="button"
                className={toolbarButton}
                disabled={redoDisabled}
                onClick={redo}
              >
                {t("studio.editor.redo")}
              </PlainButton>
            </div>
            ) : null}
            {!compact && !timeline && client.upgradeEditDocument ? (
              <div className="flex flex-col gap-1">
                <PlainButton
                  type="button"
                  className={`${toolbarButton} self-start`}
                  disabled={!canStartUpgrade(state)}
                  aria-describedby={canStartUpgrade(state) ? undefined : upgradeReasonId}
                  onClick={upgradeDocument}
                >
                  {t("studio.editor.enableAdvanced")}
                </PlainButton>
                <span id={upgradeReasonId} className="sr-only">
                  {t("studio.editor.enableReason")}
                </span>
                <span className="text-xs text-muted-ink">{t("studio.editor.enableNote")}</span>
              </div>
            ) : null}
            {compact || !editing ? null : (
              <div className="flex flex-col gap-2 text-xs text-muted-ink">
                {sceneRegionOpen && !stripLayout && !story ? (
                  <>
                    <label htmlFor={sceneWidthId}>{t("studio.editor.sceneWidth")}</label>
                    <PlainInput id={sceneWidthId} type="range" min={12} max={22} step={1} value={sceneBoardWidth} onChange={(event) => setSceneBoardWidth(event.target.valueAsNumber)} />
                  </>
                ) : null}
                {inspectorRegionOpen ? (
                  <>
                    <label htmlFor={inspectorWidthId}>{t("studio.editor.inspectorWidth")}</label>
                    <PlainInput id={inspectorWidthId} type="range" min={16} max={28} step={0.25} value={inspectorWidth} onChange={(event) => setInspectorWidth(event.target.valueAsNumber)} />
                  </>
                ) : null}
              </div>
            )}
          </>
        }
      />
      {narrationLocked ? (
        <p role="status" className="border-b border-hairline bg-surface px-4 py-2 text-sm text-copper">
          {t("studio.narration.locked")}
        </p>
      ) : null}

      {state.upgradeStatus === "failed" && (
        <div role="alert" className={`${banner} bg-status-failed/10`}>
          <p>{t("studio.editor.upgradeFailed")}</p>
        </div>
      )}
      {state.saveStatus === "failed" && (
        <div role="alert" className={`${banner} bg-status-failed/10`}>
          <p>{t(state.saveRefused ? "studio.editor.saveRefused" : "studio.editor.saveFailed")}</p>
          {state.saveRefused ? null : (
            <PlainButton type="button" className={toolbarButton} onClick={() => dispatch({ type: "retry_save" })}>
              {t("studio.editor.retry")}
            </PlainButton>
          )}
        </div>
      )}
      {restoreFailed && (
        <div role="alert" className={`${banner} bg-status-failed/10`}>
          <p>{t("studio.editor.undoFailed")}</p>
          <PlainButton type="button" className={toolbarButton} onClick={() => setRestoreFailed(false)}>
            {t("studio.editor.dismiss")}
          </PlainButton>
        </div>
      )}
      {placedNotice && (
        <div role="status" aria-label={t("studio.assets.placedTitle")} className={`${banner} bg-copper/10`}>
          <p>{placedNotice}</p>
          <PlainButton type="button" className={toolbarButton} onClick={() => setPlacedNotice(null)}>
            {t("studio.editor.dismiss")}
          </PlainButton>
        </div>
      )}
      {noRoom && (
        <div role="status" className={`${banner} bg-copper/10`}>
          <p>{t("studio.assets.noRoom")}</p>
          <PlainButton type="button" className={toolbarButton} onClick={() => setNoRoom(false)}>
            {t("studio.editor.dismiss")}
          </PlainButton>
        </div>
      )}
      {state.saveStatus === "conflict" && (
        <div role="alert" className={`${banner} bg-copper/10`}>
          <p>{t("studio.editor.conflict", { revision: state.latestConflict?.revision ?? "" })}</p>
          <PlainButton type="button" className={toolbarButton} onClick={() => dispatch({ type: "reload_latest" })}>
            {t("studio.editor.reloadLatest")}
          </PlainButton>
          <PlainButton
            type="button"
            className={toolbarButton}
            onClick={() => dispatch({
              type: "keep_editing_locally",
              operationIdPrefix: `op_rebase_${makeOperationId()}`,
            })}
          >
            {t("studio.editor.keepLocal")}
          </PlainButton>
        </div>
      )}
      {state.refusedEdits > refusalsSeen && (
        <div role="status" aria-label={t("studio.editor.refusedTitle")} className={`${banner} bg-copper/10`}>
          <p>{t("studio.editor.refused")}</p>
          <PlainButton type="button" className={toolbarButton} onClick={() => setRefusalsSeen(state.refusedEdits)}>
            {t("studio.editor.dismiss")}
          </PlainButton>
        </div>
      )}
      {state.saveStatus === "offline" && (
        <div role="status" className={`${banner} bg-surface`}>
          <p>{t("studio.editor.offline")}</p>
        </div>
      )}

      {compact && editing ? (
        <CompactStudioNav
          panes={
            advanced
              ? [
                  { id: "scenes", label: t("studio.pane.assets") },
                  { id: "preview", label: t("studio.pane.preview") },
                  { id: "timeline", label: t("studio.pane.timeline") },
                  { id: "controls", label: t("studio.pane.inspector") },
                ]
              : story
                ? [
                    { id: "scenes", label: t("studio.pane.materials") },
                    { id: "preview", label: t("studio.pane.preview") },
                    { id: "controls", label: t("studio.pane.inspector") },
                  ]
                : [
                    { id: "scenes", label: t("studio.pane.scenes") },
                    { id: "preview", label: t("studio.pane.preview") },
                    { id: "controls", label: t("studio.pane.controls") },
                  ]
          }
          selected={editPane}
          onSelect={setEditPane}
        />
      ) : null}

      <div id="studio-panel-scenes" className="flex min-h-0 flex-1 flex-col">
        <div
          ref={workstation}
          aria-label={t("studio.workstation")}
          // Render shows nothing from the workstation, so it yields the space.
          hidden={job === "render"}
          style={workstationStyle}
          className={`studio-workstation grid min-h-0 flex-1 ${compact ? "grid-cols-1 overflow-auto" : "overflow-hidden"}`}
        >
          <div
            id="studio-region-scenes"
            className={stripLayout ? "col-span-full col-start-1 row-start-2 min-w-0 [&>aside]:h-full" : "contents"}
            hidden={!editing || (compact ? editPane !== "scenes" : !sceneRegionOpen)}
          >
            {story && timeline ? (
              <div className="flex min-h-0 min-w-0 flex-col bg-surface lg:border-r lg:border-hairline">
              <PanelHead
                title={
                  narration && narrationClient ? (
                    <PanelTabs
                      label={t("studio.editor.leftTabs")}
                      items={[{ id: "materials", label: t("studio.materials.title") }, { id: "script", label: t("studio.narration.script") }]}
                      selected={script ? "script" : "materials"}
                      onSelect={(tab) => setShowScript(tab === "script")}
                    />
                  ) : t("studio.materials.title")
                }
              />
              {script && narration && narrationClient ? (
              // The panel scrolls its own beats, so its decision stays above the beat strip.
              <div className="min-h-0 flex-1 overflow-hidden">
                <ScriptPanel
                  client={narrationClient}
                  projectId={projectId}
                  documentId={documentId}
                  state={narration}
                  onChange={setNarration}
                />
              </div>
              ) : (
              <MaterialsPanel
                materials={materials}
                uploads={Object.values(state.assets)}
                beats={beats}
                document={timeline}
                previews={previewSources}
                openBeat={shownBeat}
                onAddToOpenBeat={(itemId) => shownBeat && void dropMaterial(shownBeat.id, itemId)}
                onShowUse={playFrom}
              />
              )}
              </div>
            ) : advanced ? (
              assetClient ? (
                // One workstation cell: tabs switch it between the draft's assets and the workspace
                // library, so each list gets the full height. Both stay mounted, keeping their state.
                <div data-asset-column className="flex min-h-0 min-w-0 flex-col bg-surface lg:border-r lg:border-hairline">
                <PanelHead title={client.listLibrary && client.addLibraryItemToProject ? (
                  <PanelTabs
                    label={t("studio.editor.assetsPanel")}
                    items={[{ id: "draft", label: t("library.tabDraft") }, { id: "library", label: t("library.title") }]}
                    selected={assetTab}
                    onSelect={setAssetTab}
                  />
                ) : t("studio.assets.title")} />
                <div className="flex min-h-0 flex-1 flex-col [&>section]:flex-1" hidden={assetTab !== "draft"}>
                <AssetLibrary
                  client={assetClient}
                  describe={describeAsset}
                  previews={previewSources}
                  projectId={projectId}
                  generationRef={generation}
                  onAssets={(assets, replace) => dispatch({ type: "assets_loaded", assets, replace })}
                  onAdd={timelineReadOnly ? undefined : addAsset}
                  wanted={clipAssetIds}
                  upload={
                    client.uploadEditorAsset
                      ? (file) => client.uploadEditorAsset!(projectId, file)
                      : undefined
                  }
                  onPreviewSource={(assetId, previewUrl) =>
                    setPreviewSources((current) => ({ ...current, [assetId]: previewUrl }))
                  }
                />
                </div>
                {/* The workspace asset library (spec 2026-11-13). */}
                {client.listLibrary && client.addLibraryItemToProject ? (
                  <div className="min-h-0 flex-1 overflow-hidden" hidden={assetTab !== "library"}>
                  <LibraryPanel
                    client={{ listLibrary: client.listLibrary, addLibraryItemToProject: client.addLibraryItemToProject, libraryMediaUrl: client.libraryMediaUrl }}
                    projectId={projectId}
                    onAdd={
                      timelineReadOnly
                        ? undefined
                        : (asset) => {
                            dispatch({ type: "assets_loaded", assets: [asset], replace: false });
                            addAsset(asset);
                          }
                    }
                  />
                  </div>
                ) : null}
                </div>
              ) : null
            ) : (
              <SceneBoard
                document={state.draft}
                selectedSceneId={state.selectedSceneId}
                onSelect={(sceneId) => dispatch({ type: "select_scene", sceneId })}
                onMove={
                  timeline
                    ? (sceneId, toIndex) =>
                        dispatch({
                          type: "commit_timeline_operation",
                          operation: { kind: "reorder_scene", operation_id: makeOperationId(), scene_id: sceneId, to_index: toIndex },
                        })
                    : undefined
                }
                moveDisabled={upgrading}
                onPreview={player.play}
                previewDisabled={saveStatus !== "saved"}
                onAdvanced={() => { if (timeline) dispatch({ type: "set_editor_mode", mode: "advanced" }); else upgradeDocument(); }}
              />
            )}
          </div>
          <main
            hidden={!previewVisible}
            className={`studio-stage flex min-w-0 flex-col bg-well ${
              // A compact column keeps the preview watchable above the review panel.
              compact ? "min-h-[28rem]" : "min-h-0"
            } ${stripLayout ? "col-start-1 row-start-1" : ""} ${
              reviewing && !compact ? "grid grid-cols-[minmax(0,1fr)_26rem] grid-rows-[minmax(0,1fr)_auto]" : ""
            }`}
          >
            {/* On a compact Timeline pane the preview sits above the lanes at a fixed share of the
                screen (operator, 2026-11-09); the one preview stays mounted either way. */}
            {/* The box keeps its height and clips what it holds; its preview fills exactly that (live check, 430). */}
            <div className={compact && editPane === "timeline" ? "h-[40vh] min-h-56 shrink-0 overflow-hidden [&>*]:h-full [&>*]:min-h-0" : `flex min-w-0 flex-col ${compact && reviewing ? "h-[34rem] shrink-0" : compact ? "min-h-72 flex-1" : "min-h-0 flex-1"}`}>
              {reviewing ? (
                <PanelHead title={t("studio.review.preview.title")} meta={t("studio.review.preview.reviewing", { revision: base.revision })}>
                  <span className="text-xs text-muted-ink max-sm:hidden">{t("studio.review.preview.readOnly")}</span>
                </PanelHead>
              ) : compact && editPane === "timeline" ? null : (
                // No style preset names a target platform yet, so TikTok's areas are shown.
                <PanelHead title={t("studio.pane.preview")} meta={story && safeZone ? t("studio.story.safeZonePlatform") : undefined}>
                  {story ? (
                    <Button variant="outline" size="sm" className="aria-pressed:border-copper" aria-pressed={safeZone} onClick={() => setSafeZone((value) => !value)}>
                      {t("studio.story.safeZone")}
                    </Button>
                  ) : null}
                </PanelHead>
              )}
              <StudioPreview
                // null still sizes the canvas from its cell; only Story draws the platform's areas on it.
                overlay={story && !reviewing && safeZone ? <SafeZoneOverlay /> : null}
                // In fullscreen the bar is off screen, so the Player's own controls come back.
                controls={!playerBar || playerFullscreen}
                footer={
                  playerBar ? (
                    <>
                    <PreviewControls
                      player={attachedPlayer}
                      frame={state.playheadFrame}
                      durationInFrames={(reviewing ? base : draft).canvas.duration_in_frames}
                      fps={(reviewing ? base : draft).canvas.fps}
                      playing={state.playing}
                      canvas={(reviewing ? base : draft).canvas}
                      onPlay={player.play}
                      onPause={player.pause}
                      onFullscreenChange={setPlayerFullscreen}
                    />
                    {story && editing ? <p className="studio-preview-hint"><span className="studio-preview-tip">{t("studio.preview.hint")}</span></p> : null}
                    </>
                  ) : undefined
                }
                // Review shows what was saved; Edit shows the draft, or a style's cut preview.
                document={reviewing ? base : (cutPreview ?? state.draft)}
                onPlayer={setAttachedPlayer}
                embedded
                playbackRate={playbackRate}
                previewSources={previewSources}
                onPreviewUnavailable={(assetId) =>
                  // Same reference when the asset is already gone, so the player
                  // reporting an unusable source cannot loop the editor.
                  setPreviewSources((current) => {
                    if (!(assetId in current)) return current;
                    const { [assetId]: _dropped, ...rest } = current;
                    return rest;
                  })
                }
              />
            </div>
            {advanced && timeline ? (
              <div className="contents" hidden={reviewing || (compact && editPane !== "timeline")}>
                {wideTimeline ? (
                  <TimelineDivider
                    height={timelineHeight}
                    workstation={() => workstation.current}
                    onResize={setTimelineHeight}
                    onCommit={(height) => {
                      setTimelineHeight(height);
                      saveTimelineHeight(height);
                    }}
                  />
                ) : null}
                <Timeline
                  sectionId="studio-timeline"
                  fitOnOpen={wideTimeline}
                  status={wideTimeline ? issuesBar(true) : undefined}
                  state={state}
                  onDropAsset={(assetId, trackId, frame) => {
                    const asset = state.assets[assetId];
                    if (asset) addAsset(asset, { trackId, frame });
                  }}
                  labelOf={labelOf}
                  glanceOf={(assetId) => glances[assetId] ?? undefined}
                  readOnly={timelineReadOnly}
                  onInspect={() => setEditPane("controls")}
                  dispatch={dispatch}
                  onSeek={player.seekTo}
                  onPlay={player.play}
                  onPause={player.pause}
                  editingKeys={editing}
                  onShuttle={(direction) => {
                    if (direction === "stop") {
                      player.pause();
                      setPlaybackRate(1);
                      return;
                    }
                    setPlaybackRate((rate) => shuttleRate(state.playing, rate));
                    if (!state.playing) player.play();
                  }}
                  beatOf={(clipId) => beatOfClip(timeline, inventory, clipId)}
                  onShowInStory={(clipId) => {
                    const beat = beatOfClip(timeline, inventory, clipId);
                    if (!beat) return;
                    setSelectedBeat(beat);
                    dispatch({ type: "set_editor_mode", mode: "simple" });
                  }}
                  assetName={describeAsset ? (asset) => describeAsset(asset).label : undefined}
                />
                {wideTimeline ? null : issuesBar(false)}
              </div>
            ) : null}
            {reviewClient ? (
              // Beside the one shared preview; other jobs hide it without unmounting unsent text.
              <div hidden={!reviewing} className={compact ? "border-t border-hairline" : "col-start-2 row-span-2 row-start-1 min-h-0 overflow-y-auto border-l border-hairline bg-surface"}>
                <StudioReviewPanel
                  client={reviewClient}
                  projectId={projectId}
                  documentId={documentId}
                  savedDocument={base}
                  saveStatus={saveStatus}
                  isOffline={state.isOffline}
                  // The saved revision's own validity, the same facts the server checks.
                  blockingIssues={(isTimelineDocument(base) ? timelineIssues(base).length : 0) + (hasValidText(base) ? 0 : 1)}
                  currentFrame={state.playheadFrame}
                  onLoadRevision={loadNewerRevision}
                  commentFocusRequest={commentFocusRequest}
                />
              </div>
            ) : (
              <p role="status" hidden={!reviewing} className="text-sm text-muted-foreground">
                {t("studio.review.missing")}
              </p>
            )}
            {reviewing ? <p className="border-t border-hairline bg-surface px-4 py-3 text-xs text-muted-ink">{t("studio.review.preview.footer")}</p> : null}
          </main>
          <div
            id="studio-region-inspector"
            className="contents"
            hidden={!editing || (compact ? editPane !== "controls" : !inspectorRegionOpen)}
          >
            {advanced && timeline ? (
              <TimelineInspector
                document={timeline}
                labelOf={labelOf}
                selectedClipId={state.selectedClipId}
                selectedTrackId={state.selectedTrackId}
                rail={railInspector}
                playheadFrame={state.playheadFrame}
                onOperation={(operation) => dispatch({ type: "commit_timeline_operation", operation })}
              />
            ) : (
              // One grid cell: the caption editor stacks under the copy inspector.
              <div
                className={`flex min-h-0 min-w-0 flex-col bg-surface lg:border-l lg:border-hairline ${stripLayout ? "col-start-2 row-start-1" : ""}`}
              >
                <PanelHead
                  title={
                    story && askAssist ? (
                      <PanelTabs
                        label={t("studio.editor.rightTabs")}
                        items={[
                          { id: "inspector", label: t("studio.pane.inspector") },
                          { id: "assist", label: <><Sparkles aria-hidden="true" className="size-3.5 text-studio-ai" /> {t("studio.assist.toggle")}</> },
                        ]}
                        selected={assistOn ? "assist" : "inspector"}
                        onSelect={(tab) => setAssistOn(tab === "assist")}
                      />
                    ) : t("studio.pane.inspector")
                  }
                />
                <div className="min-h-0 flex-1 overflow-y-auto">
                {assisting && shownBeat && askAssist ? (
                  <AssistPanel
                    key={shownBeat.id}
                    request={askAssist}
                    baseRevision={base.revision}
                    beat={shownBeat}
                    document={timeline!}
                    ready={saveStatus === "saved"}
                    dispatch={dispatch}
                  />
                ) : story && timeline ? (
                  shownBeat ? (
                    <BeatInspector
                      beat={shownBeat}
                      beats={beats}
                      document={timeline}
                      inventory={inventory}
                      materials={materials}
                      dispatch={dispatch}
                      attachMaterial={attachMaterial}
                      onRemoveMissing={removeMissing}
                      narrated={voicedBeats.has(shownBeat.id)}
                      onPlayFrom={playFrom}
                      onShowInTimeline={showClipInTimeline}
                      replaceAssets={Object.values(state.assets)}
                      assetName={describeAsset ? (asset) => describeAsset(asset).label : undefined}
                      pickRequest={pickRequest}
                      onPickHandled={() => setPickRequest(0)}
                    />
                  ) : (
                    <p className="p-4 text-sm text-muted-ink">{t("studio.inspector.empty")}</p>
                  )
                ) : null}
                <Inspector
                  scene={selectedScene}
                  clip={selectedClip}
                  fps={state.draft.canvas.fps}
                  disabled={upgrading}
                  textLocked={Boolean(
                    timeline &&
                      selectedClip &&
                      ((clip) =>
                        clip?.locked ||
                        timeline.tracks.find((track) => track.track_id === clip?.track_id)?.locked)(
                        timeline.clips?.find((entry) => entry.clip_id === selectedClip.clip_id),
                      ),
                  )}
                  sceneIndex={state.draft.scenes.findIndex((scene) => scene.scene_id === state.selectedSceneId)}
                  sceneCount={state.draft.scenes.length}
                  textOnly={viewport === "phone"}
                  onTextChange={(clipId, field, value) =>
                    dispatch({ type: "edit_text", clipId, field, value, operationId: makeOperationId() })
                  }
                  onOwnershipChange={(clipId, ownership) =>
                    dispatch({ type: "edit_ownership", clipId, ownership, operationId: makeOperationId() })
                  }
                  onDurationChange={(sceneId, durationInFrames) =>
                    dispatch({ type: "edit_duration", sceneId, durationInFrames, operationId: makeOperationId() })
                  }
                >
                  <SceneMediaInspector
                    document={state.draft}
                    sceneId={state.selectedSceneId}
                    labelOf={labels ? (assetId) => assetLabel(assetId, labels).label : undefined}
                    assets={timeline ? Object.values(state.assets) : undefined}
                    onReplace={(clipId, assetId) =>
                      dispatch({
                        type: "commit_operations",
                        operations: [{ kind: "replace_clip_asset", operation_id: `op_${crypto.randomUUID()}`, clip_id: clipId, asset_id: assetId }],
                      })
                    }
                  />
                  {timeline ? <CaptionTextInspector document={timeline} selectedSceneId={state.selectedSceneId} disabled={upgrading} compact onOperation={(operation) => dispatch({ type: "commit_timeline_operation", operation })} /> : <section className="studio-caption-summary" aria-label={t("studio.caption.title")}><h3>{t("studio.caption.title")}</h3><p className="text-xs text-muted-ink">{t("studio.caption.noneEditable")}</p><PlainButton className="studio-style-trigger" type="button" disabled>{t("studio.caption.styleMissing")}</PlainButton></section>}
                </Inspector>
                {timeline && viewport !== "phone" ? (
                  <>
                    <details className="studio-audio-settings"><summary>{t("studio.audio.settings")}</summary>
                    <SceneAudioInspector
                      document={timeline}
                      selectedSceneId={state.selectedSceneId}
                      assets={Object.values(state.assets)}
                      loadFailed={simpleAssetsFailed}
                      nameOf={describeAsset ? (asset) => describeAsset(asset).label : undefined}
                      disabled={upgrading}
                      onOperation={commitSceneOperation}
                    />
                    </details>
                  </>
                ) : null}
                </div>
              </div>
            )}
          </div>
          {story && timeline && editing ? (
            <div className="col-span-full min-w-0 border-t border-hairline">
              <BeatStrip
                beats={beats}
                fps={timeline.canvas.fps}
                totalFrames={timeline.canvas.duration_in_frames}
                selected={shownBeat?.id ?? null}
                onSelect={selectBeat}
                document={timeline}
                previews={previewSources}
                onDropMaterial={(beatId, data) => void dropMaterial(beatId, data)}
                addable={[...addable]}
                onAddBeat={addBeat}
                onShowInTimeline={showBeatInTimeline}
                onAddFromMaterials={(id) => {
                  selectBeat(id);
                  setPickRequest((count) => count + 1);
                }}
                voiced={voicedBeats}
                stale={staleBeats}
                variant={compact ? "chips" : "tiles"}
              />
            </div>
          ) : null}
        </div>
        {renderClient ? (
          <div className="contents" hidden={job !== "render"}>
            <RenderPanel
              client={renderClient}
              projectId={projectId}
              documentId={documentId}
              // The saved revision, never the draft: an unsaved or conflicted
              // document cannot be rendered, and the panel's gate explains why.
              documentRevision={base.revision}
              documentTitle={documentTitle}
              canvas={base.canvas}
              // The template the saved document carries, not one the UI assumes.
              templateId={base.template.template_id}
              templateVersion={base.template.version}
              facts={{ saveStatus, online: !state.isOffline }}
              monitorOnly={viewport === "phone"}
              sceneOrder={[...base.scenes]
                .sort((a, b) => a.start_frame - b.start_frame)
                .map((scene) => scene.scene_id)}
              onResolveImports={onResolveImports}
              // The saved revision is what a render reads, so its text and its
              // structure are what decide whether it can be rendered at all.
              validation={{
                textValid: hasValidText(base),
                blockingIssues: isTimelineDocument(base) ? timelineIssues(base).length : 0,
              }}
            />
          </div>
        ) : (
          <p role="status" hidden={job !== "render"} className="px-4 py-3 text-sm text-muted-foreground">
            {t("studio.render.missing")}
          </p>
        )}
      </div>
    </section>
  );
}

export function GuidedStudio(props: Props) {
  const { t } = useLocale();
  const { client, projectId, documentId } = props;
  const [document, setDocument] = useState<EditDocument | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setDocument(null);
    setFailed(false);
    void client
      .getEditDocument(projectId, documentId)
      .then((value) => active && setDocument(value))
      .catch(() => active && setFailed(true));
    return () => { active = false; };
  }, [attempt, client, documentId, projectId]);

  if (failed) {
    return (
      <section className="flex flex-1 flex-col items-center justify-center gap-3 p-6" aria-label={t("studio.region")}>
        <div role="alert" className="text-center text-sm">
          <p>{t("studio.loadFailed")}</p>
        </div>
        <PlainButton type="button" className={toolbarButton} onClick={() => setAttempt((value) => value + 1)}>{t("studio.editor.retry")}</PlainButton>
        <PlainButton type="button" className={toolbarButton} onClick={props.onBack}>{t("studio.editor.backLabel")}</PlainButton>
      </section>
    );
  }
  if (!document) return <p className="p-6 text-sm text-muted-foreground">{t("studio.loading")}</p>;
  return <Editor key={document.revision} {...props} document={document} />;
}
