import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { AlertDialog as AlertPrimitive } from "@base-ui/react/alert-dialog"
import { Popover as PopoverPrimitive } from "@base-ui/react/popover"
import { cn } from "@/lib/utils"

/** Halo surfaces on the accessible overlay primitives used throughout the workspace. */
export const Dialog = {
  ...DialogPrimitive,
  Popup: ({ className, ...props }: DialogPrimitive.Popup.Props) =>
    <DialogPrimitive.Popup {...props} className={cn("cult-dialog", className)} />,
  Backdrop: ({ className, ...props }: DialogPrimitive.Backdrop.Props) =>
    <DialogPrimitive.Backdrop {...props} className={cn("cult-backdrop", className)} />,
}

export const AlertDialog = {
  ...AlertPrimitive,
  Popup: ({ className, ...props }: AlertPrimitive.Popup.Props) =>
    <AlertPrimitive.Popup {...props} className={cn("cult-dialog", className)} />,
  Backdrop: Dialog.Backdrop,
}

export const Popover = {
  ...PopoverPrimitive,
  Popup: ({ className, ...props }: PopoverPrimitive.Popup.Props) =>
    <PopoverPrimitive.Popup {...props} className={cn("cult-popover", className)} />,
}
