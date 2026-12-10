import { AbsoluteFill, COMPOSITION_FONT_FAMILY, interpolate, useCurrentFrame } from "@thoth/style-sdk";
import type { CaptionSlotProps } from "@thoth/style-sdk";

export default function PopCaption({ words, text, cueFrom, canvas, lane }: CaptionSlotProps) {
  const frame = useCurrentFrame();
  const scale = interpolate(frame - cueFrom, [0, 6], [0.8, 1], { extrapolateRight: "clamp" });
  const active = words.find((w) => frame >= w.from_frame && frame < w.from_frame + w.duration_in_frames);
  const first = words[0];
  return (
    <AbsoluteFill
      style={{
        justifyContent: lane === "low" ? "flex-end" : "center",
        alignItems: "center",
        paddingBottom: canvas.height * 0.12,
      }}
    >
      <div style={{ fontFamily: COMPOSITION_FONT_FAMILY, fontSize: canvas.width / 14, transform: `scale(${scale})` }}>
        {active ? active.text : first ? first.text : text}
      </div>
    </AbsoluteFill>
  );
}
