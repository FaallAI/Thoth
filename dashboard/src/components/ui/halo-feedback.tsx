import type { ComponentProps, ReactNode } from "react"
import { HaloCard } from "./halo-card"
import { HaloProgress } from "./halo-progress"
import { cn } from "@/lib/utils"

export function EmptyState({ title, text, icon, action }: { title: ReactNode; text?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <HaloCard interactive={false} translucent={false} role="presentation" className="cult-empty">
      <div className="cult-empty-body">
        {icon && <div className="cult-empty-icon" aria-hidden="true">{icon}</div>}
        <div className="cult-empty-title">{title}</div>
        {text && <p className="text-sm text-muted-foreground">{text}</p>}
        {action}
      </div>
    </HaloCard>
  )
}

export function Loading({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return <div role="status" aria-label={label} className={className}>{children}</div>
}

export function Skeleton({ height = 40, radius = 8, className }: { height?: number; radius?: number; className?: string }) {
  return <div aria-hidden="true" className={cn("cult-skeleton", className)} style={{ height, borderRadius: radius }} />
}

export function Progress(props: ComponentProps<typeof HaloProgress>) {
  return <HaloProgress translucent={false} {...props} />
}
