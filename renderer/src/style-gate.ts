/**
 * The static gate for style slot modules (plan 2026-12-08, Task 3).
 *
 * A style's slot module is untrusted TSX. Before a preview or a render uses one, this gate refuses
 * anything that reaches past the `@thoth/style-sdk` surface: imports outside the allow-list,
 * globals that touch the network, storage or eval, the property names that lead from any value to
 * the Function constructor or from a DOM node to the window, and computed member access.
 *
 * The gate is a first filter, not a sandbox. It sees names and literals in the source, so a
 * string built at run time can still reach any property or tag name: a key held in a variable
 * (`a[k]`), `Object.fromEntries([["dangerously" + "SetInnerHTML", …]])`, `jsx("ifr" + "ame", …)`,
 * `/constructor/.source`. Containment is the runtime layers: the renderers' no-egress network,
 * the preview frame's opaque origin and its CSP without 'unsafe-eval' or 'unsafe-inline', and the
 * Function-constructor lockdown of Tasks 4 and 8.
 *
 * ponytail: computed access is banned, not modelled, and run-time strings are not modelled at
 * all; closing those routes needs a runtime guard (a frozen realm or a membrane), not more rules.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { parse } from "acorn";
import type { SlotName } from "@thoth/style-sdk";

// The SDK's own list would load its source, and with it `remotion`, from a directory the image
// gives no node_modules; contracts.test.ts keeps both lists equal.
import { STYLE_SLOT_NAMES as SLOT_NAMES } from "./contracts";

export type GateError = { rule: string; line: number; message: string };
export type GateResult = { ok: true; sha256: string; previewJs: string } | { ok: false; errors: GateError[] };

export const MODULE_MAX_BYTES = 20_000;
export const PACKAGE_MAX_BYTES = 80_000;
const TYPECHECK_TIMEOUT_MS = 60_000;

const ALLOWED_IMPORTS = new Set(["react", "react/jsx-runtime", "remotion", "@thoth/style-sdk"]);

/** Names refused wherever they are read or bound; the gate does not model scope. */
const FORBIDDEN_GLOBALS = new Set([
  "globalThis", "window", "self", "document", "navigator", "fetch", "XMLHttpRequest", "WebSocket",
  "EventSource", "eval", "Function", "require", "process", "localStorage", "sessionStorage",
  "indexedDB", "postMessage", "setInterval", "setTimeout", "Worker", "importScripts", "caches",
  // Beyond the plan's list: reflection that takes names as strings, and other ways out.
  "Reflect", "Proxy", "WebAssembly", "SharedWorker", "BroadcastChannel", "MessageChannel",
  "RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "FontFace", "location", "opener", "frames", "top", "parent", "open", "Image",
  "Audio", "Option", "navigation", "CSS",
  // The preview's own parameters, which previewJs adds after the walk.
  "__deps", "__exports",
]);

/** Property names refused as a member, a key, a destructured key or any string literal. */
const FORBIDDEN_PROPERTIES = new Set([
  "constructor", "__proto__", "prototype",
  // Reflection that reaches a prototype, and so the Function constructor.
  "getPrototypeOf", "setPrototypeOf", "getOwnPropertyDescriptor", "getOwnPropertyDescriptors",
  "getOwnPropertyNames", "getOwnPropertySymbols", "defineProperty", "defineProperties",
  "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
  // V8 call sites hand out receivers and functions.
  "prepareStackTrace", "captureStackTrace", "getThis", "getFunction", "caller", "callee",
  // From a DOM node (a ref, an event target) to the document and the window.
  "ownerDocument", "defaultView", "getRootNode", "parentNode", "contentWindow", "contentDocument",
  // An event's path ends at the document and the window.
  "composedPath",
  // HTML injection, whose inline handlers are eval.
  "dangerouslySetInnerHTML", "innerHTML", "outerHTML", "insertAdjacentHTML", "srcdoc", "srcDoc",
  "setHTMLUnsafe", "createContextualFragment", "setAttribute", "setAttributeNS", "createElement",
  "createElementNS",
]);

/** Window escape hatches, refused as a member or a destructured key whatever the base object. */
const FORBIDDEN_MEMBERS = new Set([
  "eval", "Function", "globalThis", "window", "self", "document", "fetch", "postMessage", "top", "parent",
  "location",
]);

/**
 * A library's private surface, refused as any name: React's `__CLIENT_INTERNALS_...` (and the
 * server variant) holds the live hook dispatcher, `__COMPILER_RUNTIME` reaches it, a class
 * instance's `_reactInternals` holds its fiber, and Remotion exports `Internals`.
 */
const INTERNAL_NAME = /internals|^__COMPILER_RUNTIME$/i;

/** Element names refused as any string literal, in any case. */
const FORBIDDEN_ELEMENTS = new Set(["script", "iframe", "frame", "frameset", "embed", "base", "portal"]);

const RENDERER_DIR = fileURLToPath(new URL("..", import.meta.url));
const SDK_INDEX = join(RENDERER_DIR, "..", "packages", "style-sdk", "src", "index.ts");
const FONTS_TS = join(RENDERER_DIR, "..", "packages", "remotion-composition", "src", "fonts.ts");
const FONT_ASSETS_DTS = join(RENDERER_DIR, "..", "packages", "remotion-composition", "src", "font-assets.d.ts");
const TSC = join(RENDERER_DIR, "node_modules", "typescript", "bin", "tsc");

const transpiler = new Bun.Transpiler({
  loader: "tsx",
  target: "browser",
  autoImportJSX: true,
  tsconfig: { compilerOptions: { jsx: "react-jsx" } },
  // The walk must see everything the source says, dead or unused.
  deadCodeElimination: false,
  trimUnusedImports: false,
});

type Node = { type: string; start: number; end: number; loc: { start: { line: number } } } & Record<string, any>;

const byteLength = (source: string) => Buffer.byteLength(source, "utf8");
const refuse = (rule: string, message: string, line = 0): GateResult => ({ ok: false, errors: [{ rule, line, message }] });

export async function checkModule(
  slot: SlotName,
  source: string,
  options: { typecheck?: boolean } = {},
): Promise<GateResult> {
  if (!(SLOT_NAMES as readonly string[]).includes(slot)) return refuse("unknown_slot", `"${slot}" is not a slot`);
  if (typeof source !== "string") return refuse("syntax_error", "a module source must be a string");
  if (byteLength(source) > MODULE_MAX_BYTES) {
    return refuse("module_too_large", `a module may be at most ${MODULE_MAX_BYTES} bytes`);
  }

  let js: string;
  try {
    js = transpiler.transformSync(source);
  } catch (error) {
    return refuse("syntax_error", errorText(error), errorLine(error));
  }
  let program: Node;
  try {
    program = parse(js, { ecmaVersion: "latest", sourceType: "module", locations: true }) as unknown as Node;
  } catch (error) {
    return refuse("syntax_error", errorText(error), errorLine(error));
  }

  let walked: { errors: GateError[]; rewrites: Rewrite[] };
  try {
    walked = walkProgram(program, js);
  } catch (error) {
    // A stack overflow on a deeply nested module, for one.
    return refuse("syntax_error", errorText(error));
  }
  const errors = [...scanSourceImports(source), ...walked.errors];
  if (options.typecheck !== false && errors.length === 0) errors.push(...(await typecheckModule(slot, source)));
  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    sha256: createHash("sha256").update(source, "utf8").digest("hex"),
    previewJs: `"use strict";\n${applyRewrites(js, walked.rewrites)}`,
  };
}

export async function checkPackage(
  modules: Record<string, string>,
  options: { typecheck?: boolean } = {},
): Promise<Record<string, GateResult>> {
  const total = Object.values(modules).reduce((sum, source) => sum + byteLength(String(source)), 0);
  const entries = await Promise.all(
    Object.entries(modules).map(async ([slot, source]): Promise<[string, GateResult]> => [
      slot,
      total > PACKAGE_MAX_BYTES
        ? refuse("package_too_large", `a package may be at most ${PACKAGE_MAX_BYTES} bytes`)
        : await checkModule(slot as SlotName, source, options),
    ]),
  );
  return Object.fromEntries(entries);
}

/**
 * Type-only imports and triple-slash references vanish from the JavaScript the walk sees, yet
 * make the type checker read files. Every specifier-looking string in the raw source must be on
 * the allow-list, even inside a comment or a string: a false refusal is cheaper than a read.
 */
function scanSourceImports(source: string): GateError[] {
  const lineAt = (index: number) => source.slice(0, index).split("\n").length;
  const errors: GateError[] = [];
  // Whitespace and comments may sit between the keyword, the parenthesis and the specifier. A
  // comment body cannot contain `*/` and the second gap needs the `(`, so each input splits one
  // way only and the scan stays linear.
  const gap = String.raw`(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n]*\n)*`;
  const specifier = new RegExp(String.raw`\b(?:from|import|require)${gap}(?:\(${gap})?(["'\x60])(.*?)\1`, "g");
  for (const match of source.matchAll(specifier)) {
    if (!ALLOWED_IMPORTS.has(match[2]!)) {
      errors.push({ rule: "import_not_allowed", line: lineAt(match.index), message: `importing "${match[2]}" is not allowed` });
    }
  }
  for (const match of source.matchAll(/^\s*\/\/\/\s*<\s*reference\b/gm)) {
    errors.push({ rule: "import_not_allowed", line: lineAt(match.index), message: "triple-slash references are not allowed" });
  }
  return errors;
}

type Rewrite = { start: number; end: number; text: string };

function walkProgram(program: Node, js: string): { errors: GateError[]; rewrites: Rewrite[] } {
  const errors: GateError[] = [];
  const rewrites: Rewrite[] = [];
  const fail = (node: Node, rule: string, message: string) =>
    errors.push({ rule, line: node.loc.start.line, message });
  let defaultExport: Node | null = null;

  const checkString = (node: Node, value: unknown) => {
    if (typeof value !== "string") return;
    if (FORBIDDEN_PROPERTIES.has(value)) fail(node, "forbidden_property", `"${value}" is not allowed`);
    if (INTERNAL_NAME.test(value)) fail(node, "forbidden_property", `"${value}" is a library's private surface`);
    if (FORBIDDEN_ELEMENTS.has(value.toLowerCase())) fail(node, "forbidden_element", `<${value}> is not allowed`);
  };
  const checkComputedKey = (node: Node, key: Node) => {
    const plain = key.type === "Identifier" || (key.type === "Literal" && typeof key.value === "number");
    if (!plain) fail(node, "computed_access", "a computed key must be a number or a plain identifier");
  };

  walk(program, null, "", (node, parent, field) => {
    switch (node.type) {
      case "Identifier": {
        if (INTERNAL_NAME.test(node.name)) {
          fail(node, "forbidden_property", `${node.name} is a library's private surface`);
          break;
        }
        const isKey =
          parent !== null &&
          !parent.computed &&
          ((parent.type === "MemberExpression" && field === "property") ||
            (["Property", "MethodDefinition", "PropertyDefinition"].includes(parent.type) && field === "key"));
        if (isKey) {
          const member = parent!.type === "MemberExpression";
          if (FORBIDDEN_PROPERTIES.has(node.name) || (member && FORBIDDEN_MEMBERS.has(node.name))) {
            fail(node, "forbidden_property", `.${node.name} is not allowed`);
          }
        } else if (FORBIDDEN_GLOBALS.has(node.name)) {
          fail(
            node,
            "forbidden_global",
            `${node.name} is not available to style modules; rename a local of that name, or reach an ` +
              `allowed export through a namespace import (import * as R from "remotion"; R.${node.name})`,
          );
        }
        break;
      }
      case "Literal":
        checkString(node, node.value);
        break;
      case "TemplateElement":
        checkString(node, node.value.cooked);
        break;
      case "MemberExpression":
        if (node.computed) checkComputedKey(node, node.property);
        break;
      case "Property":
        if (parent?.type === "ObjectPattern" && !node.computed && FORBIDDEN_MEMBERS.has(node.key.name)) {
          fail(node, "forbidden_property", `.${node.key.name} is not allowed`);
        }
        if (node.computed) checkComputedKey(node, node.key);
        break;
      case "MethodDefinition":
      case "PropertyDefinition":
        if (node.computed) checkComputedKey(node, node.key);
        break;
      case "ImportExpression":
        fail(node, "dynamic_import", "import() is not allowed");
        break;
      case "MetaProperty":
        if (node.meta.name === "import") fail(node, "forbidden_global", "import.meta is not available");
        break;
      case "WithStatement":
        fail(node, "with_statement", "with is not allowed");
        break;
      case "ImportDeclaration": {
        const from = node.source.value as string;
        if (!ALLOWED_IMPORTS.has(from)) {
          fail(node, "import_not_allowed", `importing "${from}" is not allowed`);
        } else {
          rewrites.push({ start: node.start, end: node.end, text: importToDeps(node) });
        }
        break;
      }
      case "ExportNamedDeclaration":
      case "ExportAllDeclaration":
        fail(node, "export_not_allowed", "a module exports only its default function");
        break;
      case "ExportDefaultDeclaration":
        defaultExport = node;
        break;
    }
  });

  if (defaultExport === null || !isFunctionExport(program, (defaultExport as Node).declaration)) {
    errors.push({
      rule: "no_default_export",
      line: defaultExport === null ? 0 : (defaultExport as Node).loc.start.line,
      message: "a module must export a function component as its default",
    });
  } else {
    const node = defaultExport as Node;
    const declaration = node.declaration as Node;
    const body = js.slice(declaration.start, declaration.end);
    rewrites.push({
      start: node.start,
      end: node.end,
      // A named declaration stays a declaration, so other code may still refer to its name.
      text:
        declaration.type === "FunctionDeclaration" && declaration.id
          ? `${body}\n__exports.default = ${declaration.id.name};`
          : `__exports.default = ${body};`,
    });
  }
  return { errors, rewrites };
}

function walk(node: Node, parent: Node | null, field: string, visit: (n: Node, p: Node | null, f: string) => void) {
  visit(node, parent, field);
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc") continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child !== null && typeof child === "object" && typeof child.type === "string") walk(child, node, key, visit);
    }
  }
}

function isPlainFunction(node: Node | null | undefined): boolean {
  return (
    node != null &&
    ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"].includes(node.type) &&
    !node.async &&
    !node.generator
  );
}

/** A function, or the name of a top-level function declaration or `const` function. */
function isFunctionExport(program: Node, declaration: Node): boolean {
  if (isPlainFunction(declaration)) return true;
  if (declaration.type !== "Identifier") return false;
  return (program.body as Node[]).some(
    (statement) =>
      (statement.type === "FunctionDeclaration" && statement.id?.name === declaration.name && isPlainFunction(statement)) ||
      (statement.type === "VariableDeclaration" &&
        statement.kind === "const" &&
        (statement.declarations as Node[]).some(
          (d) => d.id.type === "Identifier" && d.id.name === declaration.name && isPlainFunction(d.init),
        )),
  );
}

function importToDeps(node: Node): string {
  const deps = `__deps[${JSON.stringify(node.source.value)}]`;
  const named: string[] = [];
  const lines: string[] = [];
  for (const specifier of node.specifiers as Node[]) {
    const local = specifier.local.name as string;
    if (specifier.type === "ImportNamespaceSpecifier") lines.push(`const ${local} = ${deps};`);
    else if (specifier.type === "ImportDefaultSpecifier") lines.push(`const ${local} = ${deps}.default;`);
    else {
      const imported = specifier.imported.type === "Identifier" ? specifier.imported.name : JSON.stringify(specifier.imported.value);
      named.push(imported === local ? local : `${imported}: ${local}`);
    }
  }
  if (named.length > 0) lines.push(`const { ${named.join(", ")} } = ${deps};`);
  return lines.join(" ");
}

function applyRewrites(js: string, rewrites: Rewrite[]): string {
  let out = js;
  for (const { start, end, text } of [...rewrites].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, start) + text + out.slice(end);
  }
  return out;
}

/**
 * Type-check a module against its slot's props. tsc runs with `noResolve` over a fixed file list,
 * so an import it was not given (a type-only import past the scan, say) stays unresolved, and no
 * file outside that list is read. Exported for the lockdown test; callers use `checkModule`.
 */
export async function typecheckModule(slot: SlotName, source: string): Promise<GateError[]> {
  if (!existsSync(TSC)) return [{ rule: "type_error", line: 0, message: "the type checker is not installed" }];
  const dir = await mkdtemp(join(tmpdir(), "thoth-style-gate-"));
  try {
    const renderer = (path: string) => join(RENDERER_DIR, "node_modules", path);
    const tsconfig = {
      compilerOptions: {
        target: "es2023",
        lib: ["ES2023", "DOM"],
        module: "esnext",
        moduleResolution: "bundler",
        jsx: "react-jsx",
        strict: true,
        skipLibCheck: true,
        noEmit: true,
        types: [],
        noResolve: true,
        paths: {
          "@thoth/style-sdk": [SDK_INDEX],
          remotion: [renderer("remotion")],
          react: [renderer("@types/react")],
          "react/*": [renderer("@types/react/*")],
        },
      },
      files: [
        "module.tsx",
        "check.ts",
        SDK_INDEX,
        FONTS_TS,
        FONT_ASSETS_DTS,
        renderer("@types/react/index.d.ts"),
        renderer("@types/react/global.d.ts"),
        renderer("@types/react/jsx-runtime.d.ts"),
        renderer("csstype/index.d.ts"),
      ],
      include: [renderer("remotion/dist/cjs/**/*.d.ts").replaceAll("\\", "/")],
    };
    const check = [
      `import type { ComponentType } from "react";`,
      `import type { SlotProps } from "@thoth/style-sdk";`,
      `import slotModule from "./module";`,
      `export const slot: ComponentType<SlotProps[${JSON.stringify(slot)}]> = slotModule;`,
    ].join("\n");
    await Promise.all([
      writeFile(join(dir, "module.tsx"), source),
      writeFile(join(dir, "check.ts"), check),
      writeFile(join(dir, "tsconfig.json"), JSON.stringify(tsconfig)),
    ]);
    const proc = Bun.spawn([process.execPath, TSC, "--noEmit", "--pretty", "false", "-p", dir], {
      cwd: RENDERER_DIR,
      stdout: "pipe",
      stderr: "pipe",
      timeout: TYPECHECK_TIMEOUT_MS,
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code === 0) return [];
    const errors = [...stdout.matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+: .*)$/gm)].map(([, file, line, message]) => {
      const inModule = file!.endsWith("module.tsx");
      return {
        rule: "type_error",
        line: inModule ? Number(line) : 0,
        message: inModule ? message! : `the default export does not fit the ${slot} slot: ${message}`,
      };
    });
    if (errors.length > 0) return errors;
    return [{ rule: "type_error", line: 0, message: (stderr || stdout).trim().slice(0, 500) || `tsc exited ${code}` }];
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function errorText(error: unknown): string {
  // Bun's transpiler throws an AggregateError whose first entry names the problem.
  const first = (error as { errors?: { message?: string }[] })?.errors?.[0]?.message;
  return first ?? (error instanceof Error ? error.message : String(error));
}

function errorLine(error: unknown): number {
  const e = error as { loc?: { line?: number }; position?: { line?: number }; errors?: { position?: { line?: number } }[] };
  return e?.loc?.line ?? e?.position?.line ?? e?.errors?.[0]?.position?.line ?? 0;
}
