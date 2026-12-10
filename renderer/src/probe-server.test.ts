import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { isEditDocumentV2 } from "./document-schema";
import {
  PROBE_FIXTURE_DIR,
  PROBE_SCALE,
  PROBE_SECONDS,
  PROBE_STILL_FRAMES,
  PROBE_WALL_SECONDS,
  createProbeHandler,
} from "./probe-server";
import type { EngineRequest, RenderEngine, RendererExecution } from "./server";
import { createFetchHandler, credentialMatches } from "./server";
import { checkPackage } from "./style-gate";

const CREDENTIAL = "probe-credential-value";
const CAPTION = `import { AbsoluteFill } from "@thoth/style-sdk";
import type { CaptionSlotProps } from "@thoth/style-sdk";
export default function Caption({ text }: CaptionSlotProps) {
  return <AbsoluteFill>{text}</AbsoluteFill>;
}
`;
const TYPE_ERROR = `export default function Caption(props: { text: number }) {
  return <div>{props.text.toFixed(1)}</div>;
}
`;
const REFUSED = `export default function Caption() { return <div>{fetch("x") ? 1 : 2}</div>; }\n`;
const MP4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const sha256 = (source: string) => createHash("sha256").update(source, "utf8").digest("hex");
/** The gate without the type check, so the render-path tests do not each spawn tsc. */
const fastCheck = (modules: Record<string, string>) => checkPackage(modules, { typecheck: false });

function post(path: string, body: unknown, credential: string | null = CREDENTIAL): Request {
  return new Request(`http://renderer-sandbox:8080${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(credential === null ? {} : { Authorization: `Bearer ${credential}` }),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** An engine that writes a clip and every still it was asked for, as Remotion would. */
function fakeEngine(options: { hang?: boolean; fail?: boolean; gate?: Promise<void> } = {}) {
  const requests: EngineRequest[] = [];
  const staged: string[][] = [];
  const engine: RenderEngine = {
    async render(request) {
      requests.push(request);
      const dir = request.styleModulesDir!;
      staged.push(existsSync(dir) ? (await Array.fromAsync(new Bun.Glob("*").scan(dir))).sort() : []);
      if (options.gate) await options.gate;
      if (options.hang) {
        // Remotion honours its cancel signal; a hanging page ends when the browser is closed.
        await new Promise<void>((_, reject) =>
          request.signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true }),
        );
      }
      if (options.fail) throw new Error("/tmp/secret/path exploded");
      await writeFile(request.outputPath, MP4);
      for (const still of request.stills ?? []) await writeFile(still.path, PNG);
    },
  };
  return { engine, requests, staged };
}

describe("the probe fixture", () => {
  test("is a valid document as long as the probe, with every still inside it", async () => {
    const document = JSON.parse(await readFile(join(PROBE_FIXTURE_DIR, "document.json"), "utf8"));
    expect(isEditDocumentV2(document)).toBe(true);
    expect(document.canvas.duration_in_frames).toBe(PROBE_SECONDS * document.canvas.fps);
    expect(document.canvas.width * PROBE_SCALE).toBe(540);
    for (const frame of PROBE_STILL_FRAMES) expect(frame).toBeLessThan(document.canvas.duration_in_frames);

    const videos = document.clips.filter((clip: { kind: string }) => clip.kind === "video");
    expect(videos.length).toBeGreaterThanOrEqual(3);
    const starts = new Set(videos.map((clip: { from_frame: number }) => clip.from_frame));
    const cuts = videos.filter(
      (clip: { from_frame: number; duration_in_frames: number }) => starts.has(clip.from_frame + clip.duration_in_frames),
    );
    expect(cuts.length).toBeGreaterThanOrEqual(2);
    for (const ref of document.asset_refs) {
      if (ref.kind !== "audio") expect(existsSync(join(PROBE_FIXTURE_DIR, "assets", fileOf(ref.asset_id)))).toBe(true);
    }
  });
});

function fileOf(assetId: string): string {
  return { asset_image: "image.png", asset_video: "video.mp4", asset_landscape: "landscape.mp4", asset_audio: "audio.wav" }[
    assetId
  ]!;
}

describe("the probe image", () => {
  test("the service loads no package source at run time, where no node_modules sits beside it", async () => {
    // In the image the packages live in /opt/thoth/packages, beside no node_modules, so a
    // package file that imports `remotion` cannot be loaded by the service itself.
    const transpiler = new Bun.Transpiler({ loader: "tsx" });
    const seen = new Set<string>();
    const stranded: string[] = [];
    const visit = async (file: string, inPackage: boolean): Promise<void> => {
      if (seen.has(file) || !/\.tsx?$/.test(file)) return;
      seen.add(file);
      for (const { path } of transpiler.scanImports(await Bun.file(file).text())) {
        const local = path.startsWith(".") || path.startsWith("@thoth/");
        if (!local) {
          if (inPackage && !path.startsWith("node:")) stranded.push(`${file} -> ${path}`);
          continue;
        }
        const resolved = Bun.resolveSync(path, dirname(file));
        await visit(resolved, inPackage || resolved.includes(`${join("packages", "")}`));
      }
    };
    await visit(join(import.meta.dir, "server.ts"), false);
    await visit(join(import.meta.dir, "probe-server.ts"), false);
    expect(stranded).toEqual([]);
    expect([...seen].some((file) => file.endsWith("style-gate.ts"))).toBe(true);
  });
});

describe("the probe surface", () => {
  test("probe refuses without the credential", async () => {
    const { engine, requests } = fakeEngine();
    const handle = createProbeHandler({ credential: CREDENTIAL, engine, check: fastCheck });
    for (const path of ["/probe", "/check"]) {
      for (const credential of [null, "", "wrong-credential-value", `${CREDENTIAL}x`]) {
        const response = await handle(post(path, { modules: { caption: CAPTION } }, credential));
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ code: "renderer_unauthorized" });
      }
    }
    expect(requests).toHaveLength(0);
  });

  test("an empty configured credential refuses every request, even an empty one", async () => {
    expect(credentialMatches("", "")).toBe(false);
    const { engine, requests } = fakeEngine();
    const handle = createProbeHandler({ credential: "", engine, check: fastCheck });
    for (const credential of ["", "anything"]) {
      const response = await handle(post("/probe", { modules: { caption: CAPTION } }, credential));
      expect(response.status).toBe(401);
    }
    expect(requests).toHaveLength(0);
  });

  test("check answers each slot's gate result, type check included", async () => {
    const { engine, requests } = fakeEngine();
    const handle = createProbeHandler({ credential: CREDENTIAL, engine });
    const response = await handle(post("/check", { modules: { caption: CAPTION, heading: TYPE_ERROR } }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.caption.ok).toBe(true);
    expect(body.caption.sha256).toBe(sha256(CAPTION));
    expect(body.caption.previewJs).toContain("__exports.default");
    expect(body.heading.ok).toBe(false);
    expect(body.heading.errors.map((error: { rule: string }) => error.rule)).toContain("type_error");
    expect(requests).toHaveLength(0);
  });

  test("refuses a request that is not exactly a map of known slots to bounded sources", async () => {
    const { engine, requests } = fakeEngine();
    const handle = createProbeHandler({ credential: CREDENTIAL, engine, check: fastCheck });
    const invalid: unknown[] = [
      "not json",
      [],
      {},
      { modules: {} },
      { modules: [] },
      { modules: { caption: CAPTION }, extra: true },
      { modules: { caption: CAPTION }, sha256: { caption: sha256(CAPTION) } },
      { modules: { subtitle: CAPTION } },
      // Raw JSON, so `__proto__` arrives as an own key rather than a prototype.
      `{"modules":{"__proto__":${JSON.stringify(CAPTION)}}}`,
      `{"modules":{"caption":${JSON.stringify(CAPTION)}},"__proto__":{}}`,
      { modules: { caption: 42 } },
      { modules: { caption: "x".repeat(20_001) } },
      {
        modules: {
          caption: "a".repeat(19_000),
          heading: "a".repeat(19_000),
          emphasis: "a".repeat(19_000),
          transition: "a".repeat(19_000),
          background: "a".repeat(5_000),
        },
      },
    ];
    for (const path of ["/probe", "/check"]) {
      for (const body of invalid) {
        const response = await handle(post(path, body));
        expect(response.status).toBe(422);
        expect(await response.json()).toEqual({ code: "probe_request_invalid" });
      }
    }
    expect(requests).toHaveLength(0);
  });

  test("probe gates first and never renders a refused module", async () => {
    const { engine, requests } = fakeEngine();
    const handle = createProbeHandler({ credential: CREDENTIAL, engine, check: fastCheck });
    const response = await handle(post("/probe", { modules: { caption: CAPTION, heading: REFUSED } }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.gate.caption.ok).toBe(true);
    expect(body.gate.heading.errors.map((error: { rule: string }) => error.rule)).toContain("forbidden_global");
    expect(requests).toHaveLength(0);
  });

  test("probe renders the fixture with the modules and returns clip and stills", async () => {
    const { engine, requests, staged } = fakeEngine();
    const handle = createProbeHandler({ credential: CREDENTIAL, engine, check: fastCheck });
    const response = await handle(post("/probe", { modules: { caption: CAPTION } }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["clip_mp4_base64", "ok", "sha256", "stills_png_base64"]);
    expect(body.ok).toBe(true);
    expect(body.sha256).toEqual({ caption: sha256(CAPTION) });
    expect(new Uint8Array(Buffer.from(body.clip_mp4_base64, "base64"))).toEqual(MP4);
    expect(body.stills_png_base64).toHaveLength(PROBE_STILL_FRAMES.length);
    for (const still of body.stills_png_base64) expect(new Uint8Array(Buffer.from(still, "base64"))).toEqual(PNG);

    const [request] = requests;
    expect(request!.compositionId).toBe("advanced-timeline-v1");
    expect(request!.publicDir).toBe(join(PROBE_FIXTURE_DIR, "assets"));
    expect(request!.scale).toBe(PROBE_SCALE);
    expect(request!.stills!.map((still) => still.frame)).toEqual([...PROBE_STILL_FRAMES]);
    const props = request!.inputProps as { document: { document_id: string }; previewSources: Record<string, string> };
    expect(props.document.document_id).toBe("doc_style_probe_v1");
    expect(props.previewSources.asset_landscape).toBe("/public/landscape.mp4");
    expect(staged[0]).toEqual(["caption.tsx", "index.ts", "lockdown.ts"]);

    // Every file the probe wrote lived under one per-probe directory, and it is gone now.
    const root = dirname(request!.outputPath);
    expect(request!.styleModulesDir!.startsWith(root)).toBe(true);
    expect(request!.outDir.startsWith(root)).toBe(true);
    for (const still of request!.stills!) expect(still.path.startsWith(root)).toBe(true);
    expect(existsSync(root)).toBe(false);
  });

  test("a failed render answers a fixed code and leaves nothing behind", async () => {
    const { engine, requests } = fakeEngine({ fail: true });
    const handle = createProbeHandler({ credential: CREDENTIAL, engine, check: fastCheck });
    const response = await handle(post("/probe", { modules: { caption: CAPTION } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: false, error: "probe_render_failed" });
    expect(existsSync(dirname(requests[0]!.outputPath))).toBe(false);
  });

  test("a hanging render is cancelled at the wall limit and the next probe still runs", async () => {
    expect(PROBE_WALL_SECONDS).toBe(120);
    const hanging = fakeEngine({ hang: true });
    let engine: RenderEngine = hanging.engine;
    const handle = createProbeHandler({
      credential: CREDENTIAL,
      engine: { render: (request) => engine.render(request) },
      check: fastCheck,
      wallSeconds: 0.05,
    });
    const timedOut = await handle(post("/probe", { modules: { caption: CAPTION } }));
    expect(timedOut.status).toBe(200);
    expect(await timedOut.json()).toEqual({ ok: false, error: "probe_timeout" });
    expect(hanging.requests[0]!.signal.aborted).toBe(true);
    expect(existsSync(dirname(hanging.requests[0]!.outputPath))).toBe(false);

    const healthy = fakeEngine();
    engine = healthy.engine;
    const next = await handle(post("/probe", { modules: { caption: CAPTION } }));
    expect((await next.json()).ok).toBe(true);
  });

  test("a second concurrent probe gets probe_busy", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { engine, requests } = fakeEngine({ gate });
    const handle = createProbeHandler({ credential: CREDENTIAL, engine, check: fastCheck });
    const first = handle(post("/probe", { modules: { caption: CAPTION } }));
    while (requests.length === 0) await Bun.sleep(5);

    const second = await handle(post("/probe", { modules: { caption: CAPTION } }));
    expect(second.status).toBe(429);
    expect(await second.json()).toEqual({ code: "probe_busy" });

    release();
    expect((await (await first).json()).ok).toBe(true);
    expect(requests).toHaveLength(1);
  });

  test("a check waits its turn too: one request at a time, whichever route", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { engine, requests } = fakeEngine({ gate });
    let checks = 0;
    let releaseCheck = () => {};
    const checking = new Promise<void>((resolve) => {
      releaseCheck = resolve;
    });
    const handle = createProbeHandler({
      credential: CREDENTIAL,
      engine,
      check: async (modules) => {
        checks += 1;
        // The probe's own gate passes at once; a /check holds until released.
        if (checks > 1) await checking;
        return fastCheck(modules);
      },
    });

    const probing = handle(post("/probe", { modules: { caption: CAPTION } }));
    while (requests.length === 0) await Bun.sleep(5);
    const duringProbe = await handle(post("/check", { modules: { caption: CAPTION } }));
    expect(duringProbe.status).toBe(429);
    expect(await duringProbe.json()).toEqual({ code: "probe_busy" });
    release();
    expect((await (await probing).json()).ok).toBe(true);

    const first = handle(post("/check", { modules: { caption: CAPTION } }));
    while (checks < 2) await Bun.sleep(5);
    for (const path of ["/check", "/probe"]) {
      const response = await handle(post(path, { modules: { caption: CAPTION } }));
      expect(response.status).toBe(429);
    }
    releaseCheck();
    expect((await first).status).toBe(200);
    expect(requests).toHaveLength(1);
  });

  test("a gate that throws answers a fixed code, and its detail stays on the server", async () => {
    const logged: string[] = [];
    const { engine, requests } = fakeEngine();
    const handle = createProbeHandler({
      credential: CREDENTIAL,
      engine,
      check: async () => {
        throw new Error("EMFILE: too many open files, open '/opt/thoth/renderer/src/style-gate.ts'");
      },
      log: (code, error) => logged.push(`${code} ${String(error)}`),
    });
    for (const [path, code] of [
      ["/check", "probe_check_failed"],
      ["/probe", "probe_gate_failed"],
    ] as const) {
      const response = await handle(post(path, { modules: { caption: CAPTION } }));
      expect(response.status).toBe(500);
      expect(response.headers.get("Content-Type")).toBe("application/json");
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ ok: false, error: code });
      expect(text).not.toContain("/opt/");
      expect(text).not.toContain("EMFILE");
    }
    expect(logged).toHaveLength(2);
    expect(logged[0]).toStartWith("probe_check_failed Error: EMFILE");
    expect(logged[1]).toStartWith("probe_gate_failed Error: EMFILE");
    // The second answered 500, not 429: a failed check gives its slot back.
    expect(requests).toHaveLength(0);
  });

  test("neither server ever serves Bun's development error page", async () => {
    // That page carries source and paths; both servers must opt out of it explicitly.
    for (const file of ["probe-server.ts", "server.ts"]) {
      const source = await Bun.file(new URL(`./${file}`, import.meta.url)).text();
      const serve = source.slice(source.indexOf("Bun.serve({"));
      expect(serve.slice(0, serve.indexOf("});"))).toContain("development: false");
    }
  });

  test("probe mode serves no render dispatch routes", async () => {
    const { engine, requests } = fakeEngine();
    const handle = createProbeHandler({ credential: CREDENTIAL, engine, check: fastCheck });
    for (const path of ["/internal/render-jobs/rj_001/start", "/internal/render-jobs/rj_001/cancel"]) {
      const response = await handle(post(path, { dispatch_id: "dsp_001" }));
      expect(response.status).toBe(404);
    }
    const health = await handle(
      new Request("http://renderer-sandbox:8080/health", { headers: { Authorization: `Bearer ${CREDENTIAL}` } }),
    );
    expect(health.status).toBe(200);
    expect(requests).toHaveLength(0);
  });

  test("render mode serves no probe or check routes", async () => {
    const started: string[] = [];
    const execution: RendererExecution = {
      start: async (job) => {
        started.push(job);
      },
      cancel: async () => {},
      status: () => ({ active: null }),
      whenIdle: async () => {},
    };
    const handle = createFetchHandler(execution, CREDENTIAL);
    for (const path of ["/probe", "/check"]) {
      const response = await handle(post(path, { modules: { caption: CAPTION } }));
      expect(response.status).toBe(404);
    }
    expect(started).toHaveLength(0);
  });
});
