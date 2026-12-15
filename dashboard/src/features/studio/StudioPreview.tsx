import { PlainButton } from "@/components/ui/plain";
import { useLocale } from "@/lib/locale";
import { Player } from "@remotion/player";
import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";

import type { ControlPlaneClient, EditDocument } from "@/api/control-plane";
import { templatesClient } from "@/api/templates-skills";
import type { PreviewSources } from "./AdvancedTimelineComposition";
import { canvasRatio } from "./PreviewControls";
import { getPlayerConfig, previewComposition } from "./preview";
import type { SlotModulesJs } from "./previewFrameProtocol";
import { FrameUnavailable, StylePreviewFrame, useSlotModules, type StyleSlotsClient } from "./StylePreviewFrame";
import { isTimelineDocument } from "./timeline_domain";
import type { PlayerTimelineRef } from "./usePlayerTimeline";

type Props = {
  document?: EditDocument;
  embedded?: boolean;
  client?: Pick<ControlPlaneClient, "getEditDocument">;
  projectId?: string;
  documentId?: string;
  onBack?: () => void;
  /** Same-origin preview paths, kept out of the document so they never persist. */
  previewSources?: PreviewSources;
  /** Receives the Player React commits, and null when it goes away. */
  onPlayer?: (player: PlayerTimelineRef | null) => void;
  onPreviewUnavailable?: (assetId: string) => void;
  /** Drawn over the canvas itself (Story's safe zone); the player then keeps the canvas's shape. */
  overlay?: ReactNode;
  /** The Player's speed; L raises it (spec 2026-11-08 §6). */
  playbackRate?: number;
  /** False hands the controls to a bar outside the video; clicking the video still plays. */
  controls?: boolean;
  /** Replaces the hint line under an embedded preview. */
  footer?: ReactNode;
  /** Reads and gates the applied style's slots; a style with approved slots previews in a frame. */
  styles?: StyleSlotsClient;
};

export function StudioPreview({
  document,
  embedded = false,
  client,
  projectId,
  documentId,
  onBack,
  previewSources,
  onPlayer,
  onPreviewUnavailable,
  overlay,
  playbackRate = 1,
  controls = true,
  footer,
  styles = templatesClient,
}: Props) {
  const { t } = useLocale();
  const [loadedDocument, setLoadedDocument] = useState<EditDocument | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (document || !client || !projectId || !documentId) return;
    let active = true;
    setLoadedDocument(null);
    setFailed(false);
    void client
      .getEditDocument(projectId, documentId)
      .then((value) => active && setLoadedDocument(value))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [attempt, client, document, documentId, projectId]);

  const currentDocument = document ?? loadedDocument;
  // Model-written slot modules never run in this page: such a style previews in an isolated frame.
  const slots = useSlotModules(currentDocument, styles);

  // Videos premount only while playing: at a cut the Player would otherwise pause to load the next
  // one, voice included, and a premount on a held frame shifted its pixels (stage1/CI, 2026-11-12).
  const [instance, setInstance] = useState<PlayerTimelineRef | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!instance) return;
    const on = () => setPlaying(true);
    const off = () => setPlaying(false);
    instance.addEventListener("play", on);
    instance.addEventListener("pause", off);
    instance.addEventListener("ended", off);
    return () => {
      instance.removeEventListener("play", on);
      instance.removeEventListener("pause", off);
      instance.removeEventListener("ended", off);
    };
  }, [instance]);
  // Remotion types the Player ref by its own PlayerRef; this view only drives the
  // timeline subset of it. A callback ref reports the instance React committed.
  const ref = useCallback(
    (next: PlayerTimelineRef | null) => {
      setInstance(next);
      onPlayer?.(next);
    },
    [onPlayer],
  ) as unknown as ComponentProps<typeof Player>["ref"];

  const preview = currentDocument ? (
    <div
      className={embedded ? "studio-canvas min-h-0 flex-1 overflow-hidden" : "min-h-0 flex-1 overflow-auto rounded border border-border bg-black p-4"}
      // With an overlay the canvas box is sized from this box's own width and height.
      style={overlay === undefined ? undefined : { containerType: "size" }}
    >
      {/* One element either way: a different tree would remount the Player and lose its place. */}
      <div
        className={overlay === undefined ? "contents" : "relative mx-auto"}
        style={overlay === undefined ? undefined : {
          aspectRatio: `${currentDocument.canvas.width} / ${currentDocument.canvas.height}`,
          // The largest canvas-shaped box that fits, so the overlay sits on the canvas exactly.
          width: `min(100cqw, calc(100cqh * ${currentDocument.canvas.width} / ${currentDocument.canvas.height}))`,
        }}
      >
        {slots === null ? player() : slotFrame(slots)}
        {overlay}
      </div>
    </div>
  ) : (
    <p className="text-sm text-muted-foreground">{t("studio.preview.loading")}</p>
  );

  function slotFrame(modules: SlotModulesJs | "unavailable") {
    if (!currentDocument || !isTimelineDocument(currentDocument)) return null;
    if (modules === "unavailable") return <FrameUnavailable />;
    return (
      <StylePreviewFrame
        document={currentDocument}
        modules={modules}
        previewSources={previewSources}
        controls={controls}
        onPlayer={onPlayer}
        onPreviewUnavailable={onPreviewUnavailable}
      />
    );
  }

  function player() {
    if (!currentDocument) return null;
    return (
      <Player
        ref={ref}
        // The Player ties component and inputProps together through one generic;
        // previewComposition already pairs them correctly.
        {...(previewComposition(currentDocument, previewSources, onPreviewUnavailable, playing) as {
          component: never;
          inputProps: never;
        })}
        controls={controls}
        clickToPlay
        // L plays faster (spec 2026-11-08 §6); 1 is Remotion's own default.
        playbackRate={playbackRate}
        // On true Remotion refocuses its Play button on load and on every play or pause; inside
        // Studio, usePlayerTimeline handles Space instead.
        spaceKeyToPlayOrPause={!embedded}
        renderPlayPauseButton={({ playing }) => playing ? <Pause size={15} /> : <Play size={15} />}
        renderMuteButton={({ muted }) => muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        renderFullscreenButton={({ isFullscreen }) => isFullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
        className="mx-auto max-h-full max-w-full"
        style={{ width: "100%", height: "100%" }}
        {...getPlayerConfig(currentDocument)}
      />
    );
  }

  if (embedded) return <section className="studio-preview flex min-h-0 min-w-0 flex-1 flex-col" aria-label={t("studio.preview.region")}>{preview}{footer ?? <p className="studio-preview-hint">{currentDocument ? <span>{canvasRatio(currentDocument.canvas)} · {currentDocument.canvas.width}×{currentDocument.canvas.height}<span aria-hidden="true" className="studio-preview-tip"> · </span></span> : null}<span className="studio-preview-tip">{t("studio.preview.hint")}</span></p>}</section>;

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 p-4" aria-label="Studio preview">
      <div className="flex items-center justify-between">
        <PlainButton type="button" className="text-sm text-muted-foreground underline" onClick={onBack}>
          Back to Content Set
        </PlainButton>
        <span className="font-mono text-xs text-muted-foreground">Read-only preview</span>
      </div>
      {failed ? (
        <div role="alert" className="space-y-3 text-sm text-destructive">
          <p>Could not load Studio preview.</p>
          <PlainButton type="button" className="underline" onClick={() => setAttempt((value) => value + 1)}>
            Retry
          </PlainButton>
        </div>
      ) : (
        preview
      )}
    </section>
  );
}
