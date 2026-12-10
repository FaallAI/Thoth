// Adapted from https://www.cult-ui.com/docs/components/halo-field (see LICENSE.cult-ui.md).
import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

export function HaloField({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex min-w-0 flex-col gap-2", className)} data-slot="halo-field" {...props} />
}

export function HaloFieldLabel({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("cult-label", className)} {...props} />
}
