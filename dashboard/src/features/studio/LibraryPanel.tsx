// The workspace asset library inside Studio (spec 2026-11-13): adding an item copies it into this
// draft's own assets, so deleting it from the library later never breaks the draft.
import { ExternalLink, Library } from "lucide-react";
import { useEffect, useState } from "react";

import type { ControlPlaneClient, EditorAsset, LibraryKind, WorkspaceAsset } from "@/api/control-plane";
import { EmptyState, LoadError, Skeleton } from "@/components/Feedback";
import { MediaPreview } from "@/components/MediaPreview";
import { buttonVariants } from "@/components/ui/button";
import { LIBRARY_KINDS, mediaKind, searchable } from "@/features/library/library";
import { useLocale } from "@/lib/locale";

import { AssetRow, AssetTools } from "./AssetList";

type Props = {
  client: Pick<ControlPlaneClient, "listLibrary" | "addLibraryItemToProject"> & Partial<Pick<ControlPlaneClient, "libraryMediaUrl">>;
  projectId: string;
  /** Places the draft's copy on the timeline; absent, the list is read-only. */
  onAdd?: (asset: EditorAsset) => void;
};

export function LibraryPanel({ client, projectId, onAdd }: Props) {
  const { t } = useLocale();
  const [items, setItems] = useState<WorkspaceAsset[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [kind, setKind] = useState<LibraryKind | "all">("all");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState<string[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  // The function, not the wrapper object, is stable across renders.
  const { listLibrary } = client;
  useEffect(() => {
    setUnavailable(false);
    void listLibrary().then(setItems, () => setUnavailable(true));
  }, [listLibrary, attempt]);

  const add = (asset: WorkspaceAsset) => {
    setFailed(null);
    setAdding((current) => [...current, asset.asset_id]);
    void client
      .addLibraryItemToProject(projectId, asset.asset_id)
      .then(onAdd, () => setFailed(asset.name))
      .finally(() => setAdding((current) => current.filter((id) => id !== asset.asset_id)));
  };

  const needle = query.trim().toLowerCase();
  const shown = (items ?? []).filter((asset) => (kind === "all" || asset.kind === kind) && (!needle || searchable(asset).includes(needle)));
  return (
    <section aria-label={t("library.title")} className="flex h-full min-h-0 flex-col">
      {unavailable ? (
        <div className="p-2"><LoadError message={t("library.unavailable")} onRetry={() => setAttempt((value) => value + 1)} /></div>
      ) : !items ? (
        <Skeleton rows={5} className="p-3" />
      ) : items.length === 0 ? (
        <EmptyState icon={<Library aria-hidden="true" />}>
          {t("library.panelEmpty")}{" "}
          <a href="/assets" className="underline">
            {t("library.panelLink")}
          </a>
          .
        </EmptyState>
      ) : (
        <>
          <AssetTools
            search={t("library.search")}
            query={query}
            onQuery={setQuery}
            filterLabel={t("studio.assets.filter")}
            filters={LIBRARY_KINDS.map((entry) => ({ id: entry.kind, label: t(entry.label) }))}
            filter={kind}
            onFilter={setKind}
          >
            {/* A new tab: the draft stays open behind it. */}
            <a href="/assets" target="_blank" rel="noreferrer" aria-label={t("library.panelManage")} title={t("library.panelManage")}
              className={buttonVariants({ variant: "outline", size: "icon", className: "shrink-0 pointer-coarse:size-11" })}>
              <ExternalLink aria-hidden="true" />
            </a>
          </AssetTools>
          {failed ? <p role="alert" className="px-3 pt-2 text-xs text-status-failed">{t("library.error.add", { name: failed })}</p> : null}
          <ul className="flex min-h-0 flex-1 flex-col overflow-y-auto p-1">
            {shown.map((asset) => (
              <AssetRow
                key={asset.asset_id}
                name={asset.name}
                detail={[
                  t(LIBRARY_KINDS.find((entry) => entry.kind === asset.kind)!.label),
                  asset.duration_seconds != null ? t("studio.story.seconds", { seconds: asset.duration_seconds.toFixed(1) }) : null,
                ].filter(Boolean).join(" · ")}
                preview={client.libraryMediaUrl
                  ? <MediaPreview kind={mediaKind(asset.kind)} name={asset.name} url={client.libraryMediaUrl(asset.asset_id)} />
                  : null}
                addLabel={t("library.addToDraft", { name: asset.name })}
                adding={adding.includes(asset.asset_id)}
                onAdd={onAdd && (() => add(asset))}
              />
            ))}
            {shown.length === 0 ? <li className="px-4 py-6 text-center text-xs text-muted-ink">{t("library.emptyFiltered")}</li> : null}
          </ul>
        </>
      )}
    </section>
  );
}
