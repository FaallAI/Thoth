// Native controls for places that bring their own layout, mostly Studio. Only the field edge and
// fill come from here; a caller's classes win.
import type { ComponentProps } from "react"
import { Button as ButtonPrimitive } from "@base-ui/react/button"

import { cn } from "@/lib/utils"

const FIELD = "min-w-0 rounded-md border border-input bg-ink/5 text-ink aria-invalid:border-destructive"
const BARE_TYPES = new Set(["file", "range", "radio", "checkbox", "color"])

/** A button that never submits a form unless its `type` says so. */
export function PlainButton(props: ComponentProps<"button">) {
  return <ButtonPrimitive {...props} />
}

export function PlainInput({ type, className, ...props }: ComponentProps<"input">) {
  return <input {...props} type={type} className={cn(!BARE_TYPES.has(type ?? "text") && FIELD, className)} />
}

export function PlainTextarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea {...props} className={cn(FIELD, className)} />
}

export function PlainSelect({ className, ...props }: ComponentProps<"select">) {
  return <select {...props} className={cn(FIELD, "[&_option]:bg-popover", className)} />
}
