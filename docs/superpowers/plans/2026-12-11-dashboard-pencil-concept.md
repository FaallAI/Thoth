# CLIPPER dashboard concept plan

**Goal** · Establish a new workspace layout in Pen.dev while preserving the current routes, actions, permissions and production workflow.

**Review canvas** · Create a new editable document, CLIPPER — Review Desk. The first four frames are in [clipper-review-desk.pen](../../../design/clipper-review-desk.pen). Keep the existing dashboard canvases and application source as references for behavior. Use synthetic content in all design frames.

## Phase 1 · Four review frames

- [x] **Runs desktop · 1440 × 1040.** Make the next operational decision apparent above the fold. Use an attention lane with separate waiting and failed states, an adjacent active run summary with source media, and a full-width recent history below. Keep project scope, New run, search, platform and status controls available. Opening a run still leads to the existing detail route. The adjacent summary is read-only and does not add an approval step.
- [x] **Runs phone · 390 × 900.** Show a clear New run action, scannable status counts and prioritized review rows. Place source, status and elapsed time on distinct lines, with the source identity readable beside the action. Show recent runs below. Present filters in a compact drawer.
- [x] **Studio desktop · 1440 × 1040.** Give the most recently edited draft a wide media preview, title, revision, duration and a direct resume action. Make the remaining drafts a dense, sortable-looking list with actual existing sort order. Make Blank, New from a run, filters, search and Presets & prompts findable with their existing navigation behavior.
- [x] **Studio phone · 390 × 900.** Put the resume draft above a compact worklist. Keep existing document entry points, including the phone-specific creation policy. Show image, state and revision together. Opening a draft goes directly to its editor.

### Visual and interaction direction

Use a graphite workspace, warm paper text and a restrained coral accent for primary actions. Reserve cyan, amber and mint for live workflow signals. Set the stage, platform and revision labels with tabular numerals. Give real media a large and purposeful place in the composition. Avoid a metrics strip or interchangeable rounded cards at the top of every page.

The first fold must show what needs a decision on Runs and which draft is ready to resume in Studio. Search, project switching, New run and the first row must remain recognizable in a screenshot before the user scrolls. Use motion for disclosure, selection and progress. The same state must read clearly with motion disabled.

| Candidate | Use in the concept |
| --- | --- |
| [Cult UI Halo Search](https://www.cult-ui.com/docs/components/halo-search) and [Halo Segmented](https://www.cult-ui.com/docs/components/halo-segmented) | Scoped search and state filtering. Preserve keyboard access, clear and empty-search feedback. |
| [Cult UI Kanban Board](https://www.cult-ui.com/docs/components/kanban-board) | Visual grouping for run state. The lanes are read-only, since run state is established by the workflow. |
| [Cult UI Side Panel](https://www.cult-ui.com/docs/components/side-panel) and [Family Drawer](https://www.cult-ui.com/docs/components/family-drawer) | Desktop summary and phone filter disclosure. Existing detail URLs and direct row open remain. |
| [Cult UI Halo Progress](https://www.cult-ui.com/docs/components/halo-progress) and [Cutout Card](https://www.cult-ui.com/docs/components/cutout-card) | Run progress and the single featured Studio draft. Use conservative motion and solid surfaces for metadata. |
| [Awesome Shadcn](https://github.com/birobirobiro/awesome-shadcn-ui) | Compare compact table and inspector patterns during component selection. Check the source, license and keyboard behavior before any import. |

## Phase 2 · Extend the approved direction

| Surface | Layout intent and controls to retain |
| --- | --- |
| Run detail and Inbox | Arrange source identity, stage, activity and available decisions around clear failed, waiting and completed states. Keep Retry, Cancel, approval, download, Open in Studio and acknowledgment in their current service flows. |
| Studio editor and presets | Keep Story, Timeline, inspector, canvas, selection, save, Review and Render. Prioritize canvas and editing controls, and make inspector density depend on the selected element. Design compact edit and monitor-only states. |
| Assets, Templates and Workshop | Lead with media when browsing and show metadata next to each asset. Retain upload, search, filter, selection, delete controls, the template tabs and Workshop flow. Show empty, loading, preview and permission states. |
| Usage and Billing | Give Usage a daily trend panel and an accessible count table, with quota as a separate operational section. Give Billing a clear current-plan summary followed by limits, invoices and available actions. Draw operator, limited-plan and unavailable states. |
| Accounts, Proxies and Settings | Use grouped records on phones and labeled lists on desktop. Retain account health and proxy controls, language, notification permissions, and token access, expiry and revocation. Distinguish permission errors from recoverable connection failures. |

## Review and acceptance

- [ ] Read the route names, first action and current state on desktop and phone without narration.
- [ ] Verify state, title, controls and metrics remain legible at typical content lengths and at 320 px for dense components.
- [ ] Walk the scenarios for a waiting run, a failed run, and resuming a draft. Each ends at the current CLIPPER destination in the same number of required decisions.
- [ ] Record the accepted visual direction and its component roles on the canvas before writing the implementation plan. The first canvas review is the gate for expanding the system.

## Revised direction · Motion Workspace

The previous Motion Workspace, Workspace Administration, and original Review Desk pages remain in [the Pencil review document](../../../design/clipper-review-desk.pen). They contain the first desktop and phone concepts and the previous administration designs. The Motion Workspace PNG previews (not kept in the repository; export them again from the Pencil file) use synthetic data and show fixed frames.

The typographic system uses Space Grotesk for titles, Instrument Sans for controls and body text, and IBM Plex Mono for duration, quota and metadata. Deep blue surfaces anchor the workspace. Cyan and mint guide focus. State colors are paired with text. Media has a different role on each page: source context for Runs, a portrait draft cover for Studio and a file-type illustration for an empty Asset Library.

### Cult UI components verified through MCP

The [Cult UI MCP setup](https://www.cult-ui.com/docs/mcp-server) uses the shadcn MCP server. Following its `initialize` and `tools/list` handshake in `dashboard/`, `search_items_in_registries` and `view_items_in_registries` returned results for the existing `@cult-ui` registry. The Pencil file adapts the visuals as editable layers and shader assets. The application source is outside this concept pass.

| Cult UI component | Placement and behavior |
| --- | --- |
| [Gradient Heading](https://www.cult-ui.com/docs/components/gradient-heading) and [Text Animate](https://www.cult-ui.com/docs/components/text-animate) | Gradient emphasis on the featured Studio draft and empty library heading. A short, single reveal is specified for the first display of these headings. Text stays visible through refetches. |
| [Fluted Glass](https://www.cult-ui.com/docs/components/fluted-glass), [Grid Beam](https://www.cult-ui.com/docs/components/grid-beam) and [Edge Blur](https://www.cult-ui.com/docs/components/edge-blur) | The Studio backdrop takes the fluted treatment. The portrait still preserves its source clarity. The empty library illustration sits over a subtle moving grid. The bottom dock is separated from scrolling content by a soft edge. |
| [Hover Video Player](https://www.cult-ui.com/docs/components/hover-video-player) | Use the poster and overlay composition for source and draft covers. Playback belongs to surfaces that already support it. Keep persistent controls on touch devices. |
| [Browser Window](https://www.cult-ui.com/docs/components/mock-browser-window) and [Apple iPhone 17 Pro Max](https://www.cult-ui.com/docs/components/apple-iphone-17-pro) | Wrap the design previews in browser and phone frames on the presentation board. |
| [Halo Dropzone](https://www.cult-ui.com/docs/components/halo-dropzone) and [Illustration Card Grid](https://www.cult-ui.com/docs/components/illustration-card-grid) | An illustrated starting point for the first asset upload, with all three file categories, the accepted formats and file size limits. Retain batch selection, per-file outcomes and the searchable inventory. |
| [Halo Progress](https://www.cult-ui.com/docs/components/halo-progress) and [Morph Surface](https://www.cult-ui.com/docs/components/morph-surface) | Keep an active progress highlight on the running stage. Waiting and failed stages hold still. The filter sheet transitions from its trigger over 180–240 ms and restores focus on close. |
| [Analytics Chart](https://www.cult-ui.com/docs/components/analytics-chart), [Halo Card](https://www.cult-ui.com/docs/components/halo-card), [Halo Badge](https://www.cult-ui.com/docs/components/halo-badge) and [Halo Select](https://www.cult-ui.com/docs/components/halo-select) | Usage keeps daily values as a table beneath the chart. Billing presents the current plan, limits and service availability. Accounts shows named health states and keeps proxy selection explicit. Settings groups language and browser permission above developer tokens. |

### Workflow checks for implementation

- Runs still opens the selected workflow in its existing detail route. The focus panel is a read-only summary. Preserve all status and platform filters, scoped search, paging and permission-gated creation. The phone history jump scrolls to the list on the same page.
- Studio still links directly to the selected editor. Preserve searching loaded drafts, loading more, and all six filter choices (All, Draft, In review, Approved, Rendering and Rendered). The rendered strip can use documents already loaded for the current project. It is a shortcut to those records. Blank draft remains subject to the compact layout policy and its existing permission.
- Billing preserves the off, checkout-available and unlimited operator states. Accounts and Proxies preserve access checks, advanced policy, row actions and destructive confirmations. The Settings notification control requests browser permission and reflects the resulting state. Token creation and revocation retain their own dialogs.
- Keep the same labels, destinations and focus order with reduced motion. Use a static ambient fill, an immediate filter transition and a solid progress track. Verify keyboard focus, real media fallbacks and clipping at 320 px once the selected direction is implemented.
- Open gate: operator visual assessment in Pencil. Carry forward additional detail screens and admin phone compositions before rollout. Live validation, merge and deployment follow the existing separate authorization gates.

## Current direction · Apple HIG with Cult UI and shadcn

[The editable Pencil document](../../../design/clipper-review-desk.pen) opens on **01 · Workspace — HIG**. That page covers the Runs list and source review, Inbox, Studio library and editor, Assets, and Templates. **02 · Administration — HIG** covers desktop and phone Usage, Billing, Accounts and Settings. **03 · Materials and motion — HIG** covers semantic contrast, glass and opaque controls, sheet focus, progress feedback and a 320 px Indonesian layout.

### Applying the Apple HIG

| Guidance | Design decision |
| --- | --- |
| [Color](https://developer.apple.com/design/human-interface-guidelines/color) and [Dark Mode](https://developer.apple.com/design/human-interface-guidelines/dark-mode) | Use roles for background, content, labels, action and workflow state. Runs and Studio have light and dark compositions. Preserve state names and icons through appearance changes. Follow system appearance in the web implementation. |
| [Icons](https://developer.apple.com/design/human-interface-guidelines/icons) and [Images](https://developer.apple.com/design/human-interface-guidelines/images) | Use consistent Lucide symbols alongside action or status labels. Keep source and 9:16 draft imagery legible, and preserve meaningful crops as the layout reflows. Replace the sample media with authorized source thumbnails when available. |
| [Immersive experiences](https://developer.apple.com/design/human-interface-guidelines/immersive-experiences) and [Spatial layout](https://developer.apple.com/design/human-interface-guidelines/spatial-layout) | Apply centered focus and clear depth to the web editor. The portrait preview has a stable center, with media and inspector on either side and timing below. The existing player offers fullscreen and a way back to the editor. |
| [Materials](https://developer.apple.com/design/human-interface-guidelines/materials) and [Motion](https://developer.apple.com/design/human-interface-guidelines/motion) | Place a clear, tinted control bar over rich footage while keeping panels, timelines and texts on solid surfaces. Use a solid control surface with reduced transparency. Retain a short, interruptible filter sheet transition and a progress cue only during active work. Reduced motion holds the feedback still and presents sheets without travel. |
| [Inclusion](https://developer.apple.com/design/human-interface-guidelines/inclusion) and [Typography](https://developer.apple.com/design/human-interface-guidelines/typography) | Use plain labels, regular to bold type weights, status text in addition to color, visible keyboard focus and layouts that can grow with browser text scaling. The Pencil specimen measures semantic foreground and background pairs and shows long Indonesian copy at 320 px. Use a system font stack when implementing the web views. |
| [Layout](https://developer.apple.com/design/human-interface-guidelines/layout), [Patterns](https://developer.apple.com/design/human-interface-guidelines/patterns) and [Components](https://developer.apple.com/design/human-interface-guidelines/components) | Use a wider navigation rail and split view on desktop, stacked content and a compact sheet on phones, grouped setting rows, and text alternatives to charts. Make the action clear at its point of use, including the source approval and token settings. |

### Component and workflow mapping

- Keep shadcn and Base UI as the behavioral foundation. The [Cult UI MCP server](https://www.cult-ui.com/docs/mcp-server) returned registry item details for Halo Search, Halo Segmented, Halo Select, Halo Button, Halo Badge, Halo Progress, Halo Dropzone, Side Panel, Morph Surface, Family Drawer, Direction Aware Tabs, Edge Blur, Hover Video Player, Analytics Chart and Floating Panel. Apply their semantics and interaction roles within the HIG visual system.
- Preserve route destinations, permissions and actions. Runs direct links open the existing detail and the first relevant run can be summarized as a read-only panel. Approval, rejection, cancellation, retry, export and Open in Studio remain in their existing workflow states. Inbox keeps review, acknowledgment and authorized account links.
- Studio keeps its current editor entry, compact creation policy, search, paging and all six document states. The editor keeps Story and Timeline, two-dimensional player controls, keyboard focus, autosave, review and render actions. The design uses synthetic stills. A still preview in the library does not initiate playback.
- Assets keeps multi-file upload, format and size limits, filters and search, per-file feedback and selection. Templates preserves Templates, Skills, Gallery and Workshop. Usage keeps daily table values and quotas. Billing retains service availability, plan states and invoice actions when offered. Accounts keeps permission checks, per-platform policy and proxy controls. Settings preserves browser notification permissions and token scope, expiry and revocation.

### Verification and next gate

- The 23 design PNGs (not kept in the repository; export them again from the Pencil file) capture desktop compositions at 1440 px, phone compositions at 390 px, and the 320 px Indonesian specimen. The Pencil file includes clear glass over media and a time-based running-stage fill. The sheet and focus sequence is storyboarded for implementation.
- The next gate is operator visual review in Pencil. Verify route actions, desktop and phone reflow, keyboard focus, larger text, reduced motion and opacity, and real media when the concept is implemented. Push, merge, deployment and live backend actions follow their existing authorization gates.

### Glass material revision

- The chrome now floats over a continuous, low-chroma underlay. The global toolbar and sidebar use a regular frosted material across the full desktop shell. The phone tab bar uses a brighter rim and a named, high-contrast active item.
- The centered playback bar overlays the actual portrait preview to make refraction and the light-catching edge visible. The filter sheet uses a denser blur and tint. The clear and opaque playback treatments are shown side by side on **03 · Materials and motion — HIG**.
- Use the [Apple material guidance](https://developer.apple.com/design/human-interface-guidelines/materials) for placement and foreground contrast. Keep text on a stable reading surface, tune the media scrim for bright footage, and use the solid variant with reduced transparency. Mirror the behavior on the existing Cult UI and shadcn controls when implementing.
- The registry follow-up verified Distorted Glass, Edge Blur, Floating Panel and Family Drawer through the Cult UI MCP. Distorted Glass is an SVG distortion effect for section transitions. The Pencil treatment uses a backdrop shader with a refractive rim, and the existing component semantics remain the implementation basis.

### Account menu and workspace administration

- Keep the desktop sidebar and the compact navigation menu focused on Runs, Inbox, Studio, Assets and Templates. Desktop opens the account popover from the identity at the foot of the rail. Phones open the same actions from a separate toolbar avatar. The compact menu retains Templates.
- The account popover contains Profile, Settings, Help and Log out. Profile shows the existing account identity and workspace. Help is an in-app guide for search, runs and inbox. Keep language controls in Settings.
- Settings exposes Usage, Billing and Source Accounts under Workspace administration. Use the existing route destinations and show the Source Accounts link only to platform administrators. Billing retains its existing service availability and checkout permissions.
- Log out presents an optional Forget this browser checkbox using the existing logout operation with `forget_device`. Keep that option off by default. Return focus to the account trigger when a dismissal leaves the operator on the current page.
- See the desktop and phone menus, the 320 px Indonesian menu, and the Profile, Help and Log out states in Pencil. The 390 px Settings artboard shows the full scrollable content in a single capture.

### Violet and champagne palette

- Replace the blue interface accents with violet and lavender. Use `#552FAF` to `#7049CC` in light primary actions and `#BAA1EF` to `#D5BFFF` in dark primary actions. Apply violet to keyboard focus, selected navigation and rows, charts, active progress and glass underlays. Keep workflow state legible through text and icons.
- Use champagne for the Thoth feather, account identity and a localized reflected tint. The Materials board includes the two action gradients and champagne identity. The sampled minimum foreground contrast is 5.98:1 for light action text, 8.00:1 for dark action text and 6.74:1 for the light identity sample.

### Detailed surfaces and next review

- The [detailed interaction specification](../specs/2026-12-12-dashboard-hig-detail.md) captures the page and component contracts behind the HIG canvases. It follows the real editor modes, viewport flags, source import, saved revision gates, and optional Studio capabilities.
- The Pencil document includes 25 detail artboards across three dedicated pages. Review Studio Editing and Studio Delivery first, then Workspace Details. Their exports are in `design/previews/clipper-hig-detail/` (not kept in the repository).
- After review, scope the implementation into the shared shell, Studio Editing, Studio Delivery and the remaining workspace views. Retain the separate gates for provider, checkout, live validation, push, merge and deployment.

