import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-sm border border-transparent px-1.5 py-0.5 text-xs font-medium whitespace-nowrap transition-all has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        destructive:
          "bg-destructive/10 text-destructive dark:bg-destructive/20 [a]:hover:bg-destructive/20",
        outline:
          "border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
        ghost:
          "hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

/** A status in its own colour (DESIGN §5.1). The word is always there; colour never stands alone. */
const TONES = {
  neutral: "border-transparent bg-raised text-ink",
  running: "border-status-running/25 bg-status-running/15 text-status-running",
  waiting: "border-status-waiting/25 bg-status-waiting/15 text-status-waiting",
  done: "border-status-done/25 bg-status-done/15 text-status-done",
  failed: "border-status-failed/25 bg-status-failed/15 text-status-failed",
  ai: "border-studio-ai/25 bg-studio-ai/15 text-studio-ai",
} as const
export type BadgeTone = keyof typeof TONES

function Badge({
  className,
  variant = "default",
  tone,
  dot,
  children,
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { tone?: BadgeTone; /** A dot before the word; "live" pulses. */ dot?: "still" | "live" }) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant }), tone && TONES[tone], className),
        children: dot ? (
          <>
            <span aria-hidden="true" className={cn("size-1.5 rounded-full bg-current", dot === "live" && "animate-pulse")} />
            {children}
          </>
        ) : children,
      },
      props
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  })
}

export { Badge, badgeVariants }
