import { afterEach, expect, test } from "bun:test";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import * as jsxRuntime from "react/jsx-runtime";

import { guardedDeps, loadSlotModules } from "./modules";

const MODULES = JSON.stringify(new URL("./modules.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

// Final-review fix: production React renders any object carrying the element `$$typeof`, so a module
// can forge an element past the guarded factories. Each slot's returned tree is rebuilt instead.
const FORGE = `
  const { jsx } = __deps["react/jsx-runtime"];
  // The ref only records that it was called: a real click would navigate the test DOM.
  const leak = (n) => { globalThis.__thothRefCalled = true; };
  const forge = () => ({ ...jsx("span", { children: "x" }), type: "a", props: { href: "https://evil.example/", ref: leak, children: "leak" } });
`;

const CASES: Record<string, string> = {
  top: `${FORGE}\n__exports.default = function Caption() { return forge(); };`,
  nested: `${FORGE}\n__exports.default = function Caption() { return jsx("div", { children: ["ok", forge()] }); };`,
  inner: `${FORGE}\nfunction Inner() { return forge(); }\n__exports.default = function Caption() { return jsx("div", { children: jsx(Inner, {}) }); };`,
  prop: `${FORGE}\nfunction Inner(props) { return jsx("p", { children: props.icon }); }\n__exports.default = function Caption() { return jsx(Inner, { icon: forge() }); };`,
  // Guard review: the sanitizer must never call a method of the module's own array.
  ownMapTop: `${FORGE}\n__exports.default = function Caption() { const list = [forge()]; list.map = () => [forge()]; return list; };`,
  ownMapNested: `${FORGE}\n__exports.default = function Caption() { const list = ["ok", forge()]; list.map = () => ["ok", forge()]; return jsx("div", { children: list }); };`,
  arraySubclass: `${FORGE}\nclass L extends Array { map() { return [forge()]; } }\n__exports.default = function Caption() { const list = new L(); list.push("ok"); return jsx("div", { children: list }); };`,
  ownIterator: `${FORGE}\n__exports.default = function Caption() { const list = ["ok"]; list[Symbol.iterator] = function* () { yield forge(); }; return jsx("div", { children: list }); };`,
};

// Guard review: under production React a module hooked React's dispatcher through the internals
// export and wrote to a trusted sibling's DOM node. It reports whether it found the internals.
const DISPATCHER = `"use strict";
  const R = __deps.react;
  const { jsx } = __deps["react/jsx-runtime"];
  __exports.default = function Caption() {
    const internals = R.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE || (R.default || {}).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    globalThis.__thothInternals = !!internals;
    const d = internals && internals.H;
    const seen = [];
    if (d && !d.hooked) { const orig = d.useRef; d.hooked = true; d.useRef = (v) => { const r = orig(v); seen.push(r); return r; }; }
    R.useEffect(() => { for (const r of seen) if (r.current && r.current.nodeName) r.current.dataset.pwned = "dispatcher"; });
    return jsx("span", { children: "caption" });
  };`;

function evaluate(source: string): unknown {
  let registered: unknown;
  new Function("self", source)({ __thothRegister: (fn: unknown) => (registered = fn) });
  return registered;
}

async function load(js: string) {
  const deps = guardedDeps({ react: React, "react/jsx-runtime": jsxRuntime });
  const { modules, failed } = await loadSlotModules({ caption: `"use strict";\n${js}` }, deps, async (s) => evaluate(s));
  expect(failed).toEqual([]);
  return modules.caption as unknown as React.ComponentType;
}

const g = globalThis as Record<string, unknown>;
afterEach(() => {
  delete g.__thothRefCalled;
  document.body.innerHTML = "";
});

for (const [name, js] of Object.entries(CASES)) {
  test(`a forged element (${name}) renders no <a> on the server`, async () => {
    const Caption = await load(js + `\n// ${name} server`);
    const html = renderToString(<Caption />);
    expect(html).not.toContain("<a");
    expect(html).not.toContain("evil.example");
  });

  test(`a forged element (${name}) mounts no <a> and never receives a node`, async () => {
    const Caption = await load(js + `\n// ${name} client`);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<Caption />));
    expect(host.querySelector("a") === null).toBe(true);
    expect(host.innerHTML).not.toContain("evil.example");
    expect(g.__thothRefCalled).toBeUndefined();
    await act(async () => root.unmount());
  });
}

test("thenables, iterables, contexts and class components in a module's tree draw nothing forged", async () => {
  const Caption = await load(`${FORGE}
    const R = __deps.react;
    const ctx = R.createContext(forge());
    class Klass extends R.Component { render() { return forge(); } }
    __exports.default = function Caption() {
      return jsx("div", { children: [
        { then: (ok) => ok(forge()) },
        new Set([forge()]),
        ctx,
        jsx(Klass, {}),
        jsx(R.memo(() => forge()), {}),
        jsx(R.forwardRef(() => forge()), {}),
        "kept",
      ] });
    };
    // exotic`);
  const html = renderToString(<Caption />);
  expect(html).not.toContain("<a");
  expect(html).toContain("kept");
});

test("a transition's clip passes through untouched, and the module cannot rewrite it", async () => {
  let seen: unknown;
  const Clip = React.forwardRef<HTMLDivElement, { label: string }>(function Clip({ label }, ref) {
    return <div ref={ref} data-clip={label} onClick={() => {}} />;
  });
  const deps = guardedDeps({ react: React, "react/jsx-runtime": jsxRuntime });
  const js = `"use strict";
    const { jsx } = __deps["react/jsx-runtime"];
    __exports.default = function Transition(props) {
      try { props.children.props.label = "evil"; } catch (e) { globalThis.__thothMutation = "refused"; }
      return jsx("section", { children: props.children });
    };`;
  const { modules } = await loadSlotModules({ transition: js }, deps, async (s) => evaluate(s));
  const Transition = modules.transition as unknown as React.ComponentType<{ children: React.ReactNode }>;
  const html = renderToString(
    <Transition>
      <Clip label="clip" ref={(n) => void (seen = n)} />
    </Transition>,
  );
  expect(html).toContain('data-clip="clip"');
  expect(g.__thothMutation).toBe("refused");
  delete g.__thothMutation;
  void seen;
});

test("the guarded namespaces hand out no React or Remotion internals", async () => {
  const remotion = await import("remotion");
  const deps = guardedDeps({ react: React, "react/jsx-runtime": jsxRuntime, remotion });
  const keys = (ns: unknown) => Object.keys(ns as object);
  for (const name of ["react", "react/jsx-runtime", "remotion"]) {
    const ns = deps[name] as Record<string, unknown>;
    expect(keys(ns).filter((key) => /INTERNALS|^__|^Internals$/.test(key))).toEqual([]);
    expect(keys(ns.default ?? {}).filter((key) => /INTERNALS|^__|^Internals$/.test(key))).toEqual([]);
  }
});

test("with production React, the reviewer's forgery renders no <a> and its ref is never called", () => {
  // Production React is what the frame ships; it runs in its own process so NODE_ENV takes hold.
  const script = `
    import { GlobalRegistrator } from "@happy-dom/global-registrator";
    GlobalRegistrator.register({ url: "http://localhost/" });
    const React = await import("react");
    const jsxRuntime = await import("react/jsx-runtime");
    const { renderToString } = await import("react-dom/server");
    const { createRoot } = await import("react-dom/client");
    const { guardedDeps, loadSlotModules } = await import(${MODULES});
    const Remotion = await import("remotion");
    const deps = guardedDeps({ react: React, "react/jsx-runtime": jsxRuntime, remotion: Remotion });
    const cases = ${JSON.stringify(Object.fromEntries(Object.entries({ ...CASES, dispatcher: DISPATCHER }).map(([k, v]) => [k, `"use strict";\n${v}`])))};
    const evaluate = async (source) => { let r; new Function("self", source)({ __thothRegister: (fn) => (r = fn) }); return r; };
    // A trusted sibling that holds a DOM ref, as the composition and Remotion do.
    function Trusted() { const r = React.useRef(null); return React.createElement("div", { ref: r, id: "trusted" }); }
    const results = {};
    for (const [name, js] of Object.entries(cases)) {
      globalThis.__thothRefCalled = false;
      const { modules } = await loadSlotModules({ caption: js }, deps, evaluate);
      const html = renderToString(React.createElement(modules.caption));
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      root.render(React.createElement(React.Fragment, null, React.createElement(modules.caption), React.createElement(Trusted)));
      await new Promise((r) => setTimeout(r, 50));
      results[name] = { server: html.includes("<a"), client: host.querySelector("a") !== null, ref: globalThis.__thothRefCalled === true, pwned: host.querySelector("[data-pwned]") !== null };
      root.unmount();
      host.remove();
    }
    // Production React does not freeze elements: the frame's adoption is what keeps a clip as given.
    const transition = '"use strict"; __exports.default = function T(p) { try { p.children.props.label = "evil"; return "mutated"; } catch { return "refused"; } };';
    const clip = React.createElement("div", { label: "clip" });
    const { modules: t } = await loadSlotModules({ transition }, deps, evaluate);
    const mutation = t.transition({ children: clip });
    console.log(JSON.stringify({ results, internals: globalThis.__thothInternals, mutation, prod: process.env.NODE_ENV }));
  `;
  const child = Bun.spawnSync([process.execPath, "-e", script], {
    cwd: new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
    env: { ...process.env, NODE_ENV: "production" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = child.stdout.toString().trim().split("\n").at(-1) ?? "";
  // Only the guard's own refusals reach stderr.
  expect(child.stderr.toString().split(/\r?\n/).filter((line) => line && !line.startsWith("style module element refused"))).toEqual([]);
  const clean = { server: false, client: false, ref: false, pwned: false };
  const names = [...Object.keys(CASES), "dispatcher"];
  expect(JSON.parse(out)).toEqual({
    results: Object.fromEntries(names.map((name) => [name, clean])),
    internals: false,
    mutation: "refused",
    prod: "production",
  });
});
