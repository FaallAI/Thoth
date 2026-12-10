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
import { TemplatesRequestError, type SlotCheck, type TemplatesClient } from "@/api/templates-skills";
import { useLocale } from "@/lib/locale";
import type { PreviewSources } from "./AdvancedTimelineComposition";
import { safePreviewSource } from "./preview";
import { FRAME_SANDBOX, isFrameToParent, type ParentToFrame, type SlotModulesJs } from "./previewFrameProtocol";
import type { SlotName } from "@thoth/remotion-composition";
import { isTimelineDocument } from "./timeline_domain";
import type { PlayerTimelineRef } from "./usePlayerTimeline";

/** How long the frame has to say ready before the preview shows as unavailable. */
export const READY_TIMEOUT_MS = 10_000;

/** Where the frame is served (THOTH_PREVIEW_FRAME_ORIGIN at build); unset means no live preview. */
export const PREVIEW_FRAME_ORIGIN = String(import.meta.env.VITE_PREVIEW_FRAME_ORIGIN ?? "").replace(/\/$/, "");

export type StyleSlotsClient = Pick<TemplatesClient, "getTemplate" | "checkRevision">;
type AppliedStyle = { template_id: string; revision: number };
/** null: no approved slot, so today's in-page Player already shows what a render draws. */
export type SlotPreview = SlotModulesJs | "unavailable" | null;

/** Waits before each retry of a busy sandbox: a probe holds it for 12 s or more. */
export const BUSY_RETRY_MS: readonly number[] = [2_000, 4_000, 8_000];

/** The pinned check, retried while the sandbox answers 429 busy, until `signal` aborts. */
async function checkWhenFree(
  style: AppliedStyle,
  styles: StyleSlotsClient,
  { signal, retryMs = BUSY_RETRY_MS }: { signal?: AbortSignal; retryMs?: readonly number[] },
): Promise<Record<string, SlotCheck>> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await styles.checkRevision(style.template_id, style.revision);
    } catch (error) {
      const busy = error instanceof TemplatesRequestError && error.status === 429;
      if (!busy || attempt >= retryMs.length || signal?.aborted) throw error;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, retryMs[attempt]);
        signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
      });
      if (signal?.aborted) throw error;
    }
  }
}

/**
 * The gated preview js of the approved slots of the revision the draft applied: exactly the
 * modules a render of this draft carries (Ruling N).
 *
 * null (the in-page Player, which runs no module code) only when nothing is known to be
 * approved: the latest revision is the applied one and approves nothing (built-ins A and B, no
 * check runs), or the check answered no modules. Any other failed check, say a read-only token
 * or a sandbox still busy after the retries, makes the preview unavailable: an earlier applied
 * revision may carry approved modules the render draws.
 */
export async function previewSlotModules(
  style: AppliedStyle | null | undefined,
  styles: StyleSlotsClient,
  options: { signal?: AbortSignal; retryMs?: readonly number[] } = {},
): Promise<SlotPreview> {
  if (!style) return null;
  const latest = await styles.getTemplate(style.template_id).catch(() => null);
  const approvedInSight = Object.values(latest?.slots ?? {}).some((slot) => slot.status === "approved");
  if (latest?.revision === style.revision && !approvedInSight) return null;
  let checks: Record<string, SlotCheck>;
  try {
    checks = await checkWhenFree(style, styles, options);
  } catch (error) {
    console.warn("style_preview_unavailable", error instanceof Error ? error.message : error);
    return "unavailable";
  }
  const entries = Object.entries(checks);
  if (entries.length === 0) return null;
  const modules: Record<string, string> = {};
  for (const [name, check] of entries) {
    if (!check?.ok || typeof check.preview_js !== "string") return "unavailable";
    modules[name] = check.preview_js;
  }
  return modules as SlotModulesJs;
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
    const unmounted = new AbortController();
    void previewSlotModules({ template_id: templateId, revision }, styles, { signal: unmounted.signal }).then(
      (value) => !unmounted.signal.aborted && setResult({ key: `${templateId}@${revision}`, value }),
    );
    return () => unmounted.abort();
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

type HostProps = {
  document: EditDocumentV2;
  modules: SlotModulesJs;
  /** The media bytes by asset id; null until they are known. The frame never gets a URL. */
  media: Record<string, Blob> | null;
  controls: boolean;
  onPlayer?: (player: PlayerTimelineRef | null) => void;
  frameOrigin?: string;
};

/** The sandboxed frame and its protocol, shared by Studio and the style workshop. */
export function PreviewFrameHost({
  document,
  modules,
  media,
  controls,
  onPlayer,
  frameOrigin = PREVIEW_FRAME_ORIGIN,
}: HostProps) {
  const { t } = useLocale();
  const iframe = useRef<HTMLIFrameElement>(null);
  // The frame's document gets a MessagePort on its one `ready`, and everything goes on that port,
  // which a page the frame navigates to never holds. A second `ready` or a second load means the
  // frame navigated: the port closes and the preview stops for good.
  const port = useRef<MessagePort | null>(null);
  const loads = useRef(0);
  const dead = useRef(false);
  const [gone, setGone] = useState(false);
  const [ready, setReady] = useState(false);
  // Slots the frame said fell back, for the modules they came from; new modules start clean.
  const [fellBack, setFellBack] = useState<{ modules: SlotModulesJs; slots: SlotName[] }>({ modules, slots: [] });

  const stop = useCallback(() => {
    dead.current = true;
    port.current?.close();
    port.current = null;
    setGone(true);
  }, []);
  const send = useCallback((message: ParentToFrame) => {
    if (!dead.current) port.current?.postMessage(message);
  }, []);
  const player = useMemo(() => new FramePlayer(send), [send]);

  useEffect(() => {
    onPlayer?.(player);
    return () => onPlayer?.(null);
  }, [onPlayer, player]);

  useEffect(() => {
    // Every message is hostile until its sender is this frame and its shape is one we know.
    const onReady = (event: MessageEvent) => {
      const frame = iframe.current?.contentWindow;
      if (dead.current || !frame || event.source !== frame) return;
      const message: unknown = event.data;
      if (!isFrameToParent(message) || message.kind !== "ready") return;
      if (port.current) return stop();
      const channel = new MessageChannel();
      port.current = channel.port1;
      // "*": an opaque origin cannot be named. Our boot code sent this ready before any module ran,
      // so the port reaches our document.
      frame.postMessage({ kind: "connect" }, "*", [channel.port2]);
      setReady(true);
    };
    window.addEventListener("message", onReady);
    return () => window.removeEventListener("message", onReady);
  }, [stop]);
  useEffect(() => () => port.current?.close(), []);
  // A frame that never says ready (blocked, or not served) shows as unavailable, not as a blank box.
  useEffect(() => {
    if (ready || gone || !frameOrigin) return;
    const timer = setTimeout(stop, READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [ready, gone, frameOrigin, stop]);

  // A frame report is only a number, but it is the frame's number: keep it on this draft's timeline.
  const lastFrame = Math.max(0, document.canvas.duration_in_frames - 1);
  useEffect(() => {
    if (!ready || !port.current) return;
    port.current.onmessage = (event: MessageEvent) => {
      const message: unknown = event.data;
      if (dead.current || !isFrameToParent(message) || message.kind === "ready") return;
      if (message.kind === "frame") player.reached(Math.min(message.frame, lastFrame));
      else if (message.kind === "playing") player.playing(message.playing);
      else {
        console.warn("style_slot_failed", message.slot, message.code);
        setFellBack((previous) => {
          const slots = previous.modules === modules ? previous.slots : [];
          return slots.includes(message.slot) ? previous : { modules, slots: [...slots, message.slot] };
        });
      }
    };
  }, [ready, player, lastFrame, modules]);

  useEffect(() => {
    if (ready && media !== null) send({ kind: "media", media });
  }, [ready, media, send]);
  useEffect(() => {
    if (ready) send({ kind: "load", document: document as never, modules, controls });
  }, [ready, document, modules, controls, send]);

  if (!frameOrigin || gone) return <FrameUnavailable />;
  const notes = fellBack.modules === modules ? fellBack.slots : [];
  return (
    <div className="relative h-full w-full">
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
          if (loads.current > 1) stop();
        }}
        className="block border-0"
        style={{ width: "100%", height: "100%" }}
      />
      {notes.length > 0 ? (
        <p role="status" className="absolute bottom-2 left-2 rounded bg-black/75 px-2 py-1 text-xs text-white">
          {t("studio.preview.slotFellBack", { slots: notes.join(", ") })}
        </p>
      ) : null}
    </div>
  );
}

type Props = Omit<HostProps, "media"> & {
  /** Same-origin preview paths; the parent fetches them and hands the frame bytes, never a URL. */
  previewSources?: PreviewSources;
  onPreviewUnavailable?: (assetId: string) => void;
  fetchMedia?: (path: string) => Promise<Blob>;
};

export function StylePreviewFrame({ previewSources, onPreviewUnavailable, fetchMedia = fetchBlob, ...host }: Props) {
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

  return <PreviewFrameHost {...host} media={media} />;
}
