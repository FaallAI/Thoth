# Emphasis slot

Marks a region of a clip, drawn above the media. The composition mounts it once per mark with
`kind: "highlight"` (a box around the region) or `kind: "arrow"` (a pointer at it); `"zoom"` is
reserved, so handle it too (draw nothing or a box). Props: `box` (canvas pixels: `x`, `y`, `width`,
`height`), `kind`, `canvas`. The module is mounted for the clip's length; frame 0 is the clip's start.

## Patterns

- Position everything from `box` in pixels with `position: "absolute"`, inside `AbsoluteFill`.
- Highlight: an outline or glow that fades or draws in over about 10 frames, then holds.
- Arrow: an inline `svg` pointing at the box. Put it above the box centre when there is room
  (`box.y >= size`), below it (pointing up) otherwise, so it never leaves the canvas.
- Pulsing is fine if subtle (a sine over `frame` changing scale by a few percent).
- Keep the marked media visible: no solid fill over the box, only outlines, glows, or low-alpha
  tints.

## Example

```tsx
import { AbsoluteFill, interpolate, useCurrentFrame } from "@thoth/style-sdk";
import type { EmphasisSlotProps } from "@thoth/style-sdk";

// A box that draws in, then pulses lightly; an arrow points at the box from above or below.
export default function PulseMark({ box, kind, canvas }: EmphasisSlotProps) {
  const frame = useCurrentFrame();
  const enter = interpolate(frame, [0, 10], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const pulse = 1 + 0.03 * Math.sin(frame / 5);
  const size = canvas.width * 0.12;
  const above = box.y >= size;
  if (kind === "arrow") {
    return (
      <AbsoluteFill>
        <svg
          width={size}
          height={size}
          viewBox="0 0 120 120"
          fill="#ffd400"
          style={{
            position: "absolute",
            left: box.x + box.width / 2 - size / 2,
            top: above ? box.y - size : box.y + box.height,
            opacity: enter,
            transform: above ? "none" : "rotate(180deg)",
          }}
        >
          <path d="M60 110 L10 40 L45 40 L45 5 L75 5 L75 40 L110 40 Z" />
        </svg>
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill>
      <div
        style={{
          position: "absolute",
          left: box.x,
          top: box.y,
          width: box.width,
          height: box.height,
          border: `${Math.max(3, canvas.width / 180)}px solid #ffd400`,
          borderRadius: 8,
          boxShadow: "0 0 24px rgba(255, 212, 0, 0.6)",
          opacity: enter,
          transform: `scale(${pulse})`,
        }}
      />
    </AbsoluteFill>
  );
}
```

## Pitfalls

- A box can be tiny or touch an edge; clamp sizes you derive from it (`Math.max`).
- Draw nothing outside the canvas; arrows near the top flip below the box.
