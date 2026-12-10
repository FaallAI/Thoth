import { CultButton, CultInput, CultNativeSelect } from "@/components/ui/cult-controls";
import { useEffect, useRef, useState } from "react";
import { Film, Image, MoreHorizontal, SlidersHorizontal, Upload, X } from "lucide-react";
import type { EditDocument, EditorAsset } from "@/api/control-plane";
import { useLocale } from "@/lib/locale";
import { ReplaceMediaDialog } from "./ReplaceMediaDialog";

type Panel = "details" | "replace" | "adjust";
/** The dialog's class in pen-studio.css. */
const PANEL_CLASS: Record<Panel, string> = { details: "media", replace: "replace", adjust: "adjust" };

/**
 * The scene's media. With `assets` and `onReplace` (spec 2026-11-08 §5.1) Replace swaps the video for
 * another ready one; without them the dialog says it is not available.
 */
export function SceneMediaInspector({
  document,
  sceneId,
  labelOf,
  assets,
  onReplace,
}: {
  document: EditDocument;
  sceneId: string;
  labelOf?: (assetId: string) => string;
  assets?: EditorAsset[];
  onReplace?: (clipId: string, assetId: string) => void;
}) {
  const { t } = useLocale();
  const [panel, setPanel] = useState<Panel | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const scene = document.scenes.find((entry) => entry.scene_id === sceneId);
  const mainTrack = document.tracks.find((track) => track.kind === "main_video")?.track_id;
  // A narrated scene lists only its text; its video is the main-track clip that plays under it.
  const media =
    document.clips?.find((clip) => scene?.clip_ids.includes(clip.clip_id) && clip.kind === "video") ??
    (scene &&
      document.clips?.find(
        (clip) =>
          clip.kind === "video" &&
          clip.track_id === mainTrack &&
          clip.from_frame < scene.start_frame + scene.duration_in_frames &&
          clip.from_frame + clip.duration_in_frames > scene.start_frame,
      ));
  const assetId = media && "asset_id" in media ? media.asset_id : undefined;
  const asset = document.schema_version === 2 ? document.asset_refs?.find((entry) => entry.asset_id === assetId) : undefined;
  const name = !media ? t("studio.media.none") : (assetId && labelOf?.(assetId)) || t("studio.media.video");
  const state = asset ? (asset.validation_state === "ready" ? t("studio.media.ready") : asset.validation_state) : t("studio.media.unavailable");
  const title = panel && t(`studio.media.${panel}`);
  useEffect(() => {
    if (panel && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [panel]);

  return <section className="studio-media-field" aria-label={t("studio.media.region")}>
    <h3>{t("studio.media.title")}</h3>
    <div className="studio-media-summary"><Film size={17} /><div><span>{name}</span><small>{state}{media ? ` · ${(media.duration_in_frames / document.canvas.fps).toFixed(1)}s` : ""}</small></div><CultButton type="button" aria-label={t("studio.media.details")} onClick={() => setPanel("details")}><MoreHorizontal size={16} /></CultButton></div>
    <div className="studio-media-actions"><CultButton type="button" onClick={() => setPanel("replace")}>{t("studio.media.replaceShort")} <Upload size={14} /></CultButton><CultButton type="button" onClick={() => setPanel("adjust")}>{t("studio.media.adjustShort")} <SlidersHorizontal size={14} /></CultButton></div>
    {panel === "replace" && media?.kind === "video" && assetId && assets && onReplace ? (
      <ReplaceMediaDialog
        currentAssetId={assetId}
        kind={asset?.kind === "image" ? "image" : "video"}
        assets={assets}
        nameOf={(asset) => labelOf?.(asset.asset_id) || t("studio.media.video")}
        onClose={() => setPanel(null)}
        onReplace={(chosen) => {
          setPanel(null);
          onReplace(media.clip_id, chosen);
        }}
      />
    ) : panel ? <dialog ref={dialog} className={`studio-media-dialog studio-media-dialog-${PANEL_CLASS[panel]}`} aria-label={title ?? undefined} onCancel={() => setPanel(null)} onClose={() => setPanel(null)}>
      <header><h2>{title}</h2><CultButton type="button" aria-label={t("studio.media.closeNamed", { panel: title ?? "" })} onClick={() => setPanel(null)}><X size={17} /></CultButton></header>
      {panel === "details" ? <><div className="studio-media-dialog-body"><Film size={25} /><strong>{name}</strong><dl><div><dt>{t("studio.media.type")}</dt><dd>{media?.kind ?? "—"}</dd></div><div><dt>{t("studio.media.status")}</dt><dd>{state}</dd></div><div><dt>{t("studio.media.duration")}</dt><dd>{media ? `${(media.duration_in_frames / document.canvas.fps).toFixed(1)}s` : "—"}</dd></div><div><dt>{t("studio.media.source")}</dt><dd>{media ? name : "—"}</dd></div></dl><p>{t("studio.media.detailsNote")}</p></div><footer><CultButton type="button" onClick={() => setPanel(null)}>{t("studio.media.close")}</CultButton></footer></> : panel === "replace" ? <><div className="studio-media-dialog-body"><h3>{t("studio.media.current")}</h3><div className="studio-media-summary"><Film size={17} /><span>{name}</span></div><h3>{t("studio.media.readyAssets")}</h3><div className="studio-media-empty"><Image size={24} /><p>{t("studio.media.replaceNote")}</p><small>{t("studio.media.replaceHow")}</small></div></div><footer><CultButton type="button" onClick={() => setPanel(null)}>{t("studio.media.cancel")}</CultButton><CultButton type="button" disabled>{t("studio.media.replace")}</CultButton></footer></> : <><div className="studio-media-dialog-body studio-adjust-grid"><div className="studio-adjust-preview"><Image size={32} /><span>{name}</span></div><div><h3>{t("studio.media.properties")}</h3><label>{t("studio.media.fit")}<CultNativeSelect aria-label={t("studio.media.fit")} value={media && "fit" in media ? media.fit : "cover"} disabled><option value="cover">{t("studio.media.fit.cover")}</option><option value="contain">{t("studio.media.fit.contain")}</option></CultNativeSelect></label><label>{t("studio.media.crop")}<CultInput readOnly disabled value={media && "crop" in media && media.crop ? `${media.crop.left}, ${media.crop.top}, ${media.crop.width}, ${media.crop.height}` : "—"} /></label><label>{t("studio.media.position")}<CultInput readOnly disabled value={media && "position" in media && media.position ? `${media.position.x}, ${media.position.y} ×${media.position.scale}` : "—"} /></label><p>{t("studio.media.viewOnly")}</p></div></div><footer><CultButton type="button" onClick={() => setPanel(null)}>{t("studio.media.cancel")}</CultButton><CultButton type="button" disabled>{t("studio.media.apply")}</CultButton></footer></>}
    </dialog> : null}
  </section>;
}
