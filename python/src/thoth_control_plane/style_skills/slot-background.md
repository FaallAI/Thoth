# Background slot

Drawn behind a video or image clip's media, under the media frame, the dim layer and any marks.
The module replaces the built-in blur fill, so it fills the whole canvas behind the media; the media
itself is drawn on top by the composition. Props: `canvas`, `mediaBox` (`x`, `y`, `width`, `height`
in canvas pixels: where the media sits). The module is mounted for the clip's length; frame 0 is
the clip's start.

## Patterns

- Gradient: a `linearGradient`/`radialGradient` CSS background on an `AbsoluteFill`; drift its angle
  slowly with `frame` for life.
- Pattern: a grid, dots or stripes by CSS gradients (`repeating-linear-gradient`), not by many
  elements.
- Glow behind the media: a blurred, low-alpha coloured box positioned from `mediaBox` (a static
  `filter: blur(...)` on a small element is fine here; keep it to one or two elements).
- Anything you draw over `mediaBox` is hidden by the media anyway, so spend effort on the margins:
  the bars above and below a wide clip are what the viewer sees.
- Keep it calm: the background must not compete with captions or the media.

## Example

```tsx
import { AbsoluteFill, useCurrentFrame } from "@thoth/style-sdk";
import type { BackgroundSlotProps } from "@thoth/style-sdk";

// A slowly turning dark gradient with a soft glow behind the media box.
export default function DriftGradient({ canvas, mediaBox }: BackgroundSlotProps) {
  const frame = useCurrentFrame();
  const angle = 160 + frame * 0.3;
  return (
    <AbsoluteFill style={{ background: `linear-gradient(${angle}deg, #10131f, #2b1d4a)` }}>
      <div
        style={{
          position: "absolute",
          left: mediaBox.x - canvas.width * 0.03,
          top: mediaBox.y - canvas.width * 0.03,
          width: mediaBox.width + canvas.width * 0.06,
          height: mediaBox.height + canvas.width * 0.06,
          borderRadius: canvas.width * 0.04,
          backgroundColor: "rgba(124, 92, 255, 0.35)",
          filter: "blur(40px)",
        }}
      />
    </AbsoluteFill>
  );
}
```

## Pitfalls

- A heavy `filter` on a large element costs a lot per frame in a render; use it on small elements.
- Fully opaque light backgrounds make white captions unreadable; keep it dark or mid-tone unless
  the request says otherwise.
