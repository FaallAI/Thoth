import type { ComponentProps } from "react"
import { HaloBadge } from "./halo-badge"
import { cn } from "@/lib/utils"

export type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger" | "purple"

export function Badge({ tone = "neutral", icon, dot, live, size = "sm", children, className, ...props }:
  ComponentProps<"span"> & { tone?: BadgeTone; icon?: React.ReactNode; dot?: boolean; live?: boolean; size?: "sm" | "md" }) {
  return (
    <HaloBadge variant="outline" data-tone={tone} interactive={false} layout={false} translucent={false} live={live}
      title={props.title} aria-label={props["aria-label"]} className={cn("cult-status", size === "md" && "cult-status-lg", className)}>
      {icon ? <span className="cult-status-icon" aria-hidden="true">{icon}</span> : dot && !live ? <span className="cult-status-dot" aria-hidden="true" /> : null}
      {children}
    </HaloBadge>
  )
}
