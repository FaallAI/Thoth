# Dashboard UI v2 implementation plan

> Use superpowers:executing-plans. Complete the checkboxes in order in the existing design/dashboard-ui-v2 worktree.

**Goal** — Give the entire dashboard a coherent new interface while retaining the production and editing workflows.

**Architecture** — Keep the router, clients and feature ownership. Redesign the shared shell and primitives first, then adapt the information hierarchy to operational lists, media browsing and precise editing.

**Stack** — React, TypeScript, Bun, Base UI shadcn, Geist, Lucide and existing CSS animation utilities.

**Spec** — [Dashboard redesign](../specs/2026-12-10-dashboard-ui-v2-design.md).

## Global constraints

Preserve signed-in and direct routes, project scoping, role checks, English and Indonesian, keyboard actions, focus return and existing provider boundaries. Use the component registry and conventions matching dashboard/components.json. Use real response fields and existing empty states. All visual verification targets the new branch build. Keep the three functional changes within the spec.

## Review focus

Check stale responses after a project switch, blur submitting old search text after reset, eligibility during loading, pagination retry after an empty page, and immediate timeline feedback under reduced motion.

## 1. Shared workspace

- [ ] Inspect App.tsx, components/AppShell.tsx, dashboard.css, index.css and pen*.css under dashboard/src. Map selector ownership and imports before replacing rules. Record baseline route and action coverage from App.test.tsx and AppShell.test.tsx.
- [ ] Build a quiet neutral shell with one selection accent, visible project scope, legible focus rings and a distinct active destination. Preserve project switcher, command palette, activity controls, mobile navigation and admin visibility. Keep the editor's existing shell mode.
- [ ] Put the 160 ms selection and 180 ms inspector transitions in the existing styling system. Honor reduced motion. Run shell, routing and token tests via Bun inside dashboard.

## 2. Runs and workflow detail

- [ ] In features/workflows/RunsPage.test.tsx add failing cases for clearing status/platform/query while preserving project and unrelated URL parameters, and for a single eligible New Run control in the unfiltered empty state. Include search blur, loading, error, filtered empty, all-projects and no-project cases.
- [ ] Implement in RunsPage.tsx and existing locale catalogs. Preserve dialog prefill with pasted and empty URLs. Keep the header action whenever the inline entry is unavailable. Keep loaded rows associated with the current query/project when old responses arrive.
- [ ] Use a desktop table and mobile stacked rows. Prioritize identity, stage, status and detail access. Preserve move actions, metrics, real progress, paging and keyboard navigation. Align RunDetailPage.tsx and its Studio handoff with the new hierarchy. Run the workflow tests.

## 3. Studio documents and editor

- [ ] Extend StudioDocumentsPage tests with an empty first result page, a page-two match, retry at the same cursor, exhausted results, clearing filters, and a project switch during loading. Verify query and state survive pagination.
- [ ] Update StudioDocumentsPage.tsx and locale catalogs. Make a partial search explicit whenever another cursor exists. Keep both creation paths and document links. Use title, revision, state and update time to distinguish documents.
- [ ] Redesign GuidedStudio.tsx, Inspector.tsx and their owned styles with preview, inspector and timeline as the primary regions. Preserve editor controls, phone layout, presets, import resolution, review and render paths. Run the existing Studio unit, responsive and regression suites. Check pointer tracking without transition delay and keyboard access after closing the inspector.

## 4. Remaining routes

- [ ] Walk the route map in App.tsx. Apply the shared controls and typography to Assets, Templates and Workshop, Inbox, Usage, Billing, Accounts, Settings and auth screens. Use media previews and a stable unavailable-preview state in the two libraries. Keep platform-admin controls scoped. Verify links from secondary routes, long Indonesian labels, empty/error states and keyboard traversal using existing feature tests.

## 5. Verification and handoff

- [ ] Run make test, make lint, make dashboard-test and make dashboard-build from the worktree root in WSL. The build includes tsc -b. Record commands, exit codes and actual totals. Run graphify update . after code changes.
- [ ] Use tester-army/e2e deterministic screen locators and synthetic data against this worktree for visual checks. Cover Runs and Studio in English and Indonesian at desktop and phone widths, keyboard focus, reduced motion and media fallback. Record exact viewports and screenshots. If configured targets require a real token, record that separate gate. Never report the deployed baseline as branch evidence.
- [ ] Update the checkpoint and CHANGELOG.md with work completed, verification and remaining gates. Review the diff for unrelated changes and hand the local branch back to the Reviewer.
