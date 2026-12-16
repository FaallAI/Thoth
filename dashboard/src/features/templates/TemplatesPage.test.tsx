/// <reference types="bun-types" />

import { afterEach, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type {
  GalleryItem,
  GalleryPublishRequest,
  StyleTemplateView,
  WorkspaceSkill,
} from "@/api/templates-skills";
import { render } from "@/test-render";

import { TemplatesPage } from "./TemplatesPage";

afterEach(cleanup);

const BEATS = ["hook", "main", "evidence", "reactions", "footage", "outro"] as const;

function template(template_id: string, name: string, origin: StyleTemplateView["origin"], revision = 1): StyleTemplateView {
  const look = { use: true, move: "push_in", tall_move: null, background: "blur_fill", fit: null, dim: 0, highlight: false, arrow: false, heading_place: null };
  return {
    template_id, name, revision, origin, description: origin === "built_in" ? "" : "Late-night radio",
    editable: origin !== "built_in", source_gallery_id: null, source_gallery_version: null, creator_credit: null,
    beats: Object.fromEntries(BEATS.map((beat) => [beat, look])) as StyleTemplateView["beats"],
    cuts: { max_shot_seconds: 2.4, min_shot_seconds: 0.9, cut_on_sentences: true, cycle_materials: true, card_between_facts: false, planned: true, pick_cap_seconds: null },
    captions: { style: "boxed", words_per_caption: 4 },
    narration: {
      starter: `${name} starter`, target_seconds: null, card_lines: false, card_line_max_words: 6, card_seconds: 2, max_sfx_cues: null,
      delivery: { stability: 0.45, tags: ["curious"], max_tags_per_beat: 3, guide: "Stress the names." },
    },
  } as StyleTemplateView;
}

function skill(skill_id: string, name: string, targets: WorkspaceSkill["targets"], extra: Partial<WorkspaceSkill> = {}): WorkspaceSkill {
  return {
    skill_id, name, slug: name.toLowerCase().replace(/\W+/g, "-"), description: "", targets, instructions: "Be calm.",
    template_id: null, enabled: true, origin: "custom", revision: 1, source_gallery_id: null, source_gallery_version: null,
    creator_credit: null, created_at: "2026-11-29T00:00:00Z", updated_at: "2026-11-29T00:00:00Z", ...extra,
  };
}

const ITEM: GalleryItem = {
  gallery_id: "gal_aaaaaaaaaaaaaaaaaaaaaaaa", version: 1, kind: "skill", slug: "calm-news", name: "Calm News",
  description: "Steady delivery", creator_credit: "@kreator", payload: {}, published_at: "2026-11-29T00:00:00Z",
};

const PENDING: GalleryPublishRequest = {
  request_id: "gpr_bbbbbbbbbbbbbbbbbbbbbbbb", kind: "skill", source_workspace_id: "ws_a", source_item_id: "skl_1",
  source_revision: 1, proposed_credit: "@kreator", note: "Lovely tone", status: "pending", requested_by: "u_admin",
  decided_by: null, gallery_id: null, created_at: "2026-11-29T00:00:00Z", decided_at: null,
};

function client(overrides: Record<string, unknown> = {}) {
  const mine = template("tpl_aaaaaaaaaaaaaaaaaaaaaaaa", "Radio Malam", "custom");
  return {
    listTemplates: mock(async () => [template("style_a", "Style A", "built_in", 3), mine]),
    createTemplate: mock(async (body: { name: string; origin?: string }) => ({ ...mine, template_id: "tpl_cccccccccccccccccccccccc", name: body.name, origin: body.origin ?? "custom" })),
    duplicateTemplate: mock(async (_id: string) => ({ ...template("tpl_dddddddddddddddddddddddd", "Style A copy", "custom") })),
    updateTemplate: mock(async (_id: string, body: { name: string; base_revision: number }) => ({ ...mine, name: body.name, revision: body.base_revision + 1 })),
    archiveTemplate: mock(async (_id: string) => {}),
    generateTemplate: mock(async () => ({ template: template("tpl_eeeeeeeeeeeeeeeeeeeeeeee", "Berita Malam", "prompt"), summary: {} })),
    listSkills: mock(async () => [] as WorkspaceSkill[]),
    getSkill: mock(async (id: string) => ({ ...skill(id, "Calm News", ["narration_script"]), markdown: "---\nname: Calm News\n---\n\nBe calm.\n" })),
    createSkill: mock(async (body: { name: string; targets?: WorkspaceSkill["targets"] }) => skill("skl_new", body.name, body.targets ?? ["narration_script"])),
    importSkill: mock(async (_markdown: string) => skill("skl_imported", "Calm News", ["narration_script", "planner"])),
    patchSkill: mock(async (id: string, patch: Partial<WorkspaceSkill>) => ({ ...skill(id, "Calm News", ["narration_script", "planner"]), ...patch, revision: 2 })),
    deleteSkill: mock(async (_id: string) => {}),
    listGallery: mock(async () => [] as GalleryItem[]),
    installGalleryItem: mock(async () => ({ kind: "skill", skill: skill("skl_installed", "Calm News", ["narration_script"]), template: null })),
    listPublishRequests: mock(async () => [] as GalleryPublishRequest[]),
    requestPublish: mock(async () => ({ ...PENDING, source_workspace_id: "ws_b" })),
    decidePublishRequest: mock(async (id: string, decision: string) => ({ ...PENDING, request_id: id, status: decision === "approve" ? "approved" : "declined" })),
    listCandidates: mock(async () => [{ kind: "skill", source_workspace_id: "ws_b", item_id: "skl_theirs", revision: 1, name: "Their Hooks", description: "" }]),
    ...overrides,
  };
}

const ME = { platform_admin: false, workspace_id: "ws_a" };
const PROJECTS = [{ project_id: "project_001", name: "Berita" }];

async function open(api = client(), props: Partial<Parameters<typeof TemplatesPage>[0]> = {}) {
  await act(async () => {
    render(<TemplatesPage client={api as never} me={ME} projects={PROJECTS} projectId="project_001" {...props} />);
  });
  return api;
}

async function tab(name: string) {
  await act(async () => { fireEvent.click(screen.getByRole("tab", { name })); });
}

function card(name: string) {
  return screen.getByRole("listitem", { name });
}

/** Opens a card's menu and picks one of its actions. */
async function pick(name: string, action: string) {
  await userEvent.click(within(card(name)).getByRole("button", { name: `More actions for ${name}` }));
  await userEvent.click(await screen.findByRole("menuitem", { name: action }));
}

async function filter(name: RegExp) {
  await act(async () => { fireEvent.click(screen.getByRole("radio", { name })); });
}

const names = () => screen.queryAllByRole("listitem").map((item) => item.getAttribute("aria-label"));

test("lists built-in and workspace templates; a built-in one is only duplicated", async () => {
  const api = await open();

  expect(within(card("Style A")).queryByRole("button", { name: "Edit" })).toBeNull();
  expect(within(card("Radio Malam")).getByRole("button", { name: "Edit" })).toBeTruthy();
  expect(within(card("Radio Malam")).getByText("Custom")).toBeTruthy();
  await act(async () => { fireEvent.click(within(card("Style A")).getByRole("button", { name: "Duplicate" })); });

  expect(api.duplicateTemplate).toHaveBeenCalledWith("style_a");
  expect(card("Style A copy")).toBeTruthy();
});

test("templates and skills that cannot load say so and load on a retry", async () => {
  const api = client({ listSkills: mock(async () => [skill("skl_1", "Calm News", ["planner"])]) });
  api.listTemplates.mockImplementationOnce(async () => { throw new Error("503"); });
  api.listSkills.mockImplementationOnce(async () => { throw new Error("503"); });
  await open(api);
  expect(screen.getByRole("alert").textContent).toContain("The templates could not be loaded.");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
  expect(card("Style A")).toBeTruthy();

  await tab("Skills");
  expect(screen.getByRole("alert").textContent).toContain("The skills could not be loaded.");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
  expect(card("Calm News")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("an action that fails is not reported as a failed load", async () => {
  await open(client({ duplicateTemplate: mock(async () => { throw new Error("503"); }) }));
  await act(async () => { fireEvent.click(within(card("Style A")).getByRole("button", { name: "Duplicate" })); });
  expect(screen.getByRole("alert").textContent).toBe("The request failed. Try again.");
  expect(card("Style A")).toBeTruthy();
});

test("edits a workspace template as a new revision", async () => {
  const api = await open();
  await act(async () => { fireEvent.click(within(card("Radio Malam")).getByRole("button", { name: "Edit" })); });

  fireEvent.change(screen.getByLabelText("Template name"), { target: { value: "Radio Pagi" } });
  fireEvent.change(screen.getByLabelText("Caption style"), { target: { value: "kinetic" } });
  fireEvent.change(screen.getByLabelText("Narration starter"), { target: { value: "Sapa pendengar pagi." } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save template" })); });

  const [id, body] = api.updateTemplate.mock.calls[0] as unknown as [string, Record<string, any>];
  expect(id).toBe("tpl_aaaaaaaaaaaaaaaaaaaaaaaa");
  expect(body.base_revision).toBe(1);
  expect(body.name).toBe("Radio Pagi");
  expect(body.captions.style).toBe("kinetic");
  expect(body.narration.starter).toBe("Sapa pendengar pagi.");
  expect(card("Radio Pagi")).toBeTruthy();
});

test("archives a workspace template after a confirmation", async () => {
  const api = await open();
  await pick("Radio Malam", "Archive");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Archive template" })); });

  expect(api.archiveTemplate).toHaveBeenCalledWith("tpl_aaaaaaaaaaaaaaaaaaaaaaaa");
  expect(screen.queryByRole("listitem", { name: "Radio Malam" })).toBeNull();
});

test("generates a template from a prompt, shows it, then saves it", async () => {
  const api = await open();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Generate with prompt" })); });

  fireEvent.change(screen.getByLabelText("Describe the style"), { target: { value: "Berita malam yang tenang" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Generate" })); });

  expect(api.generateTemplate).toHaveBeenCalledWith("project_001", "Berita malam yang tenang", "style_a");
  expect(screen.getByText("Berita Malam")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Edit and save" })); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save template" })); });

  const [body] = api.createTemplate.mock.calls[0] as unknown as [Record<string, any>];
  expect((body.name as string)).toBe("Berita Malam");
  expect(body.origin).toBe("prompt");
  expect(card("Berita Malam")).toBeTruthy();
});

test("without a project the prompt generator asks for one first", async () => {
  const api = await open(client(), { projects: [], projectId: null });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Generate with prompt" })); });

  expect(screen.getByText("Create a project first: a prompt is generated for one of your projects.")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Generate" }) as HTMLButtonElement).disabled).toBe(true);
  expect(api.generateTemplate).not.toHaveBeenCalled();
});

test("the rail filters templates by where they came from, and search narrows them further", async () => {
  await open(client({ listTemplates: mock(async () => [
    template("style_a", "Style A", "built_in"), template("style_b", "Style B", "built_in"), template("tpl_1", "Radio Malam", "custom"),
  ]) }));
  expect(names()).toEqual(["Style A", "Style B", "Radio Malam"]);
  expect(screen.getByText("3 templates")).toBeTruthy();

  await filter(/^Built-in/);
  expect(names()).toEqual(["Style A", "Style B"]);
  const search = screen.getByRole("searchbox", { name: "Search templates" });
  fireEvent.change(search, { target: { value: "style b" } });
  expect(names()).toEqual(["Style B"]);
  expect(screen.getByText("1 of 3 shown")).toBeTruthy();

  fireEvent.change(search, { target: { value: "radio" } });
  expect(names()).toEqual([]);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Clear filters" })); });
  expect(names()).toEqual(["Style A", "Style B", "Radio Malam"]);
});

test("a template's picture is drawn from its own settings", async () => {
  const kinetic = template("style_b", "Style B", "built_in");
  kinetic.captions = { style: "kinetic", words_per_caption: 1 };
  await open(client({ listTemplates: mock(async () => [template("style_a", "Style A", "built_in"), kinetic]) }));

  const picture = (name: string) => card(name).querySelector("[data-caption-style]")!;
  expect(picture("Style A").getAttribute("data-caption-style")).toBe("boxed");
  expect(picture("Style A").textContent).toBe("Style A");
  expect(picture("Style B").getAttribute("data-caption-style")).toBe("kinetic");
  expect(picture("Style B").textContent).toBe("Style");
  expect(within(card("Style B")).getByText("Kinetic captions")).toBeTruthy();
  expect(within(card("Style B")).getByText("Shots up to 2.4 s")).toBeTruthy();
});

test("a template's code slots are folded, with their states in view", async () => {
  const coded = template("tpl_1", "Radio Malam", "custom");
  const slot = { source: "x", sha256: "abcdef0123456789", gate_errors: [], probe: null };
  coded.slots = { caption: { ...slot, status: "draft" }, heading: { ...slot, status: "failed" } } as never;
  await open(client({ listTemplates: mock(async () => [coded, template("style_a", "Style A", "built_in")]) }));

  const fold = card("Radio Malam").querySelector("details")!;
  expect(fold.open).toBe(false);
  expect(fold.querySelector("summary")!.textContent).toBe("Code slotsDraft 1Failed 1");
  expect(card("Style A").querySelector("details")).toBeNull();
});

test("the generator previews the style it starts from, then the draft", async () => {
  await open();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Generate with prompt" })); });
  const preview = () => screen.getByRole("region", { name: "Preview" });
  expect(within(preview()).getByRole("heading", { name: "Style A" })).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Describe the style"), { target: { value: "Tenang" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Generate" })); });
  expect(within(preview()).getByRole("heading", { name: "Berita Malam" })).toBeTruthy();
});

async function openGenerator(api = client()) {
  await open(api);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Generate with prompt" })); });
  return { api, composer: screen.getByLabelText("Describe the style") as HTMLTextAreaElement };
}

test("an example fills the composer without sending it, and never replaces the person's own words", async () => {
  const { api, composer } = await openGenerator();
  const example = (name: RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

  await example(/^Calm night bulletin/);
  const calm = composer.value;
  expect(calm.length).toBeGreaterThan(40);
  await example(/^Fast breaking news/);
  expect(composer.value).not.toContain(calm);

  fireEvent.change(composer, { target: { value: "My own words." } });
  await example(/^Calm night bulletin/);
  expect(composer.value).toBe(`My own words.\n\n${calm}`);
  expect(api.generateTemplate).not.toHaveBeenCalled();
});

test("a draft says what it changed from the style it started from", async () => {
  const drafted = template("tpl_e", "Berita Malam", "prompt");
  drafted.captions = { style: "kinetic", words_per_caption: 4 };
  drafted.cuts.max_shot_seconds = 1.8;
  drafted.beats = { ...drafted.beats, hook: { ...drafted.beats.hook!, dim: 0.3 } };
  const { composer } = await openGenerator(client({ generateTemplate: mock(async () => ({ template: drafted, summary: {} })) }));
  expect(screen.queryByRole("button", { name: "Edit and save" })).toBeNull();
  fireEvent.change(composer, { target: { value: "Cepat" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Generate" })); });

  const changes = screen.getByRole("region", { name: "Changed from Style A" });
  expect(within(changes).getAllByRole("term").map((term) => term.textContent)).toEqual(["Caption style", "Longest shot", "Look per beat", "Narration starter"]);
  expect(within(changes).getAllByRole("definition").map((value) => value.textContent)).toEqual(["Boxed captions to Kinetic captions", "2.4 s to 1.8 s", "Hook", "Rewritten"]);
  expect(within(screen.getByRole("region", { name: "Preview" })).getByText("Draft, not saved")).toBeTruthy();
  // Another try starts from the same style and keeps the words.
  expect(composer.value).toBe("Cepat");
  expect(screen.getByRole("button", { name: "Generate again" })).toBeTruthy();

  // Picking another start does not rewrite what this draft was made from.
  fireEvent.change(screen.getByLabelText("Start from"), { target: { value: "tpl_aaaaaaaaaaaaaaaaaaaaaaaa" } });
  expect(screen.getByRole("region", { name: "Changed from Style A" })).toBeTruthy();
});

test("Ctrl+Enter sends the prompt once, and a failure keeps it", async () => {
  let refuse = (_error: Error) => {};
  const { api, composer } = await openGenerator(client({ generateTemplate: mock(() => new Promise((_, reject) => { refuse = reject; })) }));
  const send = () => act(async () => { fireEvent.keyDown(composer, { key: "Enter", ctrlKey: true }); });
  await send();
  expect(api.generateTemplate).not.toHaveBeenCalled();

  fireEvent.change(composer, { target: { value: "Tenang" } });
  await act(async () => { fireEvent.keyDown(composer, { key: "Enter" }); });
  expect(api.generateTemplate).not.toHaveBeenCalled();
  await send();
  await send();
  expect(api.generateTemplate).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status").textContent).toBe("Drafting from Style A…");

  await act(async () => { refuse(new Error("down")); });
  expect(screen.getByRole("alert").textContent).toContain("could not be generated");
  expect(composer.value).toBe("Tenang");
  expect(screen.getByRole("button", { name: /^Calm night bulletin/ })).toBeTruthy();
});

test("the generator still works when the templates could not be loaded", async () => {
  const { api, composer } = await openGenerator(client({
    listTemplates: mock(async () => { throw new Error("down"); }), generateTemplate: mock(() => new Promise(() => {})),
  }));
  expect(screen.queryByLabelText("Start from")).toBeNull();
  fireEvent.change(composer, { target: { value: "Tenang" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Generate" })); });
  expect(api.generateTemplate).toHaveBeenCalledWith("project_001", "Tenang", "style_a");
  expect(screen.getByRole("status").textContent).toBe("Generating…");
});

test("the editor's preview follows the fields", async () => {
  await open();
  await act(async () => { fireEvent.click(within(card("Radio Malam")).getByRole("button", { name: "Edit" })); });
  fireEvent.change(screen.getByLabelText("Template name"), { target: { value: "Radio Pagi" } });
  fireEvent.change(screen.getByLabelText("Caption style"), { target: { value: "kinetic" } });
  const preview = screen.getByRole("region", { name: "Preview" });
  expect(within(preview).getByRole("heading", { name: "Radio Pagi" })).toBeTruthy();
  expect(within(preview).getByText("Kinetic captions")).toBeTruthy();
});

// --- skills ----------------------------------------------------------------------------------

test("the rail filters skills by the step that reads them", async () => {
  await open(client({ listSkills: mock(async () => [skill("skl_1", "Calm News", ["narration_script"]), skill("skl_2", "Wide Shots", ["planner"])]) }));
  await tab("Skills");
  await filter(/^Planner/);
  expect(names()).toEqual(["Wide Shots"]);
  expect(screen.getByText("1 of 2 shown")).toBeTruthy();
});

test("with no skills the page offers each way to add one once", async () => {
  await open();
  await tab("Skills");
  expect(screen.getByText("No skills yet")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "New skill" })).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: "Import SKILL.md" })).toHaveLength(1);
});

const SKILL_MD = "---\nname: Calm News\ntargets: [narration_script, planner]\n---\nWrite firm, short sentences.\n";

test("imports a pasted SKILL.md and turns it off", async () => {
  const api = await open();
  await tab("Skills");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Import SKILL.md" })); });

  fireEvent.change(screen.getByLabelText("SKILL.md text"), { target: { value: SKILL_MD } });
  expect(screen.getByText("Calm News", { selector: "[data-preview] *" })).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Import skill" })); });

  expect(api.importSkill).toHaveBeenCalledWith(SKILL_MD);
  const row = card("Calm News");
  expect(within(row).getByText("Script")).toBeTruthy();
  expect(within(row).getByText("Planner")).toBeTruthy();
  const toggle = within(row).getByRole("switch", { name: "Calm News on" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await act(async () => { fireEvent.click(toggle); });
  expect(api.patchSkill).toHaveBeenCalledWith("skl_imported", { enabled: false });
  expect(within(card("Calm News")).getByRole("switch").getAttribute("aria-checked")).toBe("false");
});

test("creates a skill from the form", async () => {
  const api = await open();
  await tab("Skills");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "New skill" })); });

  fireEvent.change(screen.getByLabelText("Skill name"), { target: { value: "Hook Rules" } });
  fireEvent.change(screen.getByLabelText("Instructions"), { target: { value: "Open with the claim." } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Planner" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save skill" })); });

  expect(api.createSkill).toHaveBeenCalledWith({
    name: "Hook Rules", description: "", instructions: "Open with the claim.", targets: ["narration_script", "planner"],
  });
  expect(card("Hook Rules")).toBeTruthy();
});

test("exports a skill as SKILL.md and deletes it", async () => {
  const api = await open(client({ listSkills: mock(async () => [skill("skl_1", "Calm News", ["narration_script"], { origin: "gallery", creator_credit: "@kreator" })]) }));
  await tab("Skills");

  expect(within(card("Calm News")).getByText("by @kreator")).toBeTruthy();
  await pick("Calm News", "Export");
  expect(api.getSkill).toHaveBeenCalledWith("skl_1");
  expect((screen.getByLabelText("SKILL.md") as HTMLTextAreaElement).value).toContain("name: Calm News");

  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Close" })); });
  await pick("Calm News", "Delete");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Delete skill" })); });
  expect(api.deleteSkill).toHaveBeenCalledWith("skl_1");
  expect(screen.queryByRole("listitem", { name: "Calm News" })).toBeNull();
});

test("warns when one stage's active skills exceed the prompt budget", async () => {
  const long = "x".repeat(4_000);
  await open(client({
    listSkills: mock(async () => [
      skill("skl_1", "First", ["narration_script"], { instructions: long }),
      skill("skl_2", "Second", ["narration_script"], { instructions: long }),
      skill("skl_3", "Third", ["planner"], { instructions: long, enabled: false }),
    ]),
  }));
  await tab("Skills");

  expect(screen.getByText("Script: the active skills hold more than 6,000 characters, so the oldest ones are left out of the prompt.")).toBeTruthy();
  expect(screen.queryByText(/^Planner: the active skills/)).toBeNull();
});

// --- gallery ---------------------------------------------------------------------------------

test("installs a published item and names its creator", async () => {
  const api = await open(client({ listGallery: mock(async () => [ITEM]) }));
  await tab("Gallery");

  expect(within(card("Calm News")).getByText("by @kreator")).toBeTruthy();
  await act(async () => { fireEvent.click(within(card("Calm News")).getByRole("button", { name: "Install" })); });

  expect(api.installGalleryItem).toHaveBeenCalledWith(ITEM.gallery_id);
  expect(within(card("Calm News")).getByText("Installed")).toBeTruthy();
});

test("search narrows the gallery by name, description and creator", async () => {
  const other = { ...ITEM, gallery_id: "gal_b", name: "Night Desk", description: "Slow cuts", creator_credit: "@lain" };
  await open(client({ listGallery: mock(async () => [ITEM, other]) }));
  await tab("Gallery");
  const search = screen.getByRole("searchbox", { name: "Search the gallery" });
  for (const [query, found] of [["steady", "Calm News"], ["@lain", "Night Desk"]] as const) {
    fireEvent.change(search, { target: { value: query } });
    expect(names()).toEqual([found]);
  }
});

test("a creator approves or declines a pending publish request", async () => {
  const second = { ...PENDING, request_id: "gpr_cccccccccccccccccccccccc", note: "Second" };
  const api = await open(client({ listPublishRequests: mock(async () => [PENDING, second]) }));
  await tab("Gallery");

  const banner = screen.getByRole("region", { name: "Waiting for your approval" });
  expect(within(banner).getByText("Lovely tone")).toBeTruthy();
  await act(async () => { fireEvent.click(within(banner).getAllByRole("button", { name: "Approve" })[0]!); });
  await act(async () => { fireEvent.click(within(banner).getByRole("button", { name: "Decline" })); });

  expect(api.decidePublishRequest.mock.calls).toEqual([
    [PENDING.request_id, "approve"],
    [second.request_id, "decline"],
  ] as never);
  expect(screen.queryByRole("region", { name: "Waiting for your approval" })).toBeNull();
});

test("only a platform admin sees the review panel and requests publication", async () => {
  const api = await open();
  await tab("Gallery");
  expect(screen.queryByRole("region", { name: "Admin review" })).toBeNull();
  expect(api.listCandidates).not.toHaveBeenCalled();
  cleanup();

  const admin = await open(client(), { me: { platform_admin: true, workspace_id: "ws_bootstrap" } });
  await tab("Gallery");
  const panel = screen.getByRole("region", { name: "Admin review" });
  fireEvent.change(within(panel).getByLabelText("Credit for Their Hooks"), { target: { value: "@their" } });
  await act(async () => { fireEvent.click(within(panel).getByRole("button", { name: "Request publication" })); });

  expect(admin.requestPublish).toHaveBeenCalledWith({
    kind: "skill", source_workspace_id: "ws_b", source_item_id: "skl_theirs", proposed_credit: "@their",
  });
  expect(within(panel).getByText("Requested")).toBeTruthy();
});

test("publish refusal shows the style_has_code copy", async () => {
  const { TemplatesRequestError } = await import("@/api/templates-skills");
  const api = client({
    listCandidates: mock(async () => [{ kind: "style_template", source_workspace_id: "ws_b", item_id: "tpl_x", revision: 1, name: "Coded", description: "" }]),
    requestPublish: mock(async () => { throw new TemplatesRequestError(409, "style_has_code"); }),
  });
  await open(api, { ...{}, me: { platform_admin: true, workspace_id: "ws_a" } } as never);
  await tab("Gallery");
  fireEvent.change(screen.getByLabelText("Credit for Coded"), { target: { value: "@me" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Request publication" })); });
  expect(screen.getByText("Styles with code slots can't be shared to the gallery yet.")).toBeTruthy();
});

test("the workshop opens from a Workshop button and from each editable template", async () => {
  const onOpenWorkshop = mock((_id?: string) => {});
  await open(client(), { onOpenWorkshop });
  expect(within(card("Style A")).queryByRole("button", { name: /More actions/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Workshop" }));
  expect(onOpenWorkshop).toHaveBeenLastCalledWith();
  await pick("Radio Malam", "Edit with a prompt");
  expect(onOpenWorkshop).toHaveBeenLastCalledWith("tpl_aaaaaaaaaaaaaaaaaaaaaaaa");
});

test("prompt_edit is no longer a selectable target, and an installed skill that has it shows parked", async () => {
  const parked = skill("skl_old", "Old Edit", ["prompt_edit" as never]);
  await open(client({ listSkills: mock(async () => [parked]) }));
  await tab("Skills");
  expect(within(card("Old Edit")).getByText("Prompt edit (parked)")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "New skill" })); });
  expect(screen.queryByRole("checkbox", { name: "Prompt edit" })).toBeNull();
  expect(screen.getAllByRole("checkbox")).toHaveLength(3);
});

test("saving a skill keeps its parked prompt_edit target", async () => {
  const parked = skill("skl_old", "Old Edit", ["planner", "prompt_edit"] as never);
  const api = await open(client({ listSkills: mock(async () => [parked]) }));
  await tab("Skills");
  await act(async () => { fireEvent.click(within(card("Old Edit")).getByRole("button", { name: "Edit" })); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save skill" })); });
  expect((api.patchSkill.mock.calls[0] as unknown[])[1]).toMatchObject({ targets: ["planner", "prompt_edit"] });
});
