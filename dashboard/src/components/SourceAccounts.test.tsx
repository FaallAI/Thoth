/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, render as rawRender, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { LocaleProvider } from "@/lib/locale";

const render = (ui: ReactElement) => rawRender(<LocaleProvider serverLocale="en">{ui}</LocaleProvider>);
import { SourceAccounts } from "./SourceAccounts";
import {
  SourceAccountsRequestError,
  type SourceAccount,
  type SourceAccountsClient,
  type SourceAccountsOverview,
  type SourceProxy,
} from "@/api/source-accounts";

const DAY = 86_400_000;
const NOW = Date.now();

function account(overrides: Partial<SourceAccount>): SourceAccount {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    platform: "tiktok",
    label: "Cedar · primary",
    status: "healthy",
    cooldown_until: null,
    last_used_at: null,
    last_outcome: null,
    success_count: 0,
    failure_count: 0,
    cookie_names: ["sessionid", "tt_csrf_token"],
    cookies_earliest_expiry: new Date(NOW + 12 * DAY).toISOString(),
    proxy_id: null,
    proxy_display: null,
    created_at: new Date(NOW).toISOString(),
    updated_at: new Date(NOW).toISOString(),
    locale: "id-ID",
    timezone: "Asia/Jakarta",
    fingerprint_set: false,
    uses_today: 3,
    cooldown_started_at: null,
    proxy_failing: false,
    ...overrides,
  };
}

const ROWS = [
  account({}),
  account({ id: "00000000-0000-0000-0000-000000000002", label: "Cedar · backup", status: "cooldown",
    cooldown_until: new Date(NOW + 3_600_000).toISOString(), proxy_id: "p1", proxy_display: "proxy.thoth.local:8080" }),
  account({ id: "00000000-0000-0000-0000-000000000003", label: "Archive login", status: "expired" }),
];

function overview(available = true, accounts = ROWS, mode: "anonymous" | "fallback" | "always" = "fallback"): SourceAccountsOverview {
  return {
    available,
    platforms: ["tiktok", "threads", "instagram", "x", "youtube"].map((platform) => {
      const mine = accounts.filter((row) => row.platform === platform);
      const count = (status: string) => mine.filter((row) => row.status === status).length;
      return {
        platform: platform as SourceAccount["platform"],
        mode,
        min_spacing_seconds: 60,
        daily_budget: 40,
        engine: "patchright" as const,
        operator_reserve_percent: 50,
        counts: { healthy: count("healthy"), cooldown: count("cooldown"), expired: count("expired"), disabled: count("disabled") },
        accounts: mine,
      };
    }),
  };
}

function fakeClient(state: SourceAccountsOverview = overview()): SourceAccountsClient & Record<string, ReturnType<typeof mock>> {
  return {
    overview: mock(async () => state),
    setPolicy: mock(async (_platform, policy) => policy),
    validate: mock(async (_platform, cookies: string) => cookies.includes("sessionid")
      ? { valid: true, count: 1, names: ["sessionid"], earliest_expiry: "2030-01-01T00:00:00Z", error: null, missing: [] }
      : { valid: false, count: 0, names: [], earliest_expiry: null, error: "missing_required_cookie", missing: ["sessionid"] }),
    create: mock(async (request) => account({ label: request.label })),
    reimport: mock(async (id: string) => account({ id })),
    update: mock(async (id: string, update) => account({ id, ...(update.label ? { label: update.label } : {}),
      ...(update.disabled ? { status: "disabled" } : {}) })),
    remove: mock(async () => undefined),
    test: mock(async (id: string) => ({ result: "valid", account: account({ id }) })),
    proxies: mock(async () => []),
    importProxies: mock(async () => ({ added: 0, duplicates: 0, invalid_lines: [] })),
    removeProxy: mock(async () => undefined),
  } as never;
}

afterEach(cleanup);

/** Opens a row's menu and picks one of its actions. */
async function pick(label: string, action: string) {
  await userEvent.click(screen.getByRole("button", { name: `More actions for ${label}` }));
  await userEvent.click(await screen.findByRole("menuitem", { name: `${action} ${label}` }));
}

test("shows the platform's access, counts, and accounts without any cookie value", async () => {
  render(<SourceAccounts client={fakeClient()} />);
  expect(await screen.findByText("Cedar · primary")).toBeDefined();
  const tiktok = screen.getByRole("region", { name: "TikTok" });
  expect(within(tiktok).getByRole("radio", { name: "When signed out fails", checked: true })).toBeDefined();
  const table = within(tiktok).getByRole("table");
  // The column header and the cooling account's health both read "Cooldown".
  expect(within(table).getAllByText("Cooldown")).toHaveLength(2);
  expect(within(table).getByText("Needs login")).toBeDefined();
  const proxyOf = (label: string) =>
    (within(table).getByRole("combobox", { name: `Proxy for ${label}` }) as HTMLSelectElement).value;
  expect([proxyOf("Cedar · primary"), proxyOf("Cedar · backup"), proxyOf("Archive login")]).toEqual(["", "p1", ""]);
  expect(within(table).getByText("proxy.thoth.local:8080")).toBeDefined();
  expect(within(table).getAllByText("In 12 days").length).toBe(3);
  expect(screen.getByText("3 accounts")).toBeDefined();
});

test("changing the access mode saves the platform's policy", async () => {
  const client = fakeClient();
  render(<SourceAccounts client={client} />);
  const tiktok = await screen.findByRole("region", { name: "TikTok" });
  await userEvent.click(within(tiktok).getByRole("radio", { name: "Always" }));
  expect(client.setPolicy).toHaveBeenCalledWith("tiktok", { mode: "always", min_spacing_seconds: 60, daily_budget: 40, engine: "patchright" });
});

test("an unavailable server explains itself and disables adding", async () => {
  render(<SourceAccounts client={fakeClient(overview(false, []))} />);
  expect(await screen.findByText(/not configured on this server/)).toBeDefined();
  expect((screen.getByRole("button", { name: "Add TikTok account" }) as HTMLButtonElement).disabled).toBe(true);
});

test("an empty platform invites an import, and no healthy account warns", async () => {
  render(<SourceAccounts client={fakeClient()} />);
  const threads = await screen.findByRole("region", { name: "Threads" });
  expect(within(threads).getByText("No Threads accounts yet")).toBeDefined();
  expect(within(threads).getByText(/No healthy account. Acquisition on Threads runs anonymously/)).toBeDefined();
});

test("testing a session reports the verdict", async () => {
  const client = fakeClient();
  render(<SourceAccounts client={client} />);
  await screen.findByText("Cedar · primary");
  await userEvent.click(screen.getByRole("button", { name: "Test session for Cedar · primary" }));
  expect(await screen.findByText("Cedar · primary: Session valid")).toBeDefined();
  expect(client.test).toHaveBeenCalledWith(ROWS[0].id);
});

test("adding an account validates the export before it can be imported", async () => {
  const client = fakeClient();
  render(<SourceAccounts client={client} />);
  await screen.findByText("Cedar · primary");
  await userEvent.click(screen.getByRole("button", { name: "Add TikTok account" }));
  const dialog = await screen.findByRole("dialog");
  await userEvent.type(within(dialog).getByLabelText("Account label"), "Cedar · new");
  await userEvent.click(within(dialog).getByRole("radio", { name: "Paste" }));
  const importButton = within(dialog).getByRole("button", { name: "Import account" }) as HTMLButtonElement;
  await userEvent.type(within(dialog).getByLabelText("Cookie export"), "no login here");
  expect(await within(dialog).findByText(/Missing sessionid/)).toBeDefined();
  expect(importButton.disabled).toBe(true);
  await userEvent.clear(within(dialog).getByLabelText("Cookie export"));
  await userEvent.type(within(dialog).getByLabelText("Cookie export"), ".tiktok.com sessionid secret");
  expect(await within(dialog).findByText(/Found 1 cookie: sessionid/)).toBeDefined();
  await waitFor(() => expect(importButton.disabled).toBe(false));
  await userEvent.click(importButton);
  expect(client.create).toHaveBeenCalledWith({
    platform: "tiktok", label: "Cedar · new", cookies: ".tiktok.com sessionid secret", proxy_id: null,
  });
});

test("a refused import names what is missing, never the server's words", async () => {
  const client = fakeClient();
  (client.create as unknown as ReturnType<typeof mock>).mockImplementation(async () => {
    throw new SourceAccountsRequestError(409, "label_taken");
  });
  render(<SourceAccounts client={client} />);
  await screen.findByText("Cedar · primary");
  await userEvent.click(screen.getByRole("button", { name: "Add TikTok account" }));
  const dialog = await screen.findByRole("dialog");
  await userEvent.type(within(dialog).getByLabelText("Account label"), "Cedar · primary");
  await userEvent.click(within(dialog).getByRole("radio", { name: "Paste" }));
  await userEvent.type(within(dialog).getByLabelText("Cookie export"), "sessionid");
  await waitFor(() => expect((within(dialog).getByRole("button", { name: "Import account" }) as HTMLButtonElement).disabled).toBe(false));
  await userEvent.click(within(dialog).getByRole("button", { name: "Import account" }));
  expect(await within(dialog).findByText("Another account on this platform already uses that label.")).toBeDefined();
});

test("editing renames, disables, and deletes with a confirmation", async () => {
  const client = fakeClient();
  render(<SourceAccounts client={client} />);
  await screen.findByText("Cedar · primary");
  await pick("Cedar · primary", "Edit");
  let dialog = await screen.findByRole("dialog");
  const label = within(dialog).getByLabelText("Account label");
  await userEvent.clear(label);
  await userEvent.type(label, "Renamed");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
  expect(client.update).toHaveBeenCalledWith(ROWS[0].id, { label: "Renamed", proxy_id: null });

  await pick("Cedar · primary", "Edit");
  dialog = await screen.findByRole("dialog");
  await userEvent.click(within(dialog).getByRole("button", { name: "Disable account" }));
  expect(client.update).toHaveBeenCalledWith(ROWS[0].id, { disabled: true });

  await pick("Cedar · primary", "Edit");
  dialog = await screen.findByRole("dialog");
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  expect(client.remove).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete account" }));
  expect(client.remove).toHaveBeenCalledWith(ROWS[0].id);
});

test("the proxy pool sits on the same page and a failing proxy raises a banner", async () => {
  const failing = [{ ...(POOL as unknown as SourceProxy[])[1], last_check_result: "auth_failed", last_check_at: new Date(NOW).toISOString() }];
  const client = fakeClient();
  client.proxies = mock(async () => failing) as never;
  render(<SourceAccounts client={client} />);
  expect(await screen.findByRole("region", { name: "Proxy pool" })).toBeDefined();
  const banner = await screen.findByText(/A proxy failed its last test/);
  expect(within(banner).getByRole("link", { name: "See proxies" }).getAttribute("href")).toBe("#proxies");
});

test("no banner while every proxy passes or is untested", async () => {
  render(<SourceAccounts client={poolClient()} />);
  expect(await screen.findByRole("region", { name: "Proxy pool" })).toBeDefined();
  expect(screen.queryByText(/A proxy failed its last test/)).toBeNull();
});

test("every row action names its account", async () => {
  render(<SourceAccounts client={fakeClient()} />);
  await screen.findByText("Cedar · backup");
  expect(screen.getByRole("button", { name: "Test session for Cedar · backup" })).toBeDefined();
  await userEvent.click(screen.getByRole("button", { name: "More actions for Cedar · backup" }));
  for (const name of ["Re-import cookies for", "Edit", "Disable", "Delete"]) {
    expect(await screen.findByRole("menuitem", { name: `${name} Cedar · backup` })).toBeDefined();
  }
});

test("an account whose cooldown has passed counts as usable, so no warning shows", async () => {
  const rested = account({ status: "cooldown", cooldown_until: new Date(NOW - 60_000).toISOString() });
  render(<SourceAccounts client={fakeClient(overview(true, [rested]))} />);
  await screen.findByText("Cedar · primary");
  const tiktok = screen.getByRole("region", { name: "TikTok" });
  expect(within(tiktok).queryByText(/No healthy account/) === null).toBe(true);
});

test("the re-import dialog starts clean for each account", async () => {
  const client = fakeClient();
  (client.reimport as unknown as ReturnType<typeof mock>).mockImplementation(async () => {
    throw new SourceAccountsRequestError(409, "label_taken");
  });
  render(<SourceAccounts client={client} />);
  await screen.findByText("Cedar · primary");
  await pick("Cedar · primary", "Re-import cookies for");
  let dialog = await screen.findByRole("dialog");
  await userEvent.click(within(dialog).getByRole("radio", { name: "Paste" }));
  await userEvent.type(within(dialog).getByLabelText("Cookie export"), "sessionid");
  await waitFor(() => expect((within(dialog).getByRole("button", { name: "Replace cookies" }) as HTMLButtonElement).disabled).toBe(false));
  await userEvent.click(within(dialog).getByRole("button", { name: "Replace cookies" }));
  expect(await within(dialog).findByRole("alert")).toBeDefined();
  await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await pick("Cedar · backup", "Re-import cookies for");
  dialog = await screen.findByRole("dialog");
  expect(within(dialog).queryByRole("alert") === null).toBe(true);
});

test("editing an account keeps showing its proxy when the pool list lacks it", async () => {
  render(<SourceAccounts client={fakeClient()} />);
  await screen.findByText("Cedar · backup");
  await pick("Cedar · backup", "Edit");
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("combobox", { name: "Proxy" }).textContent).toContain("proxy.thoth.local:8080");
});

test("arrow keys move the access mode like a radio group", async () => {
  const client = fakeClient();
  render(<SourceAccounts client={client} />);
  const tiktok = await screen.findByRole("region", { name: "TikTok" });
  const checked = within(tiktok).getByRole("radio", { name: "When signed out fails", checked: true });
  const modes = within(tiktok).getByRole("radiogroup", { name: "Use an account" });
  expect(within(modes).getAllByRole("radio").map((radio) => (radio as HTMLElement).tabIndex)).toEqual([-1, 0, -1]);
  checked.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(client.setPolicy).toHaveBeenCalledWith("tiktok", { mode: "always", min_spacing_seconds: 60, daily_budget: 40, engine: "patchright" });
  await userEvent.keyboard("{ArrowLeft}");
  expect(client.setPolicy).toHaveBeenCalledWith("tiktok", { mode: "anonymous", min_spacing_seconds: 60, daily_budget: 40, engine: "patchright" });
});

test("the access card saves the daily budget and the engine", async () => {
  const client = fakeClient();
  render(<SourceAccounts client={client} />);
  const tiktok = await screen.findByRole("region", { name: "TikTok" });
  await userEvent.click(within(tiktok).getByRole("button", { name: "More settings" }));
  expect(within(tiktok).getByLabelText("Daily budget")).toBeDefined();
  expect(within(tiktok).queryByRole("radiogroup", { name: "Browser engine" }) === null).toBe(true);
  const instagram = screen.getByRole("region", { name: "Instagram" });
  await userEvent.click(within(instagram).getByRole("button", { name: "More settings" }));
  const budget = within(instagram).getByLabelText("Daily budget");
  expect((budget as HTMLInputElement).value).toBe("40");
  expect(within(instagram).getByText(/0 means unlimited/)).toBeDefined();
  await userEvent.clear(budget);
  await userEvent.type(budget, "15{Enter}");
  expect(client.setPolicy).toHaveBeenCalledWith("instagram",
    { mode: "fallback", min_spacing_seconds: 60, daily_budget: 15, engine: "patchright" });
  expect(within(instagram).getByRole("radio", { name: "patchright", checked: true })).toBeDefined();
  await userEvent.click(within(instagram).getByRole("radio", { name: "camoufox" }));
  expect(client.setPolicy).toHaveBeenCalledWith("instagram",
    { mode: "fallback", min_spacing_seconds: 60, daily_budget: 40, engine: "camoufox" });
});

test("an out-of-range budget is never sent", async () => {
  const client = fakeClient();
  render(<SourceAccounts client={client} />);
  const tiktok = await screen.findByRole("region", { name: "TikTok" });
  await userEvent.click(within(tiktok).getByRole("button", { name: "More settings" }));
  const budget = within(tiktok).getByLabelText("Daily budget");
  await userEvent.clear(budget);
  await userEvent.type(budget, "100001{Enter}");
  expect(budget.getAttribute("aria-invalid")).toBe("true");
  expect(client.setPolicy).not.toHaveBeenCalled();
});

test("the table shows today's uses against the budget", async () => {
  render(<SourceAccounts client={fakeClient()} />);
  const table = await screen.findByRole("table");
  expect(within(table).getByRole("columnheader", { name: "Leases today" })).toBeDefined();
  expect(within(table).getAllByText("3 / 40").length).toBe(3);
});

test("editing sends a changed locale and timezone", async () => {
  const client = fakeClient();
  render(<SourceAccounts client={client} />);
  await screen.findByText("Cedar · primary");
  await pick("Cedar · primary", "Edit");
  const dialog = await screen.findByRole("dialog");
  const locale = within(dialog).getByLabelText("Locale");
  const timezone = within(dialog).getByLabelText("Timezone");
  expect([(locale as HTMLInputElement).value, (timezone as HTMLInputElement).value]).toEqual(["id-ID", "Asia/Jakarta"]);
  await userEvent.clear(locale);
  await userEvent.type(locale, "en-US");
  await userEvent.clear(timezone);
  await userEvent.type(timezone, "Asia/Makassar");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
  expect(client.update).toHaveBeenCalledWith(ROWS[0].id,
    { label: "Cedar · primary", proxy_id: null, locale: "en-US", timezone: "Asia/Makassar" });
});

test("resetting the device fingerprint asks first", async () => {
  const client = fakeClient();
  render(<SourceAccounts client={client} />);
  await screen.findByText("Cedar · primary");
  await pick("Cedar · primary", "Edit");
  const dialog = await screen.findByRole("dialog");
  await userEvent.click(within(dialog).getByRole("button", { name: "Reset device fingerprint" }));
  expect(client.update).not.toHaveBeenCalled();
  expect(within(dialog).getByText(/its next lease shows the platform a new device/)).toBeDefined();
  await userEvent.click(within(dialog).getByRole("button", { name: "Confirm reset" }));
  expect(client.update).toHaveBeenCalledWith(ROWS[0].id, { reset_fingerprint: true });
});

test("a row counts its cooldown down and names its last outcome, in the chosen language", async () => {
  const cooling = account({
    status: "cooldown",
    cooldown_until: new Date(Date.now() + 2 * 3_600_000).toISOString(),
    last_outcome: "rate_limited",
    last_used_at: new Date(NOW).toISOString(),
  });
  rawRender(
    <LocaleProvider serverLocale="id">
      <SourceAccounts client={fakeClient(overview(true, [cooling]))} />
    </LocaleProvider>,
  );
  const table = await screen.findByRole("table");
  expect(within(table).getByText(/^(1:59:5\d|2:00:00)$/)).toBeDefined();
  expect(within(table).getByText(/^Dibatasi · /)).toBeDefined();
  expect(within(table).getByText("3 / 40")).toBeDefined();
});

// ---- Accounts page full management (spec 2026-11-30) ----

const POOL = [
  { id: "p1", scheme: "http", display: "proxy.thoth.local:8080", account_platform: "tiktok", account_label: "Cedar · backup",
    account_id: ROWS[1].id, last_check_at: null, last_check_result: null, last_check_source: null },
  { id: "p2", scheme: "http", display: "gw.example:10000", account_platform: null, account_label: null,
    account_id: null, last_check_at: null, last_check_result: null, last_check_source: null },
] as never;

function poolClient(state: SourceAccountsOverview = overview()) {
  const client = fakeClient(state);
  client.proxies = mock(async () => POOL);
  client.releaseCooldown = mock(async (id: string) => account({ id }));
  return client;
}

test("every platform has its own card with its accounts and its own add button", async () => {
  render(<SourceAccounts client={fakeClient()} />);
  const tiktok = await screen.findByRole("region", { name: "TikTok" });
  expect(within(tiktok).getByText("Cedar · primary")).toBeDefined();
  const instagram = screen.getByRole("region", { name: "Instagram" });
  expect(within(instagram).queryByText("Cedar · primary")).toBeNull();
  await userEvent.click(within(instagram).getByRole("button", { name: "Add Instagram account" }));
  expect(within(await screen.findByRole("dialog")).getAllByText("Instagram").length).toBeGreaterThan(0);
});

test("the mode reads in plain words and the engine and budget wait behind More", async () => {
  render(<SourceAccounts client={fakeClient()} />);
  const tiktok = await screen.findByRole("region", { name: "TikTok" });
  expect(within(tiktok).getByRole("radio", { name: "When signed out fails", checked: true })).toBeDefined();
  expect(within(tiktok).queryByLabelText("Daily budget")).toBeNull();
  await userEvent.click(within(tiktok).getByRole("button", { name: "More settings" }));
  expect(within(tiktok).getByLabelText("Daily budget")).toBeDefined();
});

test("a row assigns a free proxy and unassigns it again", async () => {
  const client = poolClient();
  render(<SourceAccounts client={client} />);
  const select = await screen.findByRole("combobox", { name: "Proxy for Cedar · primary" });
  await waitFor(() => expect(within(select).getByRole("option", { name: /gw.example:10000/ })).toBeDefined());
  await userEvent.selectOptions(select, "p2");
  expect(client.update).toHaveBeenCalledWith(ROWS[0].id, { proxy_id: "p2" });
  const held = screen.getByRole("combobox", { name: "Proxy for Cedar · backup" });
  await userEvent.selectOptions(held, "");
  expect(client.update).toHaveBeenCalledWith(ROWS[1].id, { proxy_id: null });
});

test("restores the old proxy when assignment fails", async () => {
  const client = poolClient();
  client.update = mock(async () => { throw new SourceAccountsRequestError(409, "proxy_in_use"); });
  render(<SourceAccounts client={client} />);
  const select = await screen.findByRole("combobox", { name: "Proxy for Cedar · backup" }) as HTMLSelectElement;
  await waitFor(() => expect(within(select).getByRole("option", { name: /gw.example:10000/ })).toBeDefined());
  await userEvent.selectOptions(select, "p2");
  expect(await screen.findByText("That proxy already serves another account.")).toBeDefined();
  expect(select.value).toBe("p1");
});

test("a row whose proxy fails says so beside its status", async () => {
  const failing = account({ proxy_failing: true, proxy_id: "p1", proxy_display: "proxy.thoth.local:8080" });
  render(<SourceAccounts client={fakeClient(overview(true, [failing]))} />);
  expect(await screen.findByText("Proxy failing")).toBeDefined();
});

test("a cooldown shows its reason and release asks first only after a platform block", async () => {
  const blocked = account({ status: "cooldown", last_outcome: "blocked", label: "Blocked one",
    cooldown_until: new Date(NOW + 3_600_000).toISOString(), cooldown_started_at: "2026-11-28T10:00:00Z" });
  const limited = account({ id: "00000000-0000-0000-0000-000000000009", status: "cooldown", last_outcome: "rate_limited",
    label: "Limited one", cooldown_until: new Date(NOW + 3_600_000).toISOString() });
  const client = poolClient(overview(true, [blocked, limited]));
  render(<SourceAccounts client={client} />);
  expect(await screen.findByText(/Blocked by TikTok/)).toBeDefined();
  await userEvent.click(screen.getByRole("button", { name: "Release cooldown for Limited one" }));
  expect(client.releaseCooldown).toHaveBeenCalledWith(limited.id);
  await userEvent.click(screen.getByRole("button", { name: "Release cooldown for Blocked one" }));
  const confirm = await screen.findByRole("alertdialog");
  expect(within(confirm).getByText(/TikTok blocked Blocked one/)).toBeDefined();
  expect(client.releaseCooldown).toHaveBeenCalledTimes(1);
  await userEvent.click(within(confirm).getByRole("button", { name: "Release anyway" }));
  expect(client.releaseCooldown).toHaveBeenCalledWith(blocked.id);
});

test("the more menu disables an account and deletes it after a confirmation", async () => {
  const client = fakeClient();
  render(<SourceAccounts client={client} />);
  await screen.findByText("Cedar · primary");
  await pick("Cedar · primary", "Disable");
  expect(client.update).toHaveBeenCalledWith(ROWS[0].id, { disabled: true });
  await pick("Cedar · primary", "Delete");
  const confirm = await screen.findByRole("alertdialog");
  expect(within(confirm).getByText(/Delete Cedar · primary\?/)).toBeDefined();
  expect(client.remove).not.toHaveBeenCalled();
  await userEvent.click(within(confirm).getByRole("button", { name: "Delete account" }));
  expect(client.remove).toHaveBeenCalledWith(ROWS[0].id);
});

test("the proxy dropdown also opens the proxy import", async () => {
  render(<SourceAccounts client={poolClient()} />);
  const select = await screen.findByRole("combobox", { name: "Proxy for Cedar · primary" }) as HTMLSelectElement;
  await userEvent.selectOptions(select, "__import__");
  expect(within(await screen.findByRole("dialog")).getByLabelText("Proxy lines")).toBeDefined();
  expect(select.value).toBe("");
});

test("the proxy picker and the countdown stay on narrow screens", async () => {
  render(<SourceAccounts client={fakeClient()} />);
  const select = await screen.findByRole("combobox", { name: "Proxy for Cedar · backup" });
  expect(select.closest("td")!.className).not.toMatch(/max-\w+:hidden/);
  expect(select.closest("td")?.dataset.label).toBe("Proxy");
  const clock = within(select.closest("tr")!).getByText(/^\d+:\d\d(:\d\d)?$/);
  expect(clock.className).not.toMatch(/max-\w+:hidden/);
  expect(clock.getAttribute("data-label")).toBe("Cooldown");
});

test("the row menu closes with Escape and returns focus", async () => {
  render(<SourceAccounts client={fakeClient()} />);
  const trigger = await screen.findByRole("button", { name: "More actions for Cedar · primary" });
  await userEvent.click(trigger);
  expect(await screen.findByRole("menu")).toBeDefined();
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(document.activeElement).toBe(trigger);
  await pick("Cedar · primary", "Disable");
  expect(await screen.findByText("Cedar · primary was disabled.")).toBeDefined();
});

test("the page shows it is loading, and a failed load can be retried", async () => {
  const client = fakeClient();
  (client.overview as unknown as ReturnType<typeof mock>).mockImplementationOnce(async () => { throw new Error("503"); });
  render(<SourceAccounts client={client} />);
  expect(screen.getByRole("status", { name: "Loading…" })).toBeDefined();
  await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Cedar · primary")).toBeDefined();
  expect(screen.queryByRole("alert")).toBeNull();
});
