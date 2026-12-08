/**
 * The slot runtime: a style's hand-written modules, drawn in fixed places (plan 2026-12-08, Task 2).
 *
 * With no module for a slot the site draws its built-in look directly, so a document without a
 * style renders exactly as it did before slots existed. A module that throws is replaced by that
 * same built-in look, so one bad module costs a style, never the render.
 */

import { Component, createContext, useContext, type ComponentType, type ContextType, type ReactNode } from "react";
import type { SlotName, SlotProps, StyleModules } from "../../style-sdk/src";

const StyleSlotsContext = createContext<StyleModules>({});
/** Told each time a slot falls back, by name only; the isolated preview frame listens, a render does not. */
const SlotFailedContext = createContext<((name: SlotName) => void) | undefined>(undefined);

export function StyleSlotsProvider({
  modules,
  onSlotFailed,
  children,
}: {
  modules: StyleModules;
  onSlotFailed?: (name: SlotName) => void;
  children: ReactNode;
}) {
  return (
    <StyleSlotsContext.Provider value={modules}>
      <SlotFailedContext.Provider value={onSlotFailed}>{children}</SlotFailedContext.Provider>
    </StyleSlotsContext.Provider>
  );
}

export function useSlot<K extends keyof StyleModules>(name: K): StyleModules[K] | undefined {
  return useContext(StyleSlotsContext)[name];
}

/** Slots already reported, so one broken module warns once per process, not once per frame. */
const WARNED = new Set<SlotName>();

/** Draws `fallback` after its children throw, and says so once. */
export class SlotBoundary extends Component<
  { name: SlotName; fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  static override contextType = SlotFailedContext;
  declare context: ContextType<typeof SlotFailedContext>;
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch() {
    this.context?.(this.props.name);
    if (WARNED.has(this.props.name)) return;
    WARNED.add(this.props.name);
    console.warn("style_slot_failed", this.props.name);
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** A slot site: the style's module when it has one, else `fallback`, today's drawing. */
export function Slotted<K extends SlotName>({
  name,
  props,
  fallback,
}: {
  name: K;
  props: SlotProps[K];
  fallback: ReactNode;
}) {
  const Module = useSlot(name) as ComponentType<SlotProps[K]> | undefined;
  if (!Module) return <>{fallback}</>;
  return (
    <SlotBoundary name={name} fallback={fallback}>
      <Module {...props} />
    </SlotBoundary>
  );
}
