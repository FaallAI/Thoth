import type { ComponentProps, ReactNode } from "react"
import { ChevronDown } from "lucide-react"

import { cn } from "@/lib/utils"

/** A label over its control. The control is a child, so clicking the label focuses it. */
export function Field({ label, className, children }: { label: ReactNode; className?: string; children: ReactNode }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5 text-sm text-ink", className)}>
      <span className="font-medium">{label}</span>
      {children}
    </label>
  )
}

/** The browser's own select in the look of `Input`; phones keep their native picker. */
export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <span className={cn("relative block min-w-0", className)}>
      <select
        data-slot="native-select"
        className="h-8 w-full min-w-0 appearance-none truncate rounded-lg border border-input bg-ink/5 pr-8 pl-2.5 text-base text-ink disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive md:text-sm pointer-coarse:min-h-11 [&_option]:bg-popover"
        {...props}
      />
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-ink" />
    </span>
  )
}
