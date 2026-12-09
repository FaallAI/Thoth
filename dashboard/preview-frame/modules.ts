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
  // "use strict" first: a plain call then has no `this`, where sloppy mode would hand it the window.
  return `self.__thothRegister(function (__deps, __exports) {\n"use strict";\n${previewJs}\n});\n`;
}

/** Tags that load, link, navigate, submit or embed: a module never gets one. */
const REFUSED_TAGS = new Set(["link", "meta", "script", "style", "iframe", "frame", "object", "embed", "base", "a", "form", "portal"]);

/**
 * Props a module may not set. A ref or a handler would hand it a DOM node (and so `ownerDocument`,
 * a route to a fresh realm); raw html is script by another door.
 */
function stripProps(props: Record<string, unknown> | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    if (key === "ref" || key === "dangerouslySetInnerHTML" || key === "srcDoc" || key === "srcdoc" || /^on[A-Z]/.test(key)) continue;
    out[key] = value;
  }
  return out;
}

/** The type and safe props for an element a module asks for, or null for a refused tag. */
export function guardElement(
  type: unknown,
  props: Record<string, unknown> | null,
): { type: unknown; props: Record<string, unknown> } | null {
  if (typeof type === "string" && REFUSED_TAGS.has(type)) {
    console.warn(`style module element refused: <${type}>`);
    return null;
  }
  return { type, props: stripProps(props) };
}

type Fn = (...args: any[]) => any;
type Namespace = Record<string, unknown>;
export type ModuleDeps = Readonly<Record<string, unknown>>;

/** A namespace whose `default` is itself, frozen: no import shape reaches a raw or reassignable function. */
function seal(ns: Namespace): Namespace {
  if ("default" in ns) ns.default = ns;
  return Object.freeze(ns);
}

function guardReact(react: Namespace): Namespace {
  const { default: _raw, ...rest } = react;
  const inner = (react.default && typeof react.default === "object" ? react.default : react) as Namespace;
  const make = (inner.createElement ?? react.createElement) as Fn;
  const clone = (inner.cloneElement ?? react.cloneElement) as Fn;
  return seal({
    ...(inner as Namespace),
    ...rest,
    default: null,
    createElement: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => {
      const safe = guardElement(type, props);
      return safe && make(safe.type, safe.props, ...children);
    },
    cloneElement: (element: unknown, props: Record<string, unknown> | null, ...children: unknown[]) =>
      clone(element, stripProps(props), ...children),
  });
}

function guardRuntime(runtime: Namespace): Namespace {
  const { default: _raw, ...rest } = runtime;
  const guarded: Namespace = { ...rest, default: null };
  for (const name of ["jsx", "jsxs", "jsxDEV"]) {
    const make = runtime[name] as Fn | undefined;
    if (!make) continue;
    guarded[name] = (type: unknown, props: Record<string, unknown> | null, ...rest: unknown[]) => {
      const safe = guardElement(type, props);
      return safe && make(safe.type, safe.props, ...rest);
    };
  }
  return seal(guarded);
}

/** Remotion's IFrame builds an <iframe> inside the library, past the tag check: it draws nothing. */
function guardRemotion(remotion: Namespace): Namespace {
  const { default: _raw, ...rest } = remotion;
  return seal({
    ...rest,
    default: null,
    IFrame: () => {
      console.warn("style module element refused: <IFrame>");
      return null;
    },
  });
}

/** The deps with every element a module creates (createElement, cloneElement, jsx, jsxs) guarded. */
export function guardedDeps(deps: ModuleDeps): ModuleDeps {
  const out: Record<string, unknown> = { ...deps };
  if (deps.react) out.react = guardReact(deps.react as Namespace);
  if (deps["react/jsx-runtime"]) out["react/jsx-runtime"] = guardRuntime(deps["react/jsx-runtime"] as Namespace);
  if (deps.remotion) out.remotion = guardRemotion(deps.remotion as Namespace);
  return Object.freeze(out);
}

/**
 * Removes the WebRTC constructors, which CSP does not govern: a module that could build a peer
 * connection could send the draft away. Run before any module loads.
 */
export function lockNetworkGlobals(): void {
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"]) {
    Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false });
  }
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
  deps: ModuleDeps,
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
