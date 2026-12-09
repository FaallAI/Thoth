/**
 * Loading a style's slot modules inside the isolated preview frame (plan 2026-12-08, Task 8).
 *
 * The frame's CSP has no 'unsafe-eval', so a module is never compiled from a string. Each gated
 * `previewJs` is wrapped as `(function (__deps, __exports) { ... })`, put in a Blob and loaded as
 * `<script src="blob:...">` (script-src 'self' blob:). The script hands its function to a hook the
 * frame sets before each load; the frame then calls it with the SDK surface and reads the default.
 */

import type { SlotName, StyleModules } from "@thoth/remotion-composition";
import { jsx, jsxs } from "react/jsx-runtime";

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
const REFUSED_TAGS = new Set(["link", "meta", "script", "style", "iframe", "frame", "object", "embed", "base", "a", "area", "form", "portal"]);

/**
 * Props a module may not set. A ref or a handler would hand it a DOM node (and so `ownerDocument`,
 * a route to a fresh realm); raw html is script by another door.
 */
function stripProps(props: Record<string, unknown> | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    // `__proto__` as an own key (from JSON.parse) would set the copy's prototype, and React reads inherited props.
    if (key === "__proto__" || key === "ref" || key === "dangerouslySetInnerHTML" || key === "srcDoc" || key === "srcdoc" || /^on[A-Z]/.test(key)) continue;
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

/**
 * A namespace without the library's internals: React's `__CLIENT_INTERNALS_...` holds the live hook
 * dispatcher (a module that swaps `useRef` there captures a trusted sibling's DOM node), and
 * `__COMPILER_RUNTIME` reaches it too. Remotion's `Internals` export is its private surface.
 */
function withoutInternals(ns: Namespace): Namespace {
  const out: Namespace = {};
  for (const key of Object.keys(ns)) {
    if (/INTERNALS/i.test(key) || key.startsWith("__")) continue;
    out[key] = ns[key];
  }
  return out;
}

function guardReact(react: Namespace): Namespace {
  const { default: _raw, ...rest } = react;
  const inner = (react.default && typeof react.default === "object" ? react.default : react) as Namespace;
  const make = (inner.createElement ?? react.createElement) as Fn;
  const clone = (inner.cloneElement ?? react.cloneElement) as Fn;
  return seal({
    ...withoutInternals(inner),
    ...withoutInternals(rest),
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
  const guarded: Namespace = { ...withoutInternals(rest), default: null };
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
    ...withoutInternals(rest),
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
  // The libraries' own components (AbsoluteFill, Sequence, Img...): drawn as they are, fed only sanitized props.
  for (const ns of Object.values(out)) {
    for (const [name, value] of Object.entries((ns ?? {}) as Namespace)) {
      const tag = value && typeof value === "object" ? (value as Namespace).$$typeof : undefined;
      if (/^[A-Z]/.test(name) && (tag === FORWARD_REF || tag === MEMO || tag === CONTEXT)) libraryTypes.add(value as object);
    }
  }
  return Object.freeze(out);
}

/*
 * The output-tree sanitizer (final review of phase 2). Production React draws any object that
 * carries the element `$$typeof`, so a module can forge an element past the guarded factories:
 * `{...element, type: "a", props: {href, ref}}`. Every slot's returned tree is therefore rebuilt
 * here through `guardElement`, whatever made it, and every component the module defines is
 * swapped for a stand-in whose output is rebuilt the same way.
 */

const ELEMENT_TAGS = new Set([Symbol.for("react.transitional.element"), Symbol.for("react.element")]);
const MEMO = Symbol.for("react.memo");
const FORWARD_REF = Symbol.for("react.forward_ref");
const CONTEXT = Symbol.for("react.context");

/** Library component objects, registered by `guardedDeps`. A library function component is not trusted: it gets a stand-in. */
const libraryTypes = new WeakSet<object>();
/** Elements the composition handed a slot (a transition's clip): drawn as given, frozen so the module cannot rewrite them. */
const givenElements = new WeakSet<object>();
/** One stand-in per module component, so React sees the same type on every render and never remounts it. */
const standIns = new WeakMap<object, Fn>();
const ourStandIns = new WeakSet<Fn>();

function refuse(what: string): null {
  console.warn(`style module element refused: ${what}`);
  return null;
}

function standIn(key: object, render: (props: unknown) => unknown): Fn {
  let fn = standIns.get(key);
  if (!fn) {
    fn = (props: unknown) => sanitizeChild(render(props));
    standIns.set(key, fn);
    ourStandIns.add(fn);
  }
  return fn;
}

/** The type React may draw for a module's element: a tag or React's own symbol, a library component, a stand-in, or null. */
function guardType(type: unknown): unknown {
  if (typeof type === "string" || typeof type === "symbol") return type; // tags meet guardElement next
  if (typeof type === "function") {
    if (ourStandIns.has(type as Fn)) return type;
    // A class instance holds its fiber (`_reactInternals`), and through it the DOM: no classes.
    if ((type as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent) return refuse("class component");
    return standIn(type, (props) => (type as Fn)(props));
  }
  if (!type || typeof type !== "object") return refuse("element type");
  if (libraryTypes.has(type)) return type;
  const { $$typeof: tag, type: inner, render } = type as { $$typeof?: unknown; type?: unknown; render?: unknown };
  if (tag === MEMO) return guardType(inner);
  if (tag === FORWARD_REF && typeof render === "function") return standIn(type, (props) => (render as Fn)(props, null));
  if (tag === CONTEXT) return type; // a module's own context, as its provider
  return refuse("element type"); // lazy, consumer, or anything forged
}

/**
 * A module's array, cleaned into a fresh one by index. Never a method of the array itself: its own
 * `map`, a subclass's, `Symbol.species` and `Symbol.iterator` are all the module's code, and would
 * hand React whatever they like. `length` and each index are read once.
 */
function cleanArray(list: unknown[], clean: (item: unknown) => unknown): unknown[] {
  const out: unknown[] = [];
  const length = list.length;
  for (let i = 0; i < length; i++) out[i] = clean(list[i]);
  return out;
}

/** A prop for a tag or a library component: no functions, nested elements rebuilt, plain data copied. */
function sanitizeProp(value: unknown): unknown {
  if (value === null || typeof value !== "object") return typeof value === "function" ? undefined : value;
  if ("$$typeof" in value) return sanitizeChild(value);
  if (Array.isArray(value)) return cleanArray(value, sanitizeProp);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizeProp(item)]));
}

/** What React may draw from a module: text, arrays, the composition's own elements, and rebuilt elements. */
function sanitizeChild(node: unknown): unknown {
  if (node === null || typeof node !== "object") return typeof node === "function" || typeof node === "symbol" ? null : node;
  if (givenElements.has(node)) return node;
  if (Array.isArray(node)) return cleanArray(node, sanitizeChild);
  if (!ELEMENT_TAGS.has((node as { $$typeof?: symbol }).$$typeof as symbol)) {
    // Portals, lazies, thenables, contexts, iterables: React would unwrap each into an unguarded tree.
    return refuse("non-element child");
  }
  return rebuild(node);
}

function rebuild(element: object): unknown {
  // Each field is read once, so a getter cannot answer the check one way and React another.
  const { type, key, props } = element as { type: unknown; key: unknown; props: unknown };
  const safeType = guardType(type);
  if (safeType === null) return null;
  const safe = guardElement(safeType, props && typeof props === "object" ? (props as Record<string, unknown>) : null);
  if (!safe) return null;
  const clean: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(safe.props)) {
    // A stand-in's props stay as they are: whatever it draws from them is rebuilt on its way out.
    const next = ourStandIns.has(safeType as Fn) ? value : name === "children" ? sanitizeChild(value) : sanitizeProp(value);
    if (next !== undefined) clean[name] = next;
  }
  return (Array.isArray(clean.children) ? jsxs : jsx)(safeType as never, clean, key == null ? undefined : String(key));
}

/** Marks and freezes the elements the composition passes a slot, so they draw as given and stay so. */
function adopt(value: unknown): boolean {
  if (Array.isArray(value)) {
    let holds = false;
    for (const item of value) holds = adopt(item) || holds;
    if (holds) Object.freeze(value);
    return holds;
  }
  if (!value || typeof value !== "object" || !ELEMENT_TAGS.has((value as { $$typeof?: symbol }).$$typeof as symbol)) return false;
  givenElements.add(value);
  const props = (value as { props?: unknown }).props;
  if (props && typeof props === "object") {
    for (const item of Object.values(props)) adopt(item);
    Object.freeze(props);
  }
  Object.freeze(value);
  return true;
}

/** A slot's component as the frame draws it: the composition's elements adopted, the returned tree rebuilt. */
function guardSlot(component: Fn): Fn {
  return (props: unknown) => {
    for (const value of Object.values((props ?? {}) as Namespace)) adopt(value);
    return sanitizeChild(component(props));
  };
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
          component = guardSlot(exports.default as Fn) as StyleModules[SlotName];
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
