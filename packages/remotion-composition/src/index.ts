/**
 * The one trusted composition, shared by the Studio preview and the renderer.
 *
 * Both surfaces import the same component under the same ID, so what a creator
 * approves in the browser is what the server renders.
 */

export {
  AdvancedTimelineComposition,
  CAPTION_STYLE_IDS,
  headingFitChars,
  type PreviewSources,
  volumeAt,
} from "./AdvancedTimelineComposition";
export { safePreviewSource } from "./media";
// Style slots: a style's hand-written modules, drawn in fixed places (plan 2026-12-08).
export { SlotBoundary, StyleSlotsProvider, useSlot } from "./style-slots";
export type { SlotName, SlotProps, StyleModules } from "../../style-sdk/src";
export { speedPercent } from "./speed";
// Clip moves, for the composition and for Studio's edits (spec 2026-11-09).
export { ease, fitMoveList, moveAt, shiftMoves, splitMoves, stretchMoves, type Ease, type Move, type MoveValue } from "./moves";
// The media box the composition draws, so Story places cards by what is actually visible.
export { contentBox, emphasisBox } from "./story_effects";
// One projection for both surfaces: Studio's Player and the parity harness are
// only comparable while they take their props and geometry from here.
export { playerConfig, timelineComposition, type PlayerProjection } from "./preview-projection";
export { COMPOSITION_FONT_FAMILY, loadCompositionFonts, useCompositionFonts } from "./fonts";
export {
  hasAudibleContent,
  clipLayers,
  visibleLanes,
  type AssetKind,
  type EditDocumentV2,
  type TimelineClip,
  type TimelineLane,
  type TimelineTrack,
} from "./timeline";

/** The only composition ID the renderer will accept. */
export const COMPOSITION_ID = "advanced-timeline-v1";
