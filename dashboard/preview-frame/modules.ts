/**
 * Loading a style's slot modules inside the isolated preview frame (plan 2026-12-08, Task 8).
 *
 * The frame's CSP has no 'unsafe-eval', so a module is never compiled from a string. Each gated
 * `previewJs` is wrapped as `(function (__deps, __exports) { ... })`, put in a Blob and loaded as
 * `<script src="blob:...">` (script-src 'self' blob:). The script hands its function to a hook the
 * frame sets before each load; the frame then calls it with the SDK surface and reads the default.
 */

import type { SlotName, StyleModules } from "@thoth/remotion-composition";

type Registered = unknown;
/** Runs one script's source and resolves with what it registered, or undefined. */
export type LoadScript = (source: string) => Promise<Registered>;

/** The frame obeys only its parent, and only while that parent is the dashboard it was built for. */
export function fromDashboard(event: { source: unknown; origin: string }, parent: unknown, dashboardOrigin: string): boolean {
  return dashboardOrigin !== "" && event.source === parent && event.origin === dashboardOrigin;
}

export function moduleScript(previewJs: string): string {
  // The newline keeps a trailing line comment in the module from swallowing the close.
  return `self.__thothRegister(function (__deps, __exports) {\n${previewJs}\n});\n`;
}

/**
 * The same lock the renderer stages before real renders (renderer/src/remotion-adapter.ts): a
 * function's `constructor` key no longer reaches a constructor that compiles strings, for any of
 * the four function kinds. CSP already refuses that compile; this is the second wall.
 */
export function lockFunctionConstructors(): void {
  const refuse = function () {
    throw new EvalError("style_module_function_constructor");
  };
  for (const prototype of [
    Function.prototype,
    Object.getPrototypeOf(async function () {}),
    Object.getPrototypeOf(function* () {}),
    Object.getPrototypeOf(async function* () {}),
  ]) {
    Object.defineProperty(prototype, "constructor", { value: refuse, writable: false, configurable: false });
  }
}

/** Loads one blob: script and resolves with what it registered. Browser only. */
export const loadBlobScript: LoadScript = (source) =>
  new Promise((resolve) => {
    let registered: Registered;
    const hook = self as unknown as { __thothRegister?: (fn: Registered) => void };
    hook.__thothRegister = (fn) => {
      registered ??= fn;
    };
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    const script = document.createElement("script");
    // A syntax error still fires load, with nothing registered; a refused script fires error.
    const done = () => {
      delete hook.__thothRegister;
      URL.revokeObjectURL(url);
      script.remove();
      resolve(registered);
    };
    script.onload = done;
    script.onerror = done;
    script.src = url;
    document.head.append(script);
  });

/** Components already made from a previewJs, so a document edit does not remount its slot. */
const loaded = new Map<string, StyleModules[SlotName]>();

/**
 * One script per slot, one at a time, so each registration belongs to the slot being loaded.
 * A slot whose script does not register a function, throws, or exports no function fails alone.
 */
export async function loadSlotModules(
  modules: Partial<Record<SlotName, string>>,
  deps: Readonly<Record<string, unknown>>,
  loadScript: LoadScript,
): Promise<{ modules: StyleModules; failed: SlotName[] }> {
  const out: Record<string, unknown> = {};
  const failed: SlotName[] = [];
  for (const [slot, js] of Object.entries(modules) as [SlotName, string][]) {
    let component = loaded.get(js);
    if (!component) {
      try {
        const fn = await loadScript(moduleScript(js));
        const exports: { default?: unknown } = {};
        if (typeof fn === "function") fn(deps, exports);
        if (typeof exports.default === "function") {
          component = exports.default as StyleModules[SlotName];
          loaded.set(js, component);
        }
      } catch {
        // The module threw while it was being set up; the slot keeps its built-in look.
      }
    }
    if (component) out[slot] = component;
    else failed.push(slot);
  }
  return { modules: out as StyleModules, failed };
}
