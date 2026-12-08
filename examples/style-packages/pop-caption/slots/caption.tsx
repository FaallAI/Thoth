import { AbsoluteFill, COMPOSITION_FONT_FAMILY, spring, useCurrentFrame, useVideoConfig } from "@thoth/style-sdk";
import type { CaptionSlotProps } from "@thoth/style-sdk";

// Each word pops in with a spring when it is spoken and turns yellow while it is the active one.
export default function PopCaption({ words, text, canvas, lane }: CaptionSlotProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fontSize = canvas.width / 13;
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
          fontSize,
          fontWeight: 800,
          lineHeight: 1.15,
          textShadow: "0 4px 12px rgba(0, 0, 0, 0.7)",
        }}
      >
        {shown.map((word, index) => {
          const active = frame >= word.from_frame && frame < word.from_frame + word.duration_in_frames;
          const pop = active
            ? spring({ frame: frame - word.from_frame, fps, config: { damping: 9, stiffness: 220 } })
            : 1;
          return (
            <span
              key={index}
              style={{
                display: "inline-block",
                marginRight: "0.34em",
                color: active ? "#ffd400" : "#ffffff",
                transform: `scale(${active ? 1 + 0.18 * pop : 1})`,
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
