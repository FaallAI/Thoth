import { PlainButton, PlainInput, PlainSelect } from "@/components/ui/plain";
import { useId, useState } from "react";

import { useLocale } from "@/lib/locale";

import type { EditDocumentOperation, EditDocumentV2, EditorAsset } from "@/api/control-plane";
import { applyTimelineOperation, compatibleTrackIds } from "./timeline_domain";

type SceneAudioInspectorProps = {
  document: EditDocumentV2;
  selectedSceneId: string;
  /** The project's ready assets; only audio is offered. */
  assets: EditorAsset[];
  /** The asset list could not be fetched, which is not the same as an empty project. */
  loadFailed?: boolean;
  onOperation: (operation: EditDocumentOperation) => void;
  disabled: boolean;
  /** An asset's human name; absent, its id. */
  nameOf?: (asset: EditorAsset) => string;
};

const fieldClass =
  "mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const operationId = () => `op_${crypto.randomUUID()}`;

/**
 * Audio for the selected scene: volume and lane mute for what already plays
 * under it, and a ready audio asset attached to the scene on a chosen lane.
 */
export function SceneAudioInspector({
  document,
  selectedSceneId,
  assets,
  loadFailed = false,
  onOperation,
  disabled,
  nameOf,
}: SceneAudioInspectorProps) {
  const { t } = useLocale();
  const id = useId();
  const [refusal, setRefusal] = useState<string>();
  const [assetId, setAssetId] = useState<string>();
  const [trackId, setTrackId] = useState<string>();
  const fps = document.canvas.fps;
  const seconds = (from: number, duration: number) =>
    `${(from / fps).toFixed(1)}s–${((from + duration) / fps).toFixed(1)}s`;
  const scene = document.scenes.find((entry) => entry.scene_id === selectedSceneId);
  const audio = scene
    ? (document.clips ?? []).flatMap((clip) =>
        clip.kind === "audio" &&
        clip.from_frame < scene.start_frame + scene.duration_in_frames &&
        scene.start_frame < clip.from_frame + clip.duration_in_frames
          ? [clip]
          : [],
      )
    : [];
  const ready = assets.filter((asset) => asset.kind === "audio" && asset.validation_state === "ready");
  const lanes = compatibleTrackIds(document, "audio");
  const asset = ready.find((entry) => entry.asset_id === assetId) ?? ready[0];
  const lane = trackId && lanes.includes(trackId) ? trackId : lanes[0];
  const label = (laneId: string) => document.tracks.find((track) => track.track_id === laneId)?.label ?? laneId;

  const name = (id: string) => {
    const known = assets.find((entry) => entry.asset_id === id);
    return (known && nameOf?.(known)) ?? id;
  };

  // A refused operation would be dropped silently by the draft, so say why here instead.
  const emit = (operation: EditDocumentOperation, resolved: Record<string, EditorAsset> = {}) => {
    try {
      applyTimelineOperation(document, operation, resolved);
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : String(error));
      return;
    }
    setRefusal(undefined);
    onOperation(operation);
  };

  return (
    <section aria-label={t("studio.audio.title")}>
      {refusal ? (
        <p role="alert" className="mt-3 text-xs text-destructive">
          {refusal}
        </p>
      ) : null}
      {audio.length ? (
        audio.map((clip) => {
          const track = document.tracks.find((entry) => entry.track_id === clip.track_id);
          const locked = Boolean(clip.locked || track?.locked);
          return (
            <fieldset key={clip.clip_id} className="mt-4 space-y-2 text-sm">
              <legend className="font-medium">
                {`${track?.label ?? t("studio.audio.title")} ${seconds(clip.from_frame, clip.duration_in_frames)}`}
              </legend>
              {locked ? (
                <p className="text-xs text-muted-foreground">
                  {t("studio.audio.lockedClip")}
                </p>
              ) : null}
              <p className="truncate text-xs text-muted-foreground">{name(clip.asset_id)}</p>
              <label htmlFor={`${id}-${clip.clip_id}`} className="block text-xs text-muted-foreground">
                {t("studio.audio.volume")}
              </label>
              <PlainInput
                id={`${id}-${clip.clip_id}`}
                type="range"
                className="w-full"
                min={0}
                max={1}
                step={0.1}
                value={clip.volume ?? 1}
                disabled={disabled || locked}
                onChange={(event) =>
                  emit({
                    kind: "set_clip_volume",
                    operation_id: operationId(),
                    clip_id: clip.clip_id,
                    volume: Number(event.target.value),
                  })
                }
              />
              {track ? (
                <label className="flex items-center gap-2 text-xs">
                  <PlainInput
                    type="checkbox"
                    checked={track.muted === true}
                    disabled={disabled || track.locked === true}
                    onChange={(event) =>
                      emit({
                        kind: "set_track_muted",
                        operation_id: operationId(),
                        track_id: track.track_id,
                        muted: event.target.checked,
                      })
                    }
                  />
                  {t("studio.audio.mute", { track: track.label })}
                </label>
              ) : null}
            </fieldset>
          );
        })
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">{t("studio.audio.none")}</p>
      )}
      {!scene ? null : loadFailed && !asset ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {t("studio.audio.loadFailed")}
        </p>
      ) : !asset ? (
        <p className="mt-3 text-xs text-muted-foreground">{t("studio.audio.noneReady")}</p>
      ) : !lane ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {t("studio.audio.noLane")}
        </p>
      ) : (
        <div className="mt-4 space-y-2 text-sm">
          <label htmlFor={`${id}-asset`} className="block text-xs text-muted-foreground">
            {t("studio.audio.asset")}
          </label>
          <PlainSelect
            id={`${id}-asset`}
            className={fieldClass}
            value={asset.asset_id}
            disabled={disabled}
            onChange={(event) => setAssetId(event.target.value)}
          >
            {ready.map((entry) => (
              <option key={entry.asset_id} value={entry.asset_id}>
                {entry.duration_in_frames
                  ? `${name(entry.asset_id)} · ${(entry.duration_in_frames / fps).toFixed(1)}s`
                  : name(entry.asset_id)}
              </option>
            ))}
          </PlainSelect>
          <label htmlFor={`${id}-lane`} className="block text-xs text-muted-foreground">
            {t("studio.audio.lane")}
          </label>
          <PlainSelect
            id={`${id}-lane`}
            className={fieldClass}
            value={lane}
            disabled={disabled}
            onChange={(event) => setTrackId(event.target.value)}
          >
            {lanes.map((laneId) => (
              <option key={laneId} value={laneId}>
                {label(laneId)}
              </option>
            ))}
          </PlainSelect>
          <PlainButton
            type="button"
            className="h-8 rounded-lg border border-hairline px-3 text-sm font-medium hover:bg-raised disabled:opacity-50"
            disabled={disabled}
            onClick={() =>
              emit(
                {
                  kind: "add_clip_from_asset",
                  operation_id: operationId(),
                  clip_id: `clip_${crypto.randomUUID()}`,
                  track_id: lane,
                  asset_id: asset.asset_id,
                  scene_id: scene.scene_id,
                  from_frame: scene.start_frame,
                  // Audio longer than the scene is cut at the scene's end.
                  duration_in_frames: Math.min(
                    asset.duration_in_frames ?? scene.duration_in_frames,
                    scene.duration_in_frames,
                  ),
                  source_from_frame: 0,
                },
                { [asset.asset_id]: asset },
              )
            }
          >
            {t("studio.audio.add")}
          </PlainButton>
        </div>
      )}
    </section>
  );
}
