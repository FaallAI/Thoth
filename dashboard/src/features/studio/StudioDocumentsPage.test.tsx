/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes, useParams } from "react-router";

import type { EditDocumentListItem, WorkflowRun } from "@/api/control-plane";
import { LocaleProvider } from "@/lib/locale";

import { StudioDocumentsPage, Thumbnail, type DocumentsClient } from "./StudioDocumentsPage";

afterEach(cleanup);

function Opened() {
  const { projectId, documentId } = useParams();
  return <p>{`studio ${projectId} ${documentId}`}</p>;
}

function Runs() {
  return <p>runs page</p>;
}

const doc = (id: string, fields: Partial<EditDocumentListItem> = {}): EditDocumentListItem => ({
  document_id: id,
  revision: 1,
  updated_at: "2026-10-27T08:00:00Z",
  label: id,
  imported: false,
  state: "draft",
  source_has_post_card: false,
  ...fields,
});

const finished = (id: string, title: string): WorkflowRun => ({
  workflow_id: id,
  project_id: "p1",
  source: { display_url: `https://x.com/a/status/${id}`, platform: "x" },
  status: "succeeded",
  history_expired: false,
  artifact_count: 2,
  created_at: "2026-10-27T07:00:00Z",
  updated_at: "2026-10-27T07:30:00Z",
  title,
  has_post_card: false,
});

function client(items: EditDocumentListItem[], runs: WorkflowRun[] = [finished("wf_1", "Kabut asap")]) {
  return {
    listEditDocuments: mock(async (_project: string, _cursor?: string) => ({ items, next_cursor: null as string | null })),
    createBlankDocument: mock(async () => ({ document_id: "edoc_blank" }) as never),
    listRuns: mock(async () => ({ items: runs, next_cursor: null })),
    cardUrl: mock((workflowId: string, card: string) => `/cards/${workflowId}/${card}`),
    inspectWorkflowStudioImport: mock(async () => ({ project_id: "p1", source_key: "k".repeat(64), items: [], drafts: [], more_drafts: false })),
    openWorkflowInStudio: mock(async (_project: string, _workflow: string, _key: string) => ({ draft: { document_id: "edoc_new" }, items: [] }) as never),
    getStudioImportInventory: mock(async () => ({ items: [] }) as never),
  } satisfies DocumentsClient;
}

/** The document cards: links into a draft, not the page's other links. */
const cards = () => screen.getAllByRole("link").filter((link) => link.getAttribute("href")?.startsWith("/studio/p1/"));

function show(fake: DocumentsClient, locale: "en" | "id" = "en", projectId = "p1"): ReactElement {
  return (
    <LocaleProvider serverLocale={locale}>
      <MemoryRouter initialEntries={["/studio"]}>
        <Routes>
          <Route path="/studio" element={<StudioDocumentsPage client={fake} projectId={projectId} />} />
          <Route path="/studio/:projectId/:documentId" element={<Opened />} />
          <Route path="/workflows" element={<Runs />} />
        </Routes>
      </MemoryRouter>
    </LocaleProvider>
  );
}

test("each document card shows its state, source run, revision and opens by URL", async () => {
  const fake = client([
    doc("edoc_1", {
      label: "Kabut asap Kalteng",
      revision: 4,
      state: "rendering",
      render_percent: 62,
      source_workflow_id: "wf_1",
      source_platform: "x",
      source_owner_handle: "namelesid",
      source_has_post_card: true,
    }),
  ]);
  render(show(fake));

  const card = await screen.findByRole("link", { name: /Kabut asap Kalteng/ });
  expect(within(card).getByText("Rendering 62%")).toBeDefined();
  expect(card.textContent).toContain("from run · X · @namelesid");
  expect(card.textContent).toContain("Rev 4");
  // The picture is the run's post card; a card the browser cannot load falls back to a plain panel.
  expect(fake.cardUrl).toHaveBeenCalledWith("wf_1", "post");
  await userEvent.setup().click(card);
  expect(await screen.findByText("studio p1 edoc_1")).toBeDefined();
});

test("a filtered partial page keeps the search through a pagination retry", async () => {
  const fake = client([doc("First")]);
  fake.listEditDocuments.mockResolvedValueOnce({ items: [doc("First")], next_cursor: "p2" })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ items: [doc("Second")], next_cursor: null });
  render(show(fake));
  const user = userEvent.setup();
  await screen.findByRole("link", { name: "First" });
  await user.type(screen.getByRole("searchbox"), "Second");
  expect(screen.queryByText("No documents match.")).toBeNull();
  expect(screen.getByText("No matches on the loaded pages yet.")).toBeDefined();
  const more = await screen.findByRole("button", { name: "Search next page" });
  await user.click(more);
  await screen.findByRole("alert");
  await user.click(more);
  await screen.findByRole("link", { name: "Second" });
  expect(fake.listEditDocuments.mock.calls.slice(1)).toEqual([["p1", "p2"], ["p1", "p2"]]);
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(cards()).toHaveLength(2);
});

test("a draft with no source run shows no source line and no picture", async () => {
  const fake = client([doc("edoc_1", { label: "Untitled video" })]);
  render(show(fake));

  const card = await screen.findByRole("link", { name: /Untitled video/ });
  expect(card.textContent).not.toContain("from run");
  expect(card.querySelector("img")).toBeNull();
  expect(within(card).getByText("Draft")).toBeDefined();
  expect(fake.cardUrl).not.toHaveBeenCalled();
});

test("the state tabs and the search narrow the documents", async () => {
  const fake = client([
    doc("edoc_a", { label: "Kabut asap", state: "draft" }),
    doc("edoc_b", { label: "Hotspot map", state: "rendered" }),
    doc("edoc_c", { label: "Free masks", state: "in_review", source_owner_handle: "warga.plk", source_workflow_id: "wf_c" }),
  ]);
  render(show(fake));
  const user = userEvent.setup();
  await screen.findByRole("link", { name: /Kabut asap/ });

  await user.click(screen.getByRole("radio", { name: "Rendered" }));
  expect(cards().map((link) => link.getAttribute("aria-label"))).toEqual(["Hotspot map"]);

  await user.click(screen.getByRole("radio", { name: "All" }));
  await user.type(screen.getByRole("searchbox", { name: "Search documents" }), "warga");
  expect(cards().map((link) => link.getAttribute("aria-label"))).toEqual(["Free masks"]);

  await user.clear(screen.getByRole("searchbox", { name: "Search documents" }));
  await user.type(screen.getByRole("searchbox", { name: "Search documents" }), "nothing like it");
  expect(screen.getByText("No documents match.")).toBeDefined();
});

test("an empty first page with more to come is not called empty, and page two fills it", async () => {
  const fake = client([]);
  fake.listEditDocuments = mock(async (_project: string, cursor?: string) =>
    cursor ? { items: [doc("edoc_b", { label: "On page two" })], next_cursor: null } : { items: [], next_cursor: "c1" },
  );
  render(show(fake));

  await userEvent.setup().click(await screen.findByRole("button", { name: "Load more" }));
  expect(screen.queryByText("Finish a run, then open it in Studio.")).toBeNull();
  expect(await screen.findByRole("link", { name: "On page two" })).toBeDefined();
});

test("the state and the search survive paging, and an exhausted search says so", async () => {
  const fake = client([]);
  fake.listEditDocuments = mock(async (_project: string, cursor?: string) =>
    cursor ? { items: [doc("edoc_c", { label: "Harbor later", state: "draft" })], next_cursor: null }
      : { items: [doc("edoc_a", { label: "Harbor review", state: "in_review" })], next_cursor: "c1" },
  );
  render(show(fake));
  const user = userEvent.setup();
  await screen.findByRole("link", { name: "Harbor review" });
  await user.click(screen.getByRole("radio", { name: "Draft" }));
  await user.type(screen.getByRole("searchbox", { name: "Search documents" }), "harbor");

  await user.click(screen.getByRole("button", { name: "Search next page" }));
  expect(await screen.findByRole("link", { name: "Harbor later" })).toBeDefined();
  expect(screen.getByRole("radio", { name: "Draft" }).getAttribute("aria-checked")).toBe("true");
  expect((screen.getByRole("searchbox", { name: "Search documents" }) as HTMLInputElement).value).toBe("harbor");

  await user.clear(screen.getByRole("searchbox", { name: "Search documents" }));
  await user.type(screen.getByRole("searchbox", { name: "Search documents" }), "nowhere");
  expect(screen.getByText("No documents match.")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Search next page" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(cards()).toHaveLength(2);
  expect(screen.getByRole("radio", { name: "All" }).getAttribute("aria-checked")).toBe("true");
});

test("a page that arrives after a project switch stays out of the new project's list", async () => {
  const late: { resolve: (value: { items: EditDocumentListItem[]; next_cursor: null }) => void } = { resolve: () => {} };
  const fake = client([]);
  fake.listEditDocuments = mock(async (project: string, cursor?: string) => {
    if (project === "p2") return { items: [doc("edoc_p2", { label: "Second project" })], next_cursor: null };
    if (cursor) return new Promise<{ items: EditDocumentListItem[]; next_cursor: null }>((resolve) => { late.resolve = resolve; });
    return { items: [doc("edoc_p1", { label: "First project" })], next_cursor: "c1" as string | null };
  });
  const view = render(show(fake));
  await userEvent.setup().click(await screen.findByRole("button", { name: "Load more" }));
  view.rerender(show(fake, "en", "p2"));
  expect(await screen.findByRole("link", { name: "Second project" })).toBeDefined();
  late.resolve({ items: [doc("edoc_late", { label: "Late from p1" })], next_cursor: null });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByRole("link", { name: "Late from p1" })).toBeNull();
  expect(screen.queryByRole("link", { name: "First project" })).toBeNull();
});

test("an empty project says how to start and leads to the runs", async () => {
  render(show(client([])));

  expect(await screen.findByText("Finish a run, then open it in Studio.")).toBeDefined();
  await userEvent.setup().click(screen.getByRole("button", { name: "Go to runs" }));
  expect(await screen.findByText("runs page")).toBeDefined();
});

test("more documents load on request", async () => {
  const fake = client([]);
  fake.listEditDocuments = mock(async (_project: string, cursor?: string) =>
    cursor ? { items: [doc("edoc_b")], next_cursor: null } : { items: [doc("edoc_a")], next_cursor: "c1" },
  );
  render(show(fake));

  await userEvent.setup().click(await screen.findByRole("button", { name: "Load more" }));
  expect(await screen.findByRole("link", { name: "edoc_b" })).toBeDefined();
});

test("Blank creates a document and opens it", async () => {
  const fake = client([]);
  render(show(fake));

  await userEvent.setup().click(await screen.findByRole("button", { name: "Blank" }));
  expect(await screen.findByText("studio p1 edoc_blank")).toBeDefined();
  expect(fake.createBlankDocument).toHaveBeenCalledWith("p1");
});

test("New from a run lists finished runs and opens the chosen one in Studio", async () => {
  const fake = client([], [finished("wf_1", "Hotspot map"), finished("wf_2", "Free masks")]);
  render(show(fake));
  const user = userEvent.setup();

  await user.click(await screen.findByRole("button", { name: "New from a run" }));
  const dialog = await screen.findByRole("dialog", { name: "New from a run" });
  expect(fake.listRuns).toHaveBeenCalledWith({ projectId: "p1", status: ["succeeded"], q: undefined });
  await user.click(within(dialog).getByRole("radio", { name: /Free masks/ }));
  await user.click(within(dialog).getByRole("button", { name: "Open in Studio" }));

  expect(await screen.findByText("studio p1 edoc_new")).toBeDefined();
  expect(fake.openWorkflowInStudio.mock.calls[0]?.slice(0, 2)).toEqual(["p1", "wf_2"]);
});

test("runs that cannot load are not called missing, and load on a retry", async () => {
  const api = client([]);
  render(show(api));
  await waitFor(() => expect((screen.getByRole("button", { name: "New from a run" }) as HTMLButtonElement).disabled).toBe(false));
  const listed = api.listRuns;
  api.listRuns = (async () => { throw new Error("503"); }) as never;
  await userEvent.setup().click(screen.getByRole("button", { name: "New from a run" }));
  const dialog = await screen.findByRole("dialog");
  expect((await within(dialog).findByRole("alert")).textContent).toContain("Runs could not be loaded.");

  api.listRuns = listed;
  await userEvent.setup().click(within(dialog).getByRole("button", { name: "Try again" }));
  expect((await within(dialog).findAllByRole("radio")).length).toBeGreaterThan(0);
  expect(within(dialog).queryByRole("alert")).toBeNull();
});

test("with no finished run, New from a run waits and says why", async () => {
  render(show(client([], [])));

  const button = await screen.findByRole("button", { name: "New from a run" });
  expect(await screen.findByText("No finished runs yet")).toBeDefined();
  expect((button as HTMLButtonElement).disabled).toBe(true);
});

test("the page reads in Indonesian", async () => {
  render(show(client([doc("edoc_1", { label: "Kabut", state: "in_review", revision: 3 })]), "id"));

  const card = await screen.findByRole("link", { name: /Kabut/ });
  expect(within(card).getByText("Ditinjau")).toBeDefined();
  expect(screen.getByRole("button", { name: "Baru dari run" })).toBeDefined();
  expect(screen.getByRole("searchbox", { name: "Cari dokumen" })).toBeDefined();
});

test("a document whose time does not parse still shows its revision", async () => {
  render(show(client([doc("edoc_1", { label: "Kabut", revision: 2, updated_at: "" })])));

  const card = await screen.findByRole("link", { name: /Kabut/ });
  expect(card.textContent).toContain("Rev 2");
});

test("a post card reads from its top left in a landscape box", () => {
  // e2e audit 2026-11-02: centred in 9:16 a wide card cropped to giant text ("AR PENJI"), and
  // whole it was an unreadable strip. A landscape box from the top left shows who posted and what.
  // Static markup: in a full run happy-dom may fail the image before a test can read it.
  const markup = renderToStaticMarkup(<Thumbnail src="/card" platform={null} />);
  expect(markup).toContain("object-cover object-left-top");
  expect(markup).toContain("md:aspect-video");
  expect(markup).not.toContain("9/16");
});
