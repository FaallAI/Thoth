# CLIPPER dashboard detailed interaction design

The [Pencil document](../../../design/clipper-review-desk.pen) contains the selected violet and champagne direction and three detailed review pages. **04 · Studio Editing — Details** covers entry, editor structure, compact panes, selection and recovery. **05 · Studio Delivery — Details** covers Review, Render, narration, Assist, and Presets & prompts. **06 · Workspace — Details** covers shared controls, Runs, Inbox, Assets, Templates, Usage, Billing, Accounts, Settings and sign-in. The design previews (not kept in the repository; export them again from the Pencil file) use synthetic content.

The design keeps the existing React, shadcn, Base UI and Cult UI behavior as the foundation. Current service and permission checks govern whether the controls in a state can execute. A pictured state describes the presentation of that condition.

## Shared shell and interaction

| Surface | Visual structure and behavior | Pending, empty or restricted state |
| --- | --- | --- |
| Workspace rail | Runs, Inbox, Studio, Assets and Templates. Keep an active icon, route label and selection marker. The account disclosure sits at the rail foot. Mobile has separate workspace navigation and account controls. | The project switcher, notifications and command palette stay scoped to the active workspace. Preserve the active route label when a list changes. |
| Project picker | Show workspace and current project separately. Search names and retain the active mark. The all-projects scope applies where supported, including the global Runs list. | Studio needs one project. Offer the project picker in the blocked state and reset scoped results when the selection changes. Keep a long name available to assistive technology. |
| Command palette | The current runtime searches loaded runs, pages, projects and the language action. Place the input first and show the source type under each result. Arrow keys move selection, Enter opens the selected result, and Escape closes it. | Preserve a no-results message and visible keyboard focus. Home and mobile pages keep their explicit local search controls. |
| Account menu | Profile, Settings, Help and Log out. Profile and Help are concept destinations. Profile uses current identity details. Help provides brief existing navigation and keyboard guidance. | Dismiss back to the trigger. Keep the existing independent forget-browser option inside sign-out confirmation, off by default. Settings contains Workspace administration links. |
| Shared controls | Use labelled fields, a primary control for the current task, restrained secondary buttons, visible focus, named destructive targets and concise status. Violet marks interaction and progress. Champagne marks account and brand identity. | Keep status text and icons alongside color. Reserve space during loading. Keep the closest useful recovery action near a validation, permission or network message. Avoid offering a retry for missing privileges. |
| Screens and dialogs | Maintain a stable reading surface for tables and editing. Use frosted material on navigation and sheets and clear glass over media controls. Use a 44 px design target for compact touch controls. | A solid glass variant is available for reduced transparency. Reduced motion keeps logical state changes and removes travel or sweeps. A modal receives focus when it opens and restores focus to the opening control when dismissed. |

## Studio

```mermaid
flowchart LR
    Library["Studio library"] --> Draft["Open a draft"]
    Finished["Finished run"] --> Inventory["Source inventory when needed"] --> Draft
    Draft --> Job["Choose a Studio job"]
    Job --> Edit["Edit"]
    Job --> Review["Review a saved revision"]
    Job --> Render["Check render readiness"]
    Edit --> Story["Story · beats and materials"]
    Edit --> Timeline["Timeline · clips and tracks"]
    Review --> Feedback["Pinned comment or revision decision"]
    Render --> Output["Confirmed render or phone monitor"]
```

### Entry and source inventory

- The Studio library stays scoped to one project. The latest edited draft can fill the featured preview. Each card carries title, project context, state, updated time and revision if available. The preview poster falls back to a stable placeholder if an image is unavailable.
- Present All, Draft, In review, Approved, Rendering and Rendered. Searching the loaded drafts and searching the next page are distinct outcomes. Keep the current query when loading more. Use an empty library message for a new project and use a no-matching-drafts message for a search or filter. Show retry on load failure.
- Blank draft belongs to an eligible wider layout and uses the current permission check. On a phone, keep New from run and Presets & prompts available. A finished-run picker shows source platform, title and completion time or an honest fallback. The action enables when a run is selected. Preserve search and the selected run while the request is pending.
- The import inventory names the role and status of each item. Attached, excluded and unresolved are explicit labels. An unresolved attachable item offers the existing file upload or a ready asset of a matching kind. Preserve exclusions and the version returned by the service. On a conflict, refresh the inventory and retain the selected context where possible. Continue to Studio retains the inventory's real open policy. Incomplete import keeps its reason in Render readiness.
- Keep the existing direct links from the library and finished runs. Profile, Help and new navigation summaries do not replace the document URL or its project identity.

References: [StudioDocumentsPage](../../../dashboard/src/features/studio/StudioDocumentsPage.tsx), [StudioImportGate](../../../dashboard/src/features/studio/StudioImportGate.tsx), [OpenInStudio](../../../dashboard/src/features/workflows/OpenInStudio.tsx).

### Editing workbench

| Level | Placement and state contract |
| --- | --- |
| Job | Edit, Review and Render are peer destinations for the same document. The job choice has a single active state. Request review selects Review and focuses the comment editor. It does not submit a decision. |
| Edit mode | Story is the beat-focused view. Timeline exposes time- and track-based editing for eligible documents. Keep eligible older documents in Story until the wider-screen Advanced action finishes. Explain why the compact layout cannot start that upgrade. Keep the document title and saved revision visible as the mode changes. |
| Full desktop at 1440 px and above | Left Materials in Story or Draft/Library assets in Timeline, central media preview, contextual inspector, and bottom beat strip or timeline. Keep narration and style controls in the header if the current document and client support them. |
| Compact desktop from 1024 to 1439 px | Keep the central preview. Collapse and resize the side regions using the current mode and panel controls. Retain the selected beat, clip and job when a side panel opens or closes. |
| Tablet from 768 to 1023 px | Switch among the existing compact panes. The timeline keeps a bounded preview above the lanes. Render actions appear if permitted and the gates pass. |
| Phone below 768 px | Preserve the document header and the job choice. Story panes are Materials, Preview and Inspector. Timeline panes are Assets, Preview, Timeline and Inspector. Older documents keep Scenes, Preview and Controls. At 320 px or in longer translations, panes wrap into two rows. Undo, Redo, Request review and eligible extra controls remain in the overflow. |

#### Story

- The beat strip lists Hook, Main, Evidence, Reactions, Footage and Outro when they exist. Use timing based on the beat's own contribution to the canvas. Show missing items and stale or narrated voice with text and a symbol. The compact strip scrolls horizontally. Use the existing Add beat control when a beat type is available.
- The selected beat drives the inspector and its current time. Keep image and video entries identifiable by source and mark where they are used. In Materials, keep search, grouping, load more and the provenance disclosure. Show the empty provenance state when metadata is unavailable. Add to a supported beat via the existing menu as an alternative to drag and drop. Hook and Outro are text beats.
- In Inspector, separate Shown, Missing, Position and Emphasis. Show available actions for a matching asset. Present replacement, removal and show-in-timeline on the relevant item. A missing item retains a label and recovery action. Toggling safe zone changes the preview guides.
- When a beat has narration, distinguish an existing voice from stale text or current voicing. Display the precise editing lock where narration prevents a change. Surface Prompt Lab in Presets & prompts rather than inside Story.

#### Timeline and inspector

- The ruler, preview and inspector share the same playhead and selection. Use frame-based values and consistent timecode. Distinguish the selected clip outline from track color. Maintain context when switching from the timeline clip to its Story beat.
- Display Move to playhead, Trim start, Trim end and Split as individual actions. Retain the existing Snap and Ripple state, zoom range and timecode. Keep available controls keyboard reachable even if drag and drop is supported. Use the existing action availability and lock checks. Announce placement when the clip lands later, on another track or shortened.
- A video clip exposes only the applicable Timing, Transform, Audio and Content fields. A caption or text clip exposes its text and supported style and position controls. A track exposes its own supported controls, including volume, mute and lock where applicable. When nothing is selected, tell the operator to select a clip or track. Keep the chosen item and last valid value when a field fails validation.
- Use an inline explanation for a locked selection, out-of-range input, trim outside available frames, crop with no picture, rejected asset type and insufficient space. Preserve the issue list and focus the affected clip or track from its detail. Explain why a disabled action is unavailable without covering the timeline.
- Preview controls include timecode, playback, volume and fullscreen where available. Keep a stable 9:16 viewport, poster when useful, real-source loading and accessible capability error. Do not imply media is ready before the capability resolves. Playback controls stay outside the content layer except for the approved clear glass control overlay.

#### Save, revision and recovery

| State | Treatment |
| --- | --- |
| Loading or failed open | Hold the header and preview footprint. A load failure offers Retry and Back. |
| Saved | Show the actual saved revision. Display the document's project, even when the global project switcher changes. |
| Unsaved or saving | Keep edits visible and show a quiet save state. Wait for a saved revision before allowing actions that require it. |
| Save failed or refused | Retain the draft input and offer existing recovery. For a refusal, explain the rejected operation and direct the operator to undo or adjust it. |
| Offline | Keep local edits and explain that save resumes when connectivity returns. Preserve safe read-only contexts when possible. |
| Conflict | Show the newer revision, keep local edits visible, and offer the current reload or keep-editing-locally actions. Describe which state each action affects. |
| Undo and redo | Respect current in-flight and history constraints. A phone uses the overflow menu. When the existing operation involves a saved revision, show its pending state and avoid duplicate requests. |

References: [GuidedStudio](../../../dashboard/src/features/studio/GuidedStudio.tsx), [viewport rules](../../../dashboard/src/features/studio/studio_viewport.ts), [Story beat strip](../../../dashboard/src/features/studio/story/BeatStrip.tsx), [timeline toolbar](../../../dashboard/src/features/studio/TimelineToolbar.tsx), [timeline inspector](../../../dashboard/src/features/studio/TimelineInspector.tsx), [preview controls](../../../dashboard/src/features/studio/PreviewControls.tsx).

### Review and Render

| Point | Review behavior | Render behavior |
| --- | --- | --- |
| Scope | Keep feedback and approval tied to the currently loaded saved revision. Label comments from earlier revisions. | Readiness evaluates the current saved revision. A selected historical job displays the revision that produced it. Approval in Review is a revision decision. The existing Render gate determines render eligibility. |
| Action | Submit a non-empty comment. The checkbox pins it to the current frame timecode, or leave it as a whole-video comment. Selecting an available pin seeks the preview. Require the existing confirmation for Approve for render or Request changes. | Show saved state, resolved source inventory, valid text and timeline, renderer capability and pending requests. Launch confirmation names the exact revision, template version and preset. |
| Conflict or delay | A stale reply keeps typed text and the pin until recovery. Show the newer saved revision and the reload action. Preserve comment history and retry where available. | Distinguish a paused mutation, offline monitoring, busy renderer, plan limit, stale source inventory and timeline errors. Point to the affected surface. Follow the existing attempt identity on a network retry. |
| Progress and terminal state | Show the recorded decision, revision and partial comment history. | Show Prepare assets, Render frames, Encode and Upload with text and real progress only. Cancel is offered once when eligible, Retry is offered on eligible terminal jobs, and cleanup has its own confirmation. Failed or cancelled jobs retain a reason or status. Download appears for a completed output that still exists. |
| Phone | Preview stacks above revision and comments. Keep pin, post and decision actions reachable with the phone keyboard open. | Monitor progress and download an available result. Start, retry, cancel and delete require a wider screen. |

References: [StudioReviewPanel](../../../dashboard/src/features/studio/StudioReviewPanel.tsx), [RenderPanel](../../../dashboard/src/features/studio/RenderPanel.tsx), [Render gate and job state](../../../dashboard/src/features/studio/render_job_state.ts).

### Narration, Assist and Presets & prompts

- Narration is conditional on the draft and current provider capability. Display Transcribing, Writing script, Awaiting approval, Voicing and Writing draft accurately. Show script and evidence, the active estimate and provider when available, an optional rejection note and Approve and voice before starting voice generation.
- Editing a beat after synthesis can leave its voice stale. Mark that beat, show the estimate and explicit re-voice confirmation, and keep the last good voice when replacement fails. Preserve stopped, cancelled, missing configuration and in-progress behavior. Explain when narration temporarily locks editing.
- Assist is scoped to the selected beat and existing project configuration. Suggest for that beat, review the proposal, then apply or dismiss it. Wait for a saved draft where required. When absent, expose the existing route to Presets & prompts. Style application retains its actual saved state and narration constraints.
- Presets & prompts is project-scoped. The narration preset groups language, timing, voice model, audio levels and remaining existing fields in a durable form. Prompt Lab keeps distinct stage, template, revision, language, body, binding, resolved prompt and workspace override. Existing roles and viewport rules govern providers, locks and proposals. A phone edits saved text. A wider screen exposes the richer controls. Keep local drafts on failure and resolve revision conflicts before saving.

References: [Studio Presets](../../../dashboard/src/features/studio/PresetsPage.tsx), [Script panel](../../../dashboard/src/features/studio/script/ScriptPanel.tsx), [Narration status](../../../dashboard/src/features/studio/script/NarrationStatus.tsx), [Assist panel](../../../dashboard/src/features/studio/story/AssistPanel.tsx), [Prompt Lab](../../../dashboard/src/features/studio/PromptLab.tsx).

## Workspace routes and states

| Area | Detailed states and actions |
| --- | --- |
| Runs list and creation | Keep project scope, platform, search, and All, Running, Waiting, Done and Failed filters in the current navigation contract. Retain the meaningful default run in its read-only summary. New run collects supported post link, project, style, output language and the existing review-before-production setting. Retain entered data on request failure. Use Billing only for the existing limit recovery. |
| Run detail and Inbox | Keep source, project, state, stages and activity aligned. For waiting runs, show approval or subject selection based on the request. Failed eligible runs show Retry run and record a new attempt in the existing flow. Completed runs keep allowed downloads and Open in Studio. Keep cancellation confirmation, partial or expired result, unavailable media and unknown/loading cases. Inbox separates approvals, failed runs and authorized account attention. Review opens the existing detail, Acknowledge uses the existing failure action, and accounts link to authorized review. |
| Assets | Preserve searchable type filters, multi-file upload, individual queue outcomes, and the existing format and size restrictions. Show missing thumbnails and audio playback independently of editable metadata. Name, kind and labels keep their change and failure behavior. Keep selection and bulk deletion confirmation clear. No media, filtered empty, file failure and library unavailable use distinct copy. |
| Templates, Skills, Gallery and Workshop | Preserve Permissions for Gallery, view built-in and custom entries, Duplicate before editing a built-in, and confirm archive of a custom template. Keep existing Workshop preview slots and revision decisions. Model choice, prompt, estimate, spending cap, changed estimate, running history and read-only token states stay explicit. Show an empty preview before a generated preview is available. |
| Usage | Show the current month and four measured metrics. Pair both trend charts with Daily values and visible units. Show platform source sessions and remaining daily leases separately. Display No limit as text. Empty month and service failure keep the same title context. |
| Billing | Begin with the current plan, usage limits and invoice status. When checkout is unavailable, show the recorded counts and no charges state. Show actual plan offerings and verified invoice links when the respective features are available. Owner or admin controls plan changes. Handle unlimited operator accounts and explicit lookup or checkout errors. |
| Source Accounts and Proxies | Keep the platform-admin gate. Group access mode, spacing, advanced engine/budget and account-specific health, outcomes and cooldown. Add, test, release, edit, reimport, enable or disable and delete follow the existing conditions. Keep credentials masked, and identify assigned proxies separately from availability. Test, import, replace, and delete retain read and write boundaries. Dismissing an import or reset sheet must not start an operation. |
| Settings and tokens | Language uses the saved user preference. Desktop notification actions follow the browser's actual permission. Group Workspace administration links with role-correct visibility. Token creation keeps name, scope and expiry and shows the secret once. Existing list rows show scope, last use and expiry. Revoke identifies the token and requires confirmation, with no secret shown on return. |
| Sign-in and session | Show enabled provider methods, password visibility state where available, signs of loading and form errors. Verification keeps a labelled six-digit input, resend countdown, trust-browser option and return path. Account sign-out exposes the existing optional forget-browser behavior. |

## Checks for eventual implementation

- Verify desktop at 1440 and 1024 CSS px, tablet at 768 CSS px, and phones at 390 and 320 CSS px. Check English and Indonesian, longer text, focus order, Escape and focus restoration, reduced motion and reduced transparency.
- Start from a finished run and follow source inventory into Studio. Confirm Draft, Story, Timeline, Review and Render retain the correct project, selection, saved revision and operation gates after changing panes or reconnecting.
- On a phone, exercise all editing panes, overflow Undo and Redo, review comments with the keyboard open, and Render monitor and download. Denied permissions and active narration explain why a control is missing or unavailable.
- Confirm the exact render revision and actual completed result, conflict recovery and request replay. Confirm that a new review comment or decision never acts on a newer document silently.
- For workspace routes, check one meaningful success, blocked, empty and recoverable error path per surface. Use the repository's tester-army/e2e workflow for implementation and audit. Provider, checkout and other paid or live operations require their separate authorization.

## Settings detail inspired by ReUI

The [ReUI Settings catalog](https://reui.io/blocks/application/settings), [General Settings](https://reui.io/blocks/application/settings/settings-3), [Account Settings](https://reui.io/blocks/application/settings/settings-7) and [Workspace Preferences](https://reui.io/blocks/application/settings/settings-15) inform the grouped sections, label-control rows and local section navigation. The editable CLIPPER mockups use the existing HIG violet, champagne and glass visual system. The existing shadcn and Cult UI controls remain the implementation basis. The ReUI reference is a design source.

| Area | Layout and control behavior |
| --- | --- |
| Section navigation | Group the single Settings page into Preferences, Workspace administration and Developer tokens. The floating control jumps to matching section anchors. Keep the account disclosure as the entry point. On phones, keep the same jump links and reserve enough scroll margin for the header. |
| Preferences | Give each row a label, a short explanation and its own state-specific control. Language uses the existing English and Indonesian preference. Notifications show Allow for browser permission `default`, Allowed for `granted`, browser guidance for `denied`, and an unavailable state for unsupported browsers. Only Allow invokes the browser prompt. |
| Workspace administration | Give Usage, Billing and Source Accounts their own full-row destination with a clear label and description. Preserve the route and permission mapping. Source Accounts appears only for platform administrators. A visible role label describes access. |
| Developer tokens | Desktop uses a labelled table with Name, Access, Last used, Expires and Action. Phones use stacked labelled rows with visible Revoke. Empty, unavailable and insufficient-access states remain distinct. |
| Token dialogs | Use the existing name, read/write/admin scope and 30, 90, 180 or 365 day expiry. Show the returned secret once and retain a clear Copy action in the disclosure dialog. The list shows metadata. Confirm revocation with the token name and prefix and retain a failed row with its error. The Pencil token value is synthetic. |

The Settings previews (not kept in the repository; export them again from the Pencil file) include 1440 px light and dark desktop, 390 px light and dark phone, 320 px Indonesian, browser permission and account access states, and the token lifecycle. The phone artboards depict the full scrollable content. Keyboard checks include local anchor focus, notification permission feedback and focus restoration after token dialogs.
