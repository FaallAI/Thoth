# Dashboard Visual Parity Design

Status: Stage 1, awaiting operator approval. No product code has been written.

Restyle the existing THOTH dashboard with the block replicas of the Visual Parity repository
(`D:\MyTools\reui\replica`, read only). Presentation changes only. The API clients, polling, auth,
routes and page containers stay as they are.

Branch: `design/dashboard-ui-v2` in `D:/thoth-tmp/wt-dashboard-ui-v2`. The operator chose it on
2026-12-15 so the behaviour fixes made there come along. It replaces the fresh branch from master
that the executor prompt named.

## 1. Baseline

| Item | Finding |
|---|---|
| Branch | `82f5d208`, five commits over master `63ccb27f`; `origin/master` is one yt-dlp bump ahead |
| Uncommitted work | 36 modified files and the Pencil files under `design/`, left by the audit remediation of 2026-12-11 and the Pencil rounds of 2026-12-12. They are not mine and I have not changed them |
| Checks, with that work in place | `bun test` 2183 pass, 0 fail; `oxlint` 0 errors, 93 warnings; `tsc -b` and the app build pass. The preview frame build was not run |
| Look today | Cult UI "Halo" controls, graphite green surfaces, and a chartreuse accent (`#d1f38c`) stored in the token named `copper` |
| Conflict with DESIGN | DESIGN §5.1 still says copper `#D49A79`, so code and design already disagree |
| e2e MCP server | Does not connect (`CONNECTION_CLOSED`). See §9 |

Defects found while reading. Stages 2 and 3 fix them:

- `text-danger` is not a token. It is used in six places (Assets, the Studio library, narration
  status and the script panel), so those errors have no error colour.
- `PenDialog` names its close button `Close ${title}` in English in both languages.
- Assets, Usage and Billing show a load error with no way to retry.

## 2. Users and main flows

1. **Start and watch a run (creator).** Runs, New run, paste a link, start, run detail. The plan and
   the current step show what is happening for 6 to 10 minutes.
2. **Decide (creator).** The bell, the tray or Inbox leads to the run. The decision is the first thing
   on the page: approve, stop, or pick a subject.
3. **Use the result (creator).** A finished run leads to its materials, then Open in Studio or
   download.
4. **Recover (creator).** A failed run shows the failed stage and what was kept, then offers a new run
   of the same link.
5. **Manage (owner).** Usage, Billing, and the tokens in Settings.
6. **Keep sources healthy (platform admin).** Accounts: health, cooldown, proxy, test, release.

## 3. Shell: `app-shell-1`

| Need | `app-shell-1` | `app-shell-10` |
|---|---|---|
| Router links | Rows are buttons that call `activate(id)`; swap the element for `NavLink` | Same work, plus nested sub-lists to remove |
| Project switcher | Has a switcher at the top of the sidebar | None; its brand tile would need rebuilding |
| Live counts, admin tag | Count badge and tag on a row already exist | None |
| Palette, run tray, bell | `headerEnd` slot | Fixed header: Auto refresh switch, page menu, New order button |
| Account menu and language | User card at the bottom with a menu | User row, no menu content we need |
| To remove | Resources group, nested rows, promo card | Project budget rings, spending card, auto refresh, new chat |
| New code | `Sheet`, `Tooltip`, `DropdownMenu`, `Avatar` | Also the 21 KB `sidebar` primitive |

`app-shell-1` fits with less to remove and less to add.

What changes from DESIGN §4 and §5.4:

| Part | Today | Proposed |
|---|---|---|
| Sidebar | 232 px, rail 64 px | 256 px, rail 48 px with tooltips |
| Top bar | 64 px | 48 px: page title, then search, run tray, bell |
| Project switcher | Top bar | Top of the sidebar |
| Account menu | Avatar at the top right | User card at the bottom of the sidebar, same content |
| Narrow screens | Bottom sheet below 640 px | 288 px drawer below 768 px |
| 768 to 1024 px | Rail | Rail, unchanged |

Navigation order, admin filter, skip link, `thoth.sidebarCollapsed` and `chrome={false}` for the
Studio editor do not change.

## 4. Page map

| Page | Blocks used | What changes | New | Removed, and why |
|---|---|---|---|---|
| Shell | app-shell-1 | §3 | `NavLink` rows, header slot content | Resources, nested rows, promo card: no such data |
| `/workflows/:id` running | agent-activity-2 | Activity log becomes a feed card: header, 34 px rows, footer with Cancel | Rows from `WorkflowStep`, wait countdown | Timers, Pause, Raw view, copy and open on rows: not in the API |
| waiting | agent-activity-1 | The waiting stage opens inside the plan and holds the evidence and the decision | Subject choices with face crops | Revise, Pause, free-text answer: the API takes approve, reject or a choice |
| finished, failed | agent-activity-5 | Plan rows show outcome and duration; the footer holds the next action | New run of the same link | Per-step retry, discard, keep, its toasts: not in the API |
| `/workflows` | Primitives: table, badge, segmented, select, input group | 13 px table, tinted status badges | Nothing | The side metrics card; the metrics become one row above the table |
| New run | dialog-6 frame | Title, description, footer; link field with the platform icon | Form body from `Field` | App list, search, shortcuts: ours takes a link |
| `/inbox` | sheet-7 rows | Three grouped cards; icon tile, title, meta, one action | Nothing | Reactions, files, invites, ratings, read-all: no such events |
| Bell | None | Stays a link to `/inbox` with its count | Nothing | The sheet: it would be a second place for the same decisions |
| `/studio` | Primitives: card, badge | 16:9 cards, equal size, 3 columns | Nothing | The oversized first card; the list is already newest first |
| `/assets` | solution-files-1 toolbar and list | Upload zone, kind filter, search, one table row per item | Retry on a load error | Folders, stars, sharing, storage meter, versions, grid: not in the API |
| `/templates` | dialog-5, settings-13, card-5, dialog-11 (added 2026-12-16) | One library frame for the three tabs: a filter rail beside a searchable list; skill and gallery tiles; the style forms beside a preview. Generate with prompt follows ai-chat-3 (example rows over one composer) and the free c-input-group-18 (the composer's toolbar) | Search, filters, a picture drawn from each style's settings | Photos, coloured tiles, pick-then-open footer: no such data, and colour means status here |
| `/usage` | stats-11 | Metric tiles and the SVG bars stay; each platform's sessions become a quota bar | Retry | Cost and renewal date: the API sends neither |
| `/billing` | profile-8 | Notice, plan card, limits with bars, invoice table | Retry | Billing address, Edit, Download all: not in the API |
| `/settings` | settings-9, profile-10 | Preference rows; token table and create dialog | Nothing | Key types, code samples, Undo after revoke: not in the API |
| `/accounts` | settings-4 | One card per platform; account rows with health, cooldown, proxy, sessions, outcome, cookies | `DropdownMenu` for row actions | Sync now, the app catalogue |
| `/login`, `/login/verify` | auth-19 | Card, brand, provider buttons, divider | Username and password form | Email link, invite, terms, privacy: no such routes |
| Shortcuts dialog | sheet-3 | A searchable sheet | Local filter over `SHORTCUTS` | Nothing |

Not used:

- `timeline-4`. It shows a history of events, and no endpoint provides one.
- `app-shell-10`, for the reasons in §3.
- The blocks the prompt set aside (`app-shell-11`, `app-shell-13`, `navbar-12`, `dashboard-4`,
  `settings-16`, `gantt-1`). No user job needs them.

Later proposals, not in this plan: `navbar-5` and `navbar-13` for the Studio header.

The Studio editor and the style workshop were first left as they were. §13 redesigns both.

## 5. Merged tokens

Ratios are WCAG 2 relative luminance. `bg` / `surface` unless noted.

| Token | THOTH in DESIGN | v2 code now | Replicas (16 blocks, dark) | Proposed | Reason | Contrast |
|---|---|---|---|---|---|---|
| `bg` | `#18191B` | `#151714` | `#121212` ×13, `#0a0a0a` ×3 | `#121212` | Majority | |
| `well` | `#101113` | `#101211` | `#0a0a0a` in the shells | `#0a0a0a` | One step below `bg` | |
| `surface` (card, popover, sidebar) | `#242628` | `#1e231d` | card `#171717` ×9, popover `#171717` ×14 | `#171717` | Majority; sidebar `#151515` folds into it | |
| `raised` (muted, accent, secondary) | `#2A2C2E` | `#292e26` | `#262626` ×14 | `#262626` | Majority | |
| `hairline` (border) | `#47494A` | `#3c4638` | white 10% ×14 | `oklch(1 0 0 / 10%)` | Majority | Decorative |
| `input` | same as border | same | white 15% ×14 | `oklch(1 0 0 / 35%)` | White 15% gives 1.55, below the 3:1 that field edges need | 3.21 / 3.22 |
| `ink` | `#F5F3EE` | `#f6f8ef` | `#fafafa` ×14 | `#fafafa` | Majority | 17.95 / 17.18 |
| `muted-ink` | `#C5C6C7` | `#c2cbb8` | `#a1a1a1` ×15 | `#a1a1a1` | Majority | 7.25 / 6.94 |
| `faint` | `#8E9092` | `#a1af99` | none | `#8e8e8e` | Neutral; still passes on `raised` (4.62) | 5.72 / 5.47 |
| `copper` (primary, ring) | `#D49A79` | `#d1f38c` | primary `#e5e5e5`, ring `#737373` | `#d49a79` | Brand accent; DESIGN §10 focus ring | 7.76 / 7.43 |
| `primary-foreground` | none | `#1b1918` | `#171717` ×13 | `#171717` | Majority | 7.43 on copper |
| `status-running` | `#22D3EE` | same | none | unchanged | Meaning | 10.37 / 9.92 |
| `status-waiting` | `#D7AF5F` | same | yellow-500 | unchanged | Meaning | 9.09 / 8.70 |
| `status-done` | `#78C69B` | same | emerald-500 | unchanged | Meaning | 9.23 / 8.84 |
| `status-failed` (destructive) | `#E8918F` | same | `#ff6467` ×7 | unchanged | Meaning | 7.92 / 7.58 |
| `status-idle` | `#6B6E70` | same | none | `#737373` | The old value drops to 2.95 on `raised` | 3.95 / 3.78 |
| `studio-ai`, `playhead` | `#AF87FF`, `#82B1E8` | same | none | unchanged | Studio only | 6.90, 8.39 |

Block-only tokens fold into these:

| Block value | Becomes |
|---|---|
| Feed and console current row, footer (`#1e1e1e`) | `raised` at 50% on `surface` |
| Feed badge, shell accent row (`#212121`, `#1f1f1f`) | `raised` |
| Feed edge, shell borders (`#292929`, `#292a2a`) | `hairline` |
| Field fill (`input` at 30%) | `ink` at 5%, because `input` is now stronger |

- **Outline buttons** use `border-border`, not `input`. Their text already identifies them.
- **Status tints.** A status badge uses its own colour: text at 100%, fill at 15%, border at 25%. The
  word is always there, and failed and waiting keep their icon.
- **Dark only.** `<html class="dark">` already exists, so the replicas' `dark:` classes work. The
  merged theme has no `data-block` rule.

**Font.** Inter Variable for text, Geist Mono for IDs, times and logs. The replicas' line breaks and
row heights were measured with Inter. This needs one new package (§7).

**Type scale.** Measured use in the chosen blocks is mostly 14 and 12 px, with 13 px rows.

| Role | DESIGN now | Proposed |
|---|---|---|
| Page title | 24 / 1.25 / 600 | 20 / 28 / 600; the shell header repeats no title |
| Section and card title | 16 / 1.4 / 600 | 14 / 20 / 600; dialogs 16 / 24 |
| Body, controls | 14 / 1.5 | 14 / 20 |
| Table, log sentence | 13 / 1.4 / 500 | 13 / 20 |
| Caption, badge | 12 / 1.4 | 12 / 16. No text below 12 px, although the blocks use 9 to 11 px |
| Metric | 28 / 1.1 / 600 | 24 / 32 / 600, tabular |
| Mono | 12.5 / 1.55 | 12 / 20 |

**Radius.** Base 10 px.

| Class | v2 now | Proposed | Use |
|---|---|---|---|
| `rounded-sm` | 6 | 6 | Badges, checkboxes, Timeline clips |
| `rounded-md` | 6 | 8 | Small buttons, menu rows |
| `rounded-lg` | 10 | 10 | Buttons, inputs, inner panels |
| `rounded-xl` | 10 | 14 | Cards, dialogs, sheets |

Studio code that relies on `rounded-md` being 6 px inside the Timeline moves to `rounded-sm`.

**Spacing and height.** Controls are 32 px, 28 px in dense rows, and at least 44 px on coarse pointers.
Navigation rows are 32 px. Page gutter 24 px, 16 px below 768 px. Content width stays 1200 px.

## 6. What replaces the current styling

| Today | Replaced by |
|---|---|
| `halo-*`, `status-badge`, `LICENSE.cult-ui.md`, the `motion` package | Primitives copied from the replica, restyled only through tokens |
| `cult-controls` (63 imports, most in Studio) | `ui/plain.tsx`: the same five elements with no look of their own |
| `halo-segmented` (radio role) | `ui/segmented.tsx` on the Base UI radio group, tabs look. The role stays `radio`, so tests and keyboard use do not change |
| `halo-overlays`, `PenDialog`, hand-made `fixed inset-0` dialogs | `ui/dialog.tsx`, `ui/alert-dialog.tsx`, `ui/popover.tsx`, `ui/sheet.tsx` |
| `cult.css`, `pen.css`, `pen-source-accounts.css`, `dashboard.css` | Deleted as their last user moves |
| `pen-studio.css`, `features/studio/studio.css` | Kept in Stage 3; reworked by §13 |

- **Copied primitives** import `cn` from `@/lib/utils`.
- **Which are copied:** only those with a user: alert-dialog, avatar, badge, button, card, checkbox,
  dialog, dropdown-menu, empty, field, input, input-group, kbd, label, popover, progress, scroll-area,
  select, separator, sheet, skeleton, switch, table, tabs, textarea, tooltip.
- **Not copied:** calendar, chart, command, combobox, sidebar. They are the only ones that bring
  other packages or have no user here.

## 7. Packages

| Package | Change | Reason |
|---|---|---|
| `@fontsource-variable/inter` | Add, needs approval | The replicas' metrics depend on it; served from our own origin, so the CSP holds |
| `@fontsource-variable/geist` | Remove | Nothing uses Geist text after the change |
| `motion` | Remove | Only the Halo files import it |

Nothing else is needed. `cmdk`, `recharts`, `shiki`, `date-fns` and `react-day-picker` stay out.

## 8. Existing tests that must change

| Test | Why |
|---|---|
| `tokens.test.ts` | New values; `hairline` and `input` are now translucent; new minimums for §10 |
| `css_usage.test.ts` | Its list of sheets shrinks; the `.pen-dialog > form` padding test goes with `pen.css` |
| `SourceAccounts.test.tsx:481-485` | Asserts the class `sa-rotation-table`; it will assert that the proxy select and clock stay visible |
| `App.test.tsx:205` | Asserts a `dashboard-page-studio` class; it will assert the workspace padding instead |
| `AssetsPage`, `UsagePage`, `BillingPage` tests | Gain a retry test each; existing assertions stay |
| `e2e/offline/dashboard.e2e.ts` | Selectors tied to the old look, if any fail |

Every other test must pass unchanged. A further change is reported by name.

## 9. Verification

- **Unit:** `bun test`, `bun run lint`, `bun run build` in `dashboard/`.
- **Browser, repeatable:** the offline e2e suite that already exists under `e2e/offline/`, run by the
  `e2e` command. It serves the built branch with synthetic answers and calls no provider. It gains a
  768 px target, and both languages at all four widths.
- **Fixtures:** one file, `e2e/offline/dashboard-server.ts`, extended to show every state. It is never
  imported by the app.
- **Browser, live:** needs the e2e MCP server, which does not connect now. No other browser script
  replaces it. Until it works, hand-driven checks of menus and forms are reported as not done.
- **Parity:** each adapted block is compared with its original at the same card width.

## 10. States every page must show

Loading skeleton, empty with one action, failed with Retry, partial, full, long text, and no
permission. Long text means a 200-character title without spaces and the Indonesian strings.

## 11. Risks

- **Shared primitives reach the Studio editor.** The full suite and a Studio check at four widths run
  at the end of Stage 2, not only in Stage 4.
- **Softer surfaces.** Panels differ from the page by 5 levels (`#121212` and `#171717`), where they
  used to differ by 12. Cards keep their hairline ring for this reason.
- **Two open directions.** The Pencil concepts of 2026-12-12 use violet, champagne and a light theme,
  and move Usage, Billing and Accounts into Settings. This design follows the newer prompt instead and
  leaves the Pencil files as they are.

## 12. Operator decisions

1. **Uncommitted work.** Who commits the 36 files first? Recommended: I commit them before Stage 2, as
   one `fix(dashboard):` commit and one `docs(design):` commit for the Pencil files. They pass the
   suite, and Stage 2 edits the same files.
2. **Direction.** Neutral surfaces and copper, dark only, replacing the chartreuse Cult UI look and
   not following the violet Pencil concept? Recommended: yes. Cult UI is then removed everywhere,
   including the buttons and fields inside Studio.
3. **Shell.** `app-shell-1` with the project switcher and account menu in the sidebar? Recommended: yes.
4. **Font.** Add `@fontsource-variable/inter` and remove Geist Sans? Recommended: yes.

## 13. Amendment, 2026-12-15: closer to the blocks, and the editor too

The operator looked at Stage 3 and asked for two things: the Studio editor and the style workshop are
redesigned as well, and the pages must look like the blocks they came from. This section replaces
the lines of §4 and §6 that kept the editor as it was. Nothing in `src/api/**`, the document model,
the keyboard shortcuts, the player or the security boundary of `preview-frame` changes.

### 13.1 What Stage 3 lost from the blocks

Measured side by side at 1440 px.

| Trait of the blocks | Stage 3 | Now |
|---|---|---|
| **Frame in a frame.** An outer tray (`#1c1c1c`, radius 14, 3 px padding) holds the title strip and one or more inner cards (radius 10) | Only on the run page; elsewhere one flat card | `RunPanel` becomes the shared `Panel` and frames Usage, Billing, Settings, Accounts, Inbox |
| **Square badges**, radius 6 | Pills | Radius 6 everywhere |
| **Reading column.** Settings 672 px, billing and connections 768 px, centred | Every page 1200 px wide | Settings, Billing and Inbox 768, centred; the token table needs more than 672. Tables that need the width keep it |
| **Shell.** Content on `#0a0a0a` beside a lighter sidebar, captions above groups, small links over the user card, a 14 px breadcrumb, a handle on the sidebar edge | One background, no captions, a 20 px title, a fold button in the header | All five adopted |
| **Dashed dividers and icon tiles** in connection rows | Plain table | Platform tile, dashed dividers between accounts |
| **File table** with column heads, kind badges and a row menu inside one frame, kinds listed at the left | Loose filter row over tall rows | Adopted, with the fields the API has: name, kind, length, size, added |
| **Quota card.** Title and figure, 8 px bar, what is left in colour, a dashed footer | Table with 4 px bars | One quota card per platform |
| **Notification row.** 16 px status icon, title, text, small buttons under the text, time | 32 px tiles with the action at the far right | Adopted |

Deliberate differences stay: copper for the primary action and the mark, status colours with our
meaning, no text below 12 px, 44 px targets on coarse pointers, and no control the API cannot serve.

### 13.2 Studio editor

Blocks: `app-shell-11` for the workbench, `navbar-5` and `navbar-13` for its bar, `gantt-1` for the
Timeline rows.

```
| <- | Title   Saved · rev 12        undo redo | Style | Narration | ... | Request review |   48
| Edit  Review  Render                          Story/Timeline | [left][right][bottom] |      44
|------------------|-------------------------------------|--------------------------------|
| Materials Script | Preview                  Safe zone   | Beat  Assist                   |   40
|                  |                                     |                                |
| list             | player                              | fields in sections             |
|                  | transport                           |                                |
|------------------|-------------------------------------|--------------------------------|
| Beats · 5                                                                    Add a beat |   40
| tiles, or the Timeline: a column of track names, a ruler, the lanes                     |
```

- **Two bars.** The first says which document this is and where saving stands, and ends in the one
  primary action. The second switches the job with underlined tabs and holds the view controls.
- **Panels.** Every region has the same 40 px head: title or tabs on the left, its own actions on the
  right, a 1 px line below. Panels touch; lines separate them, not gaps and not cards in cards.
- **View controls.** A joined group of icon buttons shows or hides the left and right panels. They are
  the toggles that today sit inside the ⋯ menu.
- **Timeline.** Track names in a fixed column, ruler in the head row, lanes divided by lines.
- **Tablet and phone.** One panel at a time under the same underlined tabs, as today.
- **Kept.** Every command, shortcut, drag and drop, resize handle, banner and gate; the `hidden`
  logic that keeps panels mounted; the DOM order.
- **Also fixed.** CSS keyed on English `aria-label`s moves to classes; leftover English strings get
  keys; nothing below 12 px; the squashed search field; the Safe zone button's place.

### 13.3 Style workshop

Blocks: `agent-activity-2` for the run, `agent-activity-5` for its ending, the workbench panel head.

- **Left:** the request. A framed form: what the style should look like, model, spending cap, the
  estimate, then Start. While a run goes on, the same frame shows the activity feed: one 34 px row per
  event, a status badge, spend and round in the footer with Cancel.
- **Right:** the preview in a framed panel with its own head; an empty state that says what will
  appear there.
- **Endings** use the status tones: finished is done, capped is waiting, failed is failed.
- **Load failures** are shown with Retry instead of being dropped.

### 13.4 Tests

Existing tests keep their assertions unless they name a look that this section changes. Each changed
test is listed in the report.

Added 2026-12-16: the operator also allows blocks and components from the `reui-complete` skill. Its paid blocks carry no code, and a new npm package still needs approval. The library API has no file size, so the Assets table has no size column.
