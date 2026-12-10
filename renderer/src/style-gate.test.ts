import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { parse } from "acorn";
import * as react from "react";
import * as jsx from "react/jsx-runtime";
import * as remotion from "remotion";
import * as sdk from "@thoth/style-sdk";

import { checkModule, checkPackage, typecheckModule, type GateResult } from "./style-gate";

const FIXTURES = new URL("./style-gate-fixtures/", import.meta.url);
const fixture = (name: string) => readFileSync(new URL(name, FIXTURES), "utf8");
const GOOD = fixture("good-caption.tsx");

function rules(result: GateResult): string[] {
  return result.ok ? [] : result.errors.map((error) => error.rule);
}

// Each hostile fixture is named `<rule>.<case>.tsx` and must be refused with that rule.
describe("hostile corpus", () => {
  const hostile = readdirSync(FIXTURES).filter((name) => name !== "good-caption.tsx");
  test("the corpus is not empty", () => {
    expect(hostile.length).toBeGreaterThan(50);
  });
  for (const name of hostile) {
    const rule = name.split(".")[0]!;
    test(`${name} is refused with ${rule}`, async () => {
      const result = await checkModule("caption", fixture(name), { typecheck: false });
      expect(result.ok).toBe(false);
      expect(rules(result)).toContain(rule);
      if (!result.ok) for (const error of result.errors) expect(error.line).toBeGreaterThanOrEqual(0);
    });
  }
});

test("good caption passes and yields previewJs that runs with injected deps", async () => {
  const result = await checkModule("caption", GOOD);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  expect(result.sha256).toBe(createHash("sha256").update(GOOD, "utf8").digest("hex"));
  // previewJs is a plain script: no import or export is left in it.
  parse(result.previewJs, { ecmaVersion: "latest", sourceType: "script" });
  const exports: { default?: unknown } = {};
  new Function("__deps", "__exports", result.previewJs)(
    { react, "react/jsx-runtime": jsx, remotion, "@thoth/style-sdk": sdk },
    exports,
  );
  expect(typeof exports.default).toBe("function");
});

test("previewJs binds named imports, namespaces and a named default function", async () => {
  const source = `import * as R from "remotion";
import { useCurrentFrame as useFrame } from "@thoth/style-sdk";
function Bg() {
  const frame = useFrame();
  return <R.AbsoluteFill style={{ opacity: frame }} />;
}
Bg.displayName = "Bg";
export default Bg;
`;
  const result = await checkModule("background", source, { typecheck: false });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const exports: { default?: { displayName?: string } } = {};
  new Function("__deps", "__exports", result.previewJs)(
    { react, "react/jsx-runtime": jsx, remotion, "@thoth/style-sdk": sdk },
    exports,
  );
  expect(exports.default?.displayName).toBe("Bg");
});

test("previewJs runs in strict mode, so a plain call gives no global this", async () => {
  const source = `export default function C() { return null; }
export const leak = 1;`;
  expect(rules(await checkModule("caption", source, { typecheck: false }))).toContain("export_not_allowed");
  const ok = await checkModule("caption", "export default function C() { return null; }", { typecheck: false });
  if (!ok.ok) throw new Error(JSON.stringify(ok.errors));
  expect(ok.previewJs.startsWith('"use strict";')).toBe(true);
});

test("constructor escape is refused", async () => {
  const source = `export default function C() { (()=>{}).constructor("return this")(); return null; }`;
  expect(rules(await checkModule("caption", source, { typecheck: false }))).toContain("forbidden_property");
});

test("string-built key is refused", async () => {
  const source = `const x: any = {};
export default function C() { x["con"+"structor"]; return null; }`;
  expect(rules(await checkModule("caption", source, { typecheck: false }))).toContain("computed_access");
});

test("numeric and identifier keys are allowed", async () => {
  const source = `export default function C({ words }: { words: string[] }) {
  const i = 1;
  return <div>{words[0]}{words[i]}</div>;
}`;
  const result = await checkModule("caption", source, { typecheck: false });
  expect(result.ok ? [] : result.errors).toEqual([]);
});

test("20,001-byte module is refused", async () => {
  const body = "export default function C() { return null; }\n";
  const source = body + "/".repeat(20_001 - body.length);
  expect(Buffer.byteLength(source, "utf8")).toBe(20_001);
  expect(rules(await checkModule("caption", source, { typecheck: false }))).toEqual(["module_too_large"]);
  const atCap = body + "/".repeat(20_000 - body.length);
  expect((await checkModule("caption", atCap, { typecheck: false })).ok).toBe(true);
});

test("a syntax error is reported with its line", async () => {
  const result = await checkModule("caption", fixture("syntax_error.broken.tsx"), { typecheck: false });
  expect(result.ok ? [] : result.errors).toEqual([{ rule: "syntax_error", line: 2, message: expect.any(String) }]);
});

test("an unknown slot is refused", async () => {
  expect(rules(await checkModule("footer" as never, GOOD, { typecheck: false }))).toEqual(["unknown_slot"]);
});

test("type error is reported with a line", async () => {
  const source = `import { useCurrentFrame } from "@thoth/style-sdk";

export default function C() {
  const frame: string = useCurrentFrame();
  return <div>{frame}</div>;
}
`;
  const result = await checkModule("caption", source);
  expect(result.ok).toBe(false);
  if (result.ok) return;
  const error = result.errors.find((e) => e.rule === "type_error");
  expect(error?.line).toBe(4);
}, 60_000);

test("a module whose props do not fit its slot is a type error", async () => {
  const source = `import type { HeadingSlotProps } from "@thoth/style-sdk";
export default function H({ heading }: HeadingSlotProps) {
  return <div>{heading}</div>;
}
`;
  expect((await checkModule("heading", source)).ok).toBe(true);
  expect(rules(await checkModule("caption", source))).toContain("type_error");
}, 60_000);

describe("the type checker cannot read outside its own files", () => {
  const withSecret = async (run: (path: string) => Promise<void>) => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-style-gate-secret-"));
    try {
      await writeFile(join(dir, "secret.ts"), `export type Secret = { marker: "LEAKED_SHAPE_7f3" };\n`);
      await run(join(dir, "secret").replaceAll("\\", "/"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  const reader = (path: string) => `import type { Secret } from /**/ ${JSON.stringify(path)};
export default function C(p: { s?: Secret }) {
  const n: number = p.s!.marker;
  void n;
  return null;
}
`;

  test("an absolute-path type import is refused with typecheck on", () =>
    withSecret(async (path) => {
      const result = await checkModule("caption", reader(path));
      expect(rules(result)).toContain("import_not_allowed");
      expect(JSON.stringify(result)).not.toContain("LEAKED_SHAPE");
    }), 60_000);

  test("tsc itself does not resolve the file, even past the scan", () =>
    withSecret(async (path) => {
      const present = await typecheckModule("caption", reader(path));
      const absent = await typecheckModule("caption", reader(path + "-absent"));
      expect(present.map((e) => e.rule)).toContain("type_error");
      expect(JSON.stringify(present)).not.toContain("LEAKED_SHAPE");
      // A present file and a missing one read the same, so not even existence leaks.
      const shape = (errors: { line: number; message: string }[]) =>
        errors.map((e) => `${e.line} ${e.message.replace(/'[^']*secret[^']*'/, "PATH")}`);
      expect(shape(present)).toEqual(shape(absent));
    }), 60_000);
});

test("the import scan stays linear on comment-heavy input", async () => {
  const source = fixture("import_not_allowed.backtracking-comments.tsx");
  await checkModule("caption", source, { typecheck: false });
  const started = performance.now();
  const result = await checkModule("caption", source, { typecheck: false });
  expect(performance.now() - started).toBeLessThan(200);
  expect(result.ok ? [] : result.errors.map((e) => e.message)).toContain('importing "fs" is not allowed');
});

test("checkPackage can skip the type check", async () => {
  const typeBroken = `export default function C() { const n: string = 1; return <div>{n}</div>; }`;
  expect(rules((await checkPackage({ caption: typeBroken })).caption!)).toEqual(["type_error"]);
  expect((await checkPackage({ caption: typeBroken }, { typecheck: false })).caption!.ok).toBe(true);
}, 60_000);

test("checkPackage gates every slot and applies the package cap", async () => {
  const result = await checkPackage({ caption: GOOD, footer: GOOD });
  expect(result.caption?.ok).toBe(true);
  expect(rules(result.footer!)).toEqual(["unknown_slot"]);

  const big = "export default function C() { return null; }\n" + "/".repeat(19_000);
  const tooBig = await checkPackage({ caption: big, heading: big, emphasis: big, transition: big, background: big });
  for (const slot of ["caption", "heading", "emphasis", "transition", "background"]) {
    expect(rules(tooBig[slot]!)).toEqual(["package_too_large"]);
  }
}, 60_000);
