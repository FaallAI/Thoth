import { AbsoluteFill, interpolate } from "@thoth/style-sdk";
import type { TransitionSlotProps } from "@thoth/style-sdk";

// A zoom-blur flash across the cut: the clip scales 1 to 1.08 and a white overlay peaks at the cut.
// At the resting progress (out: 0, in: 1) the intensity is 0, so nothing is scaled or overlaid.
export default function ZoomFlash({ progress, side, children }: TransitionSlotProps) {
  const intensity = interpolate(side === "out" ? progress : 1 - progress, [0, 1], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  if (intensity === 0) return <AbsoluteFill>{children}</AbsoluteFill>;
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ transform: `scale(${1 + 0.08 * intensity})` }}>{children}</AbsoluteFill>
      <AbsoluteFill style={{ backgroundColor: "#ffffff", opacity: 0.85 * intensity, pointerEvents: "none" }} />
    </AbsoluteFill>
  );
}
