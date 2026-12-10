# Heading slot

Draws a heading (and an optional body line) in three situations, told apart by `place`:
`"title_top"` (a title over the top of the footage), `"title_lower"` (a lower-third over the footage),
and `null` (a plain heading clip, drawn on its own, usually over a card or a bare frame). Props:
`heading`, `body` (may be missing), `place`, `canvas`. The module is mounted for the clip's length,
so `useCurrentFrame()` is 0 at the clip's start.

## Patterns

- Branch on `place`: top titles sit under the top safe area (about 8% of `canvas.height` down),
  lower-thirds sit above the bottom (about 18% up), `null` is centred.
- Entrance: slide plus fade over 8 to 12 frames with clamped `interpolate`; hold still afterwards.
- A scrim (a translucent dark panel behind the text) keeps text readable over any footage.
- Scale the type to the canvas (`canvas.width / 14` for a heading, about 55% of that for the body)
  and cap line width near 88% of `canvas.width`.
- Render `body` only when it is a non-empty string.

## Example

```tsx
import { AbsoluteFill, COMPOSITION_FONT_FAMILY, interpolate, useCurrentFrame } from "@thoth/style-sdk";
import type { HeadingSlotProps } from "@thoth/style-sdk";

// A scrim panel that slides in; its edge of the screen depends on the placement.
export default function SlideTitle({ heading, body, place, canvas }: HeadingSlotProps) {
  const frame = useCurrentFrame();
  const enter = interpolate(frame, [0, 10], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const atTop = place === "title_top";
  const middle = place === null;
  return (
    <AbsoluteFill
      style={{
        justifyContent: middle ? "center" : atTop ? "flex-start" : "flex-end",
        alignItems: "center",
        paddingTop: atTop ? canvas.height * 0.08 : 0,
        paddingBottom: place === "title_lower" ? canvas.height * 0.18 : 0,
      }}
    >
      <div
        style={{
          maxWidth: canvas.width * 0.88,
          padding: canvas.width * 0.03,
          borderRadius: canvas.width * 0.02,
          backgroundColor: "rgba(0, 0, 0, 0.6)",
          textAlign: "center",
          opacity: enter,
          transform: `translateY(${(1 - enter) * (atTop ? -40 : 40)}px)`,
        }}
      >
        <h1
          style={{
            margin: 0,
            color: "#ffffff",
            fontFamily: COMPOSITION_FONT_FAMILY,
            fontSize: canvas.width / 14,
            fontWeight: 800,
            lineHeight: 1.15,
          }}
        >
          {heading}
        </h1>
        {body ? (
          <p
            style={{
              margin: "0.4em 0 0",
              color: "#e6e6e6",
              fontFamily: COMPOSITION_FONT_FAMILY,
              fontSize: canvas.width / 25,
              lineHeight: 1.25,
            }}
          >
            {body}
          </p>
        ) : null}
      </div>
    </AbsoluteFill>
  );
}
```

## Pitfalls

- Headings can be long. Never assume one line; let the box grow and keep `maxWidth`.
- The heading must stay readable for its whole length; end animations early, do not loop them.
