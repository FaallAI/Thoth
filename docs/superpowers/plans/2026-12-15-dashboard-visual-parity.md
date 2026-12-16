# Dashboard Visual Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle every dashboard page with the Visual Parity replicas, on one theme and one set of primitives, without changing behaviour, API clients or routes.

**Architecture:** Page containers keep their hooks and client calls. The theme and shared primitives change first, so every page follows at once. Each page then gets its adapted block behind typed props. Cult UI is gone by the end of Task 4, so no page mixes two systems.

**Tech Stack:** Vite 8, React 19, TypeScript 7, Tailwind 4, Base UI, React Router 8, Bun; tester-army/e2e for browser checks.

**Spec:** `docs/superpowers/specs/2026-12-15-dashboard-visual-parity-design.md`

**Status:** awaiting approval. Nothing below Task 0 starts before the operator answers spec §12.

## Global Constraints

- Work only in `D:/thoth-tmp/wt-dashboard-ui-v2`, branch `design/dashboard-ui-v2`.
- `D:\MyTools\reui\replica` is read only: never edit, commit or push there.
- Do not change `dashboard/src/api/**`, generated types, polling, auth, routes, `dashboard/preview-frame/**`, `python/`, `renderer/`, `packages/` or `deploy/`.
- The only new package is `@fontsource-variable/inter`. Nothing loads from a CDN.
- Keep `dashboard/src/lib/utils.ts`; copied files import `cn` from `@/lib/utils`.
- No ReUI code, assets, text or class names, and no other UI or icon library.
- Every visible string and `aria-label` is an i18n key in `en` and `id`.
- Every colour is a semantic token. Status colours mean status only.
- No dead button, invented number or placeholder. Fixtures live only in `e2e/offline/dashboard-server.ts` and test files.
- At most one live-region announcement per stage change.
- Commits: explicit paths, one subject line of at most 72 characters, Conventional prefix, no body, no trailer.
- Screenshots and diffs go under `D:/thoth-tmp`. THOTH dev server on port 5199, offline fixture server on 5198. Leave ports 5173, 5187 and 5188 to whoever started them.
- Push, merge, deploy, tokens, live or paid calls and write-scope e2e each need their own approval.

## Review Focus

1. A run moves from running to waiting while the page is open: the decision appears without a reload. (Task 7)
2. The server sends an approval but marks no stage as waiting: the decision still shows. (Task 7)
3. The page polls every second: feed rows follow new props and never freeze at the first render. (Task 6)
4. A plain button inside a form does not submit it. (Task 3)
5. A 200-character title without spaces never widens the page at 390 px, in the shell, the list or the run. (Task 8)

## Verification commands

Run from `dashboard/`, with output sent to a file under `D:/thoth-tmp`:

- one file: `bun test src/path/file.test.tsx`
- full: `bun test && bun run lint && bun run build`. Expected: 0 fail, 0 lint errors, both builds finish.

Browser suite, from `e2e/` after a build: start `THOTH_OFFLINE_PORT=5198 bun offline/dashboard-server.ts`,
then run `THOTH_OFFLINE_PORT=5198 npx e2e run --config offline/dashboard.config.ts --workers 1`.

---

## Stage 2: Foundation

### Task 0: Settle the uncommitted work

**Files:** the 36 modified files and the untracked `design/` files listed by `git status`.

- [ ] **Step 1:** If the operator approves spec §12.1, run the full verification on the current tree. Expected: 2183 pass.
- [ ] **Step 2:** Read the whole diff once and check it for secrets. Commit the app, tests, e2e and CHANGELOG as `fix(dashboard): resolve the ui and ux audit findings`, then the Pencil files as `docs(design): add the pencil dashboard concepts`. The specs and plans of 2026-12-10 to 2026-12-12 are gitignored and exist only in this worktree: add them to the second commit with `git add -f`.

Otherwise stop: Tasks 2 to 7 edit the same files.

### Task 1: Theme, font and DESIGN

**Files:**
- Modify: `dashboard/package.json`, `dashboard/bun.lock`, `dashboard/src/main.tsx`, `dashboard/src/index.css`, `docs/DESIGN.md` (§4, §5.1 to §5.4, §10)
- Test: `dashboard/src/tokens.test.ts`

**Interfaces:**
- Produces: the token names of spec §5, unchanged from today; `--radius: 10px` with sm 6, md 8, lg 10, xl 14.

- [ ] **Step 1: Write the failing test.** Replace the value and contrast assertions:

```ts
expect([hex("bg"), hex("well"), hex("surface"), hex("raised")]).toEqual(["#121212", "#0a0a0a", "#171717", "#262626"]);
expect([token("hairline"), token("input")]).toEqual(["oklch(1 0 0 / 10%)", "oklch(1 0 0 / 35%)"]);
expect([hex("ink"), hex("muted-ink"), hex("faint"), hex("copper")]).toEqual(["#fafafa", "#a1a1a1", "#8e8e8e", "#d49a79"]);
expect(hex("status-idle")).toBe("#737373");
expect(contrast("ink", "surface")).toBeGreaterThanOrEqual(17);
for (const text of ["muted-ink", "faint"]) expect(contrast(text, "raised")).toBeGreaterThanOrEqual(4.5);
expect(contrast("copper", "surface")).toBeGreaterThanOrEqual(7.4);
expect(contrast("primary-foreground", "primary")).toBeGreaterThanOrEqual(7.4);
for (const status of ["status-running", "status-waiting", "status-done", "status-failed"]) expect(contrast(status, "surface")).toBeGreaterThanOrEqual(7.5);
expect(contrast("status-idle", "raised")).toBeGreaterThanOrEqual(3);
```

Add a test that blends `input` (white at its alpha) over `bg`, `surface` and `raised` and expects at least 3 each. Add a test that no source file uses `text-danger` or `bg-danger`.

- [ ] **Step 2:** Run `bun test src/tokens.test.ts`. Expected: FAIL on the first value.
- [ ] **Step 3:** Set the tokens. Swap Geist Sans for Inter in `package.json`, `main.tsx` and `--font-sans`. Keep Geist Mono.
- [ ] **Step 4:** Replace `text-danger` with `text-status-failed` in `AssetsPage`, `LibraryPanel`, `NarrationStatus` and `ScriptPanel`. Change `rounded-md` to `rounded-sm` in `TimelineClip.tsx` and `Timeline.tsx`.
- [ ] **Step 5:** Update DESIGN.md with spec §3 and §5: token table, type, radius, shell sizes, navigation position and the §10 contrast table.
- [ ] **Step 6:** Run the full verification, then commit: `feat(dashboard): adopt the neutral and copper theme`.

### Task 2: Copy the primitives

**Files:**
- Create or replace in `dashboard/src/components/ui/`: the primitives listed in spec §6, and `segmented.tsx`
- Test: `dashboard/src/components/ui/primitives.test.tsx`

**Interfaces:**
- Produces: the replica's exports under the same names.
- Produces: `Button` with the replica's variants and sizes, plus `icon?: ReactNode` and `loading?: boolean` (sets `aria-busy` and disables), as today's callers use.
- Produces: `Segmented<T extends string>({ value, onValueChange, items, "aria-label" })` with `items: { value: T; label: ReactNode }[]`; role `radiogroup` with `radio` children.
- Produces: `Badge` with `tone?: "neutral" | "running" | "waiting" | "done" | "failed" | "ai"`, coloured by spec §5.

- [ ] **Step 1: Write failing tests:** "a loading button is busy and cannot be pressed"; "arrow keys move the segmented choice and report it"; "a badge keeps its word beside its icon".
- [ ] **Step 2:** Run the file. Expected: FAIL, module not found.
- [ ] **Step 3:** Copy each file and compare it with ours where one exists. Change only the `cn` import, the field fill (`bg-ink/5`), the outline button border (`border-border`) and any raw colour.
- [ ] **Step 4:** Run the file. Expected: PASS. Commit: `feat(dashboard): add the shared ui primitives`.

### Task 3: Plain controls instead of Cult controls

**Files:**
- Create: `dashboard/src/components/ui/plain.tsx`
- Modify: every importer of `cult-controls` (`rg -l cult-controls dashboard/src`)
- Delete: `dashboard/src/components/ui/cult-controls.tsx`
- Test: `dashboard/src/components/ui/primitives.test.tsx`

**Interfaces:**
- Produces: `PlainButton`, `PlainInput`, `PlainTextarea`, `PlainSelect`, `PlainTable`, each taking its native element's props. `PlainButton` is the Base UI button, so its type stays `button` unless the caller sets one.
- `TextField` callers move to `InputGroup`; `Select` callers move to the new `Select`.

- [ ] **Step 1: Write the failing test:** "a plain button inside a form does not submit it": click it and expect `onSubmit` not called; then `type="submit"` and expect one call.
- [ ] **Step 2:** Run it. Expected: FAIL, module not found.
- [ ] **Step 3:** Write `plain.tsx` and rename the imports and tags. Class names in the callers stay as they are.
- [ ] **Step 4:** Run the full verification. Commit: `refactor(dashboard): replace the cult controls with plain elements`.

### Task 4: Overlays, feedback and the end of Cult UI

**Files:**
- Modify: `Feedback.tsx`, `PenDialog.tsx` (renamed `FormDialog.tsx`), `ContextMenu.tsx`, `CommandPalette.tsx`, and every importer of a `halo-*` file or `status-badge`
- Delete: `components/ui/halo-*.tsx`, `components/ui/status-badge.tsx`, `LICENSE.cult-ui.md`, `cult.css`, `pen.css`
- Modify: `index.css` (keep `#root { isolation: isolate }`), `css_usage.test.ts`, `package.json` (drop `motion`), `components.json` (drop the Cult registry)
- Test: `Feedback.test.tsx`

**Interfaces:**
- Produces: `FormDialog({ open, onOpenChange, title, description?, className?, children, footer? })`.
- `EmptyState`, `Skeleton`, `MetricTile` and `ConfirmDialog` keep their props. `EmptyState` gains `icon?` and `text?`, so the pages that imported the Halo one use it.
- Produces: `LoadError({ message, onRetry })`, an alert with a Retry button.

- [ ] **Step 1: Write failing tests:** "a form dialog names its close button in the reader's language" (Indonesian locale); "a load error offers a retry and calls it once".
- [ ] **Step 2:** Run `Feedback.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Move all overlays to `dialog`, `alert-dialog`, `popover` and `sheet`. Keep focus return (`finalFocus`) and Escape. Move every Halo card, tab, switch and progress bar to the new primitive.
- [ ] **Step 4:** Delete the files above and check `rg -i "halo|cult|motion/react|pen-dialog" dashboard/src`. Expected: no match.
- [ ] **Step 5:** Run the full verification. Commit: `refactor(dashboard): remove cult ui and the motion package`.

### Task 5: Shell

**Files:**
- Modify: `AppShell.tsx`, `ProjectSwitcher.tsx`, `CommandPalette.tsx`, `TopBarActivity.tsx`, `App.tsx`, `PageActions.tsx`
- Create: `dashboard/src/components/ShellSidebar.tsx`
- Delete: the shell rules in `dashboard.css`
- Test: `AppShell.test.tsx`, `App.test.tsx:205`

**Interfaces:**
- `AppShell` keeps its props and gains `title?: string`.
- Produces: `ShellSidebar({ items, me, switcher, collapsed, onToggle, onSignOut })`, used by the sidebar and the drawer.

- [ ] **Step 1: Write failing tests:** "the drawer closes after a page is chosen"; "Ctrl+B collapses the sidebar, but not while typing in a field"; "a collapsed row still names its page and its count".
- [ ] **Step 2:** Run `AppShell.test.tsx`. Expected: the new tests FAIL, the old ones PASS.
- [ ] **Step 3:** Build spec §3 with `NavLink` rows. Keep the names "Main navigation", "Account menu" and "Collapse the sidebar", the `thoth.sidebarCollapsed` key, the skip link and `chrome={false}`.
- [ ] **Step 4:** Run the full verification. Commit: `feat(dashboard): rebuild the app shell`.

### Task 6: Run plan and activity feed

**Files:**
- Modify: `dashboard/src/components/RunProgress.tsx`
- Create: `dashboard/src/features/workflows/RunFeed.tsx`
- Test: `RunProgress.test.tsx`, `dashboard/src/features/workflows/RunFeed.test.tsx`

**Interfaces:**
- `StageStepper` keeps its props and gains `slot?: { stageId: string; content: ReactNode }`, drawn inside that stage's row.
- Produces: `RunFeed({ steps, now, active, title, status, failure?: { stage: string }, footer?: ReactNode })`. It holds no copy of `steps`.

- [ ] **Step 1: Write failing tests:** "the slot content sits inside its stage's row"; "new steps appear when the props change"; "only the last step of a live run spins"; "a wait shows its countdown and drops it at zero".
- [ ] **Step 2:** Run both files. Expected: the new tests FAIL.
- [ ] **Step 3:** Build the rows: 34 px, mono time, icon, sentence, count and bar. Long sentences wrap below 640 px and truncate with a `title` above it. Spinners stop under reduced motion.
- [ ] **Step 4:** Run both files and the Studio `RenderPanel` tests, which share `StageStepper`. Expected: PASS. Commit: `feat(dashboard): restyle the run plan and activity feed`.

### Task 7: Run detail in every state

**Files:**
- Modify: `RunDetailPage.tsx`, `RunResults.tsx`, `OpenInStudio.tsx`
- Create: `dashboard/src/features/workflows/RunDecision.tsx`
- Test: `RunDetailPage.test.tsx`

**Interfaces:**
- Produces: `RunDecision({ approval, report, cardSrc, busy, onDecide })` with `cardSrc: string | null` and `onDecide(decision: "approve" | "reject", choice?: string): void`.
- The page maps `onDecide` to `client.approveWorkflow(workflowId, { approval_id, decision, choice })`.

Layout: header with title, status and the one primary action; a waiting decision first; then the plan and the feed side by side from 1024 px, stacked below. A finished run shows its materials first and folds the feed.

- [ ] **Step 1: Write failing tests:** "a run that starts waiting shows its decision without a reload"; "a decision shows even when no stage is marked waiting" (it goes above the plan); "a missing post card says Not captured and never draws one".
- [ ] **Step 2:** Run `RunDetailPage.test.tsx`. Expected: the new tests FAIL, the existing ten PASS.
- [ ] **Step 3:** Build it. Keep the confirm before cancel, the notification offer, the live region, `history_expired`, the subject choices and the retry as a new run.
- [ ] **Step 4:** Run the full verification. Commit: `feat(dashboard): rebuild the run detail page`.

### Task 8: Fixtures, browser check and Stage 2 report

**Files:**
- Modify: `e2e/offline/dashboard-server.ts`, `e2e/offline/dashboard.config.ts`, `e2e/offline/dashboard.e2e.ts`, `CHANGELOG.md`, `.superpowers/sdd/2026-12-15-dashboard-visual-parity/progress.md`

- [ ] **Step 1:** Add runs in each state: running with a wait, waiting for approval, choosing a subject, failed, finished, finished without cards, expired, and one with a 200-character title without spaces.
- [ ] **Step 2:** Set eight targets: 1440×900, 1024×820, 768×1024 and 390×844, each in `en-US` and `id-ID`.
- [ ] **Step 3: Add browser tests:** no page is wider than its viewport in any run state; the drawer, project switcher, account menu, tray and palette open by keyboard, close with Escape and return focus; the console has no errors; the Studio editor opens with its panes in view.
- [ ] **Step 4:** Run the suite and look at every screenshot. Fix what is wrong, test first.
- [ ] **Step 5:** Compare the shell, plan, feed and decision with app-shell-1 and agent-activity-1, -2 and -5 at the same card width. List each difference as approved or fixed.
- [ ] **Step 6:** Run the full verification. Update `progress.md` and CHANGELOG (keep CRLF). Commit: `test(dashboard): cover every run state in the offline suite`.
- [ ] **Step 7: STOP.** Report in Indonesian and wait for approval.

---

## Stage 3: Pages, one commit each

Every task follows the same cycle: write the listed failing tests, watch them fail, build, run the
full verification, extend the fixture and browser suite for the page's states (spec §10), look at the
screenshots at four widths in both languages, commit. Existing tests pass unchanged unless spec §8
names them.

| Task | Page and files | Build | New tests | Commit subject |
|---|---|---|---|---|
| 9 | `RunsPage.tsx`, `NewRunDialog.tsx` | Metrics row, filters, table; dialog in the dialog-6 frame. Rows become cards below 768 px | "the filters survive a refresh" if not covered; "a detected platform is named beside the link" | `feat(dashboard): restyle runs and the new run dialog` |
| 10 | `InboxPage.tsx`, `TopBarActivity.tsx` | Three grouped cards, approvals first | "approvals come before failures and accounts" | `feat(dashboard): restyle the inbox and run tray` |
| 11 | `StudioDocumentsPage.tsx`, `PresetsPage.tsx` | Equal cards; the run picker dialog | None; the fixes from the first redesign are already pinned | `feat(dashboard): restyle the studio document list` |
| 12 | `AssetsPage.tsx` | Toolbar and table rows; names stay editable in place | "a failed load can be retried" | `feat(dashboard): restyle the asset library` |
| 13 | `TemplatesPage.tsx`, `SlotReview.tsx` | Tabs, cards, dialogs, `Switch` for skills | None | `feat(dashboard): restyle the templates page` |
| 14 | `UsagePage.tsx` | Tiles, SVG bars, quota bars from `used_today` and `daily_leases` | "a failed load can be retried"; "a platform without a limit shows no bar" | `feat(dashboard): restyle usage` |
| 15 | `BillingPage.tsx` | Notice, plan, limits, invoice table | "a failed load can be retried" | `feat(dashboard): restyle billing` |
| 16 | `SettingsPage.tsx`, `TokensPage.tsx` | Preference rows, token table, create dialog | "a closed dialog never shows the secret again" if not covered | `feat(dashboard): restyle settings and tokens` |
| 17 | `SourceAccounts.tsx`, `accounts/*`, `SourceAccountDialogs.tsx` | Platform cards and rows; `DropdownMenu` for row actions; delete `pen-source-accounts.css` | "the row menu closes with Escape and returns focus" | `feat(dashboard): restyle source accounts` |
| 18 | `LoginPage.tsx`, `VerifyPage.tsx`, `AuthGate.tsx` | auth-19 card; form, divider and links as the server reports; delete `dashboard.css` | "no divider when only one way to sign in exists" | `feat(dashboard): restyle sign-in` |
| 19 | `ShortcutsDialog.tsx`, the three `fixed inset-0` Studio dialogs | Searchable sheet; shared dialog for the others | "searching shortcuts filters every group and says when nothing matches" | `feat(dashboard): restyle the shortcuts sheet` |

After Task 18, `css_usage.test.ts` lists only `pen-studio.css` and `features/studio/studio.css`.

**STOP** after Task 19 and report.

## Stage 3b: Closer to the blocks (spec §13)

Every task: failing test first where behaviour changes, then the change, then the page at four widths
in both languages beside its block, then one commit.

- [ ] **3b.1** Shared: `Panel` frame, square badges, page column widths.
- [ ] **3b.2** Shell: surfaces, captions, footer links, breadcrumb title, edge handle.
- [ ] **3b.3** Usage and Billing.
- [ ] **3b.4** Settings, tokens and source accounts.
- [ ] **3b.5** Inbox.
- [ ] **3b.6** Assets.
- [ ] **3b.7** Sign-in.
- [ ] **3b.8** Style workshop.
- [ ] **3b.9** Studio editor: bars, panel heads, view controls.
- [ ] **3b.10** Studio editor: Timeline, strings, CSS off `aria-label`.
- [ ] **3b.11** Offline browser tests for the editor and the workshop.

## Stage 4: Full check

### Task 20: Every page, every state

- [ ] **Step 1:** Run the browser suite for every page, including the Studio editor and the style workshop, at four widths in both languages. Look at every screenshot.
- [ ] **Step 2:** If the e2e MCP server works, drive every menu, dialog and form by mouse and keyboard, read only. If it does not, report those checks as not done.
- [ ] **Step 3:** Check reduced motion, 200% zoom, focus order and contrast on real screens.
- [ ] **Step 4:** Compare each adapted block with its original once more and list the differences.
- [ ] **Step 5:** Run the full verification, plus `make test` and `make lint` from WSL, as AGENTS.md requires.
- [ ] **Step 6:** Update `progress.md`, CHANGELOG and DESIGN.md if a page taught something new. Report and stop.
