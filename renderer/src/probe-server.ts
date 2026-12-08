/**
 * The style probe (plan 2026-12-08, Task 5): this renderer image, started with
 * `THOTH_RENDERER_MODE=probe`, on a network with no egress.
 *
 * `/check` runs the static gate over a style's slot modules. `/probe` gates them too, then
 * renders a short fixture with them staged and answers the clip and a few stills, so a person can
 * judge the modules before approving them. It serves nothing else: no render job routes, and no
 * file outside one per-probe temporary directory, which is removed once the answer is built.
 *
 * Every reply is a fixed code or a gate result. A path, a stream or an exception message never
 * leaves this module.
 */

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { ProbeConfig } from "./config";
import { STYLE_SLOT_NAMES, TRUSTED_COMPOSITION_ID } from "./contracts";
import { compositionInputProps, createRemotionEngine, stageStyleModules } from "./remotion-adapter";
import { type RenderEngine, isAuthorized, json } from "./server";
import { type GateResult, MODULE_MAX_BYTES, PACKAGE_MAX_BYTES, checkPackage } from "./style-gate";

type SlotName = (typeof STYLE_SLOT_NAMES)[number];

export const PROBE_SECONDS = 6;
/** The fixture is 1080 wide; the probe draws it 540 wide. */
export const PROBE_SCALE = 0.5;
/** Placed against the fixture's cuts at 56 and 144: 52 and 140 sit inside each cut's out window. */
export const PROBE_STILL_FRAMES = [12, 30, 52, 90, 140] as const;
export const PROBE_WALL_SECONDS = 120;
/** How long a timed-out probe waits for its render to stop before answering anyway. */
const CANCEL_GRACE_MS = 15_000;
/** A JSON string escape can grow a source sixfold (`\u0000`), so the body cap allows for it. */
export const PROBE_BODY_MAX_BYTES = 6 * PACKAGE_MAX_BYTES + 1024;

export const PROBE_FIXTURE_DIR = resolve(import.meta.dir, "../../packages/remotion-composition/probes/style-probe-v1");
const FIXTURE_ASSETS = [
  { asset_id: "asset_image", relative_name: "assets/image.png" },
  { asset_id: "asset_video", relative_name: "assets/video.mp4" },
  { asset_id: "asset_audio", relative_name: "assets/audio.wav" },
  { asset_id: "asset_landscape", relative_name: "assets/landscape.mp4" },
] as const;

type Modules = Partial<Record<SlotName, string>>;
type Check = (modules: Record<string, string>) => Promise<Record<string, GateResult>>;

export type ProbeDeps = {
  readonly credential: string;
  readonly engine: RenderEngine;
  /** The gate; the default runs it with the type check. */
  readonly check?: Check;
  readonly wallSeconds?: number;
  /** Where a failure's detail goes: the server's own stream, never a reply. */
  readonly log?: (code: ProbeFailure, error: unknown) => void;
};

export type ProbeFailure = "probe_check_failed" | "probe_gate_failed" | "probe_render_failed";

const INVALID = { code: "probe_request_invalid" } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Exactly `{ modules: { <slot>: <source> } }`: known slots, string sources, within the gate's caps. */
async function parseModules(request: Request): Promise<Modules | null> {
  let body: unknown;
  try {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > PROBE_BODY_MAX_BYTES) return null;
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(body) || Object.keys(body).length !== 1 || !isRecord(body.modules)) return null;
  const entries = Object.entries(body.modules);
  if (entries.length === 0) return null;
  let total = 0;
  for (const [slot, source] of entries) {
    if (!(STYLE_SLOT_NAMES as readonly string[]).includes(slot) || typeof source !== "string") return null;
    const bytes = Buffer.byteLength(source, "utf8");
    if (bytes > MODULE_MAX_BYTES) return null;
    total += bytes;
  }
  return total > PACKAGE_MAX_BYTES ? null : (Object.fromEntries(entries) as Modules);
}

export function createProbeHandler(deps: ProbeDeps): (request: Request) => Promise<Response> {
  const check: Check = deps.check ?? ((modules) => checkPackage(modules));
  const wallMs = (deps.wallSeconds ?? PROBE_WALL_SECONDS) * 1000;
  const log = deps.log ?? ((code: ProbeFailure, error: unknown) => console.error(`probe_degraded ${code}`, error));
  let busy = false;

  /** Stage the modules, render the fixture, and read back what it drew; the directory always goes. */
  async function renderFixture(
    dir: string,
    modules: Modules,
    sha256: Record<string, string>,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    try {
      const styleModulesDir = join(dir, "style-modules");
      await stageStyleModules(
        styleModulesDir,
        Object.entries(modules).map(([slot, source]) => ({ slot: slot as SlotName, sha256: sha256[slot]!, source })),
      );
      const document = JSON.parse(await readFile(join(PROBE_FIXTURE_DIR, "document.json"), "utf8"));
      const { canvas } = document;
      const stills = PROBE_STILL_FRAMES.map((frame) => ({ frame, path: join(dir, `still-${frame}.png`) }));
      const outputPath = join(dir, "clip.mp4");
      await deps.engine.render({
        outDir: join(dir, "bundle"),
        publicDir: join(PROBE_FIXTURE_DIR, "assets"),
        outputPath,
        compositionId: TRUSTED_COMPOSITION_ID,
        inputProps: compositionInputProps({ document, assets: FIXTURE_ASSETS }),
        styleModulesDir,
        expected: {
          width: canvas.width,
          height: canvas.height,
          fps: canvas.fps,
          durationInFrames: canvas.duration_in_frames,
          hasAudio: true,
        },
        onProgress: () => {},
        signal,
        scale: PROBE_SCALE,
        stills,
      });
      return {
        ok: true,
        sha256,
        clip_mp4_base64: (await readFile(outputPath)).toString("base64"),
        stills_png_base64: await Promise.all(stills.map(async (still) => (await readFile(still.path)).toString("base64"))),
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Answers at the wall limit; the slot stays taken until the render has really stopped. */
  async function probe(modules: Modules, release: (after: Promise<unknown>) => void): Promise<Response> {
    let gate: Record<string, GateResult>;
    try {
      gate = await check(modules as Record<string, string>);
    } catch (error) {
      log("probe_gate_failed", error);
      return json(500, { ok: false, error: "probe_gate_failed" });
    }
    if (Object.values(gate).some((result) => !result.ok)) return json(200, { ok: false, gate });
    const sha256 = Object.fromEntries(
      Object.entries(gate).map(([slot, result]) => [slot, (result as { sha256: string }).sha256]),
    );

    const controller = new AbortController();
    const dir = await mkdtemp(join(tmpdir(), "thoth-probe-"));
    const rendering = renderFixture(dir, modules, sha256, controller.signal);
    const stopped = rendering.then(
      () => undefined,
      () => undefined,
    );
    release(stopped);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const wall = new Promise<"timeout">((done) => {
      timer = setTimeout(() => done("timeout"), wallMs);
    });
    try {
      const outcome = await Promise.race([rendering.catch(() => "failed" as const), wall]);
      if (outcome === "timeout") {
        controller.abort();
        // ponytail: a render that ignores its cancel keeps the slot (probe_busy) until it ends;
        // restart the container if that is ever seen.
        await Promise.race([stopped, Bun.sleep(CANCEL_GRACE_MS)]);
        return json(200, { ok: false, error: "probe_timeout" });
      }
      if (outcome === "failed") return json(200, { ok: false, error: "probe_render_failed" });
      return json(200, outcome);
    } finally {
      clearTimeout(timer);
    }
  }

  return async (request: Request): Promise<Response> => {
    if (!isAuthorized(request, deps.credential)) return json(401, { code: "renderer_unauthorized" });
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/health") return json(200, { status: "ok" });
    if (request.method !== "POST" || (pathname !== "/check" && pathname !== "/probe")) {
      return json(404, { code: "renderer_route_unknown" });
    }

    // One request at a time, checks included, so concurrent type checks cannot pile up. Taken
    // before the first await, so two requests can never both pass this line.
    if (busy) return json(429, { code: "probe_busy" });
    busy = true;
    let rendering = false;
    try {
      const modules = await parseModules(request);
      if (!modules) return json(422, INVALID);
      if (pathname === "/check") {
        try {
          return json(200, await check(modules as Record<string, string>));
        } catch (error) {
          log("probe_check_failed", error);
          return json(500, { ok: false, error: "probe_check_failed" });
        }
      }
      return await probe(modules, (stopped) => {
        // From here the render owns the slot, and frees it when it has really stopped.
        rendering = true;
        void stopped.finally(() => {
          busy = false;
        });
      });
    } catch (error) {
      log("probe_render_failed", error);
      return json(200, { ok: false, error: "probe_render_failed" });
    } finally {
      if (!rendering) busy = false;
    }
  };
}

export function startProbeServer(config: ProbeConfig): void {
  Bun.serve({
    port: config.port,
    // Reachable only on the renderers' internal network, never published.
    hostname: "0.0.0.0",
    maxRequestBodySize: PROBE_BODY_MAX_BYTES,
    // A probe answers only when it is done; Bun's default 10 s idle limit would cut it off.
    idleTimeout: 255,
    // Never Bun's development error page, which carries source and paths.
    development: false,
    fetch: createProbeHandler({
      credential: config.credential,
      engine: createRemotionEngine({ enableCaching: false }),
    }),
  });
}
