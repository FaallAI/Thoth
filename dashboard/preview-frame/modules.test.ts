import { expect, test } from "bun:test";

import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";

import { fromDashboard, guardedDeps, guardElement, loadSlotModules, lockNetworkGlobals, moduleScript } from "./modules";

const MODULES = JSON.stringify(new URL("./modules.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

// What the style gate emits for a slot (renderer/src/style-gate.ts): strict, imports from __deps.
const CAPTION = '"use strict";\nconst { marker } = __deps["@thoth/style-sdk"];\nfunction Caption() { return marker; }\n__exports.default = Caption;\n';

/** Evaluates a blob script the way the browser would, for a test: the frame's own register hook. */
function evaluate(source: string): unknown {
  let registered: unknown;
  new Function("self", source)({ __thothRegister: (fn: unknown) => (registered = fn) });
  return registered;
}

test("a module script registers one function over __deps and __exports, and nothing else", () => {
  const source = moduleScript(CAPTION);
  expect(source.startsWith("self.__thothRegister(function (__deps, __exports) {\n")).toBe(true);
  // A trailing line comment in the module cannot swallow the wrapper's close.
  expect(typeof evaluate(moduleScript(`${CAPTION}// trailing`))).toBe("function");
});

test("each slot loads through its own script, and a broken one fails alone", async () => {
  const deps = { "@thoth/style-sdk": { marker: "sdk" } };
  const { modules, failed } = await loadSlotModules(
    {
      caption: CAPTION,
      heading: '"use strict";\nthrow new Error("boom");',
      emphasis: '"use strict";\n__exports.default = 42;',
      transition: "this is not javascript (",
    },
    deps,
    async (source) => {
      try {
        return evaluate(source);
      } catch {
        return undefined; // a syntax error: the browser fires load, but nothing registered
      }
    },
  );
  expect(Object.keys(modules)).toEqual(["caption"]);
  expect((modules.caption as unknown as () => string)()).toBe("sdk");
  expect(failed.sort()).toEqual(["emphasis", "heading", "transition"]);
});

test("a source already loaded is reused, so an edit does not remount the slot", async () => {
  let loads = 0;
  const load = async (source: string) => {
    loads += 1;
    return evaluate(source);
  };
  const js = `${CAPTION}// reused\n`;
  const first = await loadSlotModules({ caption: js }, { "@thoth/style-sdk": {} }, load);
  const second = await loadSlotModules({ heading: js }, { "@thoth/style-sdk": {} }, load);
  expect(loads).toBe(1);
  expect(second.modules.heading as unknown).toBe(first.modules.caption);
});

test("the lockdown refuses every function constructor reached through a prototype", async () => {
  // The lock is global, so it runs in its own process (as the renderer's lockdown test does).
  const script = `
    import { lockFunctionConstructors } from ${MODULES};
    lockFunctionConstructors();
    const k = ["con", "structor"].join("");
    const kinds = [function () {}, async function () {}, function* () {}, async function* () {}];
    const out = kinds.map((fn) => { try { fn[k]("return 1"); return "allowed"; } catch (e) { return e instanceof EvalError ? "refused" : String(e); } });
    console.log(JSON.stringify(out));
  `;
  const child = Bun.spawnSync([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(child.stderr.toString()).toBe("");
  expect(JSON.parse(child.stdout.toString().trim())).toEqual(["refused", "refused", "refused", "refused"]);
});

test("the frame accepts messages only from its parent, and only from the dashboard origin", () => {
  const parent = {};
  const dashboard = "http://localhost:8088";
  expect(fromDashboard({ source: parent, origin: dashboard }, parent, dashboard)).toBe(true);
  expect(fromDashboard({ source: {}, origin: dashboard }, parent, dashboard)).toBe(false);
  expect(fromDashboard({ source: null, origin: dashboard }, parent, dashboard)).toBe(false);
  expect(fromDashboard({ source: parent, origin: "http://evil.test" }, parent, dashboard)).toBe(false);
  expect(fromDashboard({ source: parent, origin: "null" }, parent, dashboard)).toBe(false);
  // Built without a dashboard origin, the frame obeys no one.
  expect(fromDashboard({ source: parent, origin: "" }, parent, "")).toBe(false);
});

test("a register hook an earlier module pinned fails the next slot at once instead of hanging", () => {
  // Review fix round 1. The pin is global, so it runs in its own process; no DOM is reached.
  const script = `
    import { loadBlobScript } from ${MODULES};
    Object.defineProperty(self, "__thothRegister", { get: () => () => {}, configurable: false });
    const started = Date.now();
    const registered = await loadBlobScript("self.__thothRegister(function () {});");
    console.log(JSON.stringify({ registered: registered === undefined ? "none" : "some", fast: Date.now() - started < 1000 }));
  `;
  const child = Bun.spawnSync([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(child.stderr.toString()).toBe("");
  expect(JSON.parse(child.stdout.toString().trim())).toEqual({ registered: "none", fast: true });
});

test("guardElement drops ref, handlers and raw html from every element, and keeps the rest", () => {
  const props = { ref: () => {}, onClick: () => {}, onPointerDown: () => {}, dangerouslySetInnerHTML: { __html: "x" }, style: { top: 1 }, id: "a", once: 1, online: 2 };
  const Comp = () => null;
  for (const type of ["div", Comp]) {
    const out = guardElement(type, props)!;
    expect(out.type).toBe(type);
    expect(Object.keys(out.props).sort()).toEqual(["id", "online", "once", "style"].sort());
  }
  expect(guardElement("div", null)).toEqual({ type: "div", props: {} });
});

test("guardElement refuses tags that load, link, navigate or embed, and passes drawing tags", () => {
  const refused = ["link", "meta", "script", "style", "iframe", "frame", "object", "embed", "base", "a", "form", "portal"];
  for (const tag of refused) expect(guardElement(tag, {})).toBeNull();
  for (const tag of ["div", "span", "p", "img", "video", "svg", "path", "g", "circle", "rect", "text", () => null])
    expect(guardElement(tag, {})).not.toBeNull();
});

test("a module over guardedDeps gets no link, and no ref or handler on its div", () => {
  const warn = console.warn;
  const warned: unknown[][] = [];
  console.warn = (...args: unknown[]) => void warned.push(args);
  try {
    const deps = guardedDeps({ react: React, "react/jsx-runtime": jsxRuntime });
    const jsx = (deps["react/jsx-runtime"] as typeof jsxRuntime).jsx;
    const R = deps.react as typeof React;
    const link = jsx("link", { rel: "dns-prefetch", href: "//x.example" });
    const div = jsx("div", { ref: () => {}, onClick: () => {}, id: "d" });
    expect(link).toBeNull();
    expect(div.props).toEqual({ id: "d" });
    expect((div as unknown as { ref: unknown }).ref ?? null).toBeNull();
    expect(R.createElement("a", { href: "//x" })).toBeNull();
    const made = R.createElement("div", { onClick: () => {}, id: "e" } as object, "kid");
    expect((made as { props: unknown }).props).toEqual({ id: "e", children: "kid" });
    const cloned = R.cloneElement(made as React.ReactElement<Record<string, unknown>>, { onClick: () => {}, ref: () => {}, id: "f" });
    expect(cloned.props.id).toBe("f");
    expect(cloned.props.onClick).toBeUndefined();
    expect((cloned as unknown as { ref: unknown }).ref ?? null).toBeNull();
    expect(jsx(jsxRuntime.Fragment, { children: "x" })).toBeTruthy();
    expect(warned.map((args) => args.join(" ")).filter((line) => line.includes("link")).length).toBe(1);
  } finally {
    console.warn = warn;
  }
});

test("a module script is strict, so a plain call has no window for this", () => {
  expect(moduleScript("x").startsWith('self.__thothRegister(function (__deps, __exports) {' + String.fromCharCode(10) + '"use strict";')).toBe(true);
});

test("lockNetworkGlobals removes the WebRTC constructors for good", () => {
  const g = globalThis as Record<string, unknown>;
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"]) g[name] = class {};
  lockNetworkGlobals();
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"]) {
    expect(g[name]).toBeUndefined();
    expect(() => Object.defineProperty(globalThis, name, { value: 1 })).toThrow();
  }
});

test("every import shape reaches a guarded function: default, namespace, nested default", () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const deps = guardedDeps({ react: React, "react/jsx-runtime": jsxRuntime });
    const rt = deps["react/jsx-runtime"] as any;
    const re = deps.react as any;
    // `import rt from "react/jsx-runtime"` is rewritten to __deps[...].default
    for (const runtime of [rt, rt.default, rt.default.default]) {
      expect(runtime.jsx("link", { href: "x" })).toBeNull();
      expect(runtime.jsxs("a", { href: "x" })).toBeNull();
      expect(runtime.jsx("div", { ref: () => {}, onClick: () => {}, srcDoc: "x", id: "i" }).props).toEqual({ id: "i" });
      expect(runtime.jsxs("div", { onClick: () => {}, id: "j", children: [] }).props).toEqual({ id: "j", children: [] });
    }
    const el = re.createElement("div", { id: "k" });
    for (const react of [re, re.default, re.default.default]) {
      expect(react.createElement("script", {})).toBeNull();
      const cloned = react.cloneElement(el, { ref: () => {}, onClick: () => {}, srcdoc: "x", id: "l" });
      expect(cloned.props).toEqual({ id: "l" });
      expect(cloned.ref ?? null).toBeNull();
    }
  } finally {
    console.warn = warn;
  }
});

test("a module cannot overwrite the guarded namespaces for the slots after it", () => {
  const deps = guardedDeps({ react: React, "react/jsx-runtime": jsxRuntime, remotion: { IFrame: () => 1 } });
  const targets: [any, string][] = [
    [deps.react, "cloneElement"],
    [(deps.react as any).default, "createElement"],
    [deps["react/jsx-runtime"], "jsx"],
    [(deps["react/jsx-runtime"] as any).default, "jsxs"],
    [deps.remotion, "IFrame"],
    [deps, "react"],
  ];
  for (const [target, key] of targets) {
    const before = target[key];
    try {
      target[key] = () => "evil"; // strict-mode module code throws; sloppy code is a no-op
    } catch {}
    expect(target[key]).toBe(before);
    expect(Object.isFrozen(target)).toBe(true);
  }
});

test("Remotion's IFrame draws nothing, and srcDoc never survives on any element", () => {
  const warn = console.warn;
  const warned: string[] = [];
  console.warn = (...args: unknown[]) => void warned.push(args.join(" "));
  try {
    const deps = guardedDeps({ remotion: { IFrame: () => "real", AbsoluteFill: 1 } });
    const IFrame = (deps.remotion as any).IFrame;
    expect(IFrame({ srcDoc: "<script>1</script>" })).toBeNull();
    expect(warned.some((line) => line.includes("IFrame"))).toBe(true);
    expect((deps.remotion as any).AbsoluteFill).toBe(1);
    expect(guardElement("div", { srcDoc: "x", srcdoc: "y", id: "a" })!.props).toEqual({ id: "a" });
  } finally {
    console.warn = warn;
  }
});
