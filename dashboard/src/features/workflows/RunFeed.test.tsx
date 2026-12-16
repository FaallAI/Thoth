// The run's activity feed (visual parity spec §4: agent-activity-2).
import { afterEach, expect, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";

import type { WorkflowStep } from "@/api/control-plane";
import { LocaleProvider } from "@/lib/locale";

import { RunFeed } from "./RunFeed";

afterEach(cleanup);

const step = (seq: number, code: string, over: Partial<WorkflowStep> = {}): WorkflowStep => ({
  seq,
  stage: code.split(".")[0],
  attempt: 1,
  at: "2026-10-25T14:05:10Z",
  kind: "info",
  code,
  ...over,
});
const at = (seconds: number) => new Date(Date.parse("2026-10-25T14:05:12Z") + seconds * 1_000);
const feed = (props: Partial<ComponentProps<typeof RunFeed>>) => (
  <LocaleProvider serverLocale="en">
    <RunFeed title="Activity" steps={[]} active now={at(0)} {...props} />
  </LocaleProvider>
);
const fetched = step(1, "source.fetch_post", { params: { platform: "x" } });
const screened = step(2, "footage.screen_clips", { kind: "progress", n: 6, total: 12 });

test("new steps appear when the props change", () => {
  const view = render(feed({ steps: [fetched] }));
  expect(screen.getByText("Fetching the post from X")).toBeDefined();
  view.rerender(feed({ steps: [fetched, screened] }));
  expect(screen.getByText("Fetched the post from X")).toBeDefined();
  expect(screen.getByText("Screening the clips")).toBeDefined();
});

test("only the last step of a live run spins", () => {
  const view = render(feed({ steps: [fetched, screened] }));
  const spinning = () => [...view.container.querySelectorAll("li")].map((row) => Boolean(row.querySelector("[class*='animate-spin']")));
  expect(spinning()).toEqual([false, true]);
  view.rerender(feed({ steps: [fetched, screened], active: false }));
  expect(spinning()).toEqual([false, false]);
});

test("a wait shows its countdown and drops it at zero, and an hourglass never spins", () => {
  const wait = step(1, "source.page_gap", { kind: "wait", wait_until: "2026-10-25T14:05:42Z" });
  const view = render(feed({ steps: [wait] }));
  expect(screen.getByText("next in 30s")).toBeDefined();
  expect(view.container.querySelector("[class*='animate-spin']")).toBeNull();
  view.rerender(feed({ steps: [wait], now: at(30) }));
  expect(screen.queryByText(/next in/)).toBeNull();
});

test("the feed follows the newest step until the person scrolls up", () => {
  const view = render(feed({ steps: [fetched] }));
  const log = screen.getByRole("region", { name: "Activity" }).querySelector<HTMLElement>("[tabindex='0']")!;
  Object.defineProperty(log, "clientHeight", { value: 100, configurable: true });
  Object.defineProperty(log, "scrollHeight", { value: 500, configurable: true });
  view.rerender(feed({ steps: [fetched, screened] }));
  expect(log.scrollTop).toBe(500);

  log.scrollTop = 40;
  log.dispatchEvent(new Event("scroll"));
  view.rerender(feed({ steps: [fetched, screened, step(3, "footage.screen_clips")] }));
  expect(log.scrollTop).toBe(40);
});

test("a failed run ends its feed with the stage that failed and what to do", () => {
  render(feed({ steps: [fetched], active: false, failure: { stage: "Collect footage" } }));
  expect(screen.getByText("Collect footage failed")).toBeDefined();
  expect(screen.getByText("What to do: retry the run")).toBeDefined();
});

test("a step that failed is not told as done", () => {
  render(feed({ steps: [step(1, "footage.search_platforms", { kind: "error", params: { platform: "instagram" } })], active: false }));
  expect(screen.getByText("Searching Instagram")).toBeDefined();
  expect(screen.queryByText("Searched Instagram")).toBeNull();
});
