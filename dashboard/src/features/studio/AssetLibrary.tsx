import { LoaderCircle, Upload } from "lucide-react";

import { Skeleton } from "@/components/Feedback";
import { MediaPreview } from "@/components/MediaPreview";
import { Button, buttonVariants } from "@/components/ui/button";
import { PlainInput } from "@/components/ui/plain";
import { useLocale } from "@/lib/locale";
import { useEffect, useRef, useState, type RefObject } from "react";

import type { ControlPlaneClient, EditorAsset } from "@/api/control-plane";
import type { MessageKey } from "@/lib/i18n";

import { AssetRow, AssetTools } from "./AssetList";
import { failure } from "./StudioImportGate";
import { numberRepeats, type AssetKind } from "./studio_labels";
import { ASSET_DRAG_TYPE } from "./timeline_domain";

const FILTERS = ["all", "video", "image", "audio"] as const;
type Filter = (typeof FILTERS)[number];

/** One page at a time: the library never pulls a whole project into memory. */
export const ASSET_PAGE_LIMIT = 20;

type Props = {
  client: Pick<ControlPlaneClient, "listEditorAssets" | "createEditorPreviewCapability">;
  projectId: string;
  /**
   * The editor's document generation. Every response compares against it, so a
   * page or capability that arrives after a document switch is dropped.
   */
  generationRef: RefObject<number>;
  onAssets: (assets: EditorAsset[], replace: boolean) => void;
  /** Absent on a view-only Timeline (below 1024): rows offer preview only. */
  onAdd?: (asset: EditorAsset) => void;
  onPreviewSource: (assetId: string, previewUrl: string) => void;
  /** A row's human name and detail line (spec 2026-11-01); absent, a row falls back to its id. */
  describe?: (asset: EditorAsset) => { label: string; detail: string; kind?: AssetKind };
  /** Preview URLs by asset id, the same the player draws from. */
  previews?: Record<string, string>;
  /** What the draft uses: pages keep loading until these are in, so they can list first. */
  wanted?: string[];
  /** Absent, or on a view-only Timeline, nothing can be uploaded from here. */
  upload?: (file: File) => Promise<EditorAsset>;
};

const UPLOAD_TYPES = "video/mp4,video/webm,image/jpeg,image/png,image/webp,audio/mpeg,audio/wav";

/** Pages may overlap, so one asset keeps one row: first seen, newest projection. */
function mergeById(current: EditorAsset[], page: EditorAsset[]): EditorAsset[] {
  const merged = new Map(current.map((asset) => [asset.asset_id, asset]));
  for (const asset of page) merged.set(asset.asset_id, asset);
  return [...merged.values()];
}

export function AssetLibrary({
  client,
  projectId,
  generationRef,
  onAssets,
  onAdd,
  onPreviewSource,
  describe,
  previews,
  wanted,
  upload,
}: Props) {
  const { t } = useLocale();
  const [uploading, setUploading] = useState(false);
  const [uploadFailure, setUploadFailure] = useState<MessageKey>();
  const [assets, setAssets] = useState<EditorAsset[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  // Callbacks are read through a ref so a fresh inline handler never re-runs the load.
  const callbacks = useRef({ onAssets, onPreviewSource });
  callbacks.current = { onAssets, onPreviewSource };

  const load = (from?: string) => {
    const generation = generationRef.current;
    setLoading(true);
    void client
      .listEditorAssets(projectId, from, ASSET_PAGE_LIMIT)
      .then((page) => {
        if (generation !== generationRef.current) return;
        setAssets((current) => (from ? mergeById(current, page.assets) : page.assets));
        setCursor(page.next_cursor ?? null);
        setFailed(false);
        callbacks.current.onAssets(page.assets, !from);
      })
      .catch(() => generation === generationRef.current && setFailed(true))
      .finally(() => generation === generationRef.current && setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one load per project or retry.
  }, [attempt, client, projectId]);

  const stillMissing = wanted?.some((assetId) => !assets.some((asset) => asset.asset_id === assetId));
  useEffect(() => {
    if (stillMissing && cursor && !loading && !failed) load(cursor);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load reads the same state.
  }, [stillMissing, cursor, loading, failed]);

  const send = (file: File) => {
    if (!upload) return;
    const generation = generationRef.current;
    setUploading(true);
    setUploadFailure(undefined);
    void upload(file)
      .then((added) => {
        if (generation !== generationRef.current) return;
        setAssets((current) => mergeById([added], current));
        callbacks.current.onAssets([added], false);
      })
      .catch((error: unknown) => setUploadFailure(failure(error, "studio.inventory.uploadFailed")))
      .finally(() => setUploading(false));
  };

  /** A fresh address for one asset; undefined when the document moved on meanwhile. */
  const preview = async (assetId: string) => {
    const generation = generationRef.current;
    const capability = await client.createEditorPreviewCapability(projectId, assetId);
    if (generation !== generationRef.current) return undefined;
    // The locator goes straight to the player; it is never rendered as text or stored.
    callbacks.current.onPreviewSource(assetId, capability.preview_url);
    return capability.preview_url;
  };

  const rows = assets
    .filter((asset) => asset.validation_state === "ready")
    .map((asset): { asset: EditorAsset; label: string; detail: string; kind?: AssetKind } => ({
      asset,
      ...(describe?.(asset) ?? {
        label: asset.asset_id,
        detail: `${asset.kind}${asset.duration_in_frames ? ` · ${asset.duration_in_frames}f` : ""}`,
      }),
    }))
    // What this draft uses comes first; what nothing names (another draft's upload) comes last.
    .sort((a, b) => Number(a.kind === "upload") - Number(b.kind === "upload"));
  const labels = numberRepeats(rows.map((row) => row.label));
  // Search and the type filter narrow what shows, never what loads (spec 2026-11-08 §6).
  const needle = query.trim().toLowerCase();
  const shown = rows
    .map((row, index) => ({ ...row, name: labels[index]! }))
    .filter((row) => (filter === "all" || row.asset.kind === filter) && (!needle || row.name.toLowerCase().includes(needle)));

  return (
    <section className="studio-assets flex min-h-0 flex-col" aria-label={t("studio.assets.region")}>
      <AssetTools
        search={t("studio.assets.search")}
        query={query}
        onQuery={setQuery}
        filterLabel={t("studio.assets.filter")}
        filters={FILTERS.map((id) => ({ id, label: t(`studio.assets.filter.${id}`) }))}
        filter={filter}
        onFilter={setFilter}
      >
        {upload && onAdd ? (
          <label
            title={t("studio.inventory.upload")}
            className={buttonVariants({ variant: "outline", size: "icon", className: "relative shrink-0 cursor-pointer focus-within:outline-2 focus-within:outline-copper pointer-coarse:size-11" })}
          >
            {uploading ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Upload aria-hidden="true" />}
            <span className="sr-only">{t("studio.inventory.upload")}</span>
            <PlainInput
              type="file"
              className="sr-only"
              accept={UPLOAD_TYPES}
              disabled={uploading}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) send(file);
              }}
            />
          </label>
        ) : null}
      </AssetTools>
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {uploadFailure ? (
          <p role="alert" className="px-2 py-1.5 text-xs text-status-failed">
            {t(uploadFailure)}
          </p>
        ) : null}
        <ul className="flex flex-col">
          {shown.map(({ asset, detail, name }) => (
            <AssetRow
              key={asset.asset_id}
              name={name}
              detail={detail}
              used={wanted?.includes(asset.asset_id)}
              className={onAdd ? "cursor-grab" : undefined}
              draggable={Boolean(onAdd)}
              onDragStart={(event) => {
                event.dataTransfer.setData(ASSET_DRAG_TYPE, asset.asset_id);
                event.dataTransfer.effectAllowed = "copy";
              }}
              preview={
                <MediaPreview
                  kind={asset.kind}
                  name={name}
                  label={t("studio.assets.previewNamed", { label: name })}
                  url={previews?.[asset.asset_id]}
                  load={() => preview(asset.asset_id)}
                />
              }
              addLabel={t("studio.assets.addNamed", { label: name })}
              onAdd={onAdd && (() => onAdd(asset))}
            />
          ))}
        </ul>
        {loading && assets.length === 0 ? <Skeleton rows={4} className="p-2" /> : null}
        {/* Search and the filter see the loaded pages only, so an empty result says what was searched. */}
        {shown.length === 0 && !loading && !failed ? (
          <p className="px-4 py-6 text-center text-xs text-muted-ink">
            {rows.length === 0
              ? t("studio.assets.none")
              : t(cursor ? "studio.assets.noMatchMore" : "studio.assets.noMatch", { count: String(rows.length) })}
          </p>
        ) : null}
        {failed ? (
          <div role="alert" className="m-1 flex flex-col items-start gap-2 rounded-lg border border-status-failed/25 bg-status-failed/10 p-3 text-xs text-status-failed">
            <p>{t("studio.assets.unavailable")}</p>
            {/* The rows already loaded stay; the retry asks again for the page that failed. */}
            <Button type="button" variant="outline" size="sm" loading={loading} onClick={() => (assets.length && cursor ? load(cursor) : setAttempt((value) => value + 1))}>
              {t("studio.assets.retry")}
            </Button>
          </div>
        ) : cursor ? (
          <Button type="button" variant="ghost" size="sm" className="my-1 w-full text-muted-ink" loading={loading} onClick={() => load(cursor)}>
            {t("studio.assets.more")}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
