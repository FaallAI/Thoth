# Caption slot

Drawn once per spoken cue, on the caption lane, while no narrator card covers the frame. The module
is mounted inside a Sequence for that cue, so frames count from 0 at the cue's start, and it is
unmounted when the cue ends. Props: `words`, `text`, `cueFrom`, `cueDuration`, `canvas`, `lane`.

## Patterns

- Word pop: scale the active word with `spring`. Active means
  `frame >= word.from_frame && frame < word.from_frame + word.duration_in_frames`.
- Highlight sweep: the active word changes colour or gets a background pill; spoken words keep a
  quieter colour than upcoming ones.
- Whole-cue entrance: fade or slide the whole line in over the first 6 to 10 frames, using
  `interpolate` on `frame` with clamping.
- Always handle `words.length === 0` by falling back to `text` as a single word that stays active.
- Honour `lane`: `"low"` sits above the bottom safe area (about 12% of `canvas.height` up),
  `"middle"` is centred. Wrap in `AbsoluteFill` with flex alignment.
- Legibility first: heavy weight, a text shadow or stroke, at most about 88% of `canvas.width`,
  `fontSize` near `canvas.width / 13` for three words a line.

## Example

```tsx
import { AbsoluteFill, COMPOSITION_FONT_FAMILY, spring, useCurrentFrame, useVideoConfig } from "@thoth/style-sdk";
import type { CaptionSlotProps } from "@thoth/style-sdk";

// Words pop when spoken and turn yellow while active.
export default function PopWords({ words, text, canvas, lane }: CaptionSlotProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const shown = words.length > 0 ? words : [{ text, from_frame: 0, duration_in_frames: 1 << 20 }];
  return (
    <AbsoluteFill
      style={{
        justifyContent: lane === "low" ? "flex-end" : "center",
        alignItems: "center",
        paddingBottom: lane === "low" ? canvas.height * 0.12 : 0,
      }}
    >
      <p
        style={{
          margin: 0,
          maxWidth: canvas.width * 0.88,
          textAlign: "center",
          fontFamily: COMPOSITION_FONT_FAMILY,
          fontSize: canvas.width / 13,
          fontWeight: 800,
          lineHeight: 1.15,
          textShadow: "0 4px 12px rgba(0, 0, 0, 0.7)",
        }}
      >
        {shown.map((word, index) => {
          const active = frame >= word.from_frame && frame < word.from_frame + word.duration_in_frames;
          const pop = active ? spring({ frame: frame - word.from_frame, fps, config: { damping: 9, stiffness: 220 } }) : 1;
          return (
            <span
              key={index}
              style={{
                display: "inline-block",
                margin: "0 0.22em",
                color: active ? "#ffd400" : "#ffffff",
                transform: `scale(${active ? 1 + 0.12 * pop : 1})`,
              }}
            >
              {word.text}
            </span>
          );
        })}
      </p>
    </AbsoluteFill>
  );
}
```

## Pitfalls

- Do not use `Sequence` per word with large offsets; the cue's own Sequence already gives frame 0.
- A cue can be short (under a second). Keep entrance animations under about 8 frames.
- Do not hide upcoming words entirely unless asked; the viewer reads ahead.
