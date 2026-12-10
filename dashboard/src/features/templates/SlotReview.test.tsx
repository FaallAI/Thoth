/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { useState } from "react";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";

import { TemplatesRequestError, type SlotModule, type StyleTemplateView } from "@/api/templates-skills";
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

test("an approved slot says that probing again withdraws its approval", async () => {
  const hint = "Probing again withdraws this approval for new revisions.";
  await open(view({ status: "approved", probe: PROBE }));
  expect(screen.getByText(hint)).toBeTruthy();
  cleanup();
  await open(view({ status: "probed", probe: PROBE }));
  expect(screen.queryByText(hint)).toBeNull();
});

test("read scope sees status and evidence but no probe or approve", async () => {
  const { client } = await open(view({ status: "probed", probe: PROBE }), api(), false);
  expect(screen.getByText("Probed")).toBeTruthy();
  expect(client.probeEvidence).toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Probe" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
});

test("a running probe shows a pending state and disables the button", async () => {
  let finish: (value: StyleTemplateView) => void = () => {};
  const client = api({ probeSlot: mock(() => new Promise<StyleTemplateView>((resolve) => { finish = resolve; })) });
  await open(view({}), client);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Probe" })); });
  expect((screen.getByRole("button", { name: /Probing/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("sandbox");
  await act(async () => { finish(view({})); });
  expect((screen.getByRole("button", { name: "Probe" }) as HTMLButtonElement).disabled).toBe(false);
});

test.each([
  [429, "style_probe_busy", "busy"],
  [409, "style_revision_conflict", "Reload the page"],
  [422, "slot_too_large", "too large"],
])("a %i %s refusal shows its own message", async (status, code, text) => {
  const client = api({ probeSlot: mock(async () => { throw new TemplatesRequestError(status, code); }) });
  await open(view({}), client);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Probe" })); });
  expect(screen.getByRole("status").textContent).toContain(text);
});

test("a re-probe with the same source fetches the evidence again", async () => {
  const client = api({ probeSlot: mock(async () => view({ status: "probed", probe: { ...PROBE, rendered_at: "2026-12-09T00:00:00Z" } })) });
  URL.createObjectURL = (() => "blob:x") as never;
  URL.revokeObjectURL = (() => {}) as never;
  function Harness() {
    const [current, setCurrent] = useState(view({ status: "probed", probe: PROBE }));
    return <SlotReview template={current} client={client as never} canWrite onChanged={setCurrent} />;
  }
  await act(async () => { render(<Harness />); });
  expect(client.probeEvidence).toHaveBeenCalledTimes(3);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Probe" })); });
  expect(client.probeEvidence).toHaveBeenCalledTimes(6);
});

test("module source is shown as text, never as markup", async () => {
  await open(view({}));
  expect(document.querySelector("b")).toBeNull();
});
