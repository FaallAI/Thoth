import { EyeOff, Film, ImageIcon, Pause, Play } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { FormDialog } from "@/components/FormDialog";
import { PlainButton } from "@/components/ui/plain";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

const TILE =
  "grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-hairline bg-raised text-ink transition-colors hover:border-input focus-visible:outline-2 focus-visible:outline-copper pointer-coarse:size-11 [&_svg]:size-4";

/** The small square before a name: sound plays in place, a clip or a picture opens larger. */
export function MediaPreview({ kind, name, label, url, load, className }: {
  kind: "audio" | "video" | "image";
  name: string;
  /** The button's name, where "Play" or "Preview" with the name does not fit. */
  label?: string;
  /** What the square draws, and what opens when there is no `load`. */
  url?: string;
  /** Asks for a short-lived address on each press; undefined means the answer came too late to use. */
  load?: () => Promise<string | undefined>;
  /** Another size for the square. */
  className?: string;
}) {
  const { t } = useLocale();
  const [failed, setFailed] = useState<{ url?: string }>();
  const [loaded, setLoaded] = useState<string>();
  const [playing, setPlaying] = useState(false);
  const [open, setOpen] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const broken = failed !== undefined && failed.url === url;
  const source = loaded ?? url;
  const onError = () => { setPlaying(false); setFailed({ url }); };
  const unavailable = t("library.previewUnavailable");

  if (broken && !load) {
    return <span role="img" aria-label={unavailable} title={unavailable} className={cn(TILE, "text-muted-ink hover:border-hairline", className)}><EyeOff aria-hidden="true" /></span>;
  }

  const press = async () => {
    if (playing) return audio.current?.pause();
    try {
      if (load) {
        const address = await load();
        if (!address) return;
        // The player must hold the new address before it is told to play it.
        flushSync(() => { setLoaded(address); setFailed(undefined); });
      }
      if (kind === "audio") await audio.current?.play();
      else setOpen(true);
    } catch {
      onError();
    }
  };

  const sound = kind === "audio";
  const drawn = !sound && !broken && url;
  const action = playing ? t("library.pause", { name }) : label ?? t(sound ? "library.play" : "library.preview", { name });
  const Icon = broken ? EyeOff : sound ? (playing ? Pause : Play) : kind === "video" ? Film : ImageIcon;
  return (
    <>
      <PlainButton type="button" className={cn(TILE, className)} title={broken ? unavailable : action} aria-label={action} onClick={() => void press()}>
        {!drawn ? <Icon aria-hidden="true" />
          : kind === "image"
            ? <img src={url} alt="" loading="lazy" onError={onError} className="size-full object-cover" />
            : <video src={url} muted preload="metadata" onError={onError} className="size-full object-cover" />}
      </PlainButton>
      {sound
        ? <audio ref={audio} src={source} preload="none" onError={onError} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
        : (
          <FormDialog open={open} onOpenChange={setOpen} title={name}>
            {kind === "image"
              ? <img src={source} alt={name} className="max-h-[70dvh] w-full rounded-lg bg-well object-contain" />
              : <video src={source} controls className="max-h-[70dvh] w-full rounded-lg bg-well" />}
          </FormDialog>
        )}
    </>
  );
}
