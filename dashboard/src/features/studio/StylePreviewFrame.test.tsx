import { afterEach, expect, test } from "bun:test";
import { act, cleanup, screen } from "@testing-library/react";

import type { EditDocumentV2 } from "@/api/control-plane";
import { render } from "@/test-render";
import type { ParentToFrame } from "./previewFrameProtocol";
import { previewSlotModules, StylePreviewFrame, type StyleSlotsClient } from "./StylePreviewFrame";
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

/** happy-dom loads no frame page, so the frame's window is a stand-in that records what it is sent. */
function spyPosts(iframe: HTMLIFrameElement) {
  const sent: ParentToFrame[] = [];
  const target = { postMessage: (message: ParentToFrame) => sent.push(message) };
  Object.defineProperty(iframe, "contentWindow", { configurable: true, get: () => target });
  return sent;
}

async function fromFrame(source: unknown, data: unknown) {
  await act(async () => {
    window.dispatchEvent(new MessageEvent("message", { data, source: source as Window, origin: "null" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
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

test("after ready the frame gets the document, the gated modules and only same-origin media", async () => {
  const { iframe, fetched } = await mount();
  const sent = spyPosts(iframe);
  await fromFrame(iframe.contentWindow, { kind: "ready" });
  const load = sent.find((message) => message.kind === "load");
  if (load?.kind !== "load") throw new Error("no load");
  expect(load.document).toBe(document as never);
  expect(Object.keys(load.modules)).toEqual(["caption"]);
  // The parent fetched the safe preview path only; the off-origin one never left the page.
  expect(fetched).toEqual([PREVIEW]);
  const media = sent.find((message) => message.kind === "media");
  if (media?.kind !== "media") throw new Error("no media");
  expect(Object.keys(media.media)).toEqual(["asset_video"]);
  expect(media.media.asset_video).toBeInstanceOf(Blob);
});

test("frame messages from another source are ignored", async () => {
  const { iframe, players } = await mount();
  const sent = spyPosts(iframe);
  const player = players.at(-1) as PlayerTimelineRef;
  const frames: unknown[] = [];
  player.addEventListener("frameupdate", (event) => frames.push(event));

  await fromFrame(window, { kind: "ready" });
  await fromFrame(window, { kind: "frame", frame: 40 });
  await fromFrame(null, { kind: "frame", frame: 40 });
  expect(sent).toEqual([]);
  expect(frames).toEqual([]);
  expect(player.getCurrentFrame()).toBe(0);

  // The frame itself, but a shape the parent does not know: also ignored.
  await fromFrame(iframe.contentWindow, { kind: "navigate", url: "https://example.test" });
  await fromFrame(iframe.contentWindow, { kind: "frame", frame: -1 });
  expect(frames).toEqual([]);

  await fromFrame(iframe.contentWindow, { kind: "frame", frame: 40 });
  expect(player.getCurrentFrame()).toBe(40);
  expect(frames).toHaveLength(1);
  // A report past the draft's end is held to its last frame.
  await fromFrame(iframe.contentWindow, { kind: "frame", frame: 999_999 });
  expect(player.getCurrentFrame()).toBe(299);
});

test("the proxy player drives the frame and reports its play state", async () => {
  const { iframe, players } = await mount();
  const sent = spyPosts(iframe);
  const player = players.at(-1) as PlayerTimelineRef;
  const states: string[] = [];
  player.addEventListener("play", () => states.push("play"));
  player.addEventListener("pause", () => states.push("pause"));

  player.seekTo(12.4);
  player.play();
  player.pause();
  expect(sent).toEqual([{ kind: "seek", frame: 12 }, { kind: "play" }, { kind: "pause" }]);

  await fromFrame(iframe.contentWindow, { kind: "playing", playing: true });
  await fromFrame(iframe.contentWindow, { kind: "playing", playing: false });
  expect(states).toEqual(["play", "pause"]);
});

test("a frame that navigates away is never sent anything again", async () => {
  const { iframe } = await mount();
  const sent = spyPosts(iframe);
  await act(async () => {
    iframe.dispatchEvent(new Event("load"));
    iframe.dispatchEvent(new Event("load")); // a second load: something navigated the frame
  });
  await fromFrame(iframe.contentWindow, { kind: "ready" });
  expect(sent).toEqual([]);
  expect(screen.getByText("This style's live preview is unavailable here.")).toBeTruthy();
});

function styles(template: unknown, checks: unknown = {}): StyleSlotsClient & { checked: unknown[] } {
  const checked: unknown[] = [];
  return {
    checked,
    getTemplate: async () => template as never,
    checkSlots: async (_id, modules) => {
      checked.push(modules);
      return checks as never;
    },
  };
}

test("StudioPreview keeps the in-page Player for a style without slots", async () => {
  // null means: no frame, today's Player.
  expect(await previewSlotModules(undefined, styles({}))).toBeNull();
  expect(await previewSlotModules({ template_id: "style_a", revision: 1 }, styles({ slots: {} }))).toBeNull();
  expect(await previewSlotModules({ template_id: "style_a", revision: 1 }, styles({}))).toBeNull();
  // Slots that are not approved never reach a render, so the Player already shows the render.
  const unapproved = styles({ slots: { caption: { source: "x", status: "probed", sha256: "a", gate_errors: [] } } });
  expect(await previewSlotModules({ template_id: "style_c", revision: 2 }, unapproved)).toBeNull();
  expect(unapproved.checked).toEqual([]);
});

test("approved slots are gated by the API and only their preview js reaches the frame", async () => {
  const client = styles(
    {
      slots: {
        caption: { source: "caption source", status: "approved", sha256: "a", gate_errors: [] },
        heading: { source: "heading draft", status: "draft", sha256: "b", gate_errors: [] },
      },
    },
    { caption: { ok: true, preview_js: '"use strict";\n__exports.default = function C() {};' } },
  );
  const modules = await previewSlotModules({ template_id: "style_c", revision: 2 }, client);
  expect(client.checked).toEqual([{ caption: "caption source" }]);
  expect(modules).toEqual({ caption: '"use strict";\n__exports.default = function C() {};' });

  const refused = styles(
    { slots: { caption: { source: "x", status: "approved", sha256: "a", gate_errors: [] } } },
    { caption: { ok: false, errors: [{ rule: "forbidden_global", line: 1, message: "no" }] } },
  );
  expect(await previewSlotModules({ template_id: "style_c", revision: 2 }, refused)).toBe("unavailable");

  const failing: StyleSlotsClient = {
    getTemplate: async () => ({ slots: { caption: { source: "x", status: "approved", sha256: "a", gate_errors: [] } } }) as never,
    checkSlots: async () => {
      throw new Error("insufficient_scope");
    },
  };
  expect(await previewSlotModules({ template_id: "style_c", revision: 2 }, failing)).toBe("unavailable");
});
