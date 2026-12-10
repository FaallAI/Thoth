# Transition slot

Wraps a clip that meets a hard cut and animates over the 8 frames (`windowFrames`) before the cut
(`side "out"`, progress 0 to 1) or after it (`side "in"`, progress 0 to 1 counted from the clip's
first frame; its progress is 1 at the end of the window and beyond). The module receives the clip as
`children` and must render them. Props: `progress`, `side`, `windowFrames`, `children`.

## The resting contract (the usual reason a transition fails)

The module is mounted for the clip's whole length. Outside its window it gets neutral progress:
`side "out"` with `progress 0`, or `side "in"` with `progress 1`. Then it must draw no effect at all:
scale 1, no overlay, no filter, no blur, no offset. And the element tree must keep the same shape at
rest and in the window, so the media inside `children` never remounts (a remount restarts the
video). Do this: compute one `intensity` that is 0 at rest, and always render the same wrapper and
the same overlay with `intensity` driving scale and opacity.

- out side: `intensity = progress`. in side: `intensity = 1 - progress`. Both are 0 at rest and peak
  at the cut.
- Never branch to `return children` when intensity is 0; change values, not structure.
- Never rely on frames outside the window; the module does not know the clip's length.

## Patterns

Zoom punch (scale up toward the cut), flash (white overlay peaking at the cut), slide or shake
(translate by a few percent times intensity), colour dip (a dark overlay), RGB-style tint (a
low-alpha coloured overlay). Keep peaks short; the window is only 8 frames.

## Example

```tsx
import { AbsoluteFill, interpolate } from "@thoth/style-sdk";
import type { TransitionSlotProps } from "@thoth/style-sdk";

// Zoom plus white flash toward the cut. Intensity is 0 at rest, so rest draws scale(1) and a clear overlay.
export default function ZoomFlash({ progress, side, children }: TransitionSlotProps) {
  const intensity = interpolate(side === "out" ? progress : 1 - progress, [0, 1], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ transform: `scale(${1 + 0.08 * intensity})` }}>{children}</AbsoluteFill>
      <AbsoluteFill style={{ backgroundColor: "#ffffff", opacity: 0.85 * intensity, pointerEvents: "none" }} />
    </AbsoluteFill>
  );
}
```

## Pitfalls

- An overlay with a fixed opacity or a `filter` that never reaches 0 at rest ruins every shot.
- Non-neutral values at rest are visible on the whole clip, so a probe that looks fine at the cut
  can still be wrong everywhere else; check a mid-clip frame.
- Do not add `key` props that change with `progress` or `side`; that remounts the clip.
