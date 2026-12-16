/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";

import { TemplatesRequestError } from "@/api/templates-skills";
import { render } from "@/test-render";

import { WorkshopChat } from "./WorkshopChat";
import { harnessRun } from "./workshopFixtures";

afterEach(cleanup);

const MODEL = { provider_id: "p", model_id: "m", label: "Model M" };
const ESTIMATE = { estimate_usd: 1.25, default_cap_usd: 5, min_cap_usd: 0.5, max_cap_usd: 50 };

function api(overrides: Record<string, unknown> = {}) {
  return {
    harnessModels: mock(async () => [MODEL]),
    harnessEstimate: mock(async () => ESTIMATE),
    startHarnessRun: mock(async () => harnessRun()),
    cancelHarnessRun: mock(async () => harnessRun({ status: "cancelled" })),
    ...overrides,
  };
}

async function open(client = api(), props: Record<string, unknown> = {}) {
  const onRun = mock(() => {});
  const view = render(<WorkshopChat client={client as never} canWrite templateId="tpl_a" run={null} onRun={onRun} {...props} />);
  await act(async () => {});
  return { client, onRun, view };
}

const type = (value: string) => fireEvent.change(screen.getByLabelText("What should the style look like?"), { target: { value } });
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };

test("estimate, then Continue, starts a run with the confirmed estimate and cap", async () => {
  const { client, onRun } = await open();
  type("make it loud");
  await press("Estimate");
  expect(screen.getByText("Estimated cost: $1.25")).toBeTruthy();
  expect((screen.getByLabelText("Spending cap (USD)") as HTMLInputElement).value).toBe("5");
  fireEvent.change(screen.getByLabelText("Spending cap (USD)"), { target: { value: "8" } });
  await press("Continue");
  expect(client.startHarnessRun).toHaveBeenCalledWith({
    kind: "edit", template_id: "tpl_a", provider_id: "p", model_id: "m", prompt: "make it loud", cap_usd: 8, confirmed_estimate_usd: 1.25,
  });
  expect(onRun).toHaveBeenCalledTimes(1);
});

test("a create run sends no template id; the model picker hides for one model", async () => {
  const { client } = await open(api(), { templateId: null });
  expect(screen.queryByLabelText("Model")).toBeNull();
  type("neon");
  await press("Estimate");
  await press("Continue");
  const body = (client.startHarnessRun.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
  expect(body.kind).toBe("create");
  expect(body.template_id).toBeUndefined();
});

test("a model picker shows with more than one model", async () => {
  await open(api({ harnessModels: mock(async () => [MODEL, { ...MODEL, model_id: "n", label: "Model N" }]) }));
  expect(screen.getByLabelText("Model")).toBeTruthy();
});

test("a changed estimate shows the new price and asks again", async () => {
  const start = mock()
    .mockRejectedValueOnce(new TemplatesRequestError(409, "style_harness_estimate_changed", 2.5))
    .mockResolvedValueOnce(harnessRun());
  const { onRun } = await open(api({ startHarnessRun: start }));
  type("x");
  await press("Estimate");
  await press("Continue");
  expect(onRun).not.toHaveBeenCalled();
  expect(screen.getByText("The estimate changed to $2.50. Check it and continue again.")).toBeTruthy();
  await press("Continue");
  expect((start.mock.calls[1] as unknown[])[0]).toMatchObject({ confirmed_estimate_usd: 2.5 });
  expect(onRun).toHaveBeenCalledTimes(1);
});

test("refusals show their own message", async () => {
  for (const [code, text] of [
    ["style_harness_not_configured", /style_harness capability/],
    ["style_harness_unpriced", /thoth-control prices set/],
    ["style_harness_unavailable", /^Not available$/],
    ["style_probe_unavailable", /^Not available$/],
  ] as const) {
    const { view } = await open(api({ harnessEstimate: mock(async () => { throw new TemplatesRequestError(409, code); }) }));
    type("x");
    await press("Estimate");
    expect(screen.getByRole("alert").textContent).toMatch(text);
    view.unmount();
  }
});

test("a running run shows spent, cap, round and events, and Cancel cancels", async () => {
  const run = harnessRun({ events: [{ at: "2026-12-09T00:00:00Z", kind: "critique", text: "too plain" }, { at: "2026-12-09T00:00:01Z", kind: "error", text: "boom" }] });
  const { client, onRun } = await open(api(), { run });
  expect(screen.getByText("Spent $0.40 of $5.00")).toBeTruthy();
  expect(screen.getByText("Round 1/3")).toBeTruthy();
  expect(screen.getByText("too plain").closest("li")?.getAttribute("data-kind")).toBe("critique");
  expect(screen.getByText("boom").closest("li")?.getAttribute("data-kind")).toBe("error");
  await press("Cancel run");
  expect(client.cancelHarnessRun).toHaveBeenCalledWith(run.run_id);
  expect(onRun).toHaveBeenCalledTimes(1);
});

test("each terminal state renders", async () => {
  const done = await open(api(), { run: harnessRun({ status: "finished", summary: "Bold look.\nApproximate: the glow\nNot expressible: sparks" }) });
  expect(screen.getByText(/Bold look\./).textContent).toContain("Approximate: the glow");
  expect(screen.getByText(/Bold look\./).textContent).toContain("Not expressible: sparks");
  done.view.unmount();
  const capped = await open(api(), { run: harnessRun({ status: "stopped_cap", spent_usd: 4.9, result_revision: 7 }) });
  expect(screen.getByText("Stopped at the cap after spending $4.90. The last state was saved as revision 7.")).toBeTruthy();
  capped.view.unmount();
  await open(api(), { run: harnessRun({ status: "failed", failure_code: "provider_error" }) });
  expect(screen.getByText("The run failed (provider_error).")).toBeTruthy();
});

test("a read-scope user sees no prompt box and no cancel", async () => {
  await open(api(), { canWrite: false, run: harnessRun() });
  expect(screen.queryByLabelText("What should the style look like?")).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel run" })).toBeNull();
  expect(screen.getByText("Spent $0.40 of $5.00")).toBeTruthy();
});

test("an example fills the box without asking the server, and the person's own words stay above it", async () => {
  const { client } = await open();
  const box = screen.getByLabelText("What should the style look like?") as HTMLTextAreaElement;
  await press(/^Pop captions/);
  const first = box.value;
  expect(first).toContain("word by word");
  await press(/^Clean wipe/);
  expect(box.value).not.toContain(first);
  type("make it loud");
  await press(/^Pop captions/);
  expect(box.value).toBe(`make it loud\n\n${first}`);
  expect(client.harnessEstimate).not.toHaveBeenCalled();
});

test("Ctrl+Enter estimates and never starts a run", async () => {
  const { client } = await open();
  const box = screen.getByLabelText("What should the style look like?");
  fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
  expect(client.harnessEstimate).not.toHaveBeenCalled();
  type("make it loud");
  await act(async () => { fireEvent.keyDown(box, { key: "Enter", ctrlKey: true }); });
  await act(async () => { fireEvent.keyDown(box, { key: "Enter", ctrlKey: true }); });
  expect(client.harnessEstimate).toHaveBeenCalledTimes(2);
  expect(client.startHarnessRun).not.toHaveBeenCalled();
});

test("the examples leave once the style has a run", async () => {
  await open(api(), { run: harnessRun({ status: "finished" }) });
  expect(screen.getByLabelText("What should the style look like?")).toBeTruthy();
  expect(screen.queryByText("Start with an example")).toBeNull();
});

test("the prompt is capped at 4000 characters", async () => {
  await open();
  expect((screen.getByLabelText("What should the style look like?") as HTMLTextAreaElement).maxLength).toBe(4000);
});

test("the Indonesian labels", async () => {
  const { client } = { client: api() };
  render(<WorkshopChat client={client as never} canWrite templateId="tpl_a" run={null} onRun={() => {}} />, { locale: "id" });
  await act(async () => {});
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "x" } });
  await press("Perkirakan");
  expect(screen.getByRole("button", { name: "Lanjut" })).toBeTruthy();
});

test("a run that failed on a degradation code shows the operator message", async () => {
  await open(api(), { run: harnessRun({ status: "failed", failure_code: "style_harness_unpriced" }) });
  expect(screen.getByRole("alert").textContent).toMatch(/thoth-control prices set/);
});

// Every failure code the backend writes to a run: the loop, the activity, the workflow and the service.
const FAILURES: [string, RegExp][] = [
  ["turn_limit", /every turn without finishing/],
  ["style_revision_conflict", /Someone else saved this style during the run/],
  ["style_probe_unavailable", /preview sandbox/],
  ["provider_timeout", /took too long to answer/],
  ["provider_rate_limited", /rate limiting/],
  ["provider_unavailable", /could not be reached/],
  ["invalid_provider_output", /could not read/],
  ["style_harness_unpriced", /thoth-control prices set/],
  ["harness_interrupted", /interrupted/],
  ["style_harness_unavailable", /could not start the run/],
  ["built_in_style", /built-in style/],
  ["slot_too_large", /size limit/],
  ["style_package_too_large", /size limit/],
  ["slot_not_found", /no slot module to probe/],
];

for (const [code, message] of FAILURES) {
  test(`a run that failed with ${code} says so in plain words, in English and Indonesian`, async () => {
    const run = harnessRun({ status: "failed", failure_code: code });
    const english = render(<WorkshopChat client={api() as never} canWrite templateId="tpl_a" run={run} onRun={() => {}} />);
    await act(async () => {});
    const shown = screen.getByRole("alert").textContent ?? "";
    expect(shown).toMatch(message);
    expect(shown).not.toContain(code);
    english.unmount();
    render(<WorkshopChat client={api() as never} canWrite templateId="tpl_a" run={run} onRun={() => {}} />, { locale: "id" });
    await act(async () => {});
    const indonesian = screen.getByRole("alert").textContent ?? "";
    expect(indonesian).not.toBe(shown);
    expect(indonesian).not.toContain(code);
  });
}

test("an unknown failure code still shows the raw code", async () => {
  render(<WorkshopChat client={api() as never} canWrite templateId="tpl_a" run={harnessRun({ status: "failed", failure_code: "something_new" })} onRun={() => {}} />);
  await act(async () => {});
  expect(screen.getByRole("alert").textContent).toBe("The run failed (something_new).");
});
