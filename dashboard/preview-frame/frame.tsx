/**
 * The isolated style preview frame (plan 2026-12-08, Task 8).
 *
 * Served from its own origin with its own CSP (deploy/web/Caddyfile, `:8089`) and embedded by
 * Studio with `sandbox="allow-scripts"`: an opaque origin with no cookies, no storage, no eval and
 * no fetch or socket beyond its own blob: URLs. It cannot reach credentials, other projects or the
 * parent page. It draws the trusted composition with a style's gated slot modules, which arrive
 * from the dashboard over a MessagePort, as do the draft and its media bytes.
 *
 * CSP does not govern WebRTC or navigation. Against those: the WebRTC constructors are removed from
 * this realm before any module loads, the deps a module gets hide React's and Remotion's internals
 * (React's holds the live hook dispatcher), and every tree a slot returns is rebuilt by the
 * sanitizer in ./modules.ts, arrays by index and never through the module's own methods. The tests
 * (modules.forgery.test.tsx) show, under production React on the server and in a DOM, that the
 * forged-element cases they name draw no `<a>` and hand no `ref` a node, and that a module cannot
 * hook the dispatcher to reach a sibling's node. They do not prove no other path exists.
 *
 * Residual risk: the sanitizer covers only the trees a slot returns. Module code at its top level,
 * and in its hooks and effects, runs unsanitized; only the static gate stands before it. If such
 * code reached a DOM node, containment rests on the sandbox (`allow-scripts` only: an opaque origin,
 * no popups, no top navigation), this frame's CSP (no network beyond blob:) and the dashboard's
 * `frame-src`, which names only this frame's origin, so the frame can navigate only to that origin.
 * Such a navigation could still carry the draft in its URL to this origin's server, and a fresh
 * realm would have WebRTC again.
 */

import { Player, type PlayerRef } from "@remotion/player";
import * as React from "react";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import * as jsxRuntime from "react/jsx-runtime";
import * as Remotion from "remotion";
import * as sdk from "@thoth/style-sdk";
import {
  AdvancedTimelineComposition,
  playerConfig,
  StyleSlotsProvider,
  timelineComposition,
  type EditDocumentV2,
  type PreviewSources,
  type SlotName,
  type StyleModules,
} from "@thoth/remotion-composition";

import {
  isConnect,
  isParentToFrame,
  type FrameToParent,
  type ParentToFrame,
} from "../src/features/studio/previewFrameProtocol";
import { fromDashboard, guardedDeps, loadBlobScript, loadSlotModules, lockFunctionConstructors, lockNetworkGlobals } from "./modules";
import "./frame.css";

/** The only page that may drive this frame (THOTH_SITE_ORIGIN at build); unset, it obeys no one. */
const DASHBOARD_ORIGIN = String(import.meta.env.VITE_DASHBOARD_ORIGIN ?? "").replace(/\/$/, "");

/** What a gated module may import: the same names the static gate allows. */
const DEPS = guardedDeps({
  react: React,
  "react/jsx-runtime": jsxRuntime,
  remotion: Remotion,
  "@thoth/style-sdk": sdk,
});

/** Studio's port, once it answers `ready`; every report after that goes on it. */
let port: MessagePort | null = null;

function post(message: FrameToParent) {
  port?.postMessage(message);
}

type SlottedProps = ComponentProps<typeof AdvancedTimelineComposition> & { modules: StyleModules };

/** Slots already reported for the modules on screen: a failed caption fails again at every cue. */
let reported = new Set<SlotName>();

function slotFellBack(slot: SlotName) {
  if (reported.has(slot)) return;
  reported.add(slot);
  // A fixed code and the slot's name only: the module's own error text never leaves the frame.
  post({ kind: "slot_failed", slot, code: "render_threw" });
}

function sameModules(left: StyleModules, right: StyleModules): boolean {
  const keys = Object.keys(left) as SlotName[];
  return keys.length === Object.keys(right).length && keys.every((slot) => left[slot] === right[slot]);
}

function SlottedComposition({ modules, ...props }: SlottedProps) {
  return (
    <StyleSlotsProvider modules={modules} onSlotFailed={slotFellBack}>
      <AdvancedTimelineComposition {...props} />
    </StyleSlotsProvider>
  );
}

type Scene = { document: EditDocumentV2; modules: StyleModules; controls: boolean };

function Frame() {
  const [scene, setScene] = useState<Scene | null>(null);
  const [sources, setSources] = useState<PreviewSources>({});
  const [player, setPlayer] = useState<PlayerRef | null>(null);
  const [playing, setPlaying] = useState(false);
  // Commands reach the instance React committed; before the first load there is none to drive.
  const current = useRef<PlayerRef | null>(null);
  const attach = useCallback((next: PlayerRef | null) => {
    current.current = next;
    setPlayer(next);
  }, []);

  useEffect(() => {
    let urls: string[] = [];
    // Loads run one at a time: each module script registers into the slot being loaded.
    let queue = Promise.resolve();
    // Only the port Studio handed over reaches this; nothing else can post to it.
    const onMessage = (event: MessageEvent) => {
      const message: unknown = event.data;
      if (!isParentToFrame(message)) return;
      if (message.kind === "load") queue = queue.then(() => load(message)).catch(() => undefined);
      else if (message.kind === "media") {
        // ponytail: every URL is minted again when the media set changes, so videos reload then.
        for (const url of urls) URL.revokeObjectURL(url);
        const next = Object.fromEntries(Object.entries(message.media).map(([id, blob]) => [id, URL.createObjectURL(blob)]));
        urls = Object.values(next);
        setSources(next);
      } else if (message.kind === "seek") current.current?.seekTo(message.frame);
      else if (message.kind === "play") current.current?.play();
      else current.current?.pause();
    };
    const load = async (message: Extract<ParentToFrame, { kind: "load" }>) => {
      const { modules, failed } = await loadSlotModules(message.modules, DEPS, loadBlobScript);
      for (const slot of failed) post({ kind: "slot_failed", slot, code: "module_invalid" });
      setScene((previous) => {
        if (!previous || !sameModules(previous.modules, modules)) reported = new Set();
        return { document: message.document, modules, controls: message.controls };
      });
    };
    const onConnect = (event: MessageEvent) => {
      if (port || !fromDashboard(event, window.parent, DASHBOARD_ORIGIN)) return;
      if (event.ports.length !== 1 || !isConnect(event.data)) return;
      port = event.ports[0]!;
      port.onmessage = onMessage;
    };
    window.addEventListener("message", onConnect);
    // Named, never "*": were this page embedded anywhere else, it would not hear this.
    if (DASHBOARD_ORIGIN) window.parent.postMessage({ kind: "ready" } satisfies FrameToParent, DASHBOARD_ORIGIN);
    return () => window.removeEventListener("message", onConnect);
  }, []);

  useEffect(() => {
    if (!player) return;
    const frame = (event: { detail: { frame: number } }) => post({ kind: "frame", frame: event.detail.frame });
    const on = () => {
      setPlaying(true);
      post({ kind: "playing", playing: true });
    };
    const off = () => {
      setPlaying(false);
      post({ kind: "playing", playing: false });
    };
    player.addEventListener("frameupdate", frame);
    player.addEventListener("seeked", frame);
    player.addEventListener("play", on);
    player.addEventListener("pause", off);
    player.addEventListener("ended", off);
    return () => {
      player.removeEventListener("frameupdate", frame);
      player.removeEventListener("seeked", frame);
      player.removeEventListener("play", on);
      player.removeEventListener("pause", off);
      player.removeEventListener("ended", off);
    };
  }, [player]);

  if (!scene) return null;
  const { inputProps } = timelineComposition(scene.document, sources, undefined, playing);
  return (
    <Player
      ref={attach}
      component={SlottedComposition}
      inputProps={{ ...inputProps, modules: scene.modules }}
      controls={scene.controls}
      clickToPlay={scene.controls}
      spaceKeyToPlayOrPause={false}
      style={{ width: "100%", height: "100%" }}
      {...playerConfig(scene.document)}
    />
  );
}

// Before any module can load: a function's `constructor` no longer compiles strings, and there
// is no WebRTC constructor in this realm. A module with no DOM node cannot reach a fresh one.
lockFunctionConstructors();
lockNetworkGlobals();
createRoot(document.getElementById("root") as HTMLElement).render(<Frame />);
