// Adapted from https://www.cult-ui.com/docs/components/halo-segmented (see LICENSE.cult-ui.md).
"use client"

/**
 * Single-select filter with a spring-driven indicator and a keyboard-accessible radio group.
 */
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { Radio } from "@base-ui/react/radio"
import { RadioGroup } from "@base-ui/react/radio-group"
import { motion, useReducedMotion } from "motion/react"

import { cn } from "@/lib/utils"

/** Matches `layoutSpring` in `halo-button-polished.tsx`. */
const layoutSpring = {
  type: "spring" as const,
  bounce: 0.12,
  damping: 34,
  stiffness: 420,
}

export interface HaloSegmentedItem<Value extends string = string> {
  value: Value
  label: ReactNode
  disabled?: boolean
}

export interface HaloSegmentedProps<Value extends string = string> {
  items: HaloSegmentedItem<Value>[]
  "aria-label"?: string
  /** Selected value; omit for uncontrolled usage with `defaultValue`. */
  value?: Value
  defaultValue?: Value
  onValueChange?: (next: Value) => void
  className?: string
  /** Frosted track + backdrop blur (matches card/button translucent mode). */
  translucent?: boolean
  disabled?: boolean
}

export function HaloSegmented<Value extends string>({
  "aria-label": ariaLabel,
  items,
  value: valueProp,
  defaultValue,
  onValueChange,
  className,
  translucent = true,
  disabled = false,
}: HaloSegmentedProps<Value>) {
  const reduceMotion = useReducedMotion() ?? false
  const trackRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Map<Value, HTMLElement>>(new Map())
  const [thumb, setThumb] = useState({ x: 0, y: 0, width: 0, height: 0 })

  const isControlled = valueProp !== undefined
  const [uncontrolled, setUncontrolled] = useState(
    defaultValue ?? items[0]?.value
  )
  const selected = isControlled ? valueProp : uncontrolled

  const setSelected = useCallback(
    (next: Value) => {
      if (!isControlled) {
        setUncontrolled(next)
      }
      onValueChange?.(next)
    },
    [isControlled, onValueChange]
  )

  const measureThumb = useCallback(() => {
    const track = trackRef.current
    const active = selected ? itemRefs.current.get(selected) : undefined
    if (!(track && active)) {
      setThumb({ x: 0, y: 0, width: 0, height: 0 })
      return
    }
    const tr = track.getBoundingClientRect()
    const br = active.getBoundingClientRect()
    setThumb({
      x: br.left - tr.left,
      y: br.top - tr.top,
      width: br.width,
      height: br.height,
    })
  }, [selected])

  useLayoutEffect(() => {
    measureThumb()
  }, [measureThumb])

  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track || typeof ResizeObserver === "undefined") {
      return
    }
    const ro = new ResizeObserver(() => measureThumb())
    ro.observe(track)
    return () => ro.disconnect()
  }, [measureThumb])

  return (
    <div className="halo-filter">
      <div
        className={cn(
          "relative inline-flex w-max max-md:w-full rounded-xl p-px",
          className
        )}
      >

        <div
          className={cn(
            "relative w-full rounded-xl border border-border/90",
            "shadow-[0_1px_0_rgba(255,255,255,0.1)_inset,0_1px_2px_rgba(0,0,0,0.04),0_4px_14px_rgba(0,0,0,0.05)]",
            "dark:border-border dark:shadow-[0_1px_0_rgba(255,255,255,0.06)_inset,0_1px_2px_rgba(0,0,0,0.35),0_4px_20px_rgba(0,0,0,0.35)]",
            translucent && "backdrop-blur-xl backdrop-saturate-150"
          )}
          style={{
            background: translucent
              ? "linear-gradient(to bottom, color-mix(in oklch, var(--card) 82%, transparent) 0%, color-mix(in oklch, var(--card) 70%, transparent) 100%)"
              : "linear-gradient(to bottom, var(--card) 0%, color-mix(in oklch, var(--card) 94%, var(--muted)) 100%)",
          }}
        >
          <div className="relative p-1" ref={trackRef}>
            <motion.div
              animate={{
                x: thumb.x,
                y: thumb.y,
                width: thumb.width,
                height: thumb.height,
              }}
              aria-hidden
              className={cn(
                "pointer-events-none absolute top-0 left-0 rounded-lg",
                "border border-border/70",
                "bg-primary/15",
                "shadow-[0_1px_0_rgba(255,255,255,0.12)_inset,0_2px_8px_rgba(0,0,0,0.06)]",
                "dark:border-white/10",
                "dark:shadow-[0_1px_0_rgba(255,255,255,0.06)_inset,0_4px_12px_rgba(0,0,0,0.35)]"
              )}
              initial={false}
              data-slot="halo-segmented-indicator"
              transition={reduceMotion ? { duration: 0 } : layoutSpring}
            />

            <RadioGroup<Value>
              aria-label={ariaLabel}
              className="relative z-1 flex min-w-0 gap-0 max-md:grid max-md:grid-cols-3"
              disabled={disabled}
              onValueChange={setSelected}
              value={selected}
            >
              {items.map((item) => (
                <Radio.Root<Value>
                  className={cn(
                    "relative flex min-h-9 min-w-0 flex-1 items-center justify-center rounded-lg px-3 py-2 text-center max-md:min-h-11 max-md:px-1.5",
                    "font-medium text-muted-foreground text-sm tracking-tight antialiased md:whitespace-nowrap",
                    "outline-none transition-colors duration-200 ease-out",
                    "focus-visible:ring-2 focus-visible:ring-ring/35 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    "disabled:pointer-events-none disabled:opacity-50",
                    "aria-checked:text-foreground"
                  )}
                  disabled={item.disabled}
                  key={item.value}
                  ref={(el) => {
                    if (el) {
                      itemRefs.current.set(item.value, el)
                    } else {
                      itemRefs.current.delete(item.value)
                    }
                  }}
                  value={item.value}
                >
                  {item.label}
                </Radio.Root>
              ))}
            </RadioGroup>
          </div>
        </div>
      </div>
    </div>
  )
}
