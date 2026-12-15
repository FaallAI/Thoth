/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";

import type { StyleTemplateView } from "@/api/templates-skills";
import { render } from "@/test-render";

import { StyleWorkshop } from "./StyleWorkshop";
import { harnessRun } from "./workshopFixtures";

afterEach(cleanup);

const TEMPLATE = { template_id: "tpl_a", name: "Radio", revision: 3, origin: "custom", editable: true, slots: {} } as unknown as StyleTemplateView;
const Preview = () => <div data-testid="preview" />;

function api(runs: ReturnType<typeof harnessRun>[], overrides: Record<string, unknown> = {}) {
  let n = 0;
  return {
    getTemplate: mock(async () => TEMPLATE),
    listHarnessRuns: mock(async () => [] as unknown[]),
    harnessModels: mock(async () => [{ provider_id: "p", model_id: "m", label: "M" }]),
    getHarnessRun: mock(async () => runs[Math.min(n++, runs.length - 1)]),
    harnessEstimate: mock(), startHarnessRun: mock(), cancelHarnessRun: mock(),
    probeSlot: mock(), approveSlot: mock(), probeEvidence: mock(),
    ...overrides,
  };
}

const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

async function open(client: ReturnType<typeof api>, canWrite = true) {
  const view = render(<StyleWorkshop client={client as never} canWrite={canWrite} templateId="tpl_a" pollMs={10} Preview={Preview as never} />);
  await wait(0);
  return view;
}

test("an open run is polled until it is no longer running, then polling stops", async () => {
  const running = harnessRun();
  const done = harnessRun({ status: "finished", summary: "Done." });
  const client = api([running, running, done], { listHarnessRuns: mock(async () => [running]) });
  await open(client);
  // One act per tick: React flushes a state change at the end of an act, which stops the timer.
  for (let tick = 0; tick < 8; tick += 1) await wait(12);
  expect(screen.getByText("Done.")).toBeTruthy();
  const calls = client.getHarnessRun.mock.calls.length;
  expect(calls).toBe(3);
  await wait(60);
  expect(client.getHarnessRun.mock.calls.length).toBe(calls);
});

test("explains an empty preview without mounting the player", async () => {
  await open(api([]), false);
  expect(screen.getByText("A preview appears when a style run produces one.")).toBeDefined();
  expect(screen.queryByTestId("preview")).toBeNull();
});

test("polling stops on unmount", async () => {
  const running = harnessRun();
  const client = api([running], { listHarnessRuns: mock(async () => [running]) });
  const view = await open(client);
  await wait(40);
  view.unmount();
  const calls = client.getHarnessRun.mock.calls.length;
  expect(calls).toBeGreaterThan(0);
  await wait(60);
  expect(client.getHarnessRun.mock.calls.length).toBe(calls);
});

test("the history lists each run's prompt, status, spend and revision", async () => {
  const old = harnessRun({ run_id: "shr_" + "b".repeat(24), status: "finished", prompt: "older idea", spent_usd: 1.5, result_revision: 4 });
  await open(api([old], { listHarnessRuns: mock(async () => [old]) }));
  const item = screen.getByText("older idea").closest("li")!;
  expect(item.textContent).toContain("Finished");
  expect(item.textContent).toContain("$1.50 spent, revision 4");
});

test("a read-scope user watches a run without a prompt box", async () => {
  const running = harnessRun();
  await open(api([running], { listHarnessRuns: mock(async () => [running]) }), false);
  expect(screen.queryByLabelText("What should the style look like?")).toBeNull();
  expect(screen.getByText("Round 1/3")).toBeTruthy();
});

test("a late running response does not undo a cancelled run", async () => {
  const running = harnessRun();
  let release: (run: typeof running) => void = () => {};
  const late = new Promise<typeof running>((resolve) => (release = resolve));
  const client = api([running], {
    listHarnessRuns: mock(async () => [running]),
    getHarnessRun: mock(() => late),
    cancelHarnessRun: mock(async () => harnessRun({ status: "cancelled" })),
  });
  await open(client);
  await wait(30);
  await act(async () => { screen.getByRole("button", { name: "Cancel run" }).click(); });
  await wait(0);
  expect(screen.getByText("Cancelled")).toBeTruthy();
  await act(async () => { release(running); });
  expect(screen.getByText("Cancelled")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Cancel run" })).toBeNull();
});

test("create mode reports the new style's id once a run has made one", async () => {
  const created = mock((_id: string) => {});
  const run = harnessRun({ template_id: "tpl_new" });
  const client = api([run], {
    harnessEstimate: mock(async () => ({ estimate_usd: 1, default_cap_usd: 5, min_cap_usd: 0.5, max_cap_usd: 50 })),
    startHarnessRun: mock(async () => run),
  });
  render(<StyleWorkshop client={client as never} canWrite templateId={null} onCreated={created} Preview={Preview as never} />);
  await wait(0);
  expect(created).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("What should the style look like?"), { target: { value: "neon" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Estimate" })); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Continue" })); });
  expect(created).toHaveBeenCalledWith("tpl_new");
});

test("while a run is working, its style's slots cannot be probed or approved", async () => {
  // Final review: each click saves a revision, which fails the paid run on a conflict.
  const slotted = { ...TEMPLATE, slots: { caption: { source: "x", sha256: "a".repeat(64), status: "probed", gate_errors: [], probe: null } } } as unknown as StyleTemplateView;
  const running = harnessRun();
  const view = await open(api([running], { getTemplate: mock(async () => slotted), listHarnessRuns: mock(async () => [running]) }));
  expect(screen.queryByRole("button", { name: "Probe" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(screen.getByText("A run is working on this style. Probe and approve once it ends.")).toBeTruthy();
  view.unmount();
  const done = harnessRun({ status: "finished" });
  await open(api([done], { getTemplate: mock(async () => slotted), listHarnessRuns: mock(async () => [done]) }));
  expect(screen.getByRole("button", { name: "Probe" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  expect(screen.queryByText("A run is working on this style. Probe and approve once it ends.")).toBeNull();
});

test("a style that cannot be loaded says so, and can be tried again", async () => {
  const getTemplate = mock(async () => TEMPLATE);
  getTemplate.mockImplementationOnce(async () => { throw new Error("offline"); });
  await open(api([], { getTemplate }));
  expect(screen.getByText("The style and its runs could not be loaded.")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
  expect(screen.queryByText("The style and its runs could not be loaded.")).toBeNull();
  expect(screen.getByRole("heading", { name: "Edit Radio with a prompt" })).toBeTruthy();
});
