// Replace media (spec 2026-11-08 §5.1): another ready asset of this project behind the same clip.
// The server swaps media only for media of the same kind, so only that kind is offered.
import { Film, Image as ImageIcon } from "lucide-react";

import type { EditorAsset } from "@/api/control-plane";
import { FormDialog } from "@/components/FormDialog";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { PlainButton } from "@/components/ui/plain";
import { useLocale } from "@/lib/locale";

type Props = {
  currentAssetId: string;
  /** The kind the clip shows now (a card shows an image); default video. */
  kind?: EditorAsset["kind"];
  assets: EditorAsset[];
  nameOf: (asset: EditorAsset) => string;
  onReplace: (assetId: string) => void;
  onClose: () => void;
};

export function ReplaceMediaDialog({ currentAssetId, kind = "video", assets, nameOf, onReplace, onClose }: Props) {
  const { t } = useLocale();
  const offered = assets.filter(
    (asset) => asset.kind === kind && asset.validation_state === "ready" && asset.asset_id !== currentAssetId,
  );

  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={t("studio.replace.title")} className="sm:max-w-md">
      {offered.length ? (
        <ul className="-mx-2 flex max-h-[60dvh] flex-col gap-1 overflow-y-auto">
          {offered.map((asset) => {
            const name = nameOf(asset);
            return (
              <li key={asset.asset_id}>
                <PlainButton
                  type="button"
                  aria-label={t("studio.replace.use", { name })}
                  onClick={() => onReplace(asset.asset_id)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-ink -outline-offset-2 hover:bg-raised"
                >
                  {kind === "image" ? (
                    <ImageIcon aria-hidden="true" size={15} className="shrink-0 text-muted-ink" />
                  ) : (
                    <Film aria-hidden="true" size={15} className="shrink-0 text-muted-ink" />
                  )}
                  <span className="truncate">{name}</span>
                </PlainButton>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-ink">{t(kind === "image" ? "studio.replace.noneImage" : "studio.replace.none")}</p>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("studio.media.cancel")}</Button>
      </DialogFooter>
    </FormDialog>
  );
}
