/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";

import { render } from "@/test-render";

import { StudioHeader } from "./StudioHeader";
import type { StudioViewport } from "./studio_viewport";

afterEach(cleanup);

function mount(viewport: StudioViewport = "full_desktop", locale: "en" | "id" = "en", menuAttention = false) {
  const onBack = mock(() => {});
  render(
    <StudioHeader
      title="Kabut asap Kalteng dan evakuasi warga Palangka Raya"
      viewport={viewport}
      onBack={onBack}
      backDisabled={false}
      jobs={<nav aria-label="Studio jobs"><button type="button">Edit</button></nav>}
      mode={<div role="group" aria-label="Editor mode"><button type="button">Story</button></div>}
      view={<button type="button">Inspector panel</button>}
      history={<button type="button">Undo</button>}
      save={<span>Saved</span>}
      primary={<button type="button">Request review</button>}
      narration={<button type="button">Narrated · 4 beats</button>}
      menu={<button type="button">Assist</button>}
      menuAttention={menuAttention}
    />,
    { locale },
  );
  return { onBack, header: screen.getByRole("banner") };
}

test("tier 1 controls are always in the header", () => {
  const { header } = mount("compact_desktop");

  for (const name of ["Edit", "Story", "Undo", "Request review"]) expect(within(header).getByRole("button", { name })).toBeDefined();
  expect(within(header).getByText("Saved")).toBeDefined();
  expect(within(header).getByLabelText("Studio workspace menu")).toBeDefined();
});

test("the header is two bars that never wrap: the document, then its jobs and views", () => {
  for (const viewport of ["compact_desktop", "full_desktop"] as const) {
    const { header } = mount(viewport);
    const [documentBar, viewBar, ...rest] = [...header.children] as HTMLElement[];
    expect(rest).toEqual([]);
    for (const bar of [documentBar!, viewBar!]) expect(bar.className).not.toContain("flex-wrap");
    for (const name of ["Back to Studio", "Undo", "Request review"]) expect(within(documentBar!).getByRole("button", { name })).toBeDefined();
    for (const name of ["Edit", "Story", "Inspector panel"]) expect(within(viewBar!).getByRole("button", { name })).toBeDefined();
    cleanup();
  }
});

test("the narration chip is inline at full desktop and in the menu below it", () => {
  const wide = mount("full_desktop").header;
  expect(within(wide).getByRole("button", { name: "Narrated · 4 beats" }).closest("details")).toBeNull();
  cleanup();

  const narrow = mount("compact_desktop").header;
  expect(within(narrow).getByRole("button", { name: "Narrated · 4 beats" }).closest("details")).not.toBeNull();
});

test("the title truncates in Indonesian at 1024, with the full title on hover", () => {
  const { header } = mount("compact_desktop", "id");

  const title = within(header).getByText("Kabut asap Kalteng dan evakuasi warga Palangka Raya");
  expect(title.getAttribute("title")).toBe("Kabut asap Kalteng dan evakuasi warga Palangka Raya");
  expect(title.className).toContain("truncate");
});

test("back is an icon with a name at 1024 and a word at 1440", () => {
  const narrow = mount("compact_desktop").header;
  const icon = within(narrow).getByRole("button", { name: "Back to Studio" });
  expect(icon.textContent?.trim()).toBe("");
  cleanup();

  const wide = mount("full_desktop").header;
  expect(within(wide).getByRole("button", { name: "Back to Studio" }).textContent).toContain("Studio");
});

test("the menu button carries a dot when a beat needs re-voice", () => {
  const { header } = mount("compact_desktop", "en", true);

  const button = within(header).getByLabelText("Studio workspace menu");
  expect(within(button).getByTestId("menu-attention")).toBeDefined();
  fireEvent.click(button);
  expect(within(header).getByRole("button", { name: "Assist" })).toBeDefined();
});

test("Request review keeps to one line", () => {
  const { header } = mount("compact_desktop");
  expect(within(header).getByRole("button", { name: "Request review" }).parentElement!.className).toContain("whitespace-nowrap");
});

test("the title is the one thing that shrinks, so the menu stays on screen", () => {
  // At 1024 a title that could not shrink pushed the menu button off the right edge (walk, 2026-11-01).
  const { header } = mount("compact_desktop");
  const title = within(header).getByText("Kabut asap Kalteng dan evakuasi warga Palangka Raya");
  expect(title.className.split(" ")).not.toContain("md:flex-none");
  expect(title.className.split(" ")).toContain("min-w-0");
});

test("below 1024 the title keeps the first bar; jobs and mode share the second", () => {
  // e2e audit 2026-11-02, finding 1: the mode switch left the title only "TO…" at 430.
  const { header } = mount("phone");

  const row = within(header).getByRole("navigation", { name: "Studio jobs" }).parentElement!;
  expect(within(row).queryByText("Kabut asap Kalteng dan evakuasi warga Palangka Raya")).toBeNull();
  expect(within(row).getByRole("group", { name: "Editor mode" })).toBeDefined();
  expect(within(header).getByText("Kabut asap Kalteng dan evakuasi warga Palangka Raya").className).toContain("flex-1");
});

test("on a phone Request review lives in the menu; from a tablet up it stays in the header", () => {
  // e2e audit 2026-11-02, finding 2: a phone could not reach Request review at all.
  const phone = mount("phone").header;
  expect(within(phone).getByRole("button", { name: "Request review" }).closest("details")).not.toBeNull();
  cleanup();

  const tablet = mount("tablet").header;
  expect(within(tablet).getByRole("button", { name: "Request review" }).closest("details")).toBeNull();
});

test("Escape closes an open header menu and gives focus back to its button", () => {
  const { header } = mount();
  const button = within(header).getByLabelText("Studio workspace menu");
  const menu = button.closest("details")!;
  menu.open = true;
  fireEvent.keyDown(screen.getByRole("button", { name: "Assist" }), { key: "Escape" });
  expect(menu.open).toBe(false);
  expect(globalThis.document.activeElement).toBe(button);
});

test("a press outside an open header menu closes it, a press inside does not", () => {
  const { header } = mount();
  const menu = within(header).getByLabelText("Studio workspace menu").closest("details")!;
  menu.open = true;
  fireEvent.pointerDown(screen.getByRole("button", { name: "Assist" }));
  expect(menu.open).toBe(true);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Story" }));
  expect(menu.open).toBe(false);
});
