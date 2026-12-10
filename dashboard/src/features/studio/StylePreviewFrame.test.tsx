import { afterEach, expect, jest, test } from "bun:test";
import { act, cleanup, screen } from "@testing-library/react";

import type { EditDocumentV2 } from "@/api/control-plane";
import { TemplatesRequestError } from "@/api/templates-skills";
import { render } from "@/test-render";
import { isConnect, type ParentToFrame } from "./previewFrameProtocol";
import { BUSY_RETRY_MS, previewSlotModules, READY_TIMEOUT_MS, StylePreviewFrame, type StyleSlotsClient } from "./StylePreviewFrame";
import type { PlayerTimelineRef } from "./usePlayerTimeline";

afterEach(cleanup);

// happy-dom never loads a frame page (it logs a NotSupportedError instead); spyPosts stands in.
const FRAME_ORIGIN = "http://127.0.0.1:8089";

const document = {
  schema_version: 2,
  document_id: "document_001",
  project_id: "project_001",
  revision: 3,
  canvas: { width: 1080, height: 1920, fps: 30, duration_in_frames: 300 },
  style: { template_id: "style_custom", revision: 4 },
  tracks: [],
  clips: [],
  asset_refs: [],
} as unknown as EditDocumentV2;

const PREVIEW = "/api/v1/projects/project_001/editor-assets/asset_video/preview";

async function mount(overrides: Partial<Parameters<typeof StylePreviewFrame>[0]> = {}) {
  const players: (PlayerTimelineRef | null)[] = [];
  const fetched: string[] = [];
  const view = render(
    <StylePreviewFrame
      document={document}
      modules={{ caption: '"use strict";\n__exports.default = function C() { return null; };' }}
      previewSources={{ asset_video: PREVIEW, asset_bad: "https://cdn.example.test/leak.mp4" }}
      controls
      frameOrigin={FRAME_ORIGIN}
      onPlayer={(player) => players.push(player)}
      fetchMedia={async (path) => {
        fetched.push(path);
        return new Blob(["bytes"], { type: "video/mp4" });
      }}
      {...overrides}
    />,
  );
  // Let the media fetch settle inside act, as the page would before the frame says ready.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const iframe = view.container.querySelector("iframe") as HTMLIFrameElement;
  return { view, iframe, players, fetched };
}

/**
 * happy-dom loads no frame page, so the frame's window is a stand-in. It takes the port Studio hands
 * over with `connect` and records what arrives on it; anything else posted to the window is a leak.
 */
function spyPosts(iframe: HTMLIFrameElement) {
  const sent: ParentToFrame[] = [];
  const overWindow: unknown[] = [];
  const frame = {
    port: null as MessagePort | null,
    postMessage: (message: unknown, _origin: string, transfer?: MessagePort[]) => {
      if (!isConnect(message) || transfer?.length !== 1) return void overWindow.push(message);
      frame.port = transfer[0]!;
      frame.port.onmessage = (event) => sent.push(event.data as ParentToFrame);
    },
  };
  Object.defineProperty(iframe, "contentWindow", { configurable: true, get: () => frame });
  return { sent, overWindow, frame };
}

async function settle(ms = 0) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function fromFrame(source: unknown, data: unknown) {
  await act(async () => {
    window.dispatchEvent(new MessageEvent("message", { data, source: source as Window, origin: "null" }));
  });
  await settle(5);
}

/** The frame says ready over the window and gets its port. */
async function connect(iframe: HTMLIFrameElement) {
  const spy = spyPosts(iframe);
  await fromFrame(iframe.contentWindow, { kind: "ready" });
  if (!spy.frame.port) throw new Error("no port");
  return spy;
}

/** The frame reports on its port. */
async function report(port: MessagePort, data: unknown) {
  port.postMessage(data);
  await settle(5);
}

test("StudioPreview hosts a sandboxed iframe without allow-same-origin for a style with slots", async () => {
  const { iframe } = await mount();
  expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
  expect(iframe.getAttribute("src")).toBe(`${FRAME_ORIGIN}/`);
  expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
});

test("an unset frame origin shows the preview as unavailable, with no frame at all", async () => {
  const { iframe } = await mount({ frameOrigin: "" });
  expect(iframe).toBeNull();
  expect(screen.getByText("This style's live preview is unavailable here.")).toBeTruthy();
});

test("after ready the frame gets the document, the gated modules and only same-origin media, on its port", async () => {
  const { iframe, fetched } = await mount();
  const { sent, overWindow } = await connect(iframe);
  const load = sent.find((message) => message.kind === "load");
  if (load?.kind !== "load") throw new Error("no load");
  expect(load.document).toEqual(document as never);
  expect(Object.keys(load.modules)).toEqual(["caption"]);
  // The parent fetched the safe preview path only; the off-origin one never left the page.
  expect(fetched).toEqual([PREVIEW]);
  const media = sent.find((message) => message.kind === "media");
  if (media?.kind !== "media") throw new Error("no media");
  expect(Object.keys(media.media)).toEqual(["asset_video"]);
  // Bun's port clones happy-dom's Blob as a plain object; a browser's port carries the Blob itself.
  expect(media.media.asset_video).toBeDefined();
  // Over the window itself, only the port went out.
  expect(overWindow).toEqual([]);
});

test("frame messages from another source, or over the window, are ignored", async () => {
  const { iframe, players } = await mount();
  const player = players.at(-1) as PlayerTimelineRef;
  const frames: unknown[] = [];
  player.addEventListener("frameupdate", (event) => frames.push(event));

  const spy = spyPosts(iframe);
  await fromFrame(window, { kind: "ready" });
  await fromFrame(null, { kind: "ready" });
  expect(spy.frame.port).toBeNull();

  const { frame } = await connect(iframe);
  const port = frame.port!;
  // Only the port carries reports; the same report over the window does nothing.
  await fromFrame(iframe.contentWindow, { kind: "frame", frame: 40 });
  expect(frames).toEqual([]);
  // The port, but a shape the parent does not know: also ignored.
  await report(port, { kind: "navigate", url: "https://example.test" });
  await report(port, { kind: "frame", frame: -1 });
  expect(frames).toEqual([]);

  await report(port, { kind: "frame", frame: 40 });
  expect(player.getCurrentFrame()).toBe(40);
  expect(frames).toHaveLength(1);
  // A report past the draft's end is held to its last frame.
  await report(port, { kind: "frame", frame: 999_999 });
  expect(player.getCurrentFrame()).toBe(299);
});

test("the proxy player drives the frame and reports its play state", async () => {
  const { iframe, players } = await mount();
  const { sent, frame } = await connect(iframe);
  const player = players.at(-1) as PlayerTimelineRef;
  const states: string[] = [];
  player.addEventListener("play", () => states.push("play"));
  player.addEventListener("pause", () => states.push("pause"));

  sent.length = 0;
  player.seekTo(12.4);
  player.play();
  player.pause();
  await settle(5);
  expect(sent).toEqual([{ kind: "seek", frame: 12 }, { kind: "play" }, { kind: "pause" }]);

  await report(frame.port!, { kind: "playing", playing: true });
  await report(frame.port!, { kind: "playing", playing: false });
  expect(states).toEqual(["play", "pause"]);
});

test("a frame that navigates away is never sent anything again", async () => {
  const { iframe } = await mount();
  const spy = spyPosts(iframe);
  await act(async () => {
    iframe.dispatchEvent(new Event("load"));
    iframe.dispatchEvent(new Event("load")); // a second load: something navigated the frame
  });
  await fromFrame(iframe.contentWindow, { kind: "ready" });
  expect(spy.frame.port).toBeNull();
  expect(spy.overWindow).toEqual([]);
  expect(screen.getByText("This style's live preview is unavailable here.")).toBeTruthy();
});

test("a second ready means the frame navigated: it gets no new port and nothing more is sent", async () => {
  // Review fix round 1: a page the frame navigated to can say ready before its load event fires.
  const { iframe, players } = await mount();
  const { sent, overWindow, frame } = await connect(iframe);
  const first = frame.port;
  const player = players.at(-1) as PlayerTimelineRef;
  await fromFrame(iframe.contentWindow, { kind: "ready" });
  expect(frame.port).toBe(first); // no second connect went out
  expect(overWindow).toEqual([]);
  sent.length = 0;
  player.seekTo(30);
  await settle(5);
  expect(sent).toEqual([]);
  expect(screen.getByText("This style's live preview is unavailable here.")).toBeTruthy();
});

test("a frame that never says ready shows as unavailable after the timeout", async () => {
  jest.useFakeTimers();
  try {
    render(<StylePreviewFrame document={document} modules={{}} controls frameOrigin={FRAME_ORIGIN} />);
    act(() => jest.advanceTimersByTime(READY_TIMEOUT_MS - 1));
    expect(screen.queryByText("This style's live preview is unavailable here.")).toBeNull();
    act(() => jest.advanceTimersByTime(1));
    expect(screen.getByText("This style's live preview is unavailable here.")).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});

const APPROVED = { source: "caption source", status: "approved", sha256: "a", gate_errors: [] };
const JS = '"use strict";\n__exports.default = function C() {};';

/** A templates client: the latest revision as read, and what the pinned check answers. */
function styles(
  latest: unknown,
  checks: unknown = {},
): StyleSlotsClient & { checked: [string, number][] } {
  const checked: [string, number][] = [];
  return {
    checked,
    getTemplate: async () => latest as never,
    checkRevision: async (templateId, revision) => {
      checked.push([templateId, revision]);
      if (checks instanceof Error) throw checks;
      return checks as never;
    },
  };
}

test("StudioPreview keeps the in-page Player for a style without slots", async () => {
  // null means: no frame, today's Player.
  expect(await previewSlotModules(undefined, styles({}))).toBeNull();
  // The latest revision is the applied one and approves nothing (built-ins A and B): no check runs.
  const builtIn = styles({ revision: 1, slots: {} });
  expect(await previewSlotModules({ template_id: "style_a", revision: 1 }, builtIn)).toBeNull();
  expect(builtIn.checked).toEqual([]);
  const unapproved = styles({ revision: 2, slots: { caption: { ...APPROVED, status: "probed" } } });
  expect(await previewSlotModules({ template_id: "style_c", revision: 2 }, unapproved)).toBeNull();
  expect(unapproved.checked).toEqual([]);
  // An applied revision with nothing approved answers an empty check: the Player again.
  expect(await previewSlotModules({ template_id: "style_c", revision: 2 }, styles({ revision: 3, slots: {} }, {}))).toBeNull();
});

test("the applied revision is sent, and only its gated preview js reaches the frame", async () => {
  // The latest revision (3) is not the one the draft applied (2): the check names revision 2.
  const client = styles({ revision: 3, slots: {} }, { caption: { ok: true, preview_js: JS } });
  expect(await previewSlotModules({ template_id: "style_c", revision: 2 }, client)).toEqual({ caption: JS });
  expect(client.checked).toEqual([["style_c", 2]]);

  const refused = styles(
    { revision: 2, slots: { caption: APPROVED } },
    { caption: { ok: false, errors: [{ rule: "forbidden_global", line: 1, message: "no" }] } },
  );
  expect(await previewSlotModules({ template_id: "style_c", revision: 2 }, refused)).toBe("unavailable");
});

test("a check that fails makes the preview unavailable, unless the applied revision is the latest and approves nothing", async () => {
  // A read-only token cannot run the check; no module code runs either way.
  const scope = new TemplatesRequestError(403, "insufficient_scope");
  expect(
    await previewSlotModules({ template_id: "style_c", revision: 2 }, styles({ revision: 3, slots: { caption: APPROVED } }, scope)),
  ).toBe("unavailable");
  // The draft applied revision 2, which approved the caption; the latest (3) approves nothing.
  // The render still draws revision 2's module, so the built-in look would be a silent lie.
  expect(await previewSlotModules({ template_id: "style_c", revision: 2 }, styles({ revision: 3, slots: {} }, scope))).toBe("unavailable");
  expect(await previewSlotModules({ template_id: "style_c", revision: 2 }, styles(null, scope))).toBe("unavailable");
});

test("a busy sandbox is asked again with backoff, up to three more times", async () => {
  const busy = new TemplatesRequestError(429, "style_probe_busy");
  let calls = 0;
  const client: StyleSlotsClient = {
    getTemplate: async () => ({ revision: 3, slots: {} }) as never,
    checkRevision: async () => {
      calls += 1;
      if (calls < 3) throw busy;
      return { caption: { ok: true, preview_js: JS } } as never;
    },
  };
  const style = { template_id: "style_c", revision: 2 };
  expect(await previewSlotModules(style, client, { retryMs: [0, 0, 0] })).toEqual({ caption: JS });
  expect(calls).toBe(3);

  calls = -10; // busy for good: one call and three retries, then unavailable
  expect(await previewSlotModules(style, client, { retryMs: [0, 0, 0] })).toBe("unavailable");
  expect(calls).toBe(-6);
  expect(BUSY_RETRY_MS).toEqual([2_000, 4_000, 8_000]);
});

test("an unmount stops the busy retries", async () => {
  const busy = new TemplatesRequestError(429, "style_probe_busy");
  const unmounted = new AbortController();
  let calls = 0;
  const client: StyleSlotsClient = {
    getTemplate: async () => ({ revision: 3, slots: {} }) as never,
    checkRevision: async () => {
      calls += 1;
      unmounted.abort();
      throw busy;
    },
  };
  const style = { template_id: "style_c", revision: 2 };
  expect(await previewSlotModules(style, client, { signal: unmounted.signal, retryMs: [60_000] })).toBe("unavailable");
  expect(calls).toBe(1);
});

test("a slot that fell back in the frame shows a short note naming it", async () => {
  const { iframe } = await mount();
  const { frame } = await connect(iframe);
  await report(frame.port!, { kind: "slot_failed", slot: "caption", code: "render_threw" });
  await report(frame.port!, { kind: "slot_failed", slot: "caption", code: "render_threw" });
  expect(screen.getAllByRole("status").map((note) => note.textContent)).toEqual([
    "A style slot fell back to its built-in look: caption",
  ]);
});
