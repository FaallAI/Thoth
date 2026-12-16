import { Switch as SwitchControl } from "@/components/ui/switch"

/** A labelled on/off switch for the Story inspector and timeline transport. */
export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <SwitchControl aria-label={label} checked={checked} onCheckedChange={onChange} size="sm" />
    </div>
  )
}
