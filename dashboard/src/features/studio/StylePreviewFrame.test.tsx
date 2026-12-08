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

test("a check this page cannot run keeps the Player unless approved slots are known to exist", async () => {
  // A read-only token cannot run the check. With approved slots in sight the preview says so;
  // without, the Player shows, and no module code runs either way.
  const scope = new Error("insufficient_scope");
  expect(
    await previewSlotModules({ template_id: "style_c", revision: 2 }, styles({ revision: 3, slots: { caption: APPROVED } }, scope)),
  ).toBe("unavailable");
  expect(await previewSlotModules({ template_id: "style_c", revision: 2 }, styles({ revision: 3, slots: {} }, scope))).toBeNull();
});

test("a slot that fell back in the frame shows a short note naming it", async () => {
  const { iframe } = await mount();
  spyPosts(iframe);
  await fromFrame(iframe.contentWindow, { kind: "slot_failed", slot: "caption", code: "render_threw" });
  await fromFrame(iframe.contentWindow, { kind: "slot_failed", slot: "caption", code: "render_threw" });
  expect(screen.getAllByRole("status").map((note) => note.textContent)).toEqual([
    "A style slot fell back to its built-in look: caption",
  ]);
});
