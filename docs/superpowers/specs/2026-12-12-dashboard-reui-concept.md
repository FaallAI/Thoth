# CLIPPER ReUI dashboard concept

The editable source is `design/clipper-reui.pen`. Open page 01 for the queue and page 02 for the editor. The PNGs under `design/previews/clipper-reui/` (not kept in the repository) show the same artboards with synthetic content. The two sample media files are shared with the earlier concept under `design/clipper-review-desk-assets/`.

## Layout and component references

| Surface | Composition | Behavior represented |
| --- | --- | --- |
| Runs and details | [Data Grid](https://reui.io/docs/components/base/data-grid), [Filters](https://reui.io/docs/components/base/filters), [Timeline](https://reui.io/docs/components/base/timeline) | Keep the existing search, platform and status filters and Load more footer. The grid has no new sort or page-number control. Run detail places the pending decision next to the source and keeps stage history visible. |
| Inbox, Assets, Templates and Workshop | [Frame](https://reui.io/docs/components/base/frame), [File Upload](https://reui.io/docs/components/base/file-upload), Badge and Alert | Group notices by action. Keep asset selection and per-file states. Template variants, gallery access, and Workshop spending checks follow their existing gates. |
| Studio | Frame for media, current edit selection and job state | The document bar contains Edit, Review and Render. Edit owns Story and Timeline. Preview, playhead, selected beat or clip, and inspector stay visibly linked. The editor ruler and tracks represent Studio's existing time-based model. |
| Settings and administration | [Grouped Settings rows](https://reui.io/blocks/application/settings), Frame and Data Grid | Profile, Settings, Help and Log out live in the account menu. Settings links to Usage, Billing and permission-gated Source Accounts. Billing uses the actual runs/videos limits and rupiah. Usage shows month totals, daily runs/videos, and remaining source leases. |
| Compact and feedback | Stacked Frames, Sheet and Dialog patterns | Keep run title, stage and status visible at 390 px. The phone editor swaps workspace panes independently of its edit mode. The Render job remains a monitor on phones. The Indonesian Settings specimen fits 320 px. |

The composition uses the ReUI Base Nova examples. The queue examples came from `c-data-grid-34` and `c-filters-7`, grouping from `c-frame-1`, uploading from `c-file-upload-5`, and workflow stages from `c-timeline-3`. See the [existing interaction contract](2026-12-12-dashboard-hig-detail.md) for the full route and role matrix.

## Studio states

- Creating a draft from a run shows the selected source inventory before opening the editor. Show attached, excluded and unresolved media as labelled states.
- Compare Story's selected beat and its contextual inspector with Timeline's ruler, playhead and named tracks. Compact Timeline gives its tracks a dedicated viewport with independent horizontal scrolling.
- Review comments and the approval or change request apply to the saved revision. Render exposes its own preflight and keeps previous outputs available when the current revision is blocked.
- Narration approval follows the selected script and voice. Assist proposes a change against one beat and exposes Apply and Dismiss. Prompt Lab uses project examples.

## Visual and motion contract

Violet indicates actions, selection, focus and progress. Champagne identifies the workspace and account. Distinct labels accompany status color. Workspace Frames use warm paper, and Studio uses charcoal for the editing surroundings.

The motion artboard shows a 150 ms anchored layer transition using opacity and 4 px of translation, plus the corresponding reduced-motion treatment. The Pencil progress sample includes a small animated highlight confined to the filled segment. Application progress remains data-driven, and text and static percent remain available when motion is reduced. Disable decorative animation under reduced motion. Preserve focus order and restore focus to the trigger after closing a layer. Preserve static table rows, scroll position, and the user's filtering context.

These are design states and motion studies. Production interaction verification uses tester-army/e2e on the application when implementation is in scope.
