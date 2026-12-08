/**
 * Studio's preview for a style with approved slot modules (plan 2026-12-08, Task 8).
 *
 * Slot modules are model-written code, so they never run in the dashboard's page, beside the
 * signed-in session. They run in an iframe served from a separate origin with its own strict CSP,
 * sandboxed without `allow-same-origin`. This component hosts that frame, hands it the draft, the
 * gated modules and the media bytes, and drives its playhead through a proxy for Studio's timeline.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { EditDocument, EditDocumentV2 } from "@/api/control-plane";
import type { TemplatesClient } from "@/api/templates-skills";
import { useLocale } from "@/lib/locale";
import type { PreviewSources } from "./AdvancedTimelineComposition";
import { safePreviewSource } from "./preview";
import { FRAME_SANDBOX, isFrameToParent, type ParentToFrame, type SlotModulesJs } from "./previewFrameProtocol";
import { isTimelineDocument } from "./timeline_domain";
import type { PlayerTimelineRef } from "./usePlayerTimeline";

/** Where the frame is served (THOTH_PREVIEW_FRAME_ORIGIN at build); unset means no live preview. */
export const PREVIEW_FRAME_ORIGIN = String(import.meta.env.VITE_PREVIEW_FRAME_ORIGIN ?? "").replace(/\/$/, "");

export type StyleSlotsClient = Pick<TemplatesClient, "getTemplate" | "checkSlots">;
type AppliedStyle = { template_id: string; revision: number };
/** null: no approved slot, so today's in-page Player already shows what a render draws. */
export type SlotPreview = SlotModulesJs | "unavailable" | null;

/**
 * The gated preview js of the applied style's approved slots: the only slots a render carries.
 *
 * A template that cannot be read keeps the Player (no module code runs there, and that is all this
 * page could show anyway). Approved slots that cannot be gated here, say with a read-only token,
 * make the preview unavailable rather than quietly drawing a look the render would not.
 */
export async function previewSlotModules(
  style: AppliedStyle | null | undefined,
  styles: StyleSlotsClient,
): Promise<SlotPreview> {
  if (!style) return null;
  let approved: Record<string, string>;
  try {
    const template = await styles.getTemplate(style.template_id);
    approved = Object.fromEntries(
      Object.entries(template.slots ?? {})
        .filter(([, slot]) => slot.status === "approved")
        .map(([name, slot]) => [name, slot.source]),
    );
  } catch {
    return null;
  }
  if (Object.keys(approved).length === 0) return null;
  try {
    const checks = await styles.checkSlots(style.template_id, approved);
    const modules: Record<string, string> = {};
    for (const name of Object.keys(approved)) {
      const check = checks[name];
      if (!check?.ok || typeof check.preview_js !== "string") return "unavailable";
      modules[name] = check.preview_js;
    }
    return modules as SlotModulesJs;
  } catch (error) {
    console.warn("style_preview_unavailable", error instanceof Error ? error.message : error);
    return "unavailable";
  }
}

/** The applied style's slot preview, null until it is known: the Player shows meanwhile. */
export function useSlotModules(document: EditDocument | null, styles: StyleSlotsClient): SlotPreview {
  const style = document && isTimelineDocument(document) ? document.style : undefined;
  const templateId = style?.template_id;
  const revision = style?.revision;
  const key = templateId ? `${templateId}@${revision}` : "";
  const [result, setResult] = useState<{ key: string; value: SlotPreview }>({ key: "", value: null });
  useEffect(() => {
    if (!templateId || revision === undefined) return;
    let active = true;
    void previewSlotModules({ template_id: templateId, revision }, styles).then(
      (value) => active && setResult({ key: `${templateId}@${revision}`, value }),
    );
    return () => {
      active = false;
    };
  }, [templateId, revision, styles]);
  return result.key === key ? result.value : null;
}

/** Studio's timeline drives this as it would the Player; it speaks to the frame instead. */
class FramePlayer implements PlayerTimelineRef {
  private readonly events = new EventTarget();
  private readonly send: (message: ParentToFrame) => void;
  private frame = 0;

  constructor(send: (message: ParentToFrame) => void) {
    this.send = send;
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    this.events.addEventListener(type, listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void) {
    this.events.removeEventListener(type, listener);
  }

  getCurrentFrame() {
    return this.frame;
  }

  seekTo(frame: number) {
    this.frame = Math.max(0, Math.round(frame));
    this.send({ kind: "seek", frame: this.frame });
  }

  play() {
    this.send({ kind: "play" });
  }

  pause() {
    this.send({ kind: "pause" });
  }

  /** The frame reported where it is. */
  reached(frame: number) {
    this.frame = frame;
    this.events.dispatchEvent(new CustomEvent("frameupdate", { detail: { frame } }));
  }

  playing(value: boolean) {
    this.events.dispatchEvent(new Event(value ? "play" : "pause"));
  }
}

async function fetchBlob(path: string): Promise<Blob> {
  const response = await fetch(path, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`preview_media_${response.status}`);
  return response.blob();
}

export function FrameUnavailable() {
  const { t } = useLocale();
  return <p className="text-sm text-muted-foreground">{t("studio.preview.frameUnavailable")}</p>;
}

type Props = {
  document: EditDocumentV2;
  modules: SlotModulesJs;
  /** Same-origin preview paths; the parent fetches them, since the frame has no network. */
  previewSources?: PreviewSources;
  controls: boolean;
  onPlayer?: (player: PlayerTimelineRef | null) => void;
  onPreviewUnavailable?: (assetId: string) => void;
  frameOrigin?: string;
  fetchMedia?: (path: string) => Promise<Blob>;
};

export function StylePreviewFrame({
  document,
  modules,
  previewSources,
  controls,
  onPlayer,
  onPreviewUnavailable,
  frameOrigin = PREVIEW_FRAME_ORIGIN,
  fetchMedia = fetchBlob,
}: Props) {
  const { t } = useLocale();
  const iframe = useRef<HTMLIFrameElement>(null);
  // A second load means something navigated the frame, perhaps to a page that is not ours: it is
  // never sent anything again. Messages go out with "*" because an opaque origin cannot be named.
  const loads = useRef(0);
  const dead = useRef(false);
  const [gone, setGone] = useState(false);
  const [ready, setReady] = useState(0);

  const send = useCallback((message: ParentToFrame) => {
    if (!dead.current) iframe.current?.contentWindow?.postMessage(message, "*");
  }, []);
  const player = useMemo(() => new FramePlayer(send), [send]);

  useEffect(() => {
    onPlayer?.(player);
    return () => onPlayer?.(null);
  }, [onPlayer, player]);

  // A frame report is only a number, but it is the frame's number: keep it on this draft's timeline.
  const lastFrame = Math.max(0, document.canvas.duration_in_frames - 1);
  useEffect(() => {
    // Every message is hostile until its sender is this frame and its shape is one we know.
    const onMessage = (event: MessageEvent) => {
      const frame = iframe.current?.contentWindow;
      if (dead.current || !frame || event.source !== frame) return;
      const message: unknown = event.data;
      if (!isFrameToParent(message)) return;
      if (message.kind === "ready") setReady((count) => count + 1);
      else if (message.kind === "frame") player.reached(Math.min(message.frame, lastFrame));
      else if (message.kind === "playing") player.playing(message.playing);
      else console.warn("style_slot_failed", message.slot);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [player, lastFrame]);

  // ponytail: whole files in memory per asset (video included); stream ranges if drafts grow large.
  const fetched = useRef(new Map<string, Promise<Blob>>());
  const unavailable = useRef(onPreviewUnavailable);
  unavailable.current = onPreviewUnavailable;
  const [media, setMedia] = useState<Record<string, Blob> | null>(null);
  useEffect(() => {
    let active = true;
    const wanted = Object.entries(previewSources ?? {}).flatMap(([assetId, path]) => {
      const safe = safePreviewSource(path);
      return safe ? [[assetId, safe] as const] : [];
    });
    void Promise.all(
      wanted.map(async ([assetId, path]) => {
        let pending = fetched.current.get(path);
        if (!pending) {
          pending = fetchMedia(path);
          fetched.current.set(path, pending);
          pending.catch(() => fetched.current.delete(path));
        }
        try {
          return [assetId, await pending] as const;
        } catch {
          if (active) unavailable.current?.(assetId);
          return null;
        }
      }),
    ).then((entries) => {
      if (active) setMedia(Object.fromEntries(entries.filter((entry) => entry !== null)));
    });
    return () => {
      active = false;
    };
  }, [previewSources, fetchMedia]);

  useEffect(() => {
    if (ready > 0 && media !== null) send({ kind: "media", media });
  }, [ready, media, send]);
  useEffect(() => {
    if (ready > 0) send({ kind: "load", document: document as never, modules, controls });
  }, [ready, document, modules, controls, send]);

  if (!frameOrigin || gone) return <FrameUnavailable />;
  return (
    <iframe
      ref={iframe}
      title={t("studio.preview.frameTitle")}
      src={`${frameOrigin}/`}
      sandbox={FRAME_SANDBOX}
      // Sound when Studio's own Play is pressed: the click activates this page, not the frame.
      allow="autoplay"
      referrerPolicy="no-referrer"
      onLoad={() => {
        loads.current += 1;
        if (loads.current > 1) {
          dead.current = true;
          setGone(true);
        }
      }}
      className="block border-0"
      style={{ width: "100%", height: "100%" }}
    />
  );
}
