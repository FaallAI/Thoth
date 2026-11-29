# Style Template System (Slice 1): Custom Templates, Prompt → Template, Installable Skills (`SKILL.md`), & Gallery — Design Specification

**Date:** 2026-11-29
**Status:** Approved (operator, 2026-11-29)
**Branch:** `feat/style-templates-and-skills` (cut from `master` `7663e7fc`; carries unpushed docs commit `c46cb32e`, PR #147 merge record, and `docs/ROADMAP.md` status addition)
**Roadmap Reference:** `docs/ROADMAP.md` — *Style template track* (Steps 2 & 4) + operator extension (2026-11-29): declarative installable `SKILL.md` skills for SaaS users.

---

## 1. Goal & Scope (Slice 1 of 3)

Today Thoth ships two read-only built-in style templates (`style_a` IsseiNugroho, `style_b` WinNews) defined in `domain/style_templates.py`, and four runtime seams hardcode `BUILT_IN_STYLES` (`activities/narration.py:_style_of`, `application/narrations.py:preview`, `application/prompt_lab.py:_require_variant`, `application/prompt_proposals.py:get_starter`). Customers cannot create custom style templates, generate a template from a natural-language prompt, install reusable AI editing/writing skills (`SKILL.md`), or browse/install curated community templates and skills.

This specification defines **Slice 1** of the Style Template & Skill System:
1. **Custom Style Templates:** Duplicate built-in or existing templates, edit every schema-validated field (beats, cuts, captions, narration starter, delivery stress rules), save new revisions per workspace, and resolve custom templates across Studio style apply, Cut Preview, Prompt Lab, narration scripting, voicing, and planning.
2. **Prompt → Template:** Generate a validated `StyleTemplate` proposal from a natural-language prompt (via a dedicated JSON-completion workflow/activity on `PROMPT_PROPOSAL_TASK_QUEUE`, never producing a free-form timeline), preview/tweak it, and save into the workspace.
3. **Installable Declarative Skills (`SKILL.md`):** Users can create, paste/upload a `SKILL.md` file (YAML-style frontmatter + Markdown instructions, parsed with stdlib only), or 1-click install skills from the Gallery into their workspace, toggle them ON/OFF, and target specific AI stages (`narration_script`, `planner`, `story_assist`, and forward-compatible `prompt_edit`). Active skills inject safely into narration script, visual planner, and Story Assist prompts **before** immutable fact-grounding and JSON answer contracts.
4. **Template & Skill Gallery (Creator-Approved Publishing):** Customer templates and skills are private to their workspace by default. Platform admins (`Depends(platform_actor)`) can inspect/copy any workspace's template or skill and request publication; publishing to all workspaces happens **only after the creator explicitly approves**, creating a **frozen immutable versioned snapshot** with creator credit (operator ruling, 2026-10-31).

### Explicit Non-Goals (Deferred to Slices 2 & 3)
- **Slice 2 (Next):** Prompt Editing of a Studio draft (`EditDocumentPatch` chat + editor-critic loop, automatically consuming installed skills targeting `prompt_edit`).
- **Slice 3 (Later):** Reference Video → Template extraction (shot rhythm, OCR captions, transcript pace, keyframe layout → proposed template with confidence).
- **No arbitrary code execution / plugins / MCP tools in user skills:** Skills are strictly declarative Markdown + validated metadata.
- **No shared SFX gallery uploads in this slice:** Existing workspace asset library (`0031`) handles private SFX; shared SFX publishing stays separate.

---

## 2. Core Contracts & Domain Models

### 2.1 Extended `StyleTemplate` (`domain/style_templates.py` & `application/styles.py`)
- Extend `StyleTemplate.origin` from `Literal["built_in"]` to:
  ```python
  StyleOrigin = Literal["built_in", "custom", "prompt", "gallery"]
  ```
  with default `"built_in"` on decode if omitted so older stored rows remain valid.
- Add optional metadata fields with safe defaults (backward compatible with existing `style_templates.body` JSONB):
  - `description: Annotated[str, Field(max_length=400)] = ""`
  - `source_gallery_id: str | None = None`
  - `source_gallery_version: int | None = None`
  - `creator_credit: str | None = None`
- Extend `StyleSummary` (in `application/styles.py:59-62`) with optional defaulted fields so existing Studio/TS callers remain type-compatible:
  - `origin: StyleOrigin = "built_in"`
  - `description: str = ""`
  - `editable: bool = False` (true for workspace-owned templates, false for `built_in`)
- **Custom template IDs:** `tpl_<24 hex>` (valid `OpaqueId`; built-ins remain `"style_a"`, `"style_b"`).
- **Soft-archiving (multi-revision safe):** `style_templates` has `PRIMARY KEY (workspace_id, template_id, revision)`. Archiving a custom template MUST set `archived_at = now()` on **all revisions** of `(workspace_id, template_id)` so older revision `N-1` can never resurface. Active pickers (`list_for(workspace_id)`) exclude rows where `archived_at IS NOT NULL`, while `get(template_id, workspace_id, include_archived=True)` still resolves archived templates so existing drafts referencing them continue to narrate, preview, and re-voice cleanly.

### 2.2 Declarative Skill (`domain/skills.py`)
```python
SkillTarget = Literal["narration_script", "planner", "story_assist", "prompt_edit"]
SKILL_TARGETS: frozenset[str] = frozenset(get_args(SkillTarget))
SkillOrigin = Literal["built_in", "custom", "gallery"]
SKILL_ORIGINS: frozenset[str] = frozenset(get_args(SkillOrigin))
MAX_SKILL_INSTRUCTIONS = 8_000
MAX_SKILLS_PER_WORKSPACE = 50
MAX_SKILL_PROMPT_CHARS = 6_000  # hard total budget injected into one AI stage prompt
```

- **`WorkspaceSkill(StrictModel)`:**
  - `skill_id`: `skl_<24 hex>` (valid `OpaqueId`)
  - `slug`: `^[a-z0-9][a-z0-9-]{1,62}$` (unique per workspace)
  - `name`: `1–120` chars
  - `description`: `0–300` chars
  - `targets`: non-empty deduplicated `list[SkillTarget]`
  - `instructions`: Markdown body (`1–8,000` chars, NUL-stripped)
  - `template_id`: optional linked `StyleTemplate` ID (`str | None = None`)
  - `enabled`: `bool = True`
  - `origin`: `SkillOrigin = "custom"`
  - `revision`: `int >= 1`
  - `source_gallery_id`: `str | None = None`
  - `source_gallery_version`: `int | None = None`
  - `creator_credit`: `str | None = None`
  - `created_at`, `updated_at`: UTC timestamps
  *(Never expose `workspace_id` in public cross-workspace projections; avoid `FORBIDDEN_NAMES` such as `created_by` or `provenance`.)*

- **`SKILL.md` Parser (`domain/skills.py:parse_skill_markdown`):**
  - **Stdlib-only parser** (`pyyaml` is not a direct dependency in `pyproject.toml`): parses `--- ... ---` frontmatter (`key: value`, inline `[a, b]` lists, and `- item` YAML lists cleanly).
  - Frontmatter fields:
    - `name` (required, 1–120 chars)
    - `description` (optional, 0–300 chars)
    - `slug` (optional; auto-slugified from `name` if omitted)
    - `targets` (optional; defaults to `["narration_script"]`; accepts comma-separated string or list; rejects unknown target names with `422`)
    - `template_id` (optional)
  - Body (after closing `---`): `instructions` (required non-empty, <= 8,000 chars).
  - Also provide `render_skill_markdown(skill) -> str` for copy/export as `SKILL.md`.

- **Prompt Composition Helper (`domain/skills.py:format_active_skills`):**
  - Pure helper taking enabled `WorkspaceSkill`s filtered by `target` (ordered deterministically by `updated_at DESC, slug ASC`), formatting each as `### Skill: {name}\n{instructions}` and capping total output at `max_chars: int = MAX_SKILL_PROMPT_CHARS`.
  - Returns `""` when no active skill targets that stage (zero prompt diff for workspaces with no skills).

### 2.3 Gallery & Creator-Approved Publishing (`domain/gallery.py`)
- `GalleryKind = Literal["style_template", "skill"]`
- `PublishRequestStatus = Literal["pending", "approved", "declined"]`
- **`GalleryItem(StrictModel)` (public projection):** immutable published snapshot (`gallery_id` = `gal_<24 hex>`, `version` >= 1, `kind`, `slug`, `name`, `description`, `creator_credit`, `payload` JSON snapshot of `StyleTemplate` or `SkillSnapshot`, `published_at`). **Omits `source_workspace_id`** from public API responses so workspaces never see each other's workspace IDs!
- **`GalleryPublishRequest(StrictModel)`:** (`request_id` = `gpr_<24 hex>`, `kind`, `source_workspace_id`, `source_item_id`, `source_revision`, `proposed_credit`, `note`, `status`, `requested_by`, `decided_by`, `gallery_id`, `created_at`, `decided_at`).
- **Governance invariant (operator ruling 2026-10-31):**
  - A customer's workspace item CANNOT become a `GalleryItem` without an explicit `POST /api/v1/gallery/publish-requests/{request_id}/decide` (`decision: "approve"`) called by an actor belonging to `source_workspace_id`.
  - Only a platform admin (`Depends(platform_actor)`) can create a publish request (or publish their own workspace's item directly in one step, which still records an approved audit row).
  - Installing from Gallery (`POST /api/v1/gallery/{gallery_id}/install`) copies the frozen `payload` into the caller's workspace as a new editable `StyleTemplate` (`origin="gallery"`) or `WorkspaceSkill` (`origin="gallery"`).

---

## 3. Database Migration (`0037_style_templates_and_skills.sql`) & ORM Parity

Add `python/migrations/editor/0037_style_templates_and_skills.sql` and Alembic wrapper `python/migrations/editor/alembic/versions/0037_style_templates_and_skills.py` (`revision = "0037"`, `down_revision = "0036"`). *(Note: parked local branch `feat/stage8-discovery` also holds an unmerged `0037_discovery`; if it ever resumes after this PR merges, it will renumber to `0038`.)*

1. **Extend existing `style_templates` table (additive only):**
   - `ALTER TABLE style_templates ADD COLUMN archived_at TIMESTAMPTZ;`
   - Add `archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)` to `StyleTemplateRow` in `infrastructure/editor_models.py` so `test_editor_models_postgres.py` matches Postgres verbatim.
2. **Create `workspace_skills`:**
   - `skill_id TEXT PRIMARY KEY`
   - `workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id)`
   - `slug TEXT NOT NULL`
   - `name TEXT NOT NULL`
   - `description TEXT NOT NULL DEFAULT ''`
   - `targets JSONB NOT NULL DEFAULT '["narration_script"]'`
   - `instructions TEXT NOT NULL`
   - `template_id TEXT`
   - `enabled BOOLEAN NOT NULL DEFAULT TRUE`
   - `origin TEXT NOT NULL DEFAULT 'custom' CHECK (origin IN ('built_in', 'custom', 'gallery'))`
   - `revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)`
   - `source_gallery_id TEXT`
   - `source_gallery_version INTEGER`
   - `creator_credit TEXT`
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - `UNIQUE (workspace_id, slug)`
   - `INDEX workspace_skills_workspace (workspace_id, enabled, updated_at DESC)`
3. **Create `gallery_items`:**
   - `gallery_id TEXT NOT NULL`
   - `version INTEGER NOT NULL CHECK (version > 0)`
   - `kind TEXT NOT NULL CHECK (kind IN ('style_template', 'skill'))`
   - `slug TEXT NOT NULL`
   - `name TEXT NOT NULL`
   - `description TEXT NOT NULL DEFAULT ''`
   - `source_workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id)`
   - `source_item_id TEXT NOT NULL`
   - `creator_credit TEXT NOT NULL`
   - `payload JSONB NOT NULL`
   - `published_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - `archived_at TIMESTAMPTZ`
   - `PRIMARY KEY (gallery_id, version)`
   - `INDEX gallery_items_kind_published (kind, published_at DESC)`
4. **Create `gallery_publish_requests`:**
   - `request_id TEXT PRIMARY KEY`
   - `kind TEXT NOT NULL CHECK (kind IN ('style_template', 'skill'))`
   - `source_workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id)`
   - `source_item_id TEXT NOT NULL`
   - `source_revision INTEGER NOT NULL CHECK (source_revision > 0)`
   - `proposed_credit TEXT NOT NULL`
   - `note TEXT NOT NULL DEFAULT ''`
   - `status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined'))`
   - `requested_by TEXT NOT NULL`
   - `decided_by TEXT`
   - `gallery_id TEXT`
   - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
   - `decided_at TIMESTAMPTZ`
   - `INDEX gallery_publish_requests_workspace (source_workspace_id, status, created_at DESC)`

**ORM Base & SQLite Parity:**
- Map `workspace_skills`, `gallery_items`, and `gallery_publish_requests` in `infrastructure/skills_models.py` on **`source_account_models.Base`** using `mapped_column(JSON)` and `UtcDateTime` (no ORM FK to `workspaces`, keeping `EditorBase` untouched for `test_editor_models_postgres.py`), and enforce all Postgres `CHECK` enum sets (`SKILL_TARGETS`, `SKILL_ORIGINS`, `GALLERY_KINDS`, `PUBLISH_REQUEST_STATUSES`) in Python inside `SkillStore` / `GalleryStore` so fast in-memory SQLite unit tests catch any Postgres CHECK drift.
- Extend `PostgresStyleTemplateRepository` & `MemoryStyleTemplateRepository` (`infrastructure/style_template_repository.py`) with `save()`, `archive()`, `list_all_for_admin()`, and `get(..., include_archived=False)`.
- **Rollback safety:** Purely additive column + 3 new tables; rolling back requires restoring image pins only.

---

## 4. Runtime Integration: Custom Templates, Prompt → Template, & Skill Injection

### 4.1 Fixing ALL 4 `BUILT_IN_STYLES`-Only Seams
Every seam that previously hardcoded `BUILT_IN_STYLES` MUST resolve custom & installed workspace templates:
1. **`activities/narration.py` (`_style_of` → `_resolve_style`, called at `write_script`, `_stability`, and `_write`):**
   - Wire `style_templates` (and `skills`) into `NarrationPorts` and `build_narration_activities()`.
   - `_resolve_style(ports, project_id, document)` checks `BUILT_IN_STYLES` first, else resolves `workspace = await ports.workspace_of(project_id)` and calls `ports.style_templates.get(template_id, workspace, include_archived=True)`.
2. **`application/narrations.py:127` (`NarrationService.preview`) & `api/routes/narrations.py:95-99`:**
   - Inject `style_templates` into `NarrationService` (`api/app.py`) and pass `principal.workspace_id` from the route so **Cut Preview** works on drafts styled with custom `tpl_*` templates (including archived ones) instead of failing `409 no_script`.
3. **`application/prompt_lab.py:83-88` (`PromptLabService._require_variant`):**
   - When `stage_id == STYLE_STAGE`, allow any valid non-empty `OpaqueId` `variant` (not just `variant in BUILT_IN_STYLES`), while still rejecting non-empty `variant` on non-style stages. This lets `resolve_style_prompt()` and Prompt Lab read/save bindings for custom `tpl_*` templates cleanly.
4. **`application/prompt_proposals.py:93-109` (`get_starter`) & `api/routes/prompt_proposals.py:101-114`:**
   - Resolve `variant` via `style_templates.get(variant, principal.workspace_id)` (falling back to `BUILT_IN_STYLES`) so `GET /api/v1/prompt-stages/style_script/starter?variant=tpl_...` returns the custom template's `narration.starter` instead of `404`.

### 4.2 Prompt → Template Generation (`application/style_generator.py`, `workflows/style_generate.py`, `activities/style_generate.py`)
- Because `StoryAssistActivity.run()` hard-validates the 3-key `("title", "reason", "text")` contract, add a minimal dedicated `StyleGenerateWorkflow` + `StyleGenerateActivity` on the existing **`PROMPT_PROPOSAL_TASK_QUEUE`** (reusing `OpenAICompatiblePromptProvider.complete_json` and `metering.project_scope`; registered alongside `PromptProposalWorkflow` and `StoryAssistWorkflow` in `worker.py:264-265`).
- Input: `StyleGenerateInput(project_id, provider_id, model_id, system, user)` (with `max_length=16_000` for `system` so the full enum guide + base template JSON never trips length validation; output: `StyleGenerateOutput(data: dict[str, Any] | None = None, code: AssistFailure | None = None)`).
- Endpoint `POST /api/v1/styles/generate` (`{ project_id, prompt, base_template_id? }`):
  - **Explicit project ownership check:** Because `project_id` is in the JSON body (not path params), explicitly verify `project_store.get(project_id, principal.workspace_id)` (`404 project_not_found` for a foreign project).
  - Resolves provider preference from `story_assist` stage, falling back to `narration_script` stage (checking `"improve" in model.capabilities` and `len(user) <= model.max_input_chars` gracefully).
  - Validates the returned JSON strictly through `StyleTemplate` (`origin="prompt"`, `revision=1`, preview `template_id = f"tpl_{uuid4().hex[:24]}"`, **unsaved** until the user saves via `POST /api/v1/styles`).

### 4.3 Injecting Installed Skills Into AI Stages
1. **Narration Script (`application/narration_script.py` + `activities/narration.py`):**
   - Add optional `skills_prompt: str = ""` to `build_script_request(...)`.
   - When non-empty, insert `## Installed Workspace Skills\n{skills_prompt}` in `system` **after** the style/project prompt and **before** `SOURCE_RULES` and `ANSWER_CONTRACT`.
   - `NarrationActivities.write_script()` loads enabled workspace skills targeting `"narration_script"` via `ports.skills` (gracefully degrading to `""` on error or when `ports.skills is None`).
2. **Visual Planner (`assembly/planner_service.py` + `assembly/adapters/planner_model.py`):**
   - Add optional `skill_notes: str = ""` to `Planner.plan(...)` and **`PlannerModel.ask(...)`** (`planner_model.py:189`, appended to planner guidance only when non-empty).
   - `NarrationActivities._plan()` loads enabled workspace skills targeting `"planner"` and passes `format_active_skills(...)`. *(Note: `DraftPlan` caches per-beat picks by `words_key`, so editing planner skills takes effect on freshly planned beats.)*
3. **Story Assist (`application/story_assist.py` + `api/routes/edit_documents.py`):**
   - Pass `workspace_id = principal.workspace_id` into `StoryAssistService.propose(...)` (default `None` for backward compatibility).
   - Load enabled workspace skills targeting `"story_assist"`, **explicitly budgeting the skill block** so `len(system) <= 12_000` (`StoryAssistInput.system` `max_length`), keeping `ANSWER_CONTRACT` always intact at the end.

---

## 5. REST API Contract

- Every mutating route (`POST`, `PUT`, `PATCH`, `DELETE`) MUST use `Depends(current_actor)` (or `Depends(platform_actor)` for admin routes) to enforce write scope and same-site `Origin`.
- Every `/api/v1/admin/*` route MUST use `Depends(platform_actor)` (`api/dependencies.py:125-131`, checking `is_platform_admin(principal)` and `"admin" in principal.scopes`, satisfying `test_route_isolation.py:67-75`).
- Route modules under `api/routes/` MUST never mention process-runner tokens (`Command(`, `subprocess`, `bun`, `scout`, `stdout`, `"thoth"`) even in comments (`test_workflows.py:512-529`).
- Add `"DELETE"` to CORS `allow_methods` in `api/app.py:560`.

### 5.1 Workspace Style Templates (`/api/v1/styles*`)
*(Existing `/api/v1/projects/{project_id}/styles` and apply/undo routes stay untouched and now return both built-in and active custom workspace templates.)*

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /api/v1/styles` | `current_principal` | List built-in + caller's active workspace templates (full `StyleTemplate` + `editable`) |
| `GET /api/v1/styles/{template_id}` | `current_principal` | Get one template (built-in or caller's workspace; `404` otherwise) |
| `POST /api/v1/styles` | `current_actor` | Create custom template (`201`, `origin="custom"` or `"prompt"`, `revision=1`) |
| `POST /api/v1/styles/{template_id}/duplicate` | `current_actor` | Clone any readable template (built-in or custom) into editable workspace template (`201`) |
| `PUT /api/v1/styles/{template_id}` | `current_actor` | Save new revision (`revision = prev + 1`, optimistic concurrency via `base_revision` → `409`; `422` on built-in) |
| `DELETE /api/v1/styles/{template_id}` | `current_actor` | Soft-archive all revisions of custom template (`204`; `422` on built-in) |
| `POST /api/v1/styles/generate` | `current_actor` + `current_principal` | **Prompt → Template**: verify `project_id` ownership (`404`), generate unsaved validated `StyleTemplate` proposal (`200`; `422` invalid/unconfigured, `503` unavailable) |

### 5.2 Workspace Skills (`/api/v1/skills*`)

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /api/v1/skills` | `current_principal` | List caller's workspace skills (`?target=...` optional filter) |
| `POST /api/v1/skills` | `current_actor` | Create skill from structured JSON (`201`; `409` duplicate slug; `422` cap > 50 or invalid target) |
| `POST /api/v1/skills/import` | `current_actor` | Import/install from raw `SKILL.md` Markdown string (`{ markdown: str }` → `201`) |
| `GET /api/v1/skills/{skill_id}` | `current_principal` | Get one skill (includes rendered `markdown` for copy/export) |
| `PATCH /api/v1/skills/{skill_id}` | `current_actor` | Update `name`, `description`, `targets`, `instructions`, `template_id`, or `enabled` (`200`, bumps `revision`) |
| `DELETE /api/v1/skills/{skill_id}` | `current_actor` | Delete workspace skill (`204`, `Response(status_code=204)`) |

### 5.3 Gallery & Creator-Approved Publishing (`/api/v1/gallery*`, `/api/v1/admin/gallery/*`)

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /api/v1/gallery` | `current_principal` | List published Gallery items (`?kind=style_template\|skill`, latest version per `gallery_id`, omits `source_workspace_id`) |
| `POST /api/v1/gallery/{gallery_id}/install` | `current_actor` | 1-click install frozen snapshot into caller's workspace (`201`, returns created `StyleTemplate` or `WorkspaceSkill`) |
| `GET /api/v1/gallery/publish-requests` | `current_principal` | List publish requests for caller's workspace (all requests if `is_platform_admin(principal)`) |
| `POST /api/v1/gallery/publish-requests` | `platform_actor` | Request publication of any workspace's template or skill (`proposed_credit`, `note`). Own-workspace items publish immediately (`approved`); other workspaces create `pending` waiting for creator approval (`201`) |
| `POST /api/v1/gallery/publish-requests/{request_id}/decide` | `current_actor` | Source workspace creator only (`403`/`404` otherwise): `{ decision: "approve" \| "decline", creator_credit? }`. `"approve"` freezes snapshot into `gallery_items` (`200`) |
| `GET /api/v1/admin/gallery/candidates` | `platform_actor` | Browse private workspace templates & skills across workspaces so the operator can inspect, copy, or request publication (operator ruling, 2026-10-31) |

- Update `test_openapi_exposes_exact_required_path_method_pairs` (`tests/api/test_workflows.py`) with all 19 new `(path, method)` pairs, regenerate `python/openapi.json` (`python/scripts/export_openapi.py`), and regenerate `dashboard/src/api/generated/control-plane.ts` (`cd dashboard && bun run generate:control-plane-types`).

---

## 6. Dashboard UI (`/templates`)

- Add `{ path: "/templates", label: "nav.templates", icon: Sparkles }` to `NAV` (`dashboard/src/components/AppShell.tsx`, right below `/assets`) and `PAGES` (`dashboard/src/App.tsx`, keeping `/workflows` at `PAGES[0]`).
- Full EN + ID translations in `dashboard/src/lib/i18n.ts` passing `i18n.test.ts` exact key & placeholder parity.
- Canonical design tokens only (`bg-bg`, `bg-well`, `bg-surface`, `bg-raised`, `border-hairline`, `text-ink`, `text-muted-ink`, `text-faint`, `text-copper`).
- Three tabs in `dashboard/src/features/templates/TemplatesPage.tsx`:
  1. **Templates:** Built-in cards (Style A, Style B with *"Duplicate"*), custom workspace template cards (Edit / Duplicate / Archive), structured **Template Editor drawer/modal** (name, description, cuts, captions, narration starter & delivery stress rules, per-beat look), and **"Generate with Prompt"** modal (picks active project or first available project with a clear hint if the workspace has 0 projects → preview generated template → edit/save).
  2. **Skills:** List of workspace skills with ON/OFF toggle, target-stage badges (`Script`, `Planner`, `Assist`, `Edit`), origin/credit badge, **"Import SKILL.md"** modal (upload `.md` file or paste Markdown with live preview), **"New Skill"** form, edit/export/delete.
  3. **Gallery:** Published templates & skills with kind filter, creator credit badge, 1-click **"Install"** button; **Pending Publish Approvals** banner for creators to Approve/Decline operator requests; and an **Admin Review** panel (visible only when `me.platform_admin`) to inspect workspace items and request publication.

---

## 7. Carry-Over Hygiene & Verification Strategy

- Cut `feat/style-templates-and-skills` fresh from `master` (`7663e7fc`), cherry-pick unpushed docs commit `c46cb32e`, record PR #147 merge (`7663e7fc`) in `CHANGELOG.md`, and append completed Reference-Faithful Editing Track + Style Template System Slice 1 start to `docs/ROADMAP.md` (additions only).
- **New tests:**
  - `tests/domain/test_skills.py` (stdlib `SKILL.md` parsing/rendering, target validation, 6,000-char prompt budget, backward-compatible `StyleTemplate` decoding)
  - `tests/infrastructure/test_skills_and_gallery.py` (workspace isolation, CHECK parity on SQLite, multi-revision soft-archive across all revisions, creator-approval publishing gate, frozen snapshots)
  - `tests/application/test_style_generator.py` (`StyleGenerateWorkflow` / `StyleGenerateActivity` JSON validation, markdown fence stripping, project ownership `404`, refusal on invalid schema, provider preference fallback)
  - `tests/activities/test_narration_styles_and_skills.py` (custom template resolution across `_resolve_style`, `_stability`, `NarrationService.preview`, `PromptLabService._require_variant`, `get_starter`; skill injection in `build_script_request`, `PlannerModel.ask`, and `StoryAssistService` respecting 12k cap)
  - `tests/api/test_styles_skills_gallery.py` (all 19 routes, auth/workspace isolation, `platform_actor` `403` enforcement, creator-only approval `403`/`404`, `409` revision/slug conflicts, OpenAPI & route isolation compliance)
  - `dashboard/src/features/templates/TemplatesPage.test.tsx` (templates CRUD + Prompt → Template modal, skills import/toggle/delete, gallery install + creator approve/decline + admin panel visibility)
- **Updated strict existing tests (zero weakened assertions):**
  - `tests/operations/test_editor_migrations.py` & `tests/operations/test_editor_migrations_postgres.py` (`0037_style_templates_and_skills`, counts `36→37`, `30→31`, `23→24`, and `0036` test isolated cleanly)
  - `tests/api/test_workflows.py` (19 new route pairs + regenerated `python/openapi.json` & `dashboard/src/api/generated/control-plane.ts`)
  - `dashboard/src/App.test.tsx` (insert `"/templates"` after `"/assets"` in `NAV`)
  - Full verification: `make lint`, `make test`, `make dashboard-test`, `make dashboard-build`, `make test-postgres` (if available), `graphify update .`.
