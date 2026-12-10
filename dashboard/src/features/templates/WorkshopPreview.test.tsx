/// <reference types="bun-types" />

import { afterEach, expect, test } from "bun:test";
import { act, cleanup } from "@testing-library/react";

import { render } from "@/test-render";

import { WorkshopPreview } from "./WorkshopPreview";
import { PROBE_DOCUMENT } from "./probeFixture";

afterEach(cleanup);

type Seen = { document: unknown; media: Record<string, Blob> | null; modules: Record<string, string> };

function setup() {
  const seen: Seen[] = [];
  const fetched: string[] = [];
  const Host = (props: Seen) => (seen.push(props), null);
  const fetchMedia = async (path: string) => (fetched.push(path), new Blob([path]));
  const ui = (modules?: Record<string, string>) => <WorkshopPreview modules={modules} Host={Host as never} fetchMedia={fetchMedia} />;
  return { seen, fetched, ui };
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });

test("hands the frame the fixture document, the four media blobs and no modules before a preview", async () => {
  const { seen, fetched, ui } = setup();
  render(ui());
  await settle();
  const last = seen.at(-1)!;
  expect(last.document).toEqual(PROBE_DOCUMENT as never);
  expect(Object.keys(last.media ?? {}).sort()).toEqual(["asset_audio", "asset_image", "asset_landscape", "asset_video"]);
  expect(fetched).toHaveLength(4);
  expect(last.modules).toEqual({});
});

test("sends new modules when the preview changes, not when it only changes identity", async () => {
  const { seen, ui } = setup();
  const view = render(ui({ title_top: "a" }));
  await settle();
  const first = seen.at(-1)!.modules;
  expect(first).toEqual({ title_top: "a" });
  view.rerender(ui({ title_top: "a" }));
  await settle();
  expect(seen.at(-1)!.modules).toBe(first);
  view.rerender(ui({ title_top: "b" }));
  await settle();
  expect(seen.at(-1)!.modules).toEqual({ title_top: "b" });
});
