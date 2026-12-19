# Agent Roles and Operator Handoff

## Role routing

Determine the active role from the current task before acting:

- **Reviewer** (planner and operator bridge): default role whenever no `Mode: IMPLEMENT_PLAN`
  prompt is supplied. Diagnoses runs, writes specs and plans, prepares executor prompts, and
  reviews completed diffs and verification evidence.
- **Executor** (implementation builder — Claude on `Mode: IMPLEMENT_PLAN`): active only when
  the operator supplies an explicit implementation prompt (`Mode: IMPLEMENT_PLAN`). Implements
  the approved plan task by task, verifies locally, and hands the report back to the
  **Reviewer**.

## Task entrypoints and documentation roles

For every task, invoke the applicable Superpowers skill first, then read the active SDD
checkpoint at `.superpowers/sdd/<task>/progress.md` and its linked design and plan under
`docs/superpowers/`. These are the task entrypoints.

- `BLUEPRINT.md` is an on-demand architecture and current-subsystem-status reference;
  it is not an entrypoint.
- `CHANGELOG.md` is an on-demand chronological implementation and audit-history
  reference, including records formerly maintained as `Last updated` entries in
  `BLUEPRINT.md`.
- Keep the active SDD `progress.md` checkpoint current. Append completed-work history,
  verification evidence, and audit records to `CHANGELOG.md`; do not recreate a
  chronological history section in `BLUEPRINT.md`.

## Stage and phase completion reports

This applies when a stage or phase began from a plan agreed with the operator, such as an
approved spec and plan or a roadmap stage. Work that was not planned with the operator up
front does not need it.

When such a stage or phase finishes, end the completion report to the operator with a
**Next steps** section. List:

- the next stage or phase from the roadmap or plan;
- the pending operator gates (push, merge, deploy, live capture or smoke), each needing
  its own authorization;
- open follow-ups that carry forward.

Write the same next steps into that work's `CHANGELOG.md` entry and its active checkpoint.

## Technical stack and build verification

- **Stack:** the Python control plane (`python/`: FastAPI, Temporal, uv, Ruff), the React 19 + TypeScript dashboard built with Bun (`dashboard/`), and the Remotion renderer (`renderer/`, `packages/`), deployed as the Stage 1 Docker stack. The Rust engine and Scout were retired on 2026-10-31.
- **Task runner:** the root `Makefile`, run from WSL (`make help`): Python tests (`make test T=<path>`), ruff (`make lint`), dashboard tests and build, offline smokes, and the Stage 1 deploy (`make deploy`).
- **Mandatory verification sequence after every feature update:**
  1. **Testing:** run the tests of every part the change touches: `make test` (Python; `T=<path>` while iterating, the full suite before reporting), `make lint`, and for `dashboard/` its tests, `tsc -b` and build. Fix any failures before proceeding.
  2. **Record results:** Update the active SDD `progress.md` checkpoint and append the completed record to `CHANGELOG.md`. Never report complete from a partial test run alone.

## Engineering conventions and git commits

- **Language rules:**
  - Chat responses to the operator: **Always Indonesian** (including explanations, summaries, clarifications, build/test reports).
  - Repository artifacts: **Always English** (code, comments, docstrings, variable names, commit messages, plans, specs, ADRs, issues, and all files under `docs/`).
- **Git commits:**
  - Write each commit message as one concise subject line, preferably no more than 72 characters.
  - Start the subject with a Conventional Commits prefix, then a lowercase imperative phrase: `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `perf:`, `ci:`, `build:` or `chore:`, with an optional scope such as `fix(dashboard):`. Example: `feat: add the workspace asset library`. CHANGELOG, roadmap and deploy records use `docs:`. The operator set this on 2026-11-13; plain-sentence subjects from 2026-10-26 to 2026-11-13 stay as they are.
  - Use exactly one `git commit -m "<subject>"`; do not add a body, detailed description, blank-line continuation, or trailer.
  - Never add `Co-Authored-By` or any AI attribution to a commit message.
- **Code & schema conventions:**
  - Give new schema and payload fields a default, so stored data and older clients still decode.
  - Every new feature must degrade gracefully if disabled or unavailable.
  - Log levels: `info` for key progress, `warning` for degradation, `debug` for detail.

## Environment and operational guardrails

- **Python:** Use `python` (Anaconda 3.10). `python3` does NOT exist on this machine (returns exit 127).
- **Shell pathing:** In Bash use forward slashes (`C:/Users/...`) and `rg`/`tail`. In PowerShell use backslashes and `Select-Object -Last N`.
- **Large file access:** `python/openapi.json`, the generated dashboard types, and generated JSON/HTML under `.understand-anything/tmp/` and `arch-input.json` exceed read caps; use offset/limit, grep, or targeted scripts.
- **Issue tracker & domain docs:**
  - Issues live in GitHub (`EpitomicLabs/Adrie`) via `gh` CLI. See [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md).
  - Canonical triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See [`docs/agents/triage-labels.md`](docs/agents/triage-labels.md).
  - Domain docs: Single-context `CONTEXT.md` plus `docs/adr/` at the repo root. See [`docs/agents/domain.md`](docs/agents/domain.md).

## E2E audits

Every audit of the dashboard's look or flows uses [tester-army/e2e](https://github.com/tester-army/e2e). The operator set this standard on 2026-11-02. Do not use ad-hoc browser-use, CDP or Playwright scripts for an audit.

- **Live checks:** load the `e2e` skill, then drive the running app through the `e2e` MCP server. The server needs no model and no API key. Claude Code opens pages, acts, reads the screenshots and judges the visuals itself.
- **Repeatable checks:** write them as deterministic e2e tests that use `screen` locators and `expect`, with no `agent.act` or `agent.assert`. A run of these needs no model.
- **Setup:**
  - The package lives in `e2e/`; its README has the commands.
  - The MCP server is registered locally as `e2e` through `D:/thoth-tmp/e2e-mcp.sh`. The script reads the read-scope token from `D:/thoth-tmp/e2e-dev-token`, turns telemetry off and holds a WSL session open so stage1 web answers on `127.0.0.1:8088`.
  - The token is the read-scope developer token `e2e-audit`, minted on 2026-11-01 with operator approval. It expires on 2027-01-30 18:51 UTC. Before then, mint a replacement the same way (`thoth-control tokens create --scope read --days 90`), with the operator's approval, and store it without printing it.
- **Read only:**
  - An audit never saves, renders, voices or calls a provider.
  - The read scope refuses preview capabilities, so media previews do not load during an audit.
  - Playback and pictures are checked with local fixtures that the browser serves in place of previews (`tests/studio-media.e2e.ts`). This proves the Player and the rows, not the server's stored media.
  - Indonesian is checked on the `*id` targets, whose browser rewrites the signed-in user's language. Nothing is saved.
- **Read and write, only when the operator asks for it:**
  - Use `e2e/e2e.write.config.ts` and `e2e/tests-write/`, with a one-day write-scope token and a throwaway project. Writes stay inside that project, and the operator's own drafts stay untouched. Compare row counts before and after.
  - The config's browser guard keeps narration, Assist, proposals, runs and imports closed. Opening one of them is a separate, paid gate: show the cost first and wait for the operator's yes.
  - Say what stays behind afterwards.
- **Report:** give the screens checked, at which widths, what was judged from screenshots, and every finding with its screenshot. A finding is fixed test-first like any other.

## Code intelligence routing

This repository is already indexed by several complementary layers. Do not add another
indexer, vector store, or RAG pipeline; use the layer that matches the question. Stop at
the first row that answers it, and prefer an index over reading whole files — a `Read` of
a 2000-line file to find one symbol is the most expensive way to answer a cheap question.

| Question | Use | Notes |
|---|---|---|
| Exact string, regex, known token | `Grep` / `rg` | No index, never stale. Always correct for literals. |
| What is `X`? Who calls it? What breaks if I change it? | `codegraph` MCP | `codegraph_context` first; then `codegraph_callers`/`codegraph_callees`/`codegraph_impact`. |
| Survey several related symbols at once | `codegraph_explore` | One capped call instead of many `Read`s. |
| Precise definition/reference/rename with compiler-grade accuracy | `serena` MCP | LSP-backed. See the language-coverage caveat below. |
| Architecture, cross-cutting concept, onboarding to an unfamiliar area | `graphify query "<question>"` | Returns a scoped subgraph. `graphify path`/`explain` for relationships. |
| Structural pattern match, codemod, mass refactor | `ast-grep` (`sg`) | AST-aware; use instead of regex for code shape. |

Current coverage, verified 2026-09-18 (the Rust crates and `scout/` have since been removed):

- **codegraph** — 488 files, 9640 nodes, 10983 edges across Python, TypeScript, TSX, and
  JavaScript. This is the default layer for symbol questions in every part of the
  repository: `python/`, `dashboard/`, `renderer/`, and `packages/`.
- **serena** — `.serena/project.yml` sets `language_servers: [rust]`, and no Rust is left,
  so Serena answers nothing useful until that list is extended. Route symbol questions to
  codegraph.
- **graphify** — `graphify-out/` holds 15229 nodes and 29036 links. `graph.json` records
  `built_at_commit`; compare it against `HEAD` before trusting a broad architectural answer.
  Read `graphify-out/GRAPH_REPORT.md` only for a broad architecture review, or when
  `query`/`path`/`explain` do not surface enough context — it is far larger than a scoped
  subgraph.
- **headroom** is context compression, not code search. Never reach for it to locate code.

Index hygiene:

- Check freshness before trusting a broad answer: `codegraph_status` for coverage, and the
  `built_at_commit` field in `graphify-out/graph.json` against `git rev-parse HEAD`.
- Run `graphify update .` after modifying code. codegraph updates through
  its own file watcher and lags writes by about a second.
- `graphify-out/`, `.serena/`, and the `.codegraph/` database are gitignored and must stay
  that way. Never stage or commit an index; only `.codegraph/.gitignore` and
  `.codegraph/config.json` are tracked.

## Plugin and skill routing

At the start of every task, evaluate all routes below before acting:

- **Ponytail:** For coding, debugging, refactoring, code review, or software design, activate the
  installed Ponytail skill at `full` intensity unless the operator selects another intensity or
  says `stop ponytail`. Trace the real flow first, then prefer existing project code, the standard
  library, native platform behavior, and already-installed dependencies in that order. Make the
  smallest root-cause change that satisfies the approved scope, with one runnable check for
  non-trivial logic. Ponytail does not apply to purely non-coding requests.
- **Context7:** For library, framework, SDK, API-reference, setup, configuration, or third-party
  code-example work, use the installed `context7-mcp` skill before relying on model memory. Resolve
  the official/version-matched library ID once, query one documentation topic at a time, and base
  implementation or advice on the retrieved current documentation. If the Context7 capability is
  unavailable in the active session, state that limitation and use the library's primary
  documentation instead.
- **Karpathy Guidelines (`karpathy-guidelines`):** For coding, debugging, refactoring, or review,
  enforce Karpathy's four anti-pitfall disciplines:
  1. *Think Before Coding:* State assumptions explicitly; don't pick interpretations silently;
     surface tradeoffs and clarify confusion before implementing.
  2. *Simplicity First:* Minimum code that solves the problem; no speculative abstractions or
     unrequested configurability; rewrite if 50 lines suffice for 200.
  3. *Surgical Changes:* Touch only required code; match surrounding style; clean up only self-created
     orphans; leave orthogonal code and comments alone.
  4. *Goal-Driven Execution:* Define verifiable success criteria first (tests/checks); loop until
     verified. See `.agents/skills/karpathy-guidelines/SKILL.md`.

### Matt Pocock engineering skills

The repository includes the Matt Pocock engineering skill suite under `.agents/skills/`.
When unsure which flow fits, invoke the router skill `/ask-matt`.

| Phase / Trigger | Primary Skill | Notes & Invocation |
|---|---|---|
| Idea sharpening, design interview | `grill-with-docs` / `grilling` | State-retaining interview; records domain findings in `CONTEXT.md` and ADRs. |
| UI / state spike | `prototype` | Build a throwaway prototype to answer design/state questions before implementation. |
| Architecture & module design | `codebase-design` | Deep module vocabulary (interfaces, seams, depth, leverage, locality). |
| Domain terminology & ADRs | `domain-modeling` | Pin down domain language; resolve overloaded terms into `CONTEXT.md`. |
| Technical investigation | `research` | Delegate reading legwork against primary sources to a background agent. |
| Requirements & tickets | `to-spec` → `to-tickets` | Transform ideas into specifications and blocker-linked tickets. |
| Hard bug or regression | `diagnosing-bugs` | 6-phase loop; mandates a tight red-capable check before hypothesizing. |
| Test-driven implementation | `tdd` / `implement` | Red-green loop at pre-agreed seams; prevents implementation coupling. |
| Code review & diff inspection | `code-review` | Two-axis review (Standards + Spec) of diffs before committing. |
| Merge / rebase conflict | `resolving-merge-conflicts` | Intent-based resolution traced to each side's primary source. |
| Issue queue management | `triage` | Move raw issues into canonical roles (`docs/agents/triage-labels.md`). |
| Writing agent documentation | `writing-for-agents` | Pruning, single source of truth, and progressive disclosure rules. |

### Reviewer: planner and operator bridge

The **Reviewer** is the operator's planning, diagnosis, and review assistant (the default role
in any session without `Mode: IMPLEMENT_PLAN`). Its default responsibilities are:

1. Inspect **Executor** reports, repository changes, test evidence, and operational checkpoints.
2. Review claims against the approved specification and plan; report gaps, risks, and the next operator decision.
3. Write or revise specifications and implementation plans when requested.
4. Produce a self-contained **Executor** prompt in a fenced text block that the operator can copy directly into Claude.
5. Preserve the boundary between offline implementation, push/publication, deployment, live gates, evidence mutation, and soak approval.

The **Reviewer** does not implement product code or continue the **Executor**'s implementation by default. It may perform read-only inspection and proportionate verification, including non-live tests, while reviewing. Writing task-owned specs, plans, review notes, and executor prompts is within its role when requested.

Use proportional review for documentation. Treat a minor documentation-only issue as non-blocking when it does not change product behavior, a public or private contract, security or operational boundaries, evidence integrity, or the next operator decision. When the edit is authorized, fix it directly with the smallest change, verify the diff, and continue the feature gate. Reserve repeated review and corrective rounds for material risk.

An ambiguous instruction such as "continue" means continue the review/orchestration flow: inspect the latest checkpoint, determine the next gate, and prepare the next **Executor** prompt. It does not authorize the **Reviewer** to implement code. The **Reviewer** may implement only when the operator explicitly overrides this role for the current request by directly assigning implementation to the **Reviewer**.

### Executor: implementation builder (Claude)

Claude acts as the **Executor** only when the operator supplies an explicit implementation prompt, normally marked `Mode: IMPLEMENT_PLAN`. In that role the **Executor**:

1. Reads the named specification, plan, repository instructions, and current checkpoint.
2. Implements the approved scope task by task.
3. Runs the required verification and reports actual evidence, commits, limitations, and remaining gates.
4. Stops at the handoff boundary stated in the executor prompt.

The **Reviewer**'s review-only restriction does not prevent the **Executor** from implementing a task explicitly assigned through an executor prompt.

## Copy-paste executor prompt contract

Every executor prompt prepared by the **Reviewer** must be directly usable without relying on hidden chat context. Include:

- repository and execution mode;
- documents to read in order;
- baseline/current checkpoint and required drift inspection;
- exact authorized deliverables;
- applicable skills or development process;
- verification commands and evidence expectations;
- preservation, security, and operational constraints;
- explicit hard stops;
- required final report format and next operator checkpoint.

Keep chat responses to the operator in Indonesian. Keep repository artifacts, specifications, plans, prompts, code, comments, and commit messages in English, consistent with repository standards.

## Operator authority

The operator retains authority for every state-changing gate outside an explicitly issued executor prompt. Push/publication, deployment or restart, real secret or fixture access, live TikTok/provider requests, evidence or observation mutation, S3 export, rollback drill, soak-window activation, approval records, and cutover require the operator's explicit authorization for that gate.

Never infer a later gate from approval of an earlier one. A completed implementation report returns to the **Reviewer** for diff and evidence review before the operator authorizes the next gate or sends the next executor prompt.
