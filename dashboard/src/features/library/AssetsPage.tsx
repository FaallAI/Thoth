// The workspace asset library (spec 2026-11-13): SFX, clips, backsound and images every draft of
// this workspace can use. Many files upload at once; one refused file never stops the others.
import { AudioLines, ChevronDown, ChevronsUpDown, ChevronUp, EyeOff, Film, ImageIcon, Library, Music, Pause, Play, Search, SearchX, Trash2, Upload as UploadIcon, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  controlPlaneClient,
  StudioImportRequestError,
  type ControlPlaneClient,
  type LibraryKind,
  type WorkspaceAsset,
} from "@/api/control-plane";
import { ConfirmDialog, EmptyState, LoadError, Skeleton } from "@/components/Feedback";
import { FormDialog } from "@/components/FormDialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PlainButton, PlainInput } from "@/components/ui/plain";
import { Segmented } from "@/components/ui/segmented";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

type LibraryClient = Pick<
  ControlPlaneClient,
  "listLibrary" | "uploadLibraryItem" | "updateLibraryItem" | "deleteLibraryItem" | "libraryMediaUrl"
>;

const KINDS: { kind: LibraryKind | "all"; label: MessageKey; icon: LucideIcon }[] = [
  { kind: "all", label: "library.kind.all", icon: Library },
  { kind: "sfx", label: "library.kind.sfx", icon: AudioLines },
  { kind: "clip", label: "library.kind.clip", icon: Film },
  { kind: "backsound", label: "library.kind.backsound", icon: Music },
  { kind: "image", label: "library.kind.image", icon: ImageIcon },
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

/** Checkbox, preview, name, kind, length and date; on a phone kind and length move under the name. */
const COLUMNS = "grid grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 px-4 text-sm md:grid-cols-[1.5rem_2.5rem_minmax(0,1fr)_8.5rem_4.5rem_7.5rem]";

type SortKey = "name" | "kind" | "length" | "added";
const SORTS: Record<SortKey, (a: WorkspaceAsset, b: WorkspaceAsset) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  kind: (a, b) => a.kind.localeCompare(b.kind),
  length: (a, b) => (a.duration_seconds ?? 0) - (b.duration_seconds ?? 0),
  added: (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
};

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

/** The small square before a name: sound plays in place, a clip or a picture opens larger. */
function Preview({ asset, url }: { asset: WorkspaceAsset; url: string }) {
  const { t } = useLocale();
  const [failedUrl, setFailedUrl] = useState<string>();
  const [playing, setPlaying] = useState(false);
  const [open, setOpen] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const onError = () => { setPlaying(false); setFailedUrl(url); };
  const name = { name: asset.name };
  const tile = "grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-hairline bg-raised text-ink transition-colors hover:border-input focus-visible:outline-2 focus-visible:outline-copper pointer-coarse:size-11 [&_svg]:size-4";
  if (failedUrl === url) {
    return <span role="img" aria-label={t("library.previewUnavailable")} title={t("library.previewUnavailable")} className={`${tile} text-muted-ink hover:border-hairline`}><EyeOff aria-hidden="true" /></span>;
  }
  if (asset.kind === "sfx" || asset.kind === "backsound") {
    return (
      <>
        <PlainButton type="button" className={tile} aria-label={t(playing ? "library.pause" : "library.play", name)}
          onClick={() => (playing ? audio.current?.pause() : void audio.current?.play().catch(onError))}>
          {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </PlainButton>
        <audio ref={audio} src={url} preload="none" onError={onError} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      </>
    );
  }
  return (
    <>
      <PlainButton type="button" className={tile} aria-label={t("library.preview", name)} onClick={() => setOpen(true)}>
        {asset.kind === "image"
          ? <img src={url} alt="" loading="lazy" onError={onError} className="size-full object-cover" />
          : <video src={url} muted preload="metadata" onError={onError} className="size-full object-cover" />}
      </PlainButton>
      <FormDialog open={open} onOpenChange={setOpen} title={asset.name}>
        {asset.kind === "image"
          ? <img src={url} alt={asset.name} className="max-h-[70dvh] w-full rounded-lg bg-well object-contain" />
          : <video src={url} controls className="max-h-[70dvh] w-full rounded-lg bg-well" />}
      </FormDialog>
    </>
  );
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
  const { t, day } = useLocale();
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
      className={`${COLUMNS} py-2 transition-colors hover:bg-raised/40 has-[input:checked]:bg-raised/60`}
    >
      <label className="grid size-6 place-items-center pointer-coarse:size-11">
        <PlainInput
          type="checkbox"
          aria-label={t("library.select", { name: asset.name })}
          checked={selected}
          onChange={(event) => onSelect(event.target.checked)}
          className="size-4 accent-[var(--copper)]"
        />
      </label>
      <Preview asset={asset} url={client.libraryMediaUrl(asset.asset_id)} />
      <div className="flex min-w-0 flex-col">
        <Input
          aria-label={t("library.name", { name: asset.name })}
          title={name}
          className={`${IN_PLACE} h-7 truncate font-medium text-ink`}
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
          className={`${IN_PLACE} h-6 truncate text-xs text-muted-ink md:text-xs`}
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
        className="max-md:col-start-3 max-md:row-start-2 max-md:w-36"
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
      <span className="text-muted-ink tabular-nums max-md:col-start-3 max-md:row-start-2 max-md:self-center max-md:pl-40">
        {asset.duration_seconds != null ? `${asset.duration_seconds.toFixed(1)} s` : "–"}
      </span>
      <span className="text-muted-ink max-md:hidden">{day(asset.created_at)}</span>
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
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: "added", down: true });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const { listLibrary } = client;

  useEffect(() => {
    setFailed(false);
    listLibrary().then(setItems, () => setFailed(true));
  }, [listLibrary, attempt]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (items ?? [])
      .filter((asset) => (kind === "all" || asset.kind === kind) && (!needle || searchable(asset).includes(needle)))
      .sort((a, b) => SORTS[sort.key](a, b) * (sort.down ? -1 : 1));
  }, [items, kind, query, sort]);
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
  const sortHead = (key: SortKey, className?: string) => (
    <PlainButton type="button" aria-pressed={sort.key === key} aria-label={`${t("library.sort")} ${t(`library.col.${key}`)}`}
      className={`inline-flex min-h-8 w-fit items-center gap-1 font-medium hover:text-ink focus-visible:outline-2 focus-visible:outline-copper aria-pressed:text-ink [&_svg]:size-3.5 ${className ?? ""}`}
      onClick={() => setSort((now) => ({ key, down: now.key === key ? !now.down : key === "added" }))}>
      {t(`library.col.${key}`)}
      {sort.key !== key ? <ChevronsUpDown aria-hidden="true" /> : sort.down ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
    </PlainButton>
  );
  return (
    <div
      className="flex flex-col overflow-hidden rounded-xl border border-hairline bg-surface text-sm shadow-xs"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void upload([...event.dataTransfer.files]);
      }}
    >
      <div className="grid min-h-96 flex-1 content-start lg:grid-cols-[13rem_minmax(0,1fr)] lg:content-stretch">
        <div className="border-hairline p-3 max-lg:border-b lg:border-r">
          <Segmented
            aria-label={t("library.title")}
            value={kind}
            onValueChange={(value) => setKind(value)}
            className="bg-transparent p-0 *:min-h-8 *:gap-2 lg:w-full lg:flex-col lg:*:w-full lg:*:justify-start [&_svg]:size-4"
            items={KINDS.map(({ kind: value, label, icon: Icon }) => ({
              value,
              label: <><Icon aria-hidden="true" />{t(label)}<span aria-hidden="true" className="text-xs text-muted-ink tabular-nums lg:ml-auto">{value === "all" ? items.length : items.filter((asset) => asset.kind === value).length}</span></>,
            }))}
          />
        </div>
        <div className="flex min-w-0 flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b border-hairline p-3">
            <div role="search" className="min-w-40 flex-1 sm:max-w-72">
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
            {picked.length > 0 && (
              <Button variant="destructive" icon={<Trash2 aria-hidden="true" />} onClick={() => setConfirming(true)}>
                {t("library.deleteSelected", { count: picked.length })}
              </Button>
            )}
            <label className={`${buttonVariants()} ml-auto cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-copper`}>
              <UploadIcon aria-hidden="true" />
              {t("library.upload")}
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
          </div>
          {uploads.length > 0 ? (
            <ul aria-label={t("library.uploads")} className="flex flex-col gap-1 border-b border-hairline bg-raised/40 px-4 py-3">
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
          {undeleted > 0 && <p role="alert" className="border-b border-hairline px-4 py-3 text-status-failed">{plural("library.deleteFailed", undeleted)}</p>}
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
            <>
              <div className={`${COLUMNS} border-b border-hairline bg-raised/40 py-1 text-muted-ink max-md:flex`}>
                {sortHead("name", "md:col-start-3 md:pl-2")}
                {sortHead("kind")}
                {sortHead("length")}
                {sortHead("added")}
              </div>
              <ul aria-label={t("library.title")} className="divide-y divide-hairline border-b border-hairline">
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
            </>
          )}
        </div>
      </div>
      <p className="border-t border-hairline bg-raised/50 px-4 py-2.5 text-xs/5 text-muted-ink">{t("library.uploadHint")}</p>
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
