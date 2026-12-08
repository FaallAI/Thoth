/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";

import type { SlotModule, StyleTemplateView } from "@/api/templates-skills";
import { render } from "@/test-render";

import { SlotReview } from "./SlotReview";

afterEach(cleanup);

const SHA = "abcdef0123456789".repeat(4);
const PROBE = {
  clip_location: "c", notes: "", rendered_at: "2026-12-08T00:00:00Z",
  still_locations: ["s0", "s1"],
};

function view(slot: Partial<SlotModule>): StyleTemplateView {
  return {
    template_id: "tpl_a", name: "Radio", revision: 4, origin: "custom", editable: true,
    slots: { title_top: { source: "<b>export</b>", sha256: SHA, status: "draft", gate_errors: [], probe: null, ...slot } },
  } as unknown as StyleTemplateView;
}

function api(overrides: Record<string, unknown> = {}) {
  return {
    probeSlot: mock(async () => view({ status: "probed", probe: PROBE })),
    approveSlot: mock(async () => view({ status: "approved", probe: PROBE })),
    probeEvidence: mock(async () => new Blob(["x"])),
    ...overrides,
  };
}

async function open(template: StyleTemplateView, client = api(), canWrite = true, onChanged = mock(() => {})) {
  const created = mock(() => "blob:x");
  URL.createObjectURL = created as never;
  URL.revokeObjectURL = (() => {}) as never;
  await act(async () => {
    render(<SlotReview template={template} client={client as never} canWrite={canWrite} onChanged={onChanged} />);
  });
  return { client, onChanged };
}

test("approve is hidden until a slot is probed", async () => {
  const { client, onChanged } = await open(view({}));
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(screen.getByText(SHA.slice(0, 12))).toBeTruthy();

  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Probe" })); });
  expect(client.probeSlot).toHaveBeenCalledWith("tpl_a", "title_top");
  expect(onChanged).toHaveBeenCalled();
});

test("a probed slot shows its evidence and can be approved", async () => {
  const { client, onChanged } = await open(view({ status: "probed", probe: PROBE }));
  expect(client.probeEvidence).toHaveBeenCalledWith("tpl_a", "title_top", "clip.mp4");
  expect(client.probeEvidence).toHaveBeenCalledWith("tpl_a", "title_top", "still-1.png");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Approve" })); });
  expect(client.approveSlot).toHaveBeenCalledWith("tpl_a", "title_top");
  expect(onChanged).toHaveBeenCalled();
});

test("probe failure lists gate errors with rule and line", async () => {
  await open(view({ status: "failed", gate_errors: ["no_import (line 3): imports are not allowed"] }));
  expect(screen.getByText("no_import (line 3): imports are not allowed")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
});

test("read scope sees status and evidence but no probe or approve", async () => {
  const { client } = await open(view({ status: "probed", probe: PROBE }), api(), false);
  expect(screen.getByText("Probed")).toBeTruthy();
  expect(client.probeEvidence).toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Probe" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
});

test("a busy probe is reported and the button is disabled while it runs", async () => {
  let finish: (value: StyleTemplateView) => void = () => {};
  const { TemplatesRequestError } = await import("@/api/templates-skills");
  const client = api({ probeSlot: mock(() => new Promise<StyleTemplateView>((resolve) => { finish = resolve; })) });
  await open(view({}), client);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Probe" })); });
  expect((screen.getByRole("button", { name: /Probing/ }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { finish(view({})); });
  expect(TemplatesRequestError).toBeDefined();
  const busy = api({ probeSlot: mock(async () => { throw new TemplatesRequestError(429, "style_probe_busy"); }) });
  cleanup();
  await open(view({}), busy);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Probe" })); });
  expect(screen.getByRole("status").textContent).toContain("busy");
});

test("module source is shown as text, never as markup", async () => {
  await open(view({}));
  expect(document.querySelector("b")).toBeNull();
});
