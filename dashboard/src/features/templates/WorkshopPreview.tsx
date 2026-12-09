// The workshop's preview: the probe clip drawn with the run's latest gated slot modules.
import { useEffect, useMemo, useState, type ComponentType } from "react";

import { FrameUnavailable, PreviewFrameHost } from "@/features/studio/StylePreviewFrame";
import type { SlotModulesJs } from "@/features/studio/previewFrameProtocol";
import { useLocale } from "@/lib/locale";
import { PROBE_DOCUMENT, PROBE_MEDIA_URLS } from "./probeFixture";

async function fetchBlob(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`probe_media_${response.status}`);
  return response.blob();
}

type Props = {
  /** The run's `preview`; undefined until it has one. */
  modules?: Record<string, string>;
  Host?: ComponentType<React.ComponentProps<typeof PreviewFrameHost>>;
  fetchMedia?: (url: string) => Promise<Blob>;
};

export function WorkshopPreview({ modules, Host = PreviewFrameHost, fetchMedia = fetchBlob }: Props) {
  const { t } = useLocale();
  const [media, setMedia] = useState<Record<string, Blob> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all(Object.entries(PROBE_MEDIA_URLS).map(async ([assetId, url]) => [assetId, await fetchMedia(url)] as const)).then(
      (entries) => active && setMedia(Object.fromEntries(entries)),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [fetchMedia]);
  // A poll hands back a new object each time; the frame reloads only when the modules differ.
  const key = JSON.stringify(modules ?? {});
  const stable = useMemo(() => JSON.parse(key) as SlotModulesJs, [key]);

  if (failed) return <FrameUnavailable />;
  if (media === null) return <p className="text-sm text-muted-ink">{t("workshop.preview.loading")}</p>;
  return (
    <div className="aspect-[9/16] max-h-[70vh] w-full max-w-sm overflow-hidden rounded-md border border-hairline bg-well">
      <Host document={PROBE_DOCUMENT} media={media} modules={stable} controls />
    </div>
  );
}
