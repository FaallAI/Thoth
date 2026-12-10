import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"
import { HaloButton } from "./halo-button"
import { HaloInput, HaloTextarea } from "./halo-input"
import { HaloSelect, HaloSelectContent, HaloSelectItem, HaloSelectTrailingIndicator, HaloSelectTrigger, HaloSelectValue } from "./halo-select"

export function CultButton({ children, ...props }: ComponentProps<"button">) {
  return <HaloButton compact {...props}>{children}</HaloButton>
}

export function CultInput({ type, className, ...props }: ComponentProps<"input">) {
  if (type === "file" || type === "range" || type === "radio" || type === "checkbox" || type === "color") {
    return <input {...props} type={type} className={cn("cult-native", className)} />
  }
  return <HaloInput {...props} type={type} compact className={className} />
}

export function CultTextarea(props: ComponentProps<"textarea">) {
  return <HaloTextarea {...props} compact />
}

export function CultNativeSelect({ className, ...props }: ComponentProps<"select">) {
  return <select {...props} className={cn("cult-field", className)} />
}

export function CultTable({ className, ...props }: ComponentProps<"table">) {
  return <table {...props} className={cn("cult-table", className)} />
}

export function TextField({ prefix, className, ...props }: Omit<ComponentProps<"input">, "prefix"> & { prefix?: React.ReactNode }) {
  return <HaloInput {...props} translucent={false} leadingSlot={prefix} shellClassName={cn("min-w-0 w-full", className)} />
}

export function Select({ value, onChange, options, className, "aria-label": label }: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string; disabled?: boolean }[]
  className?: string
  "aria-label": string
}) {
  return (
    <HaloSelect items={options} value={value} placeholder={options.find((item) => item.value === "")?.label ?? label}
      onValueChange={(next) => { if (typeof next === "string") onChange(next) }}>
      <HaloSelectTrigger aria-label={label} className={className}>
        <HaloSelectValue />
        <HaloSelectTrailingIndicator />
      </HaloSelectTrigger>
      <HaloSelectContent>
        {options.map((item) => <HaloSelectItem key={item.value} value={item.value} disabled={item.disabled}>{item.label}</HaloSelectItem>)}
      </HaloSelectContent>
    </HaloSelect>
  )
}
