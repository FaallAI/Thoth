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

const HOOK = "__thothRegister";
/** A script that neither registers nor fires load or error in this long has failed. */
const LOAD_TIMEOUT_MS = 5_000;

/**
 * Loads one blob: script and resolves with what it registered, undefined when it registered
 * nothing. Browser only.
 *
 * An earlier module runs in this same page, so nothing here trusts what it may have touched. The
 * hook is defined afresh for each load, replacing any accessor planted on it. A pinned hook fails
 * this slot at once. The promise settles on registration, so a module that swallows later load
 * events cannot stall the queue, and the timeout is the backstop. It settles before any cleanup
 * runs, so a patched DOM method cannot stall it either.
 */
export const loadBlobScript: LoadScript = (source) =>
  new Promise((resolve) => {
    let registered: Registered;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cleanup = () => {};
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(registered);
      cleanup();
    };
    try {
      Object.defineProperty(self, HOOK, {
        value: (fn: Registered) => {
          registered ??= fn;
          done();
        },
        configurable: true,
        writable: false,
      });
    } catch {
      return done(); // an earlier module made the hook its own: this slot does not load
    }
    timer = setTimeout(done, LOAD_TIMEOUT_MS);
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    const script = document.createElement("script");
    cleanup = () => {
      Reflect.deleteProperty(self, HOOK);
      URL.revokeObjectURL(url);
      script.remove();
    };
    // A syntax error still fires load, with nothing registered; a refused script fires error.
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
