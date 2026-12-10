/**
 * The seam between this service and Remotion 4's server rendering.
 *
 * Remotion's current sequence is `bundle()` to build a serve URL,
 * `selectComposition()` to resolve the one allowlisted composition against the
 * validated input props, and `renderMedia()` to encode it, with progress and
 * cancellation delivered through `onProgress` and `cancelSignal`. Those shapes
 * stay behind this module so the execution contract never learns them.
 *
 * Assets are not fetched by the renderer: the control plane already staged them
 * inside the job workspace, and that directory is handed to `bundle()` as its
 * public directory, so Remotion serves each one at the static path the shared
 * composition is willing to load.
 */

import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { type RenderStyleModule, STYLE_SLOT_NAMES, styleModuleSha256 } from "./contracts";
import type { EngineProgress, EngineRequest, RenderEngine } from "./server";

/**
 * The one server-owned preset, `standard_vertical_mp4_v1`. Frame geometry comes
 * from the saved document; everything else is fixed here, so no browser input
 * can reach a codec, a bitrate, a browser flag, an output name, or a path.
 */
export const RENDER_PRESET = Object.freeze({
  codec: "h264",
  audioCodec: "aac",
  pixelFormat: "yuv420p",
  imageFormat: "jpeg",
  // AAC is only written when the composition actually has audio.
  enforceAudioTrack: false,
  muted: false,
} as const);

/**
 * The browser every surface renders through.
 *
 * Containers run Chromium without a session bus; this is Remotion's documented
 * Docker setting. The parity harness renders with this too, so what it compares
 * was drawn by the browser production draws with.
 */
export const RENDER_CHROMIUM_OPTIONS = Object.freeze({
  enableMultiProcessOnLinux: true,
  // Spec 5.3 step 5, the origin restriction; it replaces Ruling P. Every request that
  // is not loopback goes to a proxy nothing listens on, so it fails. Chromium bypasses
  // the proxy for loopback by default, which is where the bundle server and its
  // /public assets live. Never add `<-loopback>` to the bypass list.
  flags: Object.freeze({
    "proxy-server": "http://127.0.0.1:9",
    "force-webrtc-ip-handling-policy": "disable_non_proxied_udp",
    "dns-prefetch-disable": true,
    // Remotion adds these two itself and they would cancel the proxy above: drop them.
    "no-proxy-server": false,
    "proxy-bypass-list": false,
  }),
} as const);

/** Where `bundle()` publishes the staged public directory it copied. */
const STATIC_BASE = "/public";

export function assetSourceUrl(relativeName: string): string {
  return `${STATIC_BASE}/${relativeName.slice("assets/".length)}`;
}

/** Whatever names a document and its staged assets: a job, or a release capsule. */
export type StagedComposition = {
  readonly document: Record<string, unknown>;
  readonly assets: readonly { readonly asset_id: string; readonly relative_name: string }[];
};

export type CompositionGeometry = {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationInFrames: number;
};

/**
 * Refuse a composition that is not the one the caller was promised.
 *
 * Shared by the encoder and the parity harness: a still captured at another
 * size or rate is another frame, whoever asked for it.
 */
export function assertCompositionGeometry(
  composition: CompositionGeometry,
  expected: CompositionGeometry,
): void {
  if (
    composition.width !== expected.width ||
    composition.height !== expected.height ||
    composition.fps !== expected.fps ||
    composition.durationInFrames !== expected.durationInFrames
  ) {
    throw new Error("composition geometry does not match the authorized bundle");
  }
}

export function compositionInputProps(bundle: StagedComposition): {
  document: Record<string, unknown>;
  previewSources: Record<string, string>;
} {
  const previewSources: Record<string, string> = {};
  for (const asset of bundle.assets) {
    previewSources[asset.asset_id] = assetSourceUrl(asset.relative_name);
  }
  return { document: bundle.document, previewSources };
}

export type BundlerConfig = Record<string, unknown> & {
  resolve?: { alias?: Record<string, string>; modules?: string[] };
};

export type ResolvedBundlerConfig = Record<string, unknown> & {
  resolve: { alias: Record<string, string>; modules: string[] };
};

const COMPOSITION_SOURCE = resolve(import.meta.dir, "../../packages/remotion-composition/src");
const STYLE_SDK_SOURCE = resolve(import.meta.dir, "../../packages/style-sdk/src");
/** What `@thoth/style-modules` is when no style was staged: no modules at all. */
const NO_STYLE_MODULES = resolve(COMPOSITION_SOURCE, "style-modules-none.ts");
const SERVICE_MODULES = resolve(import.meta.dir, "../node_modules");

/**
 * The only composition this image can render, resolved from the repository it
 * was built from. No setting, bundle field, or request can point elsewhere.
 */
export const COMPOSITION_ENTRY_POINT = resolve(COMPOSITION_SOURCE, "register.tsx");

/**
 * The shared composition ships source only, so the bundler must be told where
 * it lives and where this service's single copy of React and Remotion is.
 */
export function rendererWebpackOverride(
  config: BundlerConfig,
  styleModulesIndex?: string,
): ResolvedBundlerConfig {
  const existing = config.resolve ?? {};
  return {
    ...config,
    resolve: {
      ...existing,
      alias: {
        ...(existing.alias ?? {}),
        "@thoth/remotion-composition": COMPOSITION_SOURCE,
        "@thoth/style-sdk": STYLE_SDK_SOURCE,
        "@thoth/style-modules": styleModulesIndex ?? NO_STYLE_MODULES,
      },
      modules: [...(existing.modules ?? []), SERVICE_MODULES, "node_modules"],
    },
  };
}

/** The staged index `stageStyleModules` writes inside its directory. */
export const STYLE_MODULES_INDEX = "index.ts";

/**
 * Runs before any staged module (the index imports it first): a function's `constructor` key no
 * longer reaches a constructor that compiles strings, for any of the four function kinds. The
 * static gate cannot see a key built at run time, so this is what refuses one (Ruling G(c)).
 */
const LOCKDOWN = `const refuse = function () {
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
export const locked = <T,>(modules: T): T => modules;
`;

/**
 * Write each approved module as `<slot>.tsx` and an index exporting `STYLE_MODULES`, after the
 * lockdown. Only modules whose source still has the sha256 the control plane pinned are written.
 */
export async function stageStyleModules(
  dir: string,
  modules: readonly RenderStyleModule[],
): Promise<string> {
  for (const entry of modules) {
    // The slot names a file in `dir`, so only the closed list is ever written, whoever parsed it.
    if (!(STYLE_SLOT_NAMES as readonly string[]).includes(entry.slot)) {
      throw new Error("style_module_slot_unknown");
    }
    if (styleModuleSha256(entry.source) !== entry.sha256) {
      throw new Error("style_module_hash_mismatch");
    }
  }
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "lockdown.ts"), LOCKDOWN);
  for (const entry of modules) {
    await writeFile(join(dir, `${entry.slot}.tsx`), entry.source);
  }
  const slots = modules.map((entry) => entry.slot);
  const index = join(dir, STYLE_MODULES_INDEX);
  await writeFile(
    index,
    [
      // First, so it is evaluated before any module; `locked` keeps the import from being dropped.
      'import { locked } from "./lockdown";',
      ...slots.map((slot) => `import ${slot} from "./${slot}";`),
      `export const STYLE_MODULES = locked({ ${slots.join(", ")} });`,
      "",
    ].join("\n"),
  );
  return index;
}

/**
 * Build this job's bundle, select the trusted composition, and encode it.
 *
 * Remotion is imported here rather than at module load so the dispatch surface
 * and its tests never pay for the renderer's native binaries.
 */
export function createRemotionEngine(
  options: { enableCaching?: boolean; bundle?: typeof import("@remotion/bundler").bundle } = {},
): RenderEngine {
  return {
    async render(request: EngineRequest): Promise<void> {
      const bundle = options.bundle ?? (await import("@remotion/bundler")).bundle;
      const { renderMedia, renderStill, selectComposition } = await import("@remotion/renderer");

      const serveUrl = await bundle({
        entryPoint: COMPOSITION_ENTRY_POINT,
        outDir: request.outDir,
        publicDir: request.publicDir,
        // Probe renders pass false: the sandbox's HOME is read-only and a probe must not reuse
        // another style's bundle. A styled render never caches either: its alias names the job
        // dir, so each one would leave a new webpack cache that nothing removes.
        enableCaching: request.styleModulesDir === null && (options.enableCaching ?? true),
        // An absolute public path keeps `staticFile()` on one origin, which is
        // the shape the shared composition is willing to load.
        publicPath: "/",
        webpackOverride: ((config: BundlerConfig) =>
          rendererWebpackOverride(
            config,
            request.styleModulesDir === null
              ? undefined
              : join(request.styleModulesDir, STYLE_MODULES_INDEX),
          )) as never,
      });

      const composition = await selectComposition({
        serveUrl,
        id: request.compositionId,
        inputProps: request.inputProps,
      });
      assertCompositionGeometry(composition, request.expected);

      await renderMedia({
        composition,
        serveUrl,
        inputProps: request.inputProps,
        outputLocation: request.outputPath,
        codec: RENDER_PRESET.codec,
        audioCodec: RENDER_PRESET.audioCodec,
        pixelFormat: RENDER_PRESET.pixelFormat,
        imageFormat: RENDER_PRESET.imageFormat,
        enforceAudioTrack: RENDER_PRESET.enforceAudioTrack,
        muted: RENDER_PRESET.muted,
        chromiumOptions: RENDER_CHROMIUM_OPTIONS,
        cancelSignal: toCancelSignal(request.signal),
        onProgress: (update) =>
          request.onProgress(engineProgress(update, composition.durationInFrames)),
        ...(request.scale === undefined ? {} : { scale: request.scale }),
      });

      for (const still of request.stills ?? []) {
        await renderStill({
          composition,
          serveUrl,
          inputProps: request.inputProps,
          output: still.path,
          frame: still.frame,
          imageFormat: "png",
          chromiumOptions: RENDER_CHROMIUM_OPTIONS,
          cancelSignal: toCancelSignal(request.signal),
          ...(request.scale === undefined ? {} : { scale: request.scale }),
        });
      }
    },
  };
}

/** One Remotion progress update, counted against the composition's own length. */
export function engineProgress(
  update: { progress: number; renderedFrames: number; encodedFrames: number },
  totalFrames: number,
): EngineProgress {
  return {
    percent: Math.round(update.progress * 100),
    renderedFrames: update.renderedFrames,
    encodedFrames: update.encodedFrames,
    totalFrames,
  };
}

/** Bridge the platform `AbortSignal` this service owns to Remotion's own token. */
export function toCancelSignal(signal: AbortSignal): (callback: () => void) => void {
  return (callback: () => void) => {
    if (signal.aborted) {
      callback();
      return;
    }
    signal.addEventListener("abort", () => callback(), { once: true });
  };
}
