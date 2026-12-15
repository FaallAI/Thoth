import { Image, PanelBottom, Play } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PlainButton } from "@/components/ui/plain";
import { useLocale } from "@/lib/locale";

import { PanelHead } from "./PanelHead";
import { formatSceneSeconds } from "./studio_time";

/** The smallest scene strip shape both document versions share. */
type SceneBoardDocument = {
  canvas: { fps: number };
  scenes: { scene_id: string; role: string; duration_in_frames: number; clip_ids: string[] }[];
  clips?: { clip_id: string; ownership?: string; heading?: string }[];
};

type Props = {
  document: SceneBoardDocument;
  selectedSceneId: string;
  onSelect: (sceneId: string) => void;
  /** Offered only where the document can persist a scene reorder. */
  onMove?: (sceneId: string, toIndex: number) => void;
  moveDisabled?: boolean;
  onPreview?: () => void;
  previewDisabled?: boolean;
  onAdvanced?: () => void;
};

export function SceneBoard({ document, selectedSceneId, onSelect, onMove, moveDisabled = false, onPreview, previewDisabled, onAdvanced }: Props) {
  const { t } = useLocale();
  return (
    <aside className="studio-scene-board flex min-h-0 min-w-0 flex-col border-t border-hairline bg-surface" aria-label={t("studio.board.region")}>
      <PanelHead title={`${t("studio.pane.scenes")} (${document.scenes.length})`}>
        {onMove ? <span className="text-xs text-muted-ink max-md:hidden">{t("studio.board.drag")}</span> : null}
        {onAdvanced ? <Button variant="ghost" size="sm" title={t("studio.board.advancedHint")} onClick={onAdvanced} icon={<PanelBottom aria-hidden="true" />}>{t("studio.board.advanced")}</Button> : null}
        {onPreview ? <Button variant="outline" size="sm" onClick={onPreview} disabled={previewDisabled} icon={<Play aria-hidden="true" />}>{t("studio.board.preview")}</Button> : null}
      </PanelHead>
      <ol className="flex min-h-0 flex-1 gap-2 overflow-auto p-3 max-lg:flex-wrap">
        {document.scenes.map((scene, index) => {
          const clip = document.clips?.find((candidate) => candidate.clip_id === scene.clip_ids[0]);
          // The first usable heading in clip order, so a media clip first does not hide the text.
          const heading = scene.clip_ids
            .map((clipId) => document.clips?.find((candidate) => candidate.clip_id === clipId)?.heading?.trim())
            .find(Boolean);
          const selected = scene.scene_id === selectedSceneId;
          const label = heading || t("studio.scene.name", { number: index + 1 });
          return (
            <li key={scene.scene_id} className="studio-scene-item w-52 shrink-0"
              draggable={Boolean(onMove && !moveDisabled)}
              onDragStart={(event) => event.dataTransfer.setData("text/plain", scene.scene_id)}
              onDragOver={(event) => { if (onMove && !moveDisabled) event.preventDefault(); }}
              onDrop={(event) => {
                event.preventDefault();
                const source = event.dataTransfer.getData("text/plain");
                if (onMove && !moveDisabled && source !== scene.scene_id && document.scenes.some((entry) => entry.scene_id === source)) onMove(source, index);
              }}>
              <PlainButton
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(scene.scene_id)}
                className={`grid w-full grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-3 rounded-lg border p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-copper ${
                  selected
                    ? "border-copper bg-raised text-ink"
                    : "border-hairline bg-well text-muted-ink hover:bg-raised"
                }`}
              >
                <span className="row-span-2 grid h-14 place-items-center rounded-md bg-raised text-muted-ink [&_svg]:size-4" aria-hidden="true"><Image /></span>
                <span className="block truncate text-sm font-medium text-ink">
                  {label}
                </span>
                <span className="font-mono text-xs">
                  {String(index + 1).padStart(2, "0")} · {formatSceneSeconds(scene.duration_in_frames, document.canvas.fps)}s
                </span>
                <span className="sr-only">
                  {clip?.ownership === "user_edited" ? "Edited" : clip?.ownership?.replace("_", " ")}
                </span>
              </PlainButton>
              {onMove && (
                <span className="mt-1 flex gap-1">
                  {([
                    ["earlier", -1, "←"],
                    ["later", 1, "→"],
                  ] as const).map(([direction, step, arrow]) => {
                    const toIndex = index + step;
                    return (
                      <PlainButton
                        key={direction}
                        type="button"
                        aria-label={t(`studio.board.${direction}`, { label })}
                        disabled={moveDisabled || toIndex < 0 || toIndex >= document.scenes.length}
                        onClick={() => onMove(scene.scene_id, toIndex)}
                        className="h-7 flex-1 rounded-md border border-hairline text-xs text-muted-ink hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-copper disabled:opacity-40"
                      >
                        {arrow}
                      </PlainButton>
                    );
                  })}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
