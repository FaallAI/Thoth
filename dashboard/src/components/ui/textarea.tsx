import type { ComponentProps } from "react"
import { HaloTextarea } from "./halo-input"

export function Textarea(props: ComponentProps<"textarea">) {
  return <HaloTextarea {...props} compact data-slot="textarea" />
}
