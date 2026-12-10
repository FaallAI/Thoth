import { HaloSwitch } from "@/components/ui/halo-switch"

/** A labelled on/off switch for the Story inspector and timeline transport. */
export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="cult-switch-row">
      <span>{label}</span>
      <HaloSwitch aria-label={label} checked={checked} onCheckedChange={onChange} translucent={false} size="sm" />
    </div>
  )
}
