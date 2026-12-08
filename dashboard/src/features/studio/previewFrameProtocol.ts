/**
 * The messages between Studio and the isolated style preview frame (plan 2026-12-08, Task 8).
 *
 * The frame runs model-written slot modules, so each side treats the other's messages as hostile:
 * a message is acted on only after its sender is checked and its shape passes these guards. The
 * frame may only report status; it can never make the dashboard navigate, fetch or render markup.
 *
 * The window carries two messages only: the frame's one `ready`, posted as it boots and before any
 * module runs, and Studio's `connect`, which hands that document a MessagePort. Everything else
 * travels on the port, which stays with the document it was given to: a page the frame navigates
 * to never receives the draft, its media or a later edit.
 */

import type { EditDocumentV2, SlotName } from "@thoth/remotion-composition";
import { SLOT_NAMES } from "@thoth/style-sdk";

/** The frame's sandbox: scripts only. No `allow-same-origin`, so its origin is opaque. */
export const FRAME_SANDBOX = "allow-scripts";

/** The gate's preview js per slot; the frame loads each as its own blob: script. */
export type SlotModulesJs = Partial<Record<SlotName, string>>;

export type ParentToFrame =
  | { kind: "load"; document: EditDocumentV2; modules: SlotModulesJs; controls: boolean }
  /** The draft's media bytes by asset id: the frame fetches nothing over the network. Sent apart from the document,
   * so an edit does not hand every video a new object URL. */
  | { kind: "media"; media: Record<string, Blob> }
  | { kind: "seek"; frame: number }
  | { kind: "play" }
  | { kind: "pause" };

/** Why a slot fell back to its built-in look: a fixed code, never the module's own words. */
export const SLOT_FAILURES = ["module_invalid", "render_threw"] as const;
export type SlotFailure = (typeof SLOT_FAILURES)[number];

export type FrameToParent =
  | { kind: "ready" }
  | { kind: "frame"; frame: number }
  | { kind: "playing"; playing: boolean }
  | { kind: "slot_failed"; slot: SlotName; code: SlotFailure };

/** Far above what the gate emits for a 20 000-byte module, far below a page's worth of memory. */
const MODULE_JS_MAX = 200_000;
const ASSET_ID = /^[A-Za-z0-9_-]{1,128}$/;

type Data = Record<string, unknown>;

function record(value: unknown): value is Data {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function exactly(value: Data, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function frameNumber(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function slotName(value: unknown): value is SlotName {
  return typeof value === "string" && (SLOT_NAMES as readonly string[]).includes(value);
}

function timelineDocument(value: unknown): boolean {
  if (!record(value) || value.schema_version !== 2 || !record(value.canvas)) return false;
  const { width, height, fps, duration_in_frames: duration } = value.canvas;
  return [width, height, fps, duration].every((part) => typeof part === "number" && Number.isFinite(part) && part > 0);
}

export function isParentToFrame(value: unknown): value is ParentToFrame {
  if (!record(value)) return false;
  switch (value.kind) {
    case "load":
      return (
        exactly(value, ["kind", "document", "modules", "controls"]) &&
        timelineDocument(value.document) &&
        record(value.modules) &&
        Object.entries(value.modules).every(
          ([slot, js]) => slotName(slot) && typeof js === "string" && js.length <= MODULE_JS_MAX,
        ) &&
        typeof value.controls === "boolean"
      );
    case "media":
      return (
        exactly(value, ["kind", "media"]) &&
        record(value.media) &&
        Object.entries(value.media).every(([id, blob]) => ASSET_ID.test(id) && blob instanceof Blob)
      );
    case "seek":
      return exactly(value, ["kind", "frame"]) && frameNumber(value.frame);
    case "play":
    case "pause":
      return exactly(value, ["kind"]);
    default:
      return false;
  }
}

/** Studio's answer to `ready`, over the window, with the port the rest goes on. */
export function isConnect(value: unknown): value is { kind: "connect" } {
  return record(value) && exactly(value, ["kind"]) && value.kind === "connect";
}

export function isFrameToParent(value: unknown): value is FrameToParent {
  if (!record(value)) return false;
  switch (value.kind) {
    case "ready":
      return exactly(value, ["kind"]);
    case "frame":
      return exactly(value, ["kind", "frame"]) && frameNumber(value.frame);
    case "playing":
      return exactly(value, ["kind", "playing"]) && typeof value.playing === "boolean";
    case "slot_failed":
      return (
        exactly(value, ["kind", "slot", "code"]) &&
        slotName(value.slot) &&
        (SLOT_FAILURES as readonly unknown[]).includes(value.code)
      );
    default:
      return false;
  }
}
