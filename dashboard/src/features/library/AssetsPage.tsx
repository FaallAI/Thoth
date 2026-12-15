// The workspace asset library (spec 2026-11-13): SFX, clips, backsound and images every draft of
// this workspace can use. Many files upload at once; one refused file never stops the others.
import { Library, Search, SearchX, Trash2, Upload as UploadIcon, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  controlPlaneClient,
  StudioImportRequestError,
  type ControlPlaneClient,
  type LibraryKind,
  type WorkspaceAsset,
} from "@/api/control-plane";
import { ConfirmDialog, EmptyState, LoadError, Skeleton } from "@/components/Feedback";
import { FilterBar } from "@/components/FilterBar";
import { Button, buttonVariants } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PlainInput } from "@/components/ui/plain";
import { Segmented } from "@/components/ui/segmented";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

type LibraryClient = Pick<
  ControlPlaneClient,
  "listLibrary" | "uploadLibraryItem" | "updateLibraryItem" | "deleteLibraryItem" | "libraryMediaUrl"
>;

const KINDS: { kind: LibraryKind | "all"; label: MessageKey }[] = [
  { kind: "all", label: "library.kind.all" },
  { kind: "sfx", label: "library.kind.sfx" },
  { kind: "clip", label: "library.kind.clip" },
  { kind: "backsound", label: "library.kind.backsound" },
  { kind: "image", label: "library.kind.image" },
];
const ACCEPT = "audio/mpeg,audio/wav,video/mp4,video/webm,image/png,image/jpeg,image/webp";
/** Uploads in flight at once. */
const PARALLEL = 3;

type Upload = { key: number; name: string; state: "busy" | "done" | MessageKey };

function failure(error: unknown): MessageKey {
  const code = error instanceof StudioImportRequestError ? error.code : null;
  if (code === "unsupported_media_type") return "library.error.type";
  if (code === "media_type_mismatch" || code === "invalid_media") return "library.error.mismatch";
  if (code === "upload_too_large") return "library.error.large";
  return "library.error.upload";
}

function tags(asset: WorkspaceAsset): string[] {
  const raw = asset.labels?.tags;
  return Array.isArray(raw) ? raw.map(String) : [];
}

/** A value that reads as text and turns into a field under the pointer or the keyboard. */
const IN_PLACE = "border-transparent bg-transparent px-2 hover:border-input focus:border-input focus:bg-ink/5";

/** The kinds an item may take, as the server allows them: only short audio may be an SFX. */
function kindsFor(asset: WorkspaceAsset): LibraryKind[] {
  if (asset.media_type.startsWith("image/")) return ["image"];
  if (asset.media_type.startsWith("video/")) return ["clip"];
  return (asset.duration_seconds ?? 0) <= 15 ? ["sfx", "backsound"] : ["backsound"];
}

function searchable(asset: WorkspaceAsset): string {
  const values = Object.values(asset.labels ?? {}).flatMap((value) => (Array.isArray(value) ? value : [value]));
  return [asset.name, ...values.filter((value) => typeof value === "string")].join(" ").toLowerCase();
}

function Preview({ asset, url }: { asset: WorkspaceAsset; url: string }) {
  const { t } = useLocale();
  const [failedUrl, setFailedUrl] = useState<string>();
  if (failedUrl === url) return <span className="grid min-h-10 w-full place-items-center rounded-lg bg-well px-2 text-center text-xs text-muted-ink">{t("library.previewUnavailable")}</span>;
  const onError = () => setFailedUrl(url);
  if (asset.kind === "image") return <img onError={onError} src={url} alt="" className="h-14 max-w-full rounded-lg bg-well object-contain" />;
  if (asset.kind === "clip") return <video onError={onError} src={url} controls muted preload="metadata" className="h-24 max-w-full rounded-lg bg-well" />;
  return <audio onError={onError} src={url} controls preload="none" className="h-8 w-full" />;
}

function Row({
  asset,
  client,
  selected,
  onSelect,
  onChange,
}: {
  asset: WorkspaceAsset;
  client: LibraryClient;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onChange: (asset: WorkspaceAsset) => void;
}) {
  const { t } = useLocale();
  const [name, setName] = useState(asset.name);
  const [labels, setLabels] = useState(tags(asset).join(", "));
  const [unsaved, setUnsaved] = useState(false);
  const save = (patch: Parameters<LibraryClient["updateLibraryItem"]>[1]) =>
    void client.updateLibraryItem(asset.asset_id, patch).then(
      (changed) => {
        setUnsaved(false);
        onChange(changed);
      },
      () => setUnsaved(true),
    );
  const kinds = kindsFor(asset);
  return (
    <li
      data-name={asset.name}
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 p-3 transition-colors hover:bg-muted/50 has-[input:checked]:bg-muted md:grid-cols-[auto_13rem_minmax(0,1fr)_8.5rem_4rem]"
    >
      <label className="grid size-6 place-items-center self-start md:self-auto pointer-coarse:size-11">
        <PlainInput
          type="checkbox"
          aria-label={t("library.select", { name: asset.name })}
          checked={selected}
          onChange={(event) => onSelect(event.target.checked)}
          className="size-4 accent-[var(--copper)]"
        />
      </label>
      {/* A fixed preview column, so every row's name and kind line up whatever the media. */}
      <div className="flex max-md:col-span-2 max-md:col-start-2 max-md:row-start-2">
        <Preview asset={asset} url={client.libraryMediaUrl(asset.asset_id)} />
      </div>
      <div className="flex min-w-0 flex-col max-md:col-span-2 max-md:col-start-2 max-md:row-start-1">
        <Input
          aria-label={t("library.name", { name: asset.name })}
          title={name}
          className={`${IN_PLACE} truncate font-medium text-ink`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => {
            const trimmed = name.trim();
            if (trimmed && trimmed !== asset.name) save({ name: trimmed });
          }}
        />
        <Input
          aria-label={t("library.labels", { name: asset.name })}
          placeholder={t("library.labelsHint")}
          className={`${IN_PLACE} h-7 truncate text-xs text-muted-ink md:text-xs`}
          value={labels}
          onChange={(event) => setLabels(event.target.value)}
          onBlur={() => {
            const next = labels.split(",").map((tag) => tag.trim()).filter(Boolean);
            if (next.join(",") !== tags(asset).join(",")) save({ labels: { ...(asset.labels ?? {}), tags: next } });
          }}
        />
      </div>
      <NativeSelect
        aria-label={t("library.kindOf", { name: asset.name })}
        className="max-md:col-start-2 max-md:row-start-3 max-md:w-36"
        value={asset.kind}
        disabled={kinds.length < 2}
        onChange={(event) => save({ kind: event.target.value as LibraryKind })}
      >
        {KINDS.filter((entry) => kinds.includes(entry.kind as LibraryKind)).map((entry) => (
          <option key={entry.kind} value={entry.kind}>
            {t(entry.label)}
          </option>
        ))}
      </NativeSelect>
      <span className="text-right font-mono text-xs text-muted-ink tabular-nums max-md:col-start-3 max-md:row-start-3">
        {asset.duration_seconds != null ? `${asset.duration_seconds.toFixed(1)} s` : ""}
      </span>
      {unsaved ? <p role="alert" className="col-span-full text-xs text-status-failed">{t("library.error.save")}</p> : null}
    </li>
  );
}

export function AssetsPage({ client = controlPlaneClient }: { client?: LibraryClient }) {
  const { t, plural } = useLocale();
  const [items, setItems] = useState<WorkspaceAsset[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [undeleted, setUndeleted] = useState(0);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [kind, setKind] = useState<LibraryKind | "all">("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const { listLibrary } = client;

  useEffect(() => {
    setFailed(false);
    listLibrary().then(setItems, () => setFailed(true));
  }, [listLibrary, attempt]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (items ?? []).filter(
      (asset) => (kind === "all" || asset.kind === kind) && (!needle || searchable(asset).includes(needle)),
    );
  }, [items, kind, query]);
  // Only what the filter shows is deleted: a hidden selection never goes along unseen.
  const picked = shown.filter((asset) => selected.has(asset.asset_id)).map((asset) => asset.asset_id);

  async function upload(files: File[]) {
    const start = Date.now();
    const queued = files.map((file, index) => ({ key: start + index, file }));
    setUploads((current) => [...queued.map(({ key, file }) => ({ key, name: file.name, state: "busy" as const })), ...current]);
    const mark = (key: number, state: Upload["state"]) =>
      setUploads((current) => current.map((entry) => (entry.key === key ? { ...entry, state } : entry)));
    let next = 0;
    async function worker() {
      while (next < queued.length) {
        const { key, file } = queued[next++]!;
        try {
          const asset = await client.uploadLibraryItem(file);
          setItems((current) => [asset, ...(current ?? []).filter((entry) => entry.asset_id !== asset.asset_id)]);
          mark(key, "done");
        } catch (error) {
          mark(key, failure(error));
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL, queued.length) }, worker));
  }

  async function removeSelected() {
    const ids = picked;
    let refused = 0;
    setUndeleted(0);
    for (const id of ids) {
      try {
        await client.deleteLibraryItem(id);
        setItems((current) => (current ?? []).filter((entry) => entry.asset_id !== id));
      } catch {
        // Kept in the list, and said below.
        refused += 1;
      }
    }
    setUndeleted(refused);
    setSelected((current) => new Set([...current].filter((id) => !ids.includes(id))));
  }

  if (failed) return <LoadError message={t("library.unavailable")} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!items) return <Skeleton rows={4} height={64} className="gap-2" />;
  return (
    <div className="flex max-w-[1200px] flex-col gap-6">
      <p className="text-sm text-muted-ink">{t("library.subtitle")}</p>
      <label
        className="flex cursor-pointer flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-input p-4 text-sm text-muted-ink hover:bg-surface has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-copper"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          void upload([...event.dataTransfer.files]);
        }}
      >
        <span className="min-w-0 flex-1 basis-60">{t("library.uploadHint")}</span>
        <span className={buttonVariants()}>
          <UploadIcon aria-hidden="true" />
          {t("library.upload")}
        </span>
        <PlainInput
          type="file"
          multiple
          accept={ACCEPT}
          aria-label={t("library.upload")}
          className="sr-only"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = "";
            void upload(files);
          }}
        />
      </label>
      {uploads.length > 0 ? (
        <ul aria-label={t("library.uploads")} className="flex flex-col gap-1 text-sm">
          {uploads.map((entry) => (
            <li key={entry.key} className="flex flex-wrap gap-x-2">
              <span className="min-w-0 [overflow-wrap:anywhere] text-ink">{entry.name}</span>
              <span className={entry.state === "busy" || entry.state === "done" ? "text-muted-ink" : "text-status-failed"}>
                {t(entry.state === "busy" ? "library.uploading" : entry.state === "done" ? "library.uploaded" : entry.state)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <FilterBar
        search={
          <div role="search">
            <InputGroup>
              <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={t("library.search")}
                placeholder={t("library.search")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </InputGroup>
          </div>
        }
      >
        <Segmented
          aria-label={t("library.title")}
          value={kind}
          onValueChange={(value) => setKind(value)}
          items={KINDS.map((entry) => ({ value: entry.kind, label: t(entry.label) }))}
        />
        {picked.length > 0 && (
          <Button variant="destructive" icon={<Trash2 aria-hidden="true" />} onClick={() => setConfirming(true)}>
            {t("library.deleteSelected", { count: picked.length })}
          </Button>
        )}
      </FilterBar>
      {undeleted > 0 && <p role="alert" className="text-sm text-status-failed">{plural("library.deleteFailed", undeleted)}</p>}
      {items.length === 0 ? (
        <EmptyState icon={<Library aria-hidden="true" />} text={t("library.empty")}>{t("library.title")}</EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<SearchX aria-hidden="true" />}
          action={<Button variant="outline" icon={<X aria-hidden="true" />} onClick={() => { setQuery(""); setKind("all"); }}>{t("common.clearFilters")}</Button>}
        >
          {t("library.emptyFiltered")}
        </EmptyState>
      ) : (
        <ul aria-label={t("library.title")} className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-surface">
          {shown.map((asset) => (
            <Row
              key={asset.asset_id}
              asset={asset}
              client={client}
              selected={selected.has(asset.asset_id)}
              onSelect={(on) =>
                setSelected((current) => {
                  const next = new Set(current);
                  if (on) next.add(asset.asset_id);
                  else next.delete(asset.asset_id);
                  return next;
                })
              }
              onChange={(changed) =>
                setItems((current) => (current ?? []).map((entry) => (entry.asset_id === changed.asset_id ? changed : entry)))
              }
            />
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={plural("library.deleteTitle", picked.length)}
        description={t("library.deleteBody")}
        confirmLabel={t("library.deleteConfirm")}
        onConfirm={() => void removeSelected()}
        danger
      />
    </div>
  );
}
