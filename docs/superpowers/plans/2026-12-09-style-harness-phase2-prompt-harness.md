# Style Harness Phase 2 (Prompt Harness) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From the dashboard, a workspace writer describes a style, or asks for a change to one of
their styles. Thoth's harness then writes the template fields and slot modules, checks and probes
them, and critiques the stills, up to three rounds. The writer watches the run and the live
preview, then approves slots as in phase 1. Before any harness code exists, the two residual risks
of phase 1 are closed or narrowed.

**Architecture:**

- **Risk fixes first.**
  - Render and probe Chromium reach only loopback, through Remotion's `chromiumOptions.flags`.
  - The preview frame strips DOM access from module output and removes WebRTC.
- **One long activity per run.** A Temporal workflow runs `run_style_harness` in the worker. The
  activity drives a multi-turn tool loop through a new `chat` call on the OpenAI-compatible
  provider, and appends progress to a `style_harness_runs` row that the dashboard polls.
- **Tools work on a working copy** of the template. A `probe` saves a revision and probes every
  slot once, so its evidence is the same evidence phase 1's approval needs.
- **The cap is enforced from the price table** that metering already uses. A model with no price
  cannot run.
- **The workshop page** sits beside Templates. It holds the chat and the live preview, which plays
  the checked-in probe fixture in the isolated frame. It also holds slot review and the run history.

**Tech Stack:**

- Python 3.12, FastAPI, Pydantic, Temporal, SQLAlchemy and Alembic (`python/`);
- Bun with Remotion 4.0.548 (`renderer/`);
- React 19 and Vite (`dashboard/`, `dashboard/preview-frame/`);
- Caddy (`deploy/web/`) and Docker Compose.

**Spec:** [`docs/superpowers/specs/2026-12-08-style-harness-design.md`](../specs/2026-12-08-style-harness-design.md),
sections 5.3–5.5, 5.7 and phase 2 of section 7. Phase 1 plan:
[`2026-12-08-style-harness-phase1-foundation.md`](2026-12-08-style-harness-phase1-foundation.md).

## Global Constraints

### Behaviour and contracts

- A and B, and every render without slots, stay byte-identical. Run `f1_verify3.sh` before the
  branch is offered for push. The Chromium flags of Task 1 change how the browser reaches the
  network, not what it draws.
- The harness never approves a slot. Approval stays the phase-1 UI action by a workspace writer.
- Everything the model writes goes through the phase-1 gate, probe and approval. The harness has no
  path to a real render.
- Spending: the default cap is **$5 per run**, and a person may set it from $0.50 to $50. The run
  never starts a model call that could take it past the cap. Reaching the cap stops the run and
  saves its last state as a draft revision.
- **Rounds:** at most **3** probe-and-critique rounds per run. After the third critique the model
  may only call `finish`.
- **Confirmation:** once per run. The UI shows the run's estimate and cap and waits for "Lanjut".
  The calls inside the run then go unattended.
- **Metering:** every model call goes through `metering.record_call` inside the workflow's meter
  scope.
- **Run lifecycle:** one running run per template. A second start answers 409 `style_harness_busy`.
- **Graceful degradation:** each of these refusals leaves Templates, Studio and phase 1 working:
  - no Temporal: 503 `style_harness_unavailable`;
  - no catalog model with the `style_harness` capability: 409 `style_harness_not_configured`;
  - a chosen model with no token price: 409 `style_harness_unpriced`;
  - `THOTH_RENDERER_SANDBOX_URL` unset: 503 `style_probe_unavailable`.
- New schema and payload fields carry defaults. The migration is `0039_style_harness_runs`.
- Slot names, import allow-list and size caps are phase 1's and do not change.

### Dependencies and security

- No new dependency, in any package.
- Bundled skill text is written by us, in our own words. No third-party skill text is bundled in
  this phase.
- The workshop preview plays only the checked-in probe fixture, never a person's draft or media.

### Repository rules

- Chat with the operator in Indonesian. Everything in the repository is in English.
- Commits are one line, `type: lowercase imperative`, at most 72 characters, with no body, no
  trailer, and no AI attribution.
- Never stage `.superpowers/`, `graphify-out/`, `.codegraph/`, `.serena/`, `reports/` or
  `research_notes/`.
- `CHANGELOG.md` uses CRLF line endings. Edit it with a method that keeps them; Git Bash `sed -i`
  strips them.
- Work on `feat/style-harness-prompt`, branched from `feat/style-harness-foundation` at 96ec65a1.
  Never work on `master`, and do not touch `feat/stage8-discovery`.
- Push, merge, deploy and every live or paid run are operator gates. The executor stops before each
  one. Every test uses fake providers.

## Review Focus

1. **Malformed tool calls.** The model sends arguments that are not JSON, names an unknown tool, or
   gives `write_slot` both `source` and `edits`. The tool answers an error the model can read, and
   the run goes on, counted against the turn limit. Covered in Task 6.
2. **The cap is reached mid-run.** The run stops before the call that could cross the cap, saves the
   working copy as a revision, and ends `stopped_cap`. The UI shows what was spent. Covered in
   Task 7.
3. **A person edits the template while a run works on it.** The run's next save conflicts. The run
   ends `failed` with `style_revision_conflict` and overwrites nothing. Covered in Task 7.
4. **Cancel during a probe.** The activity stops at its next heartbeat, saves the last state, and
   ends `cancelled`. Covered in Task 7.
5. **The worker dies mid-run.** The heartbeat times out and the workflow marks the run `failed` with
   `harness_interrupted`, so the row never stays `running`. Covered in Task 7.

---

### Task 1: Render and probe pages reach only loopback (closes residual risk 2)

**Files:**

- Modify: `renderer/src/remotion-adapter.ts:44` (`RENDER_CHROMIUM_OPTIONS`).
- Test: `renderer/src/remotion-adapter.test.ts` (existing), plus a new
  `renderer/src/chromium-egress.test.ts`.

**Interfaces:**

- **Produces:** `RENDER_CHROMIUM_OPTIONS` carries `flags`. Every `renderMedia`, `renderStill` and
  `selectComposition` call already passes this object, for jobs and probes alike. Check that the
  probe path uses it too; if it does not, make it.

- [ ] **Step 1: Write the failing tests**
  - `remotion-adapter.test.ts`: expect `RENDER_CHROMIUM_OPTIONS.flags` to equal:
    - `"proxy-server": "http://127.0.0.1:9"`;
    - `"force-webrtc-ip-handling-policy": "disable_non_proxied_udp"`;
    - `"dns-prefetch-disable": true`.

    Also expect `enableMultiProcessOnLinux: true` to stay.
  - `chromium-egress.test.ts`:
    - Open a browser through `openBrowser` from `@remotion/renderer` with `RENDER_CHROMIUM_OPTIONS`.
    - Serve a page from a `Bun.serve` bound to `0.0.0.0`.
    - Loading it through `http://127.0.0.1:<port>` succeeds.
    - Loading it through the machine's first non-loopback IPv4 address (`os.networkInterfaces()`)
      fails.
    - `test.skipIf` when no such address exists or no browser is installed. Remotion's own browser
      download stays off.
- [ ] **Step 2: Run `bun --cwd=renderer test src/remotion-adapter.test.ts src/chromium-egress.test.ts`.**
  Expected: FAIL, because `flags` is undefined and the non-loopback load succeeds.
- [ ] **Step 3: Add the three flags to `RENDER_CHROMIUM_OPTIONS`.**
  - Nothing listens on port 9, so every proxied request fails.
  - Chromium bypasses the proxy for loopback by default, so the bundle server and the `/public`
    assets still load. Never pass `<-loopback>`.
  - Add a comment explaining that this is the spec 5.3 step 5 origin restriction, and that it
    replaces Ruling P.
- [ ] **Step 4: Run the full renderer suite, `bun --cwd=renderer test`, then `bun --cwd=renderer
  run verify-release`.** Expected: all pass and the goldens are unchanged.
- [ ] **Step 5: Commit.** `git commit -m "fix: keep render and probe pages on loopback only"`

### Task 2: The preview frame gives module code no DOM and no WebRTC (narrows residual risk 1)

**Files:**

- Modify: `dashboard/preview-frame/modules.ts`, `dashboard/preview-frame/frame.tsx`.
- Modify: `deploy/web/Caddyfile:56-66` (`frame_headers`).
- Modify: `renderer/src/style-gate.ts`, with fixtures in `renderer/src/style-gate-fixtures/`.
- Test: `dashboard/preview-frame/modules.test.ts`, `renderer/src/style-gate.test.ts`, and the
  Caddyfile CSP test that phase 1 added (`f96d0b95`).

**Interfaces:**

- **Produces:**
  - `guardElement(type: unknown, props: Record<string, unknown> | null): { type: unknown; props: Record<string, unknown> } | null`.
    It returns `null` for a refused intrinsic tag.
  - `guardedDeps(deps: ModuleDeps): ModuleDeps`. This wraps `react`'s `createElement` and
    `cloneElement`, and `react/jsx-runtime`'s `jsx`, `jsxs` and `Fragment` pass-through, so every
    element a module creates goes through `guardElement`.
  - `lockNetworkGlobals(): void`.

- [ ] **Step 1: Write the failing tests** in `modules.test.ts`:
  - `guardElement` drops these props from every element, intrinsic or component:
    - `ref`;
    - every key matching `/^on[A-Z]/`;
    - `dangerouslySetInnerHTML`.
  - It keeps every other prop.
  - It returns `null` for each of `link`, `meta`, `script`, `style`, `iframe`, `frame`, `object`,
    `embed`, `base`, `a`, `form`, `portal`.
  - It passes `div`, `span`, `p`, `img`, `video`, `svg`, `path`, `g`, `circle`, `rect`, `text`, and a
    function component.
  - A module loaded through `guardedDeps` that renders `<link rel="dns-prefetch" href="//x.example">`
    and `<div ref={r} onClick={f}>` produces no link, and a div without ref or handler.
  - `moduleScript(js)` starts its function body with `"use strict";`. Sloppy `this` would be the
    window.
  - After `lockNetworkGlobals()`, `RTCPeerConnection`, `webkitRTCPeerConnection` and
    `RTCDataChannel` are `undefined` on the global and cannot be redefined.
- [ ] **Step 2: Add the gate tests.** These form the first filter. The gate refuses:
  - the identifiers `RTCPeerConnection`, `webkitRTCPeerConnection` and `RTCDataChannel`;
  - the member names `ownerDocument`, `defaultView`, `contentWindow` and `contentDocument`, each
    with its rule name.

  Add one fixture per name.
- [ ] **Step 3: Run `bun --cwd=dashboard test preview-frame` and `bun --cwd=renderer test
  src/style-gate.test.ts`.** Expected: FAIL.
- [ ] **Step 4: Implement.**
  - The frame calls `lockNetworkGlobals()` and `lockFunctionConstructors()` before it loads any
    module, and hands modules `guardedDeps(...)` in place of the raw deps.
  - `frame_headers` gains `worker-src 'none'` in the CSP, and a header `X-DNS-Prefetch-Control
    "off"`.
- [ ] **Step 5: Run the dashboard suite, `tsc -b` and build, the renderer gate tests, and the CSP
  test.** Expected: all pass. The phase-1 pop-caption modules still load and draw in a frame test.
  If a module there used `ref` or a handler, record it in the report.
- [ ] **Step 6: Commit.** `git commit -m "fix: give preview frame modules no dom and no webrtc"`

### Task 3: One chat call with tools and images on the provider

**Files:**

- Modify: `python/src/thoth_control_plane/infrastructure/prompt_provider.py`.
- Modify: `python/src/thoth_control_plane/domain/prompt_proposals.py:86`, so `capabilities` gains
  `"style_harness"`.
- Create: `python/src/thoth_control_plane/domain/style_harness.py` (the shared harness types start
  here).
- Test: `python/tests/infrastructure/test_prompt_provider_chat.py`. Use the existing provider test
  folder if it is named differently.

**Interfaces:**

- **Produces**, in `domain/style_harness.py`:
  - `ToolCall(StrictModel)` with `call_id: str`, `name: str` and `arguments: str`. The arguments
    are raw JSON text, because the tool parses and refuses them, not the provider.
  - `ChatTurn(StrictModel)` with these fields:
    - `content: str = ""`;
    - `tool_calls: tuple[ToolCall, ...] = ()`;
    - `tokens_in: int = 0`;
    - `tokens_out: int = 0`.
- **Produces**, on `OpenAICompatiblePromptProvider`:
  - `async chat(*, provider_id: str, model_id: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]] | None = None, tool_choice: str | dict[str, Any] | None = None, max_tokens: int = 8000) -> ChatTurn`.
  - The model must offer `style_harness`, otherwise the call raises `ProviderInvalidOutput`.
  - It performs one request through `_chat`'s transport, error mapping and metering. Refactor
    `_chat` so it can return the parsed message as well as the text; do not duplicate it.
  - Messages may carry OpenAI content parts, including
    `{"type": "image_url", "image_url": {"url": "data:image/png;base64,..."}}`.

- [ ] **Step 1: Confirm the request and response shape** for `tools`, `tool_choice`,
  `message.tool_calls` and image parts against OpenRouter's documentation (Context7, or its docs
  site). Note the source in the report.
- [ ] **Step 2: Write the failing tests**, with an `httpx.MockTransport`:
  - The payload carries `tools`, `tool_choice` and `max_tokens` as given.
  - A reply with two `tool_calls` gives two `ToolCall`s in order, with their raw argument strings.
  - A reply with text and no calls gives `content` and `tool_calls == ()`.
  - `usage` fills `tokens_in` and `tokens_out`, and `metering.record_call` is called once.
  - A model without `style_harness` raises `ProviderInvalidOutput` and makes no request.
  - 429 raises `ProviderRateLimited`.
  - An empty credential raises `ProviderUnavailable`.
- [ ] **Step 3: Run `make test T=python/tests/infrastructure/test_prompt_provider_chat.py`.**
  Expected: FAIL.
- [ ] **Step 4: Implement, then regenerate the OpenAPI snapshot and the dashboard's generated
  types** the way the repository does, so the capability enum matches.
- [ ] **Step 5: Run the test, the existing provider tests and `make lint`.** Expected: PASS.
- [ ] **Step 6: Commit.** `git commit -m "feat: add a tool-calling chat call to the prompt provider"`

### Task 4: Harness runs: model, storage and estimate

**Files:**

- Modify: `python/src/thoth_control_plane/domain/style_harness.py`.
- Create: `python/migrations/editor/alembic/versions/0039_style_harness_runs.py`.
- Modify: `python/src/thoth_control_plane/infrastructure/editor_models.py`, or wherever the style
  template ORM model lives. Follow that file's pattern.
- Create: `python/src/thoth_control_plane/infrastructure/style_harness_repository.py`.
- Test: `python/tests/domain/test_style_harness.py` and
  `python/tests/infrastructure/test_style_harness_repository.py`, following the style template
  repository tests' Postgres or skip pattern.

**Interfaces:**

- **Produces**, in `domain/style_harness.py`:
  - Constants: `DEFAULT_CAP_USD = 5.0`, `MIN_CAP_USD = 0.5`, `MAX_CAP_USD = 50.0`,
    `MAX_ROUNDS = 3`, `MAX_TURNS = 40`, `MAX_EVENTS = 400`, `PROMPT_LIMIT = 4_000`.
  - `RunKind = Literal["create", "edit"]`.
  - `RunStatus = Literal["running", "finished", "stopped_cap", "failed", "cancelled"]`.
  - `HarnessEvent(StrictModel)` with these fields:
    - `at: datetime`;
    - `kind: Literal["message", "tool", "check", "probe", "critique", "saved", "error", "finish"]`;
    - `text: str = ""`, cut to 2,000 characters;
    - `revision: int | None = None`.
  - `StyleHarnessRun(StrictModel)` with these fields:
    - `run_id`, which matches `^shr_[0-9a-f]{24}$`;
    - `workspace_id`, `template_id`, `kind`, `prompt`;
    - `base_revision: int`;
    - `provider_id`, `model_id`;
    - `cap_usd`, `estimate_usd`, `spent_usd: float = 0`;
    - `rounds: int = 0`;
    - `status: RunStatus = "running"`;
    - `events: tuple[HarnessEvent, ...] = ()`;
    - `preview: dict[SlotName, str] = {}`, the latest gated `preview_js` per slot;
    - `result_revision: int | None = None`;
    - `summary: str = ""`;
    - `failure_code: str | None = None`;
    - `created_at`, `updated_at`.
  - `HarnessPrices(StrictModel)` with `usd_per_token_in: float` and `usd_per_token_out: float`.
  - `prices_for(model_id: str, prices: Mapping[tuple[str, str, str], float]) -> HarnessPrices | None`.
    It looks up the `("provider_call", model_id, "token_in" | "token_out")` keys with the `"*"`
    fallback, exactly as `metering.estimate` does, and gives `None` when either price is missing.
  - `turn_usd(prices: HarnessPrices, tokens_in: int, tokens_out: int) -> float`.
  - `estimate_run_usd(context_chars: int, prices: HarnessPrices) -> float`, with
    `ESTIMATE_TURNS = 14`, `GROWTH_TOKENS = 6_000`, `OUT_TOKENS = 1_500`, `CRITIQUE_IN_TOKENS =
    10_000` and `CRITIQUE_OUT_TOKENS = 800`:
    ```
    base = ceil(context_chars / 4)
    usd = ESTIMATE_TURNS * ((base + GROWTH_TOKENS) * in + OUT_TOKENS * out)
        + MAX_ROUNDS * (CRITIQUE_IN_TOKENS * in + CRITIQUE_OUT_TOKENS * out)
    ```
- **Produces**, in the repository `StyleHarnessRunRepository`:
  - `create(run)`;
  - `get(workspace_id, run_id) -> StyleHarnessRun | None`;
  - `running_for(workspace_id, template_id) -> StyleHarnessRun | None`;
  - `list_for_template(workspace_id, template_id, limit=20) -> list[StyleHarnessRun]`, newest
    first;
  - `append_events(run_id, events)`, which keeps the last `MAX_EVENTS`;
  - `update(run_id, **fields)`.

  These are synchronous methods, called through `asyncio.to_thread` like the other stores, unless
  the style template repository is async. Then match it.
- **Migration 0039** creates `style_harness_runs`:
  - the scalar fields above as columns;
  - `events` and `preview` as JSONB;
  - an index on `(workspace_id, template_id, created_at)`;
  - a downgrade that drops the table.

- [ ] **Step 1: Write the failing tests:**
  - `estimate_run_usd(40_000, HarnessPrices(usd_per_token_in=3e-6, usd_per_token_out=15e-6))`
    equals the formula's value, `pytest.approx`.
  - `prices_for` takes an exact key over `"*"`, and is `None` with only `token_in` priced.
  - A run with an id that does not match the pattern fails validation.
  - The repository round-trips a run with events and a preview.
  - `append_events` keeps the last 400.
  - `running_for` finds only `running` rows.
  - Workspace B never reads A's run.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement the domain, the ORM model, the migration and the repository.**
- [ ] **Step 4: Run the tests, the migration upgrade and downgrade test the repository already has
  for migrations, and `make lint`.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: store style harness runs"`

### Task 5: The bundled style skill library

**Files:**

- Create: `python/src/thoth_control_plane/style_skills/`, holding:
  - `index.md`;
  - `style-sdk-guide.md`;
  - `slot-caption.md`, `slot-heading.md`, `slot-emphasis.md`, `slot-transition.md`,
    `slot-background.md`;
  - `critique-rubric.md`;
  - `NOTICE.md`.
- Create: `python/src/thoth_control_plane/application/style_skills.py`.
- Modify: the package data configuration in `python/pyproject.toml`, so the `.md` files ship in the
  wheel and the image.
- Test: `python/tests/application/test_style_skills.py`.

**Interfaces:**

- **Produces:**
  - `skill_index() -> str`, the text of `index.md`. That file lists every other file with one line
    on when to read it.
  - `read_skill_file(name: str) -> str`. It raises `StyleSkillNotFound` for any name not in
    `SKILL_FILES`, which covers path separators and `..`.
  - `SKILL_FILES: frozenset[str]`.
- **Content rules:**
  - Write in English and in our own words.
  - The SDK guide is taken from `packages/style-sdk/src/index.ts`: every slot's props, the
    transition resting contract (outside the window `out = 0` and `in = 1`, one tree shape, no
    effect), the allowed imports and named exports, and the size caps.
  - The guide also states what preview modules lose: no `ref`, no event handlers, no
    `dangerouslySetInnerHTML`, and none of the tags Task 2 refuses.
  - The slot files give the patterns each slot is for, and one small, complete, gate-passing
    example each. For caption and transition, use the shape of `examples/style-packages/pop-caption`.
  - `critique-rubric.md` follows the ReelCodeBench rubric (spec 5.5): completion per requested
    change, kept items that must not change, and overall quality from 1 to 5.
  - Each file stays under 8,000 characters.

- [ ] **Step 1: Write the failing tests:**
  - every name in `SKILL_FILES` reads and is at most 8,000 characters;
  - `index.md` names every file in `SKILL_FILES`;
  - `read_skill_file("../config.py")`, `read_skill_file("index")` and `read_skill_file("")` each
    raise `StyleSkillNotFound`;
  - the TSX example code blocks pass the renderer's gate. Extract each fenced `tsx` block into a
    file, then run `bun --cwd=renderer run` on the gate's CLI entry if phase 1 has one. Otherwise
    put this check in the renderer tests, reading the `.md` files from the Python package path.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Write the files and the loader.**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: bundle the style harness skill library"`

### Task 6: The harness tools on a working copy

**Files:**

- Create: `python/src/thoth_control_plane/application/style_harness_tools.py`.
- Modify: `python/src/thoth_control_plane/application/styles.py`, to add `probe_package`.
- Test: `python/tests/application/test_style_harness_tools.py`, and additions to the phase-1 slot
  service tests.

**Interfaces:**

- **Consumes:**
  - `StyleTemplateService` (`check_slots`, `update`, `get`);
  - `read_skill_file` and `skill_index` (Task 5);
  - `ChatTurn` (Task 3);
  - the provider's `chat`.
- **Produces:**
  - `StyleTemplateService.probe_package(workspace_id, template_id) -> StyleTemplateView`. It runs
    one sandbox probe over all of the revision's slots and stores the evidence once. Every slot
    then becomes `probed`, with the same `ProbeEvidence`, or follows phase 1's failed and gate
    rules.
    - The evidence key must hold every slot's hash, so that `approve_slot`'s prefix check
      (`style-probes/{ws}/{slot sha}/`) still passes for each slot. Store the files once per slot
      hash, or relax the check to look up a package key that lists the hashes. Pick one and test
      that approval of each probed slot passes while a changed source still fails.
  - `TOOL_SCHEMAS: list[dict]`: OpenAI function schemas for `read_skill_index`, `read_skill_file`,
    `write_template`, `write_slot`, `check`, `probe`, `critique` and `finish`.
  - `HarnessSession`, built from `workspace_id`, `run`, `templates: StyleTemplateService`,
    `critic: Critic` and `on_event`. It has these methods:
    - `async call(name: str, arguments: str) -> str`. It always answers JSON text, either the
      tool's result or `{"error": "<code>", "detail": "..."}`.
    - `working: StyleTemplateBody` and `revision: int` (the working copy and its base).
    - `finished: bool`, `summary: str`, `rounds: int`.
    - `dirty: bool`.
    - `async save() -> int | None`. It saves the working copy when it is dirty, through
      `update(..., base_revision=revision)`, and returns the new revision.
  - `Critic` is a protocol: `async critique(prompt: str, stills: list[bytes], focus: str) -> dict`.
- **Tool rules:**

  | Tool | Behaviour | Error codes |
  |---|---|---|
  | `write_template` | Takes `{"patch": {...}}`, a JSON merge patch over `name`, `description`, `rules`, `beats`, `cuts`, `captions` and `narration`. The result must validate as `StyleTemplateBody`. | `invalid_patch` with the validation messages; any other key gives `field_not_writable` |
  | `write_slot` | Takes exactly one of `source`, `edits` (`[{"search", "replace"}]`, each `search` found exactly once, applied in order) or `remove: true`. | Neither or both: `invalid_arguments`. A missing match: `edit_not_found`. A double match: `edit_ambiguous`, with the search text. More than 20,000 bytes: `slot_too_large` |
  | `check` | Runs `check_slots` on the working slots. When every slot passes, it sets `run.preview` to the `preview_js` map and emits a `check` event. It answers the per-slot `ok` and errors. | |
  | `probe` | Needs a passing `check` since the last write, otherwise `check_first`. It saves, then runs `probe_package`, and emits `saved` and `probe` events. It answers each slot's status and failure codes. | More than `MAX_ROUNDS` probes: `round_limit` |
  | `critique` | Needs a successful probe since the last write, otherwise `probe_first`. It reads the five stills from the evidence and calls `critic.critique`. It increments `rounds`, emits a `critique` event and answers the critic's JSON. | |
  | `finish` | Takes `{"summary", "approximate": [str], "not_expressible": [str]}`. It sets `finished` and `summary`. | |
  | `read_skill_index`, `read_skill_file` | Read the Task 5 library. | An unknown name: `skill_not_found` |

  Arguments that are not JSON, or an unknown tool name, answer `invalid_arguments` or
  `unknown_tool`. They never raise.

- [ ] **Step 1: Write the failing tests**, with a fake template service, sandbox and critic:
  - each tool's success path;
  - every error code in the table;
  - two edits applied in order;
  - an edit made ambiguous by an earlier edit is refused;
  - `probe` before `check` gives `check_first`, and a write after a check clears it;
  - `critique` raises `rounds`, and the fourth `probe` gives `round_limit`;
  - `save()` on a clean copy returns `None`;
  - `probe_package`: one sandbox call for three slots, three `probed` statuses, each approvable, and
    an edited slot no longer approvable.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests, the phase-1 style tests and `make lint`.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: add the style harness tools"`

### Task 7: The harness loop as a workflow

**Files:**

- Create: `python/src/thoth_control_plane/application/style_harness.py`, holding the loop, the
  system prompt and the critic.
- Create: `python/src/thoth_control_plane/activities/style_harness.py` and
  `python/src/thoth_control_plane/workflows/style_harness.py`.
- Create: `python/src/thoth_control_plane/infrastructure/style_harness_gateway.py`.
- Modify: the worker's registration of workflows and activities, wherever
  `StyleGenerateWorkflow` is registered.
- Modify: `compose.stage1.renderer.yml`.
  - `worker` joins `renderer-internal` and gets `THOTH_RENDERER_SANDBOX_URL` and
    `THOTH_RENDERER_SANDBOX_CREDENTIAL`.
  - Update the comment saying api is the only service on both networks.
  - The worker holds no listening port, and Task 1 keeps Chromium off non-loopback addresses.
- Test: `python/tests/application/test_style_harness_loop.py` and
  `python/tests/workflows/test_style_harness_workflow.py`, using Temporal's time-skipping test
  environment like the other workflow tests.

**Interfaces:**

- **Consumes:** Tasks 3–6.
- **Produces:**
  - `async run_harness(run: StyleHarnessRun, session: HarnessSession, chat: ChatFn, prices: HarnessPrices, runs: StyleHarnessRunRepository, heartbeat: Callable[[], None]) -> StyleHarnessRun`,
    where `ChatFn = Callable[..., Awaitable[ChatTurn]]`. The loop:
    1. The messages start with the system prompt, then one user message. That message holds the
       run's prompt, the working template's JSON without the owned fields, every slot's source,
       and for an edit "change only what the prompt asks".
    2. Before each turn, the loop refuses the call when this projected cost is over the cap:
       ```
       spent + turn_usd(prices, ceil(chars(messages) / 4), 8000)
       ```
       It then saves and ends `stopped_cap`.
    3. It calls `chat(..., tools=TOOL_SCHEMAS)`. After `MAX_ROUNDS` critiques, it passes only
       `finish`, with `tool_choice` forcing it.
    4. It adds `turn_usd` of the reported tokens to `spent_usd`.
    5. Each tool call goes through `session.call`, and its answer is appended as a `tool` message.
       A turn without calls appends a nudge ("Call a tool. Call finish when done.").
    6. It stops when `session.finished`, or after `MAX_TURNS`, which saves and ends `failed` with
       `turn_limit`.
    7. After every turn it writes `spent_usd`, `rounds` and new events, and calls `heartbeat()`.
    8. At the end it calls `session.save()` and records `result_revision`, `summary` and `status`.
       A `StyleTemplateRefused("style_revision_conflict")` from any save ends the run `failed`
       with that code and no further save.
    9. `asyncio.CancelledError` saves and ends `cancelled`, then re-raises.
    10. Any provider error ends the run `failed` with `_safe_failure_code(error)`, after a save.
  - `ModelCritic(chat, provider_id, model_id, prices, spend: Callable[[float], None])`
    implements `Critic`. It sends one `chat` with the rubric from `critique-rubric.md`, the
    prompt, the focus and five `image_url` parts. It parses the answer with `_loads_answer` into
    `{"requested": [...], "kept": [...], "quality": 1-5, "summary": str}`, and charges its tokens
    through `spend`. The cap check of step 2 covers critic calls too: project 10,000 input tokens
    for one.
  - The activity is `run_style_harness(StyleHarnessInput(run_id, workspace_id)) -> None`.
    - It reads the run, builds the session from the worker's ports (templates service with the
      sandbox gateway and media store, runs repository, provider) and the prices from the usage
      store.
    - It heartbeats.
    - Cancellation arrives through the heartbeat.
  - The workflow is `StyleHarnessWorkflow`.
    - It runs the activity on `PROMPT_PROPOSAL_TASK_QUEUE` with `start_to_close_timeout=45 min`,
      `heartbeat_timeout=2 min`, `RetryPolicy(maximum_attempts=1)` and
      `cancellation_type=WAIT_CANCELLATION_COMPLETED`.
    - On any activity failure except cancellation, it runs a short activity
      `fail_style_harness_run(run_id, "harness_interrupted")`. That activity marks a row still
      `running` as `failed`.
  - The gateway is `TemporalStyleHarnessGateway(client)`.
    - `start(run)` starts the workflow with id `style-harness/{run_id}`, memo
      `{"workspace_id": ...}` (for the meter scope) and `execution_timeout` of 50 minutes.
    - `cancel(run_id)` cancels it.
    - It raises `StyleHarnessUnavailable` on a Temporal error.

- [ ] **Step 1: Write the failing loop tests**, with a scripted fake `chat` that answers a list of
  `ChatTurn`s, and the fakes from Task 6:
  - **Happy path:** write_slot caption with pop-caption's source, check, probe, critique, finish.
    Expect `finished`, one result revision, `rounds == 1`, a non-empty preview and an exact
    `spent_usd`.
  - **Cap:** prices that make the second turn's projection cross a $0.50 cap. Expect
    `stopped_cap`, the working copy saved, and no second chat call.
  - **Rounds:** after the third critique, the next call's tools are only `finish`, with
    `tool_choice` forcing it.
  - **Conflict:** the fake service raises `style_revision_conflict` on save. Expect `failed` with
    that code, and exactly one save attempt.
  - **Cancel:** `CancelledError` raised by `heartbeat` during the second turn. Expect `cancelled`
    and a save.
  - **Turn limit:** the model never calls finish. Expect `failed` with `turn_limit` after
    `MAX_TURNS` calls.
  - **Malformed:** a call with bad JSON arguments gets an `invalid_arguments` tool message, and the
    run goes on.
- [ ] **Step 2: Write the workflow tests:**
  - an activity that raises marks the run `failed` with `harness_interrupted`;
  - cancellation reaches the activity, and the run ends `cancelled`.
- [ ] **Step 3: Run the tests.** Expected: FAIL.
- [ ] **Step 4: Implement**, including the worker registration and the compose change. The system
  prompt states:
  - the slot contract;
  - that only the Task 5 library is available;
  - "read the SDK guide first";
  - that tools are the only way to change the style;
  - the rounds and the finish contract.

  It never includes secrets, workspace ids or other templates.
- [ ] **Step 5: Run the tests, the full `make test` and `make lint`.** Expected: PASS.
- [ ] **Step 6: Commit.** `git commit -m "feat: run the style harness as a workflow"`

### Task 8: Harness API

**Files:**

- Modify: `python/src/thoth_control_plane/api/routes/styles.py`, and the app wiring that builds the
  styles services.
- Create: `python/src/thoth_control_plane/application/style_harness_service.py`.
- Test: `python/tests/api/test_style_harness_routes.py`.

**Interfaces:**

- **Produces:** routes. Reads need read scope. Every POST needs write scope.

  | Route | Behaviour |
  |---|---|
  | `GET /styles/harness/models` | `[{provider_id, model_id, label}]`: the enabled catalog models with `style_harness` |
  | `POST /styles/harness/estimate` | Body `{kind, prompt, template_id?, base_template_id?, provider_id, model_id}`. Answers `{estimate_usd, default_cap_usd: 5.0, min_cap_usd, max_cap_usd}` |
  | `POST /styles/harness/runs` | Body as estimate, plus `cap_usd` and `confirmed_estimate_usd`. Answers 201 with the run |
  | `GET /styles/harness/runs/{run_id}` | The run |
  | `POST /styles/harness/runs/{run_id}/cancel` | 202. A finished run answers 409 `style_harness_not_running` |
  | `GET /styles/{template_id}/harness/runs` | The last 20 runs, newest first |

- **`POST /styles/harness/runs` in detail:**
  - A **create** run first creates the template through the service from `base_template_id`, or
    `style_a` when none is named. The copy has `origin="prompt"`, `authored_by="harness"`, its name
    from the prompt's first 60 characters, and no slots.
  - An **edit** run needs an editable template. `base_revision` is its latest revision.
  - The route computes the estimate itself and starts the run with that estimate. When it differs
    from `confirmed_estimate_usd` by more than 1 cent, it answers 409 `style_harness_estimate_changed`
    with the new estimate. The person then confirms again.
  - The estimate's `context_chars` is the length of the system prompt, the user message the loop
    would build, and the SDK guide.
- **Refusals:** each Global Constraints refusal, plus:
  - `built_in_style` (422) for an edit run on A or B;
  - a 422 validation error for `cap_usd` outside the bounds or an empty prompt.

  An unknown run, or another workspace's run, answers 404.

- [ ] **Step 1: Write the failing route tests**, with fake gateway, repository and catalog:
  - every row of the table;
  - every refusal code;
  - the estimate-changed 409;
  - a create run makes exactly one template with `authored_by == "harness"`;
  - a read-scope token gets 403 on each POST;
  - a second run on a busy template gets 409.
- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement, and regenerate the OpenAPI snapshot and the dashboard types.**
- [ ] **Step 4: Run the tests, the full `make test` and `make lint`.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: add the style harness api"`

### Task 9: The style workshop page

**Files:**

- Modify: `dashboard/src/api/templates-skills.ts`, to add client methods for Task 8's routes.
- Create: `dashboard/src/features/templates/StyleWorkshop.tsx`, `WorkshopChat.tsx` and
  `WorkshopPreview.tsx`, with tests beside each.
- Modify: `dashboard/src/features/studio/StylePreviewFrame.tsx`. Extract the frame host into
  `PreviewFrameHost` (`{ document, media, modules, controls }`) if it is not separate already, so
  Studio and the workshop share it. Studio's behaviour and tests do not change.
- Modify: `dashboard/src/App.tsx`, to add the route `/templates/workshop`. `?template=<id>` opens
  an edit; no id opens a create.
- Modify: `dashboard/src/features/templates/TemplatesPage.tsx`.
  - It gains a "Workshop" button, and an "Ubah dengan prompt" action on each editable template.
  - `TARGETS` no longer offers `prompt_edit` (spec 5.7). An installed skill that has it shows a
    "parked" badge.
- Modify: `dashboard/src/lib/i18n.ts`, to add `en` and `id` keys for every new string.

**Interfaces:**

- **Consumes:** Task 8's routes, phase 1's `SlotReview`, and `PreviewFrameHost`.
- **Behaviour:**
  - **Chat column:**
    - a model picker, shown only when there is more than one model;
    - the prompt, at most 4,000 characters;
    - "Perkirakan" (estimate). It shows the estimate and an editable cap, $5 by default and
      bounded, with "Lanjut" to start. A 409 estimate change shows the new estimate and asks
      again.
  - **While a run works**, the page polls the run every 2 s, until the status is not `running` or
    the page unmounts. The run's events show as a chat, each kind with its own look, and
    spent/cap and round n/3 appear. "Batalkan" cancels.
  - **At the end:**
    - **Finished:** the finish summary, the approximate list and the not-expressible list.
    - **Stopped at the cap:** the spend, and that the last state was saved as revision N.
    - **Failed:** the failure code's message.
  - **Preview column:** `WorkshopPreview` loads the probe fixture. It imports
    `packages/remotion-composition/probes/style-probe-v1/document.json` and the four assets as
    Vite `?url` imports, then fetches them as blobs from the dashboard's own origin. It hands the
    frame the fixture, the media and the run's `preview` modules, and reloads when `preview`
    changes. With no preview yet, it shows the template without modules.
  - **Below the preview:** `SlotReview` for the run's template, so the writer probes and approves
    there. Then the run history: each run's prompt, status, spend and result revision.
  - **Read scope** sees runs and the preview but no prompt box or cancel.
  - **Degradation:**
    - `style_harness_not_configured` and `style_harness_unpriced` each show a plain message on
      what the operator sets: a catalog model with `style_harness`, and token prices through
      `thoth-control prices set`.
    - `style_harness_unavailable` and `style_probe_unavailable` show "tidak tersedia".

- [ ] **Step 1: Write the failing tests:**
  - estimate, then Lanjut, starts a run with the confirmed estimate and cap;
  - the estimate-changed flow;
  - polling stops at a terminal status and on unmount;
  - each terminal state renders;
  - cancel;
  - a read-scope user sees no prompt box;
  - `WorkshopPreview` sends the fixture document and the four blobs, and sends new modules when
    `preview` changes;
  - TemplatesPage no longer lists `prompt_edit` as a selectable target, and badges an installed
    one;
  - the Studio preview tests still pass unchanged.
- [ ] **Step 2: Run `bun --cwd=dashboard test`.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the dashboard suite, `tsc -b` and build.** Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "feat: add the style workshop page"`

### Task 10: Records and whole-branch verification

**Files:**

- Modify: `CHANGELOG.md` (CRLF), `docs/ROADMAP.md` (additions only), and
  `.superpowers/sdd/2026-12-08-style-harness/progress.md`. The last one is not staged.

- [ ] **Step 1: Run every suite:**
  - `make test`, `make lint`;
  - `bun --cwd=renderer test`, `bun --cwd=renderer run verify-release`;
  - the dashboard tests, `tsc -b` and build;
  - `f1_verify3.sh`, with no promotion.

  Record the numbers.
- [ ] **Step 2: Add the CHANGELOG entry for 2026-12-09 phase 2.** It covers:
  - **Corrections:** Ruling P's premise was wrong, because `chromiumOptions.flags` exists. Residual
    risk 2 is closed by Task 1, and residual risk 1 is narrowed by Task 2. What remains of risk 1
    is a hostile approved module that builds a DOM path the guard does not cover. It can only read
    the draft open in Studio, and the workshop preview never holds a person's draft.
  - **Deploy steps:**
    - the worker joins `renderer-internal` and gets the sandbox URL and credential;
    - add the model to `THOTH_PROMPT_PROVIDER_CATALOG` with the `style_harness` capability (Claude
      Sonnet 5.5 through OpenRouter);
    - set its token prices with `thoth-control prices set provider_call <model_id> token_in|token_out <usd>`;
    - migration 0039 runs.
  - **Rollback:**
    - `alembic downgrade` to 0038 drops the runs table;
    - phase 1's rollback steps follow unchanged.
  - **Next steps:**
    - live acceptance of phase 1 and 2 (operator gate, paid);
    - the e2e isolation audit of the frame;
    - phase 3 (reverse path).

  Add a ROADMAP line under the style harness track.
- [ ] **Step 3: Commit.** `git commit -m "docs: record the style harness prompt phase"`
