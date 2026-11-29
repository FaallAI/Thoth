# Style Template System (Slice 1): Custom Templates, Prompt → Template, Installable Skills (`SKILL.md`), & Gallery — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans`, `ponytail` (`full` intensity), `karpathy-guidelines`, and `tdd` (test-first) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver Slice 1 of the Style Template & Skill System end-to-end across Python control plane, Temporal worker, FastAPI, and React dashboard:
1. Custom workspace style templates (duplicate, structured edit with revision bumping, multi-revision soft-archive) working seamlessly across Studio apply, Cut Preview, Prompt Lab, Narration, and Planner.
2. **Prompt → Template** generation via a dedicated `StyleGenerateWorkflow` / `StyleGenerateActivity` on `PROMPT_PROPOSAL_TASK_QUEUE`, returning an unsaved validated `StyleTemplate` preview.
3. Declarative installable skills (`SKILL.md` stdlib parser/renderer, form create/edit/toggle, 1-click Gallery install) safely injected into Narration Script, Visual Planner (`PlannerModel.ask`), and Story Assist (respecting 6,000-char skill cap and 12,000-char Story Assist cap) **before** immutable fact-grounding and JSON contracts.
4. Private-per-workspace Gallery with platform-admin review (`Depends(platform_actor)`), **explicit creator-approval gate** (operator ruling 2026-10-31), and frozen immutable versioned snapshots with creator credit.
5. Dashboard `/templates` page (EN + ID) with Templates, Skills, and Gallery tabs.

**Approved Spec:** `docs/superpowers/specs/2026-11-29-style-templates-and-skills-design.md` (audited & approved by operator 2026-11-29; brainstorm item 134).

**Branch & Baseline:** Cut a fresh branch `feat/style-templates-and-skills` from `master` (`7663e7fc`), leaving the parked local branch `feat/stage8-discovery` untouched. Cherry-pick local unpushed docs commit `c46cb32e` onto `feat/style-templates-and-skills`, then record the PR #147 merge & Slice 1 start.

**Preservation:** Zero changes to `SourceInvestigationWorkflowInput`, `EditDocumentV2` wire compatibility, `MainOcr`, `renderer/`, `packages/`, or golden frames. Never weaken existing test assertions.

**Tech Stack:** Python 3.12+ (`uv`, `pytest`, `ruff`, FastAPI, SQLAlchemy, Temporal via WSL `make`), React 19 + TypeScript (`bun test`, `bun run build`, `bun run generate:control-plane-types`).

---

## Task 1: Cut `feat/style-templates-and-skills`, Carry `c46cb32e`, Update Merge Record & `ROADMAP.md`

**Files:**
- Modify: `CHANGELOG.md`
- Modify: `docs/ROADMAP.md` (additions only!)
- Create (gitignored): `.superpowers/sdd/2026-11-29-style-templates-and-skills/progress.md`

- [ ] **Step 1: Verify baseline & cut branch from `master` (`7663e7fc`)**

Note: working tree may currently be checked out on parked branch `feat/stage8-discovery` (`11ac2506`). Leave `feat/stage8-discovery` untouched (do NOT delete it). Verify `master` is `7663e7fc` and `c46cb32e` exists, then:
```bash
git checkout -b feat/style-templates-and-skills master
git cherry-pick c46cb32e
```

- [ ] **Step 2: Record PR #147 merge & Slice 1 start**

- Append PR #147 merge note (`7663e7fc`, 2026-11-29; stage1 runs matching image `27e53ac6`, rollback `pins-6d9fa637.env`) in `CHANGELOG.md`.
- Append a concise status note (NEVER rewrite existing text!) to `docs/ROADMAP.md` recording completion of the Reference-Faithful Editing Track (PR #129, #130, #132, #133, #135, #146, #147), parked `feat/stage8-discovery`, and start of Style Template System Slice 1 (including declarative `SKILL.md` skills) on `feat/style-templates-and-skills`.
- Initialize `.superpowers/sdd/2026-11-29-style-templates-and-skills/progress.md` (gitignored).

- [ ] **Step 3: Commit Task 1**

```bash
git add CHANGELOG.md docs/ROADMAP.md
git commit -m "docs: record PR #147 merge and style templates slice 1 start"
```

---

## Task 2: Migration `0037_style_templates_and_skills`, Extended `StyleTemplate`, `domain/skills.py` & `domain/gallery.py`

**Files:**
- Create: `python/migrations/editor/0037_style_templates_and_skills.sql`
- Create: `python/migrations/editor/alembic/versions/0037_style_templates_and_skills.py`
- Modify: `python/src/thoth_control_plane/domain/style_templates.py`
- Modify: `python/src/thoth_control_plane/application/styles.py` (`StyleSummary` optional fields)
- Create: `python/src/thoth_control_plane/domain/skills.py`
- Create: `python/src/thoth_control_plane/domain/gallery.py`
- Create: `python/tests/domain/test_skills.py`
- Modify: `python/tests/operations/test_editor_migrations.py`
- Modify: `python/tests/operations/test_editor_migrations_postgres.py`

- [ ] **Step 1: Write failing tests in `tests/domain/test_skills.py` and update migration tests (RED)**

1. In `tests/domain/test_skills.py`:
   - `StyleTemplate` accepts `origin in ("built_in", "custom", "prompt", "gallery")`, defaults `origin="built_in"`, `description=""`, optional gallery metadata; older payloads without new fields still decode cleanly.
   - `parse_skill_markdown` (stdlib-only) parses frontmatter with `name`, `description`, `slug` (auto-slugified when omitted), `targets` (YAML list, inline `[a, b]`, or comma string; defaults to `["narration_script"]`), `template_id`, and Markdown body; rejects missing `name`, empty body, unknown targets, invalid slug, or body > 8,000 chars.
   - `render_skill_markdown(skill)` round-trips cleanly back through `parse_skill_markdown`.
   - `format_active_skills(skills, target, max_chars=...)` filters enabled skills by target, orders deterministically (`updated_at DESC, slug ASC`), returns `""` when none match, and enforces `max_chars` (default `6_000`) cleanly.
   - `GalleryItem` public projection omits `source_workspace_id` and uses zero `FORBIDDEN_NAMES` (`test_openapi_contract.py`).
2. Update `tests/operations/test_editor_migrations.py` (append `"0037_style_templates_and_skills.sql"`) and `tests/operations/test_editor_migrations_postgres.py` (counts `36 → 37`, `30 → 31`, `23 → 24` unlinking `0037_style_templates_and_skills.*`, and isolate `test_migration_0036_upgrades_default_v2_presets_only` cleanly so it passes with `0037` at head without weakening its `0036` assertion).

- [ ] **Step 2: Run targeted tests to verify RED**

```bash
make test T="tests/domain/test_skills.py tests/operations/test_editor_migrations.py"
```

- [ ] **Step 3: Implement migration `0037`, `StyleTemplate`/`StyleSummary` updates, `domain/skills.py`, and `domain/gallery.py`**

Implement per Spec §2 & §3 (zero new external deps; stdlib-only frontmatter parser).

- [ ] **Step 4: Run targeted tests & lint**

```bash
make test T="tests/domain/test_skills.py tests/operations/test_editor_migrations.py tests/api/test_styles.py"
make lint
```

- [ ] **Step 5: Commit Task 2**

```bash
git add python/migrations/editor/0037_style_templates_and_skills.sql python/migrations/editor/alembic/versions/0037_style_templates_and_skills.py python/src/thoth_control_plane/domain/style_templates.py python/src/thoth_control_plane/application/styles.py python/src/thoth_control_plane/domain/skills.py python/src/thoth_control_plane/domain/gallery.py python/tests/domain/test_skills.py python/tests/operations/test_editor_migrations.py python/tests/operations/test_editor_migrations_postgres.py
git commit -m "feat(styles): add skills schema, markdown parser and gallery models"
```

---

## Task 3: Repositories & ORM (`editor_models.py`, `style_template_repository.py`, `skills_models.py`, `skills_store.py`)

**Files:**
- Modify: `python/src/thoth_control_plane/infrastructure/editor_models.py` (add `archived_at` to `StyleTemplateRow`)
- Modify: `python/src/thoth_control_plane/infrastructure/style_template_repository.py` (add `save`, `archive` across all revisions, `list_all_for_admin`, `get(..., include_archived=False)`)
- Create: `python/src/thoth_control_plane/infrastructure/skills_models.py` (on `source_account_models.Base` with `JSON` + `UtcDateTime`)
- Create: `python/src/thoth_control_plane/infrastructure/skills_store.py` (`SkillStore` + `GalleryStore` with Python CHECK parity)
- Create: `python/tests/infrastructure/test_skills_and_gallery.py`

- [ ] **Step 1: Write failing tests in `tests/infrastructure/test_skills_and_gallery.py` (RED)**

Test on in-memory SQLite (`source_account_models.Base`) and `MemoryStyleTemplateRepository`:
1. Custom template save, revision bump (`1 → 2`), optimistic `base_revision` conflict (`StyleRevisionConflict`), soft-archive sets `archived_at` on **all** revisions so revision 1 NEVER resurfaces in `list_for()`, while `get(..., include_archived=True)` still returns the latest revision.
2. `SkillStore`: workspace isolation, duplicate slug error, cap `50` error, invalid target/origin CHECK parity `ValueError`, NUL stripping, `patch` bumps `revision`, `delete` cross-workspace returns `False`, `list_active_for_target(workspace_id, target)` returns only enabled skills targeting `target`.
3. `GalleryStore`: publish request lifecycle (`pending → approved` freezes immutable `GalleryItem` snapshot with `creator_credit`; `pending → declined` creates no gallery item; duplicate decision raises conflict); own-workspace admin publish creates approved record + snapshot immediately; `list_published(kind)` returns latest version per `gallery_id` without exposing `source_workspace_id`; CHECK parity rejects invalid `kind`/`status`.

- [ ] **Step 2: Run targeted tests to verify RED**

```bash
make test T="tests/infrastructure/test_skills_and_gallery.py"
```

- [ ] **Step 3: Implement ORM, repository extensions, `SkillStore`, and `GalleryStore`**

Implement per Spec §2.1, §2.3, §3.

- [ ] **Step 4: Run targeted tests & lint**

```bash
make test T="tests/infrastructure/test_skills_and_gallery.py tests/api/test_styles.py"
make lint
```

- [ ] **Step 5: Commit Task 3**

```bash
git add python/src/thoth_control_plane/infrastructure/editor_models.py python/src/thoth_control_plane/infrastructure/style_template_repository.py python/src/thoth_control_plane/infrastructure/skills_models.py python/src/thoth_control_plane/infrastructure/skills_store.py python/tests/infrastructure/test_skills_and_gallery.py
git commit -m "feat(styles): add template archive, skill store and gallery store"
```

---

## Task 4: Fix All 4 `BUILT_IN_STYLES` Seams & Inject Active Skills Into AI Stages

**Files:**
- Modify: `python/src/thoth_control_plane/application/narration_script.py` (`skills_prompt: str = ""` before `SOURCE_RULES` and `ANSWER_CONTRACT`)
- Modify: `python/src/thoth_control_plane/activities/narration.py` (`NarrationPorts.style_templates` + `skills`, `_resolve_style` at `write_script`, `_stability`, `_write`, skill loading in `write_script` and `_plan`, wire in `build_narration_activities`)
- Modify: `python/src/thoth_control_plane/application/narrations.py` + `python/src/thoth_control_plane/api/routes/narrations.py` (resolve custom templates in `preview()`)
- Modify: `python/src/thoth_control_plane/application/prompt_lab.py` (allow valid `OpaqueId` variant on `STYLE_STAGE`)
- Modify: `python/src/thoth_control_plane/application/prompt_proposals.py` + `python/src/thoth_control_plane/api/routes/prompt_proposals.py` (resolve custom template starter in `get_starter`)
- Modify: `python/src/thoth_control_plane/assembly/planner_service.py` + `python/src/thoth_control_plane/assembly/adapters/planner_model.py` (`skill_notes: str = ""` on `Planner.plan` and `PlannerModel.ask`)
- Modify: `python/src/thoth_control_plane/application/story_assist.py` + `python/src/thoth_control_plane/api/routes/edit_documents.py` (optional `workspace_id` + `skills` port, budgeted strictly within `StoryAssistInput.system` `12_000` char cap)
- Create: `python/tests/activities/test_narration_styles_and_skills.py`

- [ ] **Step 1: Write failing tests in `tests/activities/test_narration_styles_and_skills.py` (RED)**

Cover Spec §4.1 & §4.3:
1. Custom `tpl_*` template (active AND archived) resolves in `write_script` (uses custom `starter`, `target_seconds`, `delivery`), `_stability`, `_write`, `NarrationService.preview` (no `409 no_script`!), `PromptLabService._require_variant` (accepts `tpl_*` on `style_script`, still rejects non-empty variant on non-style stages), and `get_starter` (returns custom `starter`).
2. `build_script_request(..., skills_prompt=...)` places active skills **before** `SOURCE_RULES` and `ANSWER_CONTRACT`; empty `skills_prompt` leaves output byte-identical.
3. `NarrationActivities.write_script` injects active `"narration_script"` skills and degrades gracefully if `ports.skills` raises.
4. `Planner.plan` forwards `"planner"` `skill_notes` into `PlannerModel.ask(..., skill_notes=...)` (omitted when empty).
5. `StoryAssistService.propose` injects `"story_assist"` skills AND budgets total `system` length strictly `<= 12_000` chars even when saved prompt is 11,500 chars + 6,000-char skill, keeping `ANSWER_CONTRACT` intact!

- [ ] **Step 2: Run targeted tests to verify RED**

```bash
make test T="tests/activities/test_narration_styles_and_skills.py"
```

- [ ] **Step 3: Implement all 4 custom-template seam fixes and 3 skill-injection seams**

Implement per Spec §4.1 & §4.3 cleanly with full backward compatibility when optional ports are `None`.

- [ ] **Step 4: Run targeted tests & lint**

```bash
make test T="tests/activities/test_narration_styles_and_skills.py tests/activities/test_narration.py tests/assembly/ tests/application/"
make lint
```

- [ ] **Step 5: Commit Task 4**

```bash
git add python/src/thoth_control_plane/application/narration_script.py python/src/thoth_control_plane/activities/narration.py python/src/thoth_control_plane/application/narrations.py python/src/thoth_control_plane/api/routes/narrations.py python/src/thoth_control_plane/application/prompt_lab.py python/src/thoth_control_plane/application/prompt_proposals.py python/src/thoth_control_plane/api/routes/prompt_proposals.py python/src/thoth_control_plane/assembly/planner_service.py python/src/thoth_control_plane/assembly/adapters/planner_model.py python/src/thoth_control_plane/application/story_assist.py python/src/thoth_control_plane/api/routes/edit_documents.py python/tests/activities/test_narration_styles_and_skills.py
git commit -m "feat(narration): resolve custom templates and inject active skills"
```

---

## Task 5: Prompt → Template Generator (`StyleGenerateWorkflow`, `StyleGenerateActivity`, `StyleGeneratorService`, `worker.py`)

**Files:**
- Create: `python/src/thoth_control_plane/domain/style_generate.py`
- Create: `python/src/thoth_control_plane/activities/style_generate.py`
- Create: `python/src/thoth_control_plane/workflows/style_generate.py`
- Create: `python/src/thoth_control_plane/infrastructure/style_generate_gateway.py`
- Create: `python/src/thoth_control_plane/application/style_generator.py`
- Modify: `python/src/thoth_control_plane/worker.py` (register `StyleGenerateWorkflow` + `StyleGenerateActivity.run` on `PROMPT_PROPOSAL_TASK_QUEUE`)
- Create: `python/tests/application/test_style_generator.py`

- [ ] **Step 1: Write failing tests in `tests/application/test_style_generator.py` (RED)**

Cover Spec §4.2:
1. `StyleGenerateActivity.run` calls `provider.complete_json(...)`, returns `StyleGenerateOutput(data=...)` on valid dict and `StyleGenerateOutput(code="invalid_provider_output")` on non-dict/error.
2. `StyleGeneratorService.generate(workspace_id, project_id, prompt, base_template_id)`:
   - Verifies project belongs to `workspace_id` (`ProjectNotFound` on foreign project).
   - Uses `story_assist` preference, falling back to `narration_script` preference; raises `StyleGenerateNotConfigured` if neither configured.
   - Validates returned JSON strictly via `StyleTemplate`, sets `origin="prompt"`, `revision=1`, fresh `tpl_*` ID, and returns unsaved `{ template, summary }`.
   - Raises `StyleGenerateInvalidOutput` if LLM returns invalid beat/cut/enum values.
3. `build_prompt_proposal_worker` registers `StyleGenerateWorkflow` and `StyleGenerateActivity.run`.

- [ ] **Step 2: Run targeted tests to verify RED**

```bash
make test T="tests/application/test_style_generator.py"
```

- [ ] **Step 3: Implement workflow, activity, gateway, service & worker registration**

Implement per Spec §4.2 (`StyleGenerateWorkflow` imports inside `workflow.unsafe.imports_passed_through()`, `RetryPolicy(maximum_attempts=1)`, `start_to_close_timeout=timedelta(seconds=60)`, `PROMPT_PROPOSAL_TASK_QUEUE`).

- [ ] **Step 4: Run targeted tests & lint**

```bash
make test T="tests/application/test_style_generator.py tests/workflows/test_story_assist.py"
make lint
```

- [ ] **Step 5: Commit Task 5**

```bash
git add python/src/thoth_control_plane/domain/style_generate.py python/src/thoth_control_plane/activities/style_generate.py python/src/thoth_control_plane/workflows/style_generate.py python/src/thoth_control_plane/infrastructure/style_generate_gateway.py python/src/thoth_control_plane/application/style_generator.py python/src/thoth_control_plane/worker.py python/tests/application/test_style_generator.py
git commit -m "feat(styles): add prompt-to-template generator workflow and service"
```

---

## Task 6: FastAPI Routes (19 Routes), CORS `"DELETE"`, App Wiring & OpenAPI/TS Regeneration

**Files:**
- Create: `python/src/thoth_control_plane/application/skills.py`
- Create: `python/src/thoth_control_plane/application/gallery.py`
- Modify: `python/src/thoth_control_plane/api/routes/styles.py` (add 7 workspace `/styles*` routes)
- Create: `python/src/thoth_control_plane/api/routes/skills.py` (6 `/skills*` routes)
- Create: `python/src/thoth_control_plane/api/routes/gallery.py` (5 `/gallery*` routes + `GET /admin/gallery/candidates`)
- Modify: `python/src/thoth_control_plane/api/app.py` (wire stores/services/gateways, include routers under `/api/v1`, add `"DELETE"` to CORS `allow_methods`)
- Create: `python/tests/api/test_styles_skills_gallery.py`
- Modify: `python/tests/api/test_workflows.py` (add 19 new `(path, method)` pairs)
- Regenerate: `python/openapi.json` and `dashboard/src/api/generated/control-plane.ts`

- [ ] **Step 1: Write failing tests in `tests/api/test_styles_skills_gallery.py` (RED)**

Cover Spec §5:
1. Workspace styles: `GET /styles`, `GET /styles/{id}`, `POST /styles` (`201`), `POST /styles/{id}/duplicate` (`201`), `PUT /styles/{id}` (`200` + `409` stale `base_revision` + `422` built-in), `DELETE /styles/{id}` (`204` + `422` built-in), `POST /styles/generate` (`200` + `404` foreign `project_id`).
2. Skills: `GET /skills`, `POST /skills` (`201`, `409` dup slug, `422` invalid target/cap), `POST /skills/import` (`SKILL.md` → `201`), `GET /skills/{id}` (with rendered `markdown`), `PATCH /skills/{id}` (toggle `enabled`), `DELETE /skills/{id}` (`204`, cross-workspace `404`).
3. Gallery & governance: `GET /gallery` (omits `source_workspace_id`), `POST /gallery/{id}/install` (`201` into caller's workspace), `POST /gallery/publish-requests` (`403` for non-admin; `201` `pending` for customer item; immediate `approved` for admin's own item), `POST /gallery/publish-requests/{id}/decide` (`403`/`404` for non-creator; `approve` creates frozen `GalleryItem`), `GET /admin/gallery/candidates` (`403` non-admin, `200` admin).
4. Run `tests/api/test_route_isolation.py`, `tests/api/test_openapi_contract.py`, and `tests/api/test_workflows.py` (remember zero forbidden runner words in route module comments!).

- [ ] **Step 2: Run targeted API tests to verify RED**

```bash
make test T="tests/api/test_styles_skills_gallery.py tests/api/test_route_isolation.py tests/api/test_openapi_contract.py tests/api/test_workflows.py"
```

- [ ] **Step 3: Implement services, routes, `app.py` wiring, and regenerate OpenAPI & TS types**

- Use `Depends(current_actor)` on all mutating routes and `Depends(platform_actor)` on `POST /api/v1/gallery/publish-requests` and `GET /api/v1/admin/gallery/candidates`.
- Regenerate `python/openapi.json` (`python/scripts/export_openapi.py`) and `dashboard/src/api/generated/control-plane.ts` (`cd dashboard && bun run generate:control-plane-types`).

- [ ] **Step 4: Run API tests & lint**

```bash
make test T="tests/api/"
make lint
```

- [ ] **Step 5: Commit Task 6**

```bash
git add python/src/thoth_control_plane/application/skills.py python/src/thoth_control_plane/application/gallery.py python/src/thoth_control_plane/api/routes/styles.py python/src/thoth_control_plane/api/routes/skills.py python/src/thoth_control_plane/api/routes/gallery.py python/src/thoth_control_plane/api/app.py python/tests/api/test_styles_skills_gallery.py python/tests/api/test_workflows.py python/openapi.json dashboard/src/api/generated/control-plane.ts
git commit -m "feat(api): add style template, skill and gallery routes and schema"
```

---

## Task 7: Dashboard `/templates` Page (Templates, Skills, Gallery) & EN/ID i18n

**Files:**
- Create: `dashboard/src/api/templates-skills.ts`
- Create: `dashboard/src/features/templates/TemplatesPage.tsx`
- Create: `dashboard/src/features/templates/TemplatesPage.test.tsx`
- Modify: `dashboard/src/components/AppShell.tsx` (add `/templates` with `Sparkles` icon below `/assets`)
- Modify: `dashboard/src/App.tsx` (add `/templates` route & `PAGES` entry, keeping `/workflows` at `PAGES[0]`)
- Modify: `dashboard/src/lib/i18n.ts` (EN + ID keys passing `i18n.test.ts`)
- Modify: `dashboard/src/App.test.tsx` (insert `"/templates"` after `"/assets"` in `NAV` assertion)

- [ ] **Step 1: Write failing tests in `TemplatesPage.test.tsx` and update `App.test.tsx` (RED)**

Cover Spec §6:
1. Templates tab: lists built-in + custom templates, duplicates built-in, opens structured editor and saves new revision, opens **"Generate with Prompt"** modal (with project selector / 0-project hint) → previews generated template → saves.
2. Skills tab: imports `SKILL.md` via paste/file, creates skill via form, toggles `enabled` switch, exports `SKILL.md`, deletes skill.
3. Gallery tab: lists published templates & skills with creator credit, 1-click **Install** into workspace, displays **Pending Publish Approvals** for creators (Approve/Decline), shows **Admin Review** panel only when `me.platform_admin` is true.
4. Update `App.test.tsx` `NAV` href array; verify `i18n.test.ts` passes EN/ID parity.

- [ ] **Step 2: Run targeted dashboard tests to verify RED**

```bash
cd dashboard && bun test src/features/templates/TemplatesPage.test.tsx src/App.test.tsx src/lib/i18n.test.ts
```

- [ ] **Step 3: Implement `api/templates-skills.ts`, `TemplatesPage.tsx`, shell/route wiring & EN/ID i18n**

Use only canonical CSS tokens (`bg-bg`, `bg-well`, `bg-surface`, `bg-raised`, `border-hairline`, `text-ink`, `text-muted-ink`, `text-faint`, `text-copper`).

- [ ] **Step 4: Run dashboard tests & build**

```bash
make dashboard-test
make dashboard-build
```

- [ ] **Step 5: Commit Task 7**

```bash
git add dashboard/src/api/templates-skills.ts dashboard/src/features/templates/TemplatesPage.tsx dashboard/src/features/templates/TemplatesPage.test.tsx dashboard/src/components/AppShell.tsx dashboard/src/App.tsx dashboard/src/lib/i18n.ts dashboard/src/App.test.tsx
git commit -m "feat(dashboard): add templates, skills and gallery page"
```

---

## Task 8: Full Verification, Graphify Update, Checkpoint & `CHANGELOG.md`

**Files:**
- Track spec & plan (force-add since `docs/superpowers/` is gitignored):
  - `docs/superpowers/specs/2026-11-29-style-templates-and-skills-design.md`
  - `docs/superpowers/plans/2026-11-29-style-templates-and-skills.md`
- Update: `CHANGELOG.md`
- Update: `.superpowers/sdd/2026-11-29-style-templates-and-skills/progress.md` (gitignored; do not commit)

- [ ] **Step 1: Run full verification suite in WSL**

```bash
make lint
make test
make dashboard-test
make dashboard-build
```
*(Also run `make test-postgres` if throwaway Postgres is available in WSL; record exact pass/skip result.)*
Verify every exit code is `0`.

- [ ] **Step 2: Refresh local code index**

Run `graphify update .` (never stage `graphify-out/`, `.codegraph/`, or `.superpowers/`).

- [ ] **Step 3: Record results in `CHANGELOG.md` and `.superpowers/sdd/2026-11-29-style-templates-and-skills/progress.md`**

Include exact verification counts, full commit list (`master..HEAD`), and **Next steps** (Codex review of `master..HEAD` -> push `feat/style-templates-and-skills` & open PR -> CI green -> deploy stage1 branch image applying migration `0037` -> live acceptance test of Prompt → Template, `SKILL.md` import + narration check, Gallery publish/install with cost estimate first -> merge PR).

- [ ] **Step 4: Commit docs & spec/plan**

```bash
git add -f docs/superpowers/specs/2026-11-29-style-templates-and-skills-design.md docs/superpowers/plans/2026-11-29-style-templates-and-skills.md
git add CHANGELOG.md
git commit -m "docs: record style templates, skills and gallery slice 1"
```

- [ ] **Step 5: Hard stop & report back for Codex review**

Do NOT push, open a PR, merge, deploy, or run live/paid calls.
