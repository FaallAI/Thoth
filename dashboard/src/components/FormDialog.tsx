import type { ReactNode, RefObject } from "react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** A form over the page. Its buttons go in a `DialogFooter`, the last child. */
export function FormDialog({ open, onOpenChange, title, description, className, initialFocus, finalFocus, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  className?: string;
  /** Where focus starts, when that is not the first control. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Where focus goes on close, when the button that opened it is gone. */
  finalFocus?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent initialFocus={initialFocus} finalFocus={finalFocus} className={cn("sm:max-w-xl", className)}>
        <DialogHeader className="pr-8">
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
