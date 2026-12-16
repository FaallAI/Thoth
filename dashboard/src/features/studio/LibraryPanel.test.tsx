/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";

import type { EditorAsset, WorkspaceAsset } from "@/api/control-plane";
import { render } from "@/test-render";

import { LibraryPanel } from "./LibraryPanel";

afterEach(cleanup);

function item(asset_id: string, name: string, kind: WorkspaceAsset["kind"]): WorkspaceAsset {
  return {
    asset_id, name, kind, labels: {}, workspace_id: "ws_a", media_type: "audio/mpeg",
    checksum: `sha256:${asset_id}`, duration_seconds: 1.5, width: null, height: null, has_audio: true,
    created_at: "2026-11-13T00:00:00Z",
  };
}

const copied = { asset_id: "asset_copy", project_id: "p", kind: "audio" } as unknown as EditorAsset;

function client(items: WorkspaceAsset[]) {
  return {
    listLibrary: mock(async () => items),
    addLibraryItemToProject: mock(async (_projectId: string, _assetId: string) => copied),
  };
}

test("lists the workspace library with a kind filter", async () => {
  const api = client([item("lib_1", "Vine Boom", "sfx"), item("lib_2", "Yea Boi", "clip")]);
  await act(async () => { render(<LibraryPanel client={api} projectId="p" onAdd={() => {}} />); });
  const region = screen.getByRole("region", { name: "Library" });
  expect(within(region).getByText("Vine Boom")).toBeTruthy();
  fireEvent.click(within(region).getByRole("button", { name: "Clips" }));
  expect(within(region).queryByText("Vine Boom")).toBeNull();
  expect(within(region).getByText("Yea Boi")).toBeTruthy();
});

test("adds an item to the draft", async () => {
  const api = client([item("lib_1", "Vine Boom", "sfx")]);
  const onAdd = mock((_asset: EditorAsset) => {});
  await act(async () => { render(<LibraryPanel client={api} projectId="p" onAdd={onAdd} />); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add Vine Boom to the draft" })); });
  expect(api.addLibraryItemToProject).toHaveBeenCalledWith("p", "lib_1");
  expect(onAdd).toHaveBeenCalledWith(copied);
});

test("says the library is empty and points to the Assets page", async () => {
  await act(async () => { render(<LibraryPanel client={client([])} projectId="p" />); });
  expect(screen.getByText(/Your library is empty: upload files on the/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Assets page" }).getAttribute("href")).toBe("/assets");
});

test("says when an item could not be added to the draft", async () => {
  const api = client([item("lib_1", "Vine Boom", "sfx")]);
  api.addLibraryItemToProject.mockImplementation(async () => { throw new Error("503"); });
  const onAdd = mock((_asset: EditorAsset) => {});
  await act(async () => { render(<LibraryPanel client={api} projectId="p" onAdd={onAdd} />); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add Vine Boom to the draft" })); });
  expect(onAdd).not.toHaveBeenCalled();
  expect(screen.getByText("Vine Boom could not be added to the draft. Try again.")).toBeTruthy();
});

// Operator, 2026-12-16: the Library tab could not be searched, heard or seen, and hid a failed load.
test("search narrows the library by name or label", async () => {
  const api = client([item("lib_1", "Vine Boom", "sfx"), { ...item("lib_2", "Yea Boi", "clip"), labels: { tags: ["hype"] } }]);
  await act(async () => { render(<LibraryPanel client={api} projectId="p" onAdd={() => {}} />); });
  const search = screen.getByRole("searchbox", { name: "Search assets" });
  fireEvent.change(search, { target: { value: "HYPE" } });
  expect(screen.queryByText("Vine Boom")).toBeNull();
  expect(screen.getByText("Yea Boi")).toBeTruthy();
  fireEvent.change(search, { target: { value: "zzz" } });
  expect(screen.getByText("No asset matches these filters.")).toBeTruthy();
});

test("a library that did not load says so and can be tried again", async () => {
  const api = client([item("lib_1", "Vine Boom", "sfx")]);
  api.listLibrary.mockImplementationOnce(async () => { throw new Error("503"); });
  await act(async () => { render(<LibraryPanel client={api} projectId="p" />); });
  expect(screen.queryByText(/Your library is empty/)).toBeNull();
  await act(async () => { fireEvent.click(within(screen.getByRole("alert")).getByRole("button")); });
  expect(screen.getByText("Vine Boom")).toBeTruthy();
});

test("a sound plays and a picture opens larger before it is added", async () => {
  const api = { ...client([item("lib_1", "Vine Boom", "sfx"), item("lib_2", "Harbor", "image")]), libraryMediaUrl: (id: string) => `/media/${id}` };
  await act(async () => { render(<LibraryPanel client={api} projectId="p" onAdd={() => {}} />); });
  expect(screen.getByRole("button", { name: "Play Vine Boom" })).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preview Harbor" })); });
  expect(screen.getByRole("dialog", { name: "Harbor" }).querySelector("img")?.getAttribute("src")).toBe("/media/lib_2");
});

test("one press adds an item once, however slow the copy is", async () => {
  const api = client([item("lib_1", "Vine Boom", "sfx")]);
  let release: (asset: EditorAsset) => void = () => {};
  api.addLibraryItemToProject.mockImplementation(() => new Promise<EditorAsset>((resolve) => { release = resolve; }));
  const onAdd = mock((_asset: EditorAsset) => {});
  await act(async () => { render(<LibraryPanel client={api} projectId="p" onAdd={onAdd} />); });
  const add = screen.getByRole("button", { name: "Add Vine Boom to the draft" });
  await act(async () => { fireEvent.click(add); });
  await act(async () => { fireEvent.click(add); });
  await act(async () => { release(copied); });
  expect(api.addLibraryItemToProject).toHaveBeenCalledTimes(1);
  expect(onAdd).toHaveBeenCalledTimes(1);
});
