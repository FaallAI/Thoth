# CLIPPER dashboard redesign

## Entry and hierarchy

Open Runs first. At baseline 63ccb27f, App.tsx redirects the signed-in root to /workflows. Runs can span all projects. Studio documents belong to one project. A recent-document landing page would require choosing or inferring a project and would put a new screen in front of the queue.

Adobe Media Encoder exposes each job's state in the queue. Premiere surfaces recent projects when opening an editor. Apply the first pattern to Runs and the second to Studio's existing document list. These are precedents. CLIPPER usage frequency has not been measured.

## Screens

- Runs: put the selected project scope beside the title, keep New Run in the header, and place the existing status, platform and search controls directly above the results. Give the run name, stage and status the strongest visual weight. Pair a failure or pending approval with a text label and icon. Use the current detail link and real progress data. Preserve URL filters, pagination and live updates. Avoid automatic reordering by urgency while the operator reads.
- Studio documents: emphasize the title, state, revision and update time already returned. Keep the existing search, state filters, creation paths and document links. Never infer the last opened document from its last modification time.
- Studio editor: keep the preview visually dominant and the timeline aligned below it. Give inspector groups a consistent field layout. Preserve import resolution, editing, review and render actions at their current stages, including keyboard controls and direct URLs.
- Assets and templates: let previews carry the visual hierarchy where media exists. Use a stable fallback when a preview is unavailable. Inbox, usage, billing, accounts and settings inherit the navigation, typography, spacing, controls and feedback styles. Preserve visibility rules and supported languages.

## Functional changes selected for the redesign

1. Give filtered Runs and Studio documents a Clear filters action. Currently both empty results offer only a message. Clear the search input and applied status together, clear the platform filter on Runs, preserve the selected project and unrelated URL parameters, and keep the user on the current page. Show the action only when filters apply.
2. Make partial Studio search results explicit. StudioDocumentsPage searches the loaded pages. With an active filter and a remaining cursor, label the existing pagination action as searching the next page. Keep it available after zero matches and retain the query and state filter when results arrive. Show a definitive no-match message only after exhausting the cursor. An error fetching the next page must allow a retry at the same cursor.
3. Remove the duplicate New Run call to action when the unfiltered queue is empty and its inline URL form is available and usable. Keep the inline form as the primary entry, including opening its existing dialog with a pasted URL or with an empty input. In every other state retain the header action and its eligibility rules. Both entry paths must enforce the same permissions and project prerequisites.

Verify each change with populated, empty and filtered fixtures, both supported locales and keyboard input. For pagination include a match on page two. For Runs cover initial loading, a failed list request and the project selection boundary.

## Components and motion

Use the current Base UI shadcn preset, Geist and Lucide. Start with existing Badge, Progress, Button and input components. Use a semantic table for comparable runs on desktop and a stacked row with the same identity, status and detail action on narrow screens. Keep the document list visually distinct from operational data. Reserve semantic colors for actual state; use a single accent for selection and primary actions.

Use existing CSS animation utilities for a 160 ms selection indicator and a 180 ms inspector transition. Keep focus visible and restore it to the opener when an overlay closes. Disable sliding and animated layout changes under prefers-reduced-motion. The playhead, scrubbing, drag handles and polling updates respond immediately.

## Acceptance

Verify the same signed-in root, project scope, deep links, URL filters, authorization and action sequence against baseline. Check a running item, a failure, pending approval, an empty queue and a filtered list with no matches. Check Studio with a selected project and with All projects. Run dashboard tests, type checking and build. Use repository e2e fixtures at mobile and desktop widths for keyboard navigation, reduced motion, localized labels and editor controls. These checks belong to implementation.

## Sources

- [Adobe Premiere workspace and home screen](https://helpx.adobe.com/au/premiere/desktop/get-started/tour-the-workspace/what-are-workspaces.html)
- [Adobe Media Encoder queue status](https://helpx.adobe.com/content/dam/help/en/pdf/mediaencoder_reference.pdf)
- [Nielsen Norman Group usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/)
- [shadcn/ui Base UI table](https://ui.shadcn.com/docs/components/base/table)
