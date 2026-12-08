import { expect, test } from "bun:test";

import { fromDashboard, loadSlotModules, moduleScript } from "./modules";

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
