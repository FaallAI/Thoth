import { expect, test } from "bun:test";

import { FRAME_SANDBOX, isConnect, isFrameToParent, isParentToFrame } from "./previewFrameProtocol";

const document = {
  schema_version: 2,
  canvas: { width: 1080, height: 1920, fps: 30, duration_in_frames: 300 },
  tracks: [],
  clips: [],
};

test("protocol guards accept exactly the documented messages", () => {
  const load = {
    kind: "load",
    document,
    modules: { caption: '"use strict";\n__exports.default = function C() { return null; };' },
    controls: true,
  };
  const media = { kind: "media", media: { asset_video: new Blob(["x"], { type: "video/mp4" }) } };
  for (const message of [load, media, { kind: "media", media: {} }, { kind: "seek", frame: 0 }, { kind: "seek", frame: 42 }, { kind: "play" }, { kind: "pause" }]) {
    expect(isParentToFrame(message)).toBe(true);
  }
  for (const message of [
    { kind: "ready" },
    { kind: "frame", frame: 12 },
    { kind: "playing", playing: false },
    { kind: "slot_failed", slot: "transition", code: "render_threw" },
    { kind: "slot_failed", slot: "caption", code: "module_invalid" },
  ]) {
    expect(isFrameToParent(message)).toBe(true);
  }
});

test("protocol guards reject unknown kinds and wrong shapes", () => {
  const goodLoad = { kind: "load", document, modules: {}, controls: false };
  const hostileToFrame: unknown[] = [
    null,
    undefined,
    "load",
    42,
    [],
    {},
    { kind: "navigate", url: "https://example.test" },
    { kind: "seek" },
    { kind: "seek", frame: -1 },
    { kind: "seek", frame: 1.5 },
    { kind: "seek", frame: Number.NaN },
    { kind: "seek", frame: "3" },
    { kind: "play", extra: true },
    { ...goodLoad, extra: 1 },
    { ...goodLoad, document: null },
    { ...goodLoad, document: { ...document, schema_version: 1 } },
    { ...goodLoad, document: { ...document, canvas: { width: 0, height: 1920, fps: 30, duration_in_frames: 300 } } },
    { ...goodLoad, media: {} },
    { kind: "media", media: { asset: "/api/v1/projects/p/editor-assets/a/preview" } },
    { kind: "media", media: { "../asset": new Blob(["x"]) } },
    { kind: "media", media: [new Blob(["x"])] },
    { kind: "media" },
    { ...goodLoad, modules: { footer: "x" } },
    { ...goodLoad, modules: { caption: 42 } },
    { ...goodLoad, modules: { caption: "x".repeat(200_001) } },
    { ...goodLoad, controls: "yes" },
  ];
  for (const message of hostileToFrame) expect(isParentToFrame(message)).toBe(false);

  const hostileToParent: unknown[] = [
    null,
    "ready",
    {},
    { kind: "load", document, modules: {}, controls: true },
    { kind: "navigate", url: "https://example.test" },
    { kind: "html", html: "<img src=x onerror=alert(1)>" },
    { kind: "ready", extra: 1 },
    { kind: "frame" },
    { kind: "frame", frame: -3 },
    { kind: "frame", frame: Number.POSITIVE_INFINITY },
    { kind: "playing", playing: "true" },
    { kind: "slot_failed", slot: "footer", code: "render_threw" },
    { kind: "slot_failed", slot: "transition" },
    { kind: "slot_failed", slot: "transition", code: "Error: boom at Caption (blob:null/…)" },
    { kind: "slot_failed", slot: "transition", code: "render_threw", stack: "…" },
    { kind: "slot_failed", slot: "__proto__" },
  ];
  for (const message of hostileToParent) expect(isFrameToParent(message)).toBe(false);
});

test("the frame is sandboxed with scripts only, never the same origin", () => {
  expect(FRAME_SANDBOX).toBe("allow-scripts");
});

test("connect is exactly the one-key message that carries the port", () => {
  expect(isConnect({ kind: "connect" })).toBe(true);
  for (const value of [{ kind: "connect", port: 1 }, { kind: "ready" }, "connect", null]) expect(isConnect(value)).toBe(false);
});
