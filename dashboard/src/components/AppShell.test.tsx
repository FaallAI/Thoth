// The app shell and ⌘K navigation (DESIGN §4; restyle R1, D5).
import { afterEach, expect, mock, test } from "bun:test";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";

import type { Me } from "@/api/auth";
import { ActivityProvider, type ActivityClient } from "@/features/activity/activity";
import { LocaleProvider } from "@/lib/locale";

import { AppShell, NAV } from "./AppShell";
import { CommandPalette } from "./CommandPalette";

afterEach(() => {
  cleanup();
  localStorage.clear();
  viewport(1024);
});

const viewport = (width: number) =>
  (window as unknown as { happyDOM: { setViewport: (size: { width: number }) => void } }).happyDOM.setViewport({ width });

const ME: Me = {
  user_id: "usr_1",
  email: "alya@hazewatch.id",
  display_name: "Alya Putri",
  workspace_id: "ws_1",
  scopes: ["read", "write"],
  workspace: { workspace_id: "ws_1", name: "Haze watch", role: "owner" },
  platform_admin: false,
};

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function shell(save?: (locale: "en" | "id") => Promise<void>, onSignOut = (_forget: boolean) => {}, waiting = 0) {
  const activity = {
    getInbox: async () => ({ approvals: Array.from({ length: waiting }, () => ({})), failures: [], accounts: [] }),
    listRuns: async () => ({ items: [] }),
  } as unknown as ActivityClient;
  return render(
    <MemoryRouter initialEntries={["/workflows"]}>
      <LocaleProvider serverLocale="en" save={save}>
        <ActivityProvider client={activity}>
        <AppShell
          me={ME}
          switcher={<span>Haze watch</span>}
          palette={
            <CommandPalette
              pages={NAV.map((item) => ({ path: item.path, label: item.path, icon: item.icon }))}
              projects={[]}
              runs={[]}
              onNavigate={() => {}}
              onProject={() => {}}
            />
          }
          onSignOut={onSignOut}
        >
          <Routes>
            <Route path="*" element={<Where />} />
          </Routes>
        </AppShell>
        </ActivityProvider>
      </LocaleProvider>
    </MemoryRouter>,
  );
}

test("the language switch in the avatar menu relabels the shell and saves the choice", async () => {
  const save = mock(async () => {});
  shell(save);
  const user = userEvent.setup();
  const nav = screen.getByRole("navigation", { name: "Main navigation" });
  expect(within(nav).getByRole("link", { name: "Usage" })).toBeDefined();

  await user.click(screen.getByRole("button", { name: "Account menu" }));
  expect(screen.getByText("alya@hazewatch.id")).toBeDefined();
  await user.click(screen.getByRole("button", { name: "Bahasa Indonesia" }));

  expect(save).toHaveBeenCalledWith("id");
  const navigasi = screen.getByRole("navigation", { name: "Navigasi utama" });
  expect(within(navigasi).getByRole("link", { name: "Pemakaian" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Bahasa Indonesia" }).getAttribute("aria-pressed")).toBe("true");
});

test("admins only see Accounts, and signing out can forget the browser", async () => {
  const onSignOut = mock((_forget: boolean) => {});
  shell(undefined, onSignOut);
  expect(screen.queryByRole("link", { name: /Accounts/ })).toBeNull();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Account menu" }));
  await user.click(screen.getByRole("button", { name: "Sign out and forget this browser" }));
  expect(onSignOut).toHaveBeenCalledWith(true);
});

test("the collapsed sidebar keeps every page reachable by name, and remembers itself", async () => {
  shell();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Collapse the sidebar" }));
  const nav = screen.getByRole("navigation", { name: "Main navigation" });
  expect(within(nav).getByText("Billing").className).toContain("sr-only");
  expect(localStorage.getItem("thoth.sidebarCollapsed")).toBe("1");
  expect(screen.getByRole("button", { name: "Expand the sidebar" })).toBeDefined();
});

test("the drawer closes after a page is chosen", async () => {
  viewport(390);
  shell();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Menu" }));
  const drawer = await screen.findByRole("dialog", { name: "Menu" });
  await user.click(within(drawer).getByRole("link", { name: "Usage" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByTestId("where").textContent).toBe("/usage");
});

test("Ctrl+B collapses the sidebar, but not while typing in a field", async () => {
  viewport(1440);
  shell();
  const user = userEvent.setup();
  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  await user.keyboard("{Control>}b{/Control}");
  expect(screen.getByRole("button", { name: "Collapse the sidebar" })).toBeDefined();
  field.remove();
  await user.keyboard("{Control>}b{/Control}");
  expect(screen.getByRole("button", { name: "Expand the sidebar" })).toBeDefined();
});

test("the sidebar names its groups and keeps Settings apart at the bottom", () => {
  viewport(1440);
  shell();
  const nav = screen.getByRole("navigation", { name: "Main navigation" });
  const work = within(nav).getByRole("list", { name: "Work" });
  expect(within(work).getAllByRole("link").map((link) => link.textContent)).toEqual(["Runs", "Inbox", "Studio", "Assets", "Templates"]);
  expect(within(within(nav).getByRole("list", { name: "Manage" })).queryByRole("link", { name: "Settings" })).toBeNull();
  expect(within(nav).getByRole("link", { name: "Settings" })).toBeDefined();
});

test("a collapsed row still names its page and its count", async () => {
  localStorage.setItem("thoth.sidebarCollapsed", "1");
  shell(undefined, undefined, 2);
  const nav = screen.getByRole("navigation", { name: "Main navigation" });
  expect(await within(nav).findByRole("link", { name: /^Inbox.*2 waiting$/ })).toBeDefined();
});

test("⌘K opens the palette; arrows and Enter go to a page", async () => {
  const onNavigate = mock((_path: string) => {});
  render(
    <LocaleProvider serverLocale="en">
      <CommandPalette
        pages={[
          { path: "/workflows", label: "Runs", icon: () => null },
          { path: "/usage", label: "Usage", icon: () => null },
        ]}
        projects={[{ project_id: "p1", name: "Haze watch", created_at: "", updated_at: "" }]}
        runs={[]}
        onNavigate={onNavigate}
        onProject={() => {}}
      />
    </LocaleProvider>,
  );
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }));
  });
  const input = screen.getByRole("textbox", { name: "Go to" });
  const user = userEvent.setup();
  await user.type(input, "{ArrowDown}{Enter}");
  expect(onNavigate).toHaveBeenCalledWith("/usage");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the palette filters, and says so when nothing matches", async () => {
  render(
    <LocaleProvider serverLocale="en">
      <CommandPalette pages={[]} projects={[]} runs={[]} onNavigate={() => {}} onProject={() => {}} />
    </LocaleProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Search runs, documents/ }));
  await user.type(screen.getByRole("textbox", { name: "Go to" }), "zzz");
  expect(screen.getByText("Nothing matches “zzz”.")).toBeDefined();
  await user.clear(screen.getByRole("textbox", { name: "Go to" }));
  await user.type(screen.getByRole("textbox", { name: "Go to" }), "language");
  expect(screen.getByRole("option", { name: "Switch language" })).toBeDefined();
});
