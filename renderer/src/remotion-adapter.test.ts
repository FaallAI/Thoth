import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { safePreviewSource } from "@thoth/remotion-composition/media";

import { FIXTURE_IDENTITY, testBundle } from "./bundle-test-fixtures";
import { parseRenderBundle } from "./contracts";
import {
  RENDER_CHROMIUM_OPTIONS,
  RENDER_PRESET,
  assertCompositionGeometry,
  assetSourceUrl,
  compositionInputProps,
  createRemotionEngine,
  engineProgress,
  rendererWebpackOverride,
  stageStyleModules,
} from "./remotion-adapter";

function bundleWithAssets(): ReturnType<typeof parseRenderBundle> {
  return parseRenderBundle(testBundle(), FIXTURE_IDENTITY);
}

describe("the server render adapter", () => {
  test("serves a staged asset at a location the shared composition will load", () => {
    const source = assetSourceUrl("assets/asset_1.mp4");
    expect(source).toBe("/public/asset_1.mp4");
    expect(safePreviewSource(source)).toBe(source);
  });

  test("passes the document and one source per staged asset, and nothing else", () => {
    const bundle = bundleWithAssets();
    const props = compositionInputProps(bundle);
    expect(Object.keys(props).sort()).toEqual(["document", "previewSources"]);
    expect(props.document).toBe(bundle.document);
    expect(props.previewSources).toEqual({ asset_1: "/public/asset_1.mp4" });
  });

  test("pins one server-owned output preset the browser cannot influence", () => {
    expect(RENDER_PRESET).toEqual({
      codec: "h264",
      audioCodec: "aac",
      pixelFormat: "yuv420p",
      imageFormat: "jpeg",
      enforceAudioTrack: false,
      muted: false,
    });
    expect(Object.isFrozen(RENDER_PRESET)).toBe(true);
  });

  test("refuses a bundle whose composition is not the one that was authorized", () => {
    const expected = { width: 1080, height: 1920, fps: 30, durationInFrames: 120 };
    expect(() => assertCompositionGeometry(expected, expected)).not.toThrow();

    // Any one of them: a frame captured at another size or rate is another frame.
    for (const field of ["width", "height", "fps", "durationInFrames"] as const) {
      const drifted = { ...expected, [field]: expected[field] + 1 };
      expect(() => assertCompositionGeometry(drifted, expected)).toThrow(
        "composition geometry does not match the authorized bundle",
      );
    }
  });

  test("pins one browser configuration every surface renders through", () => {
    expect(RENDER_CHROMIUM_OPTIONS).toEqual({
      enableMultiProcessOnLinux: true,
      flags: {
        "proxy-server": "http://127.0.0.1:9",
        "force-webrtc-ip-handling-policy": "disable_non_proxied_udp",
        "dns-prefetch-disable": true,
        "no-proxy-server": false,
        "proxy-bypass-list": false,
      },
    });
    expect(Object.isFrozen(RENDER_CHROMIUM_OPTIONS)).toBe(true);
  });

  test("caches the bundle only for a render without style modules", async () => {
    const caching: unknown[] = [];
    const stop = new Error("stop after bundling");
    const engine = createRemotionEngine({
      bundle: (async (options: { enableCaching?: boolean }) => {
        caching.push(options.enableCaching);
        throw stop;
      }) as never,
    });
    // Temp paths: should the injected bundler ever be skipped, a real bundle lands there.
    const request = { outDir: join(tmpdir(), "thoth-cache-out"), publicDir: tmpdir() } as never;
    for (const styleModulesDir of [null, "/job/style-modules"]) {
      await expect(
        engine.render({ ...(request as object), styleModulesDir } as never),
      ).rejects.toBe(stop);
    }
    // A styled render's alias names its job dir, so a cache would be new and never removed.
    expect(caching).toEqual([true, false]);
  });

  test("resolves the shared composition and this service's modules when bundling", () => {
    const overridden = rendererWebpackOverride({
      resolve: { alias: { existing: "/kept" } },
      module: { rules: [] },
    });
    expect(overridden.module).toEqual({ rules: [] });
    expect(overridden.resolve.alias.existing).toBe("/kept");
    expect(overridden.resolve.alias["@thoth/remotion-composition"]).toContain(
      "remotion-composition",
    );
    // A bundle with no style staged draws no style modules.
    expect(overridden.resolve.alias["@thoth/style-modules"]).toEndWith("style-modules-none.ts");
    expect(overridden.resolve.alias["@thoth/style-sdk"]).toContain("style-sdk");
    expect(overridden.resolve.modules.some((entry) => entry.includes("node_modules"))).toBe(true);
  });
});

const sha256 = (source: string) => createHash("sha256").update(source, "utf8").digest("hex");
const styleModule = (slot: "caption" | "heading", source: string) => ({ slot, sha256: sha256(source), source });

async function withTemp<T>(action: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "thoth-style-stage-"));
  try {
    return await action(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("staged style modules", () => {
  test("rendererWebpackOverride aliases the staged index only when given one", () => {
    const none = rendererWebpackOverride({});
    expect(none.resolve.alias["@thoth/style-modules"]).toEndWith("style-modules-none.ts");

    const staged = rendererWebpackOverride({}, "/work/style-modules/index.ts");
    expect(staged.resolve.alias["@thoth/style-modules"]).toBe("/work/style-modules/index.ts");
    // Only the modules move: the composition and the SDK stay this image's own.
    expect(staged.resolve.alias["@thoth/remotion-composition"]).toBe(
      none.resolve.alias["@thoth/remotion-composition"],
    );
    expect(staged.resolve.alias["@thoth/style-sdk"]).toBe(none.resolve.alias["@thoth/style-sdk"]);
  });

  test("stageStyleModules writes an index exporting every slot", async () => {
    await withTemp(async (root) => {
      const dir = join(root, "style-modules");
      const caption = "export default function Caption() { return null; }\n";
      const heading = "export default function Heading() { return null; }\n";
      const index = await stageStyleModules(dir, [styleModule("caption", caption), styleModule("heading", heading)]);

      expect(index).toBe(join(dir, "index.ts"));
      expect((await readdir(dir)).sort()).toEqual(["caption.tsx", "heading.tsx", "index.ts", "lockdown.ts"]);
      expect(await readFile(join(dir, "caption.tsx"), "utf8")).toBe(caption);
      const text = await readFile(index, "utf8");
      expect(text).toContain("export const STYLE_MODULES");
      expect(text).toContain("caption");
      expect(text).toContain("heading");
      // The lockdown is imported before any module, so it runs before any module's code.
      expect(text.indexOf("./lockdown")).toBeLessThan(text.indexOf("./caption"));
    });
  });

  test("stageStyleModules refuses a source that does not match its sha256", async () => {
    await withTemp(async (root) => {
      const forged = { slot: "caption" as const, sha256: "0".repeat(64), source: "export default 1;" };
      await expect(stageStyleModules(join(root, "style-modules"), [forged])).rejects.toThrow(
        "style_module_hash_mismatch",
      );
    });
  });

  test("stageStyleModules refuses a slot outside the closed list, before writing anything", async () => {
    await withTemp(async (root) => {
      const dir = join(root, "style-modules");
      for (const slot of ["subtitle", "../escape", "index", "lockdown", "__proto__"]) {
        const source = "export default function Caption() { return null; }\n";
        const forged = { slot, sha256: sha256(source), source } as unknown as ReturnType<typeof styleModule>;
        await expect(stageStyleModules(dir, [forged])).rejects.toThrow("style_module_slot_unknown");
      }
      expect(await readdir(root)).toEqual([]);
    });
  });

  test("a staged module cannot reach the Function constructor", async () => {
    await withTemp(async (root) => {
      const dir = join(root, "style-modules");
      // A key built at run time: the static gate cannot see it, so the bundle must refuse it.
      const hostile = [
        "export default function Caption() {",
        '  const k = ["constr", "uctor"].join("");',
        '  const reached: string[] = [];',
        "  for (const fn of [() => 0, async () => 0, function* () {}, async function* () {}]) {",
        '    try { (fn as any)[k]("return 1")(); reached.push("open"); } catch { reached.push("refused"); }',
        "  }",
        "  return reached;",
        "}",
      ].join("\n");
      await stageStyleModules(dir, [styleModule("caption", hostile)]);
      // A child process: the lockdown is global, and this test runner must keep its constructors.
      const probe = join(root, "probe.ts");
      await writeFile(
        probe,
        [
          'const k = ["constr", "uctor"].join("");',
          'const before = typeof (() => 0)[k]("return 1");',
          `const { STYLE_MODULES } = await import(${JSON.stringify(join(dir, "index.ts"))});`,
          "console.log(JSON.stringify({ before, after: STYLE_MODULES.caption() }));",
        ].join("\n"),
      );
      const child = Bun.spawnSync([process.execPath, probe], { cwd: root });
      expect(child.exitCode).toBe(0);
      expect(JSON.parse(child.stdout.toString().trim())).toEqual({
        before: "function",
        after: ["refused", "refused", "refused", "refused"],
      });
    });
  });
});

describe("engine progress from Remotion", () => {
  test("carries the frame counts against the composition's own length", () => {
    expect(
      engineProgress({ progress: 0.5994, renderedFrames: 862, encodedFrames: 800 }, 1_440),
    ).toEqual({ percent: 60, renderedFrames: 862, encodedFrames: 800, totalFrames: 1_440 });
  });
});
