/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, render as rawRender, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { LocaleProvider } from "@/lib/locale";

const render = (ui: ReactElement) => rawRender(<LocaleProvider serverLocale="en">{ui}</LocaleProvider>);
import { ProxySection } from "./ProxySection";
import { SourceAccountsRequestError, type SourceAccountsClient, type SourceProxy } from "@/api/source-accounts";

const CHECKED = "2026-11-30T09:04:00Z";
const POOL: SourceProxy[] = [
  { id: "p1", scheme: "http", display: "proxy.thoth.local:8080", account_platform: "tiktok", account_label: "Cedar · backup",
    account_id: "a1", last_check_at: CHECKED, last_check_result: "auth_failed", last_check_source: "acquisition" },
  { id: "p2", scheme: "https", display: "eu-west.proxy.local:3128", account_platform: null, account_label: null,
    account_id: null, last_check_at: null, last_check_result: null, last_check_source: null },
];

function fakeClient() {
  return {
    importProxies: mock(async () => ({ added: 12, duplicates: 2, invalid_lines: [7] })),
    removeProxy: mock(async () => undefined),
    testProxy: mock(async () => ({ result: "ok", checked_at: CHECKED })),
    testAllProxies: mock(async () => POOL),
    replaceProxy: mock(async (id: string) => ({ ...POOL[0], id })),
  } as unknown as SourceAccountsClient & Record<string, ReturnType<typeof mock>>;
}

function section(client = fakeClient(), pool: SourceProxy[] = POOL, onChanged = mock(() => {})) {
  render(<ProxySection client={client} proxies={pool} onChanged={onChanged} importing={false} onImportingChange={() => {}} />);
  return { client, onChanged };
}

afterEach(cleanup);

test("lists the pool by host and port and blocks deleting an assigned proxy", async () => {
  const { client } = section();
  const table = await screen.findByRole("table");
  expect(within(table).getByText("TikTok · Cedar · backup")).toBeDefined();
  expect(within(table).getByText("Unassigned")).toBeDefined();
  const held = within(table).getByRole("button", { name: "Delete proxy 1, proxy.thoth.local:8080" }) as HTMLButtonElement;
  expect(held.title).toBe("Assigned to an account");
  expect(held.disabled).toBe(true);
  await userEvent.click(within(table).getByRole("button", { name: "Delete proxy 2, eu-west.proxy.local:3128" }));
  expect(client.removeProxy).not.toHaveBeenCalled();
  const confirm = await screen.findByRole("alertdialog");
  await userEvent.click(within(confirm).getByRole("button", { name: "Confirm delete" }));
  expect(client.removeProxy).toHaveBeenCalledWith("p2");
  expect(screen.getByText("2 proxies")).toBeDefined();
});

test("importing shows the summary by line number only", async () => {
  const client = fakeClient();
  render(<ProxySection client={client} proxies={POOL} onChanged={() => {}} importing onImportingChange={() => {}} />);
  const dialog = await screen.findByRole("dialog");
  await userEvent.type(within(dialog).getByLabelText("Proxy lines"), "http://u:secret@1.2.3.4:8080");
  await userEvent.click(within(dialog).getByRole("button", { name: "Import proxies" }));
  expect(await within(dialog).findByText("12 added, 2 duplicates skipped, 1 invalid line (line 7)")).toBeDefined();
  expect(client.importProxies).toHaveBeenCalledWith("http://u:secret@1.2.3.4:8080");
  expect(within(dialog).getByRole("button", { name: "Done" })).toBeDefined();
});

test("an empty pool invites an import", async () => {
  section(fakeClient(), []);
  expect(await screen.findByText("No proxies yet")).toBeDefined();
});

test("two proxies on the same host and port keep distinct delete labels", async () => {
  const twin = { ...POOL[1], id: "p3" };
  section(fakeClient(), [POOL[1], twin]);
  const table = await screen.findByRole("table");
  const names = within(table).getAllByRole("button", { name: /^Delete/ }).map((button) => button.getAttribute("aria-label"));
  expect(new Set(names).size).toBe(2);
});

test("each proxy shows its last test, and Test and Test all check again", async () => {
  const { client, onChanged } = section();
  const table = await screen.findByRole("table");
  expect(within(table).getByText(/Refused \(407\)/)).toBeDefined();
  expect(within(table).getByText("Not tested")).toBeDefined();
  await userEvent.click(within(table).getByRole("button", { name: "Test proxy 2, eu-west.proxy.local:3128" }));
  expect(client.testProxy).toHaveBeenCalledWith("p2");
  await userEvent.click(screen.getByRole("button", { name: "Test all" }));
  expect(client.testAllProxies).toHaveBeenCalled();
  expect(onChanged).toHaveBeenCalledTimes(2);
});

test("replacing credentials sends the new line and names a refusal", async () => {
  const client = fakeClient();
  (client.replaceProxy as unknown as ReturnType<typeof mock>).mockImplementationOnce(async () => { throw new SourceAccountsRequestError(409, "proxy_duplicate"); });
  section(client);
  await userEvent.click(await screen.findByRole("button", { name: "Replace credentials for proxy 1, proxy.thoth.local:8080" }));
  const dialog = await screen.findByRole("dialog");
  await userEvent.type(within(dialog).getByLabelText("Proxy line"), "http://u:new@9.9.9.9:9");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(await within(dialog).findByText("Another proxy already uses that address and login.")).toBeDefined();
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(client.replaceProxy).toHaveBeenLastCalledWith("p1", "http://u:new@9.9.9.9:9");
});
