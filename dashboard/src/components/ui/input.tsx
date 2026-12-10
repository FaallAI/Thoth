import type { ComponentProps } from "react"
import { HaloInput } from "./halo-input"

export function Input(props: ComponentProps<"input">) {
  return <HaloInput {...props} compact data-slot="input" />
}
