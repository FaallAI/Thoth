/**
 * What a style's slot modules may import (plan 2026-12-08, Task 2).
 *
 * A slot module is a hand-written Remotion component the composition draws in one fixed place;
 * the composition passes it only the props below. Modules import from here and nowhere else, so
 * the surface they can reach is this file.
 */

import type { ComponentType, ReactNode } from "react";

export {
  AbsoluteFill,
  Easing,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
export { COMPOSITION_FONT_FAMILY } from "../../remotion-composition/src/fonts";

/** The slots a style may fill. Mirrors the control plane's `SlotName`; a test reads both. */
export const SLOT_NAMES = ["caption", "heading", "emphasis", "transition", "background"] as const;
export type SlotName = (typeof SLOT_NAMES)[number];

/** Frames on each side of a hard cut that a transition module covers. */
export const TRANSITION_WINDOW_FRAMES = 8;

type Canvas = { width: number; height: number };
type Box = { x: number; y: number; width: number; height: number };

export type CaptionSlotProps = {
  words: readonly { text: string; from_frame: number; duration_in_frames: number }[];
  text: string;
  cueFrom: number;
  cueDuration: number;
  canvas: Canvas;
  lane: "low" | "middle";
};

export type HeadingSlotProps = {
  heading: string;
  body?: string;
  place: string | null;
  canvas: Canvas;
};

export type EmphasisSlotProps = {
  box: Box;
  kind: "highlight" | "arrow" | "zoom";
  canvas: Canvas;
};

/**
 * `progress` runs from 0 to 1 across the window on its side of the cut. The module stays mounted
 * for the clip's whole length: outside its window it receives neutral progress (side "out": 0,
 * side "in": 1), which must mean no effect, so a module draws no scale, overlay or filter then.
 */
export type TransitionSlotProps = {
  progress: number;
  side: "out" | "in";
  windowFrames: number;
  children: ReactNode;
};

export type BackgroundSlotProps = {
  canvas: Canvas;
  mediaBox: Box;
};

export type SlotProps = {
  caption: CaptionSlotProps;
  heading: HeadingSlotProps;
  emphasis: EmphasisSlotProps;
  transition: TransitionSlotProps;
  background: BackgroundSlotProps;
};

export type StyleModules = Partial<{ [K in SlotName]: ComponentType<SlotProps[K]> }>;
