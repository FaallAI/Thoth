import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ArtifactUnavailable } from "./artifact-root";
import type { RendererConfig } from "./config";
import { testBundle } from "./bundle-test-fixtures";
import { ControlPlaneRejected, ControlPlaneUnavailable } from "./control-plane-client";
import { RenderBundleInvalid } from "./contracts";
import {
  type EngineProgress,
  type EngineRequest,
  type RenderEvent,
  createExecution,
  createFetchHandler,
  credentialMatches,
} from "./server";

const CREDENTIAL = "internal-credential-value";

const CONFIG: RendererConfig = {
  port: 8080,
  credential: CREDENTIAL,
  controlPlaneUrl: "http://api:8000",
  artifactRoot: "/srv/artifacts",
  rendererVersion: "remotion-4.0.548",
  deadlineSeconds: 900,
};

const FACTS = {
  media_type: "video/mp4",
  size_bytes: 2048,
  checksum: `sha256:${"b".repeat(64)}`,
  codec: "h264",
  width: 1080,
  height: 1920,
  fps: 30,
  duration_seconds: 10,
  has_audio: false,
} as const;

type Harness = ReturnType<typeof harness>;

function harness(
  options: {
    /** The claims a restarted renderer inherits from the process before it. */
    claims?: Set<string>;
    claimError?: Error;
    /** Holds claimDispatch open so a test can act while the claim is pending. */
    pauseClaim?: boolean;
    bundle?: unknown;
    bundleError?: Error;
    assetError?: Error;
    outputError?: Error;
    publishError?: Error;
    removeError?: Error;
    fetchAssetError?: Error;
    uploadError?: Error;
    render?: (request: EngineRequest) => Promise<void>;
    config?: Partial<RendererConfig>;
    /** A control plane from before the frame facts: it refuses their fields with 422. */
    olderControlPlane?: boolean;
    /** The execution's clock; the default never moves. */
    now?: () => Date;
    /** A real directory for the job's temporary files, for tests that stage style modules. */
    tempRoot?: string;
  } = {},
) {
  const events: RenderEvent[] = [];
  const removed: string[] = [];
  const requests: EngineRequest[] = [];
  const fetches: string[] = [];
  const warnings: string[] = [];
  /** The media steps in the order the execution took them. */
  const trace: string[] = [];
  // The artifact root outlives any one renderer process, so the claims a test
  // hands in are the ones already on disk when this execution is created.
  const claims = options.claims ?? new Set<string>();
  /** The dispatch the control plane currently has this job bound to. */
  let bound = "dsp_001";
  let release = () => {};
  const finished = new Promise<void>((resolve) => {
    release = resolve;
  });
  let begin = () => {};
  /** Resolves once the engine has actually been handed a render to run. */
  const started = new Promise<void>((resolve) => {
    begin = resolve;
  });
  let enterClaim = () => {};
  /** Resolves once claimDispatch has actually been entered, never before. */
  const claiming = new Promise<void>((resolve) => {
    enterClaim = resolve;
  });
  let releaseClaim = () => {};
  const claimReleased = new Promise<void>((resolve) => {
    releaseClaim = resolve;
  });

  const execution = createExecution({
    config: { ...CONFIG, ...options.config },
    now: options.now ?? (() => new Date("2026-09-20T10:00:00.000Z")),
    warn: (code: string) => {
      warnings.push(code);
    },
    client: {
      fetchBundle: async (renderJobId: string) => {
        fetches.push(renderJobId);
        if (options.bundleError) {
          throw options.bundleError;
        }
        // The control plane serves each bundle from the job's own route.
        return options.bundle ?? testBundle({ render_job_id: renderJobId, dispatch_id: bound });
      },
      fetchAsset: async (_job: string, assetId: string, signal?: AbortSignal) => {
        trace.push(`fetch:${assetId}`);
        if (signal) {
          trace.push("fetch-signal");
        }
        if (options.fetchAssetError) {
          throw options.fetchAssetError;
        }
        return new Response("asset").body!;
      },
      uploadOutput: async (job: string, path: string, signal?: AbortSignal) => {
        trace.push(`upload:${job}:${path}`);
        if (signal) {
          trace.push("upload-signal");
        }
        if (options.uploadError) {
          throw options.uploadError;
        }
      },
      publishEvent: async (event: RenderEvent) => {
        trace.push(`event:${event.status}`);
        if (options.publishError) {
          throw options.publishError;
        }
        if (options.olderControlPlane && PROGRESS_FACTS.some((field) => field in event)) {
          throw new ControlPlaneRejected();
        }
        events.push(event);
      },
    },
    artifacts: {
      claimDispatch: async (job: string, dispatch: string) => {
        enterClaim();
        if (options.pauseClaim) {
          await claimReleased;
        }
        if (options.claimError) {
          throw options.claimError;
        }
        const key = `${job}\u0000${dispatch}`;
        if (claims.has(key)) {
          return "replay" as const;
        }
        claims.add(key);
        return "claimed" as const;
      },
      prepare: async () => {},
      receiveAsset: async (_job: string, asset: { asset_id: string }) => {
        trace.push(`receive:${asset.asset_id}`);
      },
      removeAssets: async (job: string) => {
        trace.push(`remove-assets:${job}`);
      },
      verifyStagedAssets: async () => {
        trace.push("verify");
        if (options.assetError) {
          throw options.assetError;
        }
      },
      assetsDirectory: (job: string) => `/srv/artifacts/work/${job}/assets`,
      bundleDirectory: (job: string) => `${options.tempRoot ?? "/srv/artifacts/temp"}/${job}/bundle`,
      temporaryOutput: (job: string) => `/srv/artifacts/temp/${job}/output.mp4`,
      removeTemporaryOutput: async (job: string) => {
        if (options.removeError) {
          throw options.removeError;
        }
        removed.push(job);
      },
      verifyTemporaryOutput: async () => {
        if (options.outputError) {
          throw options.outputError;
        }
        return FACTS;
      },
    },
    engine: {
      render: async (request: EngineRequest) => {
        requests.push(request);
        begin();
        if (options.render) {
          await options.render(request);
        }
      },
    },
  });

  return {
    events,
    removed,
    trace,
    requests,
    fetches,
    warnings,
    execution,
    finished,
    release,
    started,
    claiming,
    releaseClaim,
    bindTo: (dispatchId: string) => {
      bound = dispatchId;
    },
  };
}

const PROGRESS_FACTS = ["render_stage", "rendered_frames", "encoded_frames", "total_frames"];

/** A clock a test moves by hand, starting at a fixed instant. */
function steppingClock() {
  const start = Date.parse("2026-09-20T10:00:00.000Z");
  let offset = 0;
  return {
    now: () => new Date(start + offset),
    advance: (ms: number) => {
      offset += ms;
    },
    set: (ms: number) => {
      offset = ms;
    },
  };
}

function frames(percent: number, rendered: number, encoded: number): EngineProgress {
  return { percent, renderedFrames: rendered, encodedFrames: encoded, totalFrames: 1_000 };
}

async function run(subject: Harness, job = "rj_001", dispatch = "dsp_001"): Promise<void> {
  subject.bindTo(dispatch);
  await subject.execution.start(job, dispatch);
  await subject.execution.whenIdle();
}

function statuses(subject: Harness): string[] {
  return subject.events.map((event) => event.status);
}

describe("the one-slot renderer execution", () => {
  test("reports one monotonic sequence from preparing to completed", async () => {
    const subject = harness();
    await run(subject);

    expect(statuses(subject)).toEqual(["preparing", "rendering", "finalizing", "completed"]);
    expect(subject.events.map((event) => event.sequence)).toEqual([1, 2, 3, 4]);
    for (const event of subject.events) {
      expect(event.render_job_id).toBe("rj_001");
      expect(event.dispatch_id).toBe("dsp_001");
    }
  });

  test("publishes validated output facts and never a path", async () => {
    const subject = harness();
    await run(subject);

    const completed = subject.events.at(-1)!;
    expect(completed.output).toEqual(FACTS);
    expect(JSON.stringify(completed)).not.toContain("/srv/artifacts");
    expect(Object.keys(completed)).not.toContain("output_relative_path");
  });

  test("renders the trusted composition from the bundle it fetched", async () => {
    const subject = harness();
    await run(subject);

    expect(subject.requests).toHaveLength(1);
    const request = subject.requests[0]!;
    expect(request.compositionId).toBe("advanced-timeline-v1");
    expect(request.outputPath).toBe("/srv/artifacts/temp/rj_001/output.mp4");
    expect(request.publicDir).toBe("/srv/artifacts/work/rj_001/assets");
    expect(request.outDir).toBe("/srv/artifacts/temp/rj_001/bundle");
    // The entry point is the repository's own composition, not a dispatch input.
    expect(Object.keys(request)).not.toContain("entryPoint");
    expect(request.expected).toEqual({
      width: 1080,
      height: 1920,
      fps: 30,
      durationInFrames: 300,
      // The fixture plays a video asset that carries audio.
      hasAudio: true,
    });
  });

  test("reports bounded progress that never moves backwards", async () => {
    const clock = steppingClock();
    const subject = harness({
      now: clock.now,
      render: async (request) => {
        for (const percent of [40, 10, 41, 90, 500]) {
          clock.advance(1_000);
          request.onProgress(frames(percent, 0, 0));
        }
      },
    });
    await run(subject);

    const progress = subject.events
      .filter((event) => event.status === "rendering")
      .map((event) => event.progress_percent);
    expect(progress).toEqual([0, 40, 41, 90]);
  });

  test("reports frames and the render stage at most once a second", async () => {
    const clock = steppingClock();
    const subject = harness({
      now: clock.now,
      render: async (request) => {
        const at = (ms: number, update: EngineProgress) => {
          clock.set(ms);
          request.onProgress(update);
        };
        at(500, frames(10, 100, 80)); // under a second since the last report
        at(1_200, frames(20, 200, 180));
        at(1_500, frames(60, 1_000, 500)); // every frame rendered: encoding starts
        at(1_800, frames(70, 1_000, 700)); // under a second, same stage
        at(1_900, frames(100, 1_000, 1_000)); // done is always reported
      },
    });
    await run(subject);

    const reported = subject.events.map((event) => [
      event.status,
      event.render_stage,
      event.progress_percent,
      event.rendered_frames,
      event.encoded_frames,
      event.total_frames,
    ]);
    expect(reported).toEqual([
      ["preparing", "preparing", undefined, undefined, undefined, undefined],
      ["rendering", "rendering", 0, undefined, undefined, undefined],
      ["rendering", "rendering", 20, 200, 180, 1_000],
      ["rendering", "encoding", 60, 1_000, 500, 1_000],
      ["rendering", "encoding", 100, 1_000, 1_000, 1_000],
      ["finalizing", "uploading", undefined, undefined, undefined, undefined],
      ["completed", undefined, undefined, undefined, undefined, undefined],
    ]);
  });

  test("an older control plane still gets every status, without the frame facts", async () => {
    const clock = steppingClock();
    const subject = harness({
      olderControlPlane: true,
      now: clock.now,
      render: async (request) => {
        clock.advance(1_000);
        request.onProgress(frames(50, 500, 400));
        clock.advance(1_000);
        request.onProgress(frames(100, 1_000, 1_000));
      },
    });
    await run(subject);

    expect(statuses(subject)).toEqual([
      "preparing",
      "rendering",
      "rendering",
      "rendering",
      "finalizing",
      "completed",
    ]);
    expect(subject.events.map((event) => event.progress_percent)).toEqual([
      undefined,
      0,
      50,
      100,
      undefined,
      undefined,
    ]);
    for (const event of subject.events) {
      expect(PROGRESS_FACTS.filter((field) => field in event)).toEqual([]);
    }
    expect(subject.warnings).toEqual([]);
  });

  test("turns each failure into its own fixed code and leaves no partial output", async () => {
    const bundleFailure = harness({ bundleError: new RenderBundleInvalid() });
    await run(bundleFailure);
    expect(statuses(bundleFailure).at(-1)).toBe("failed");
    expect(bundleFailure.events.at(-1)!.failure_code).toBe("render_bundle_invalid");
    expect(bundleFailure.removed).toContain("rj_001");

    const assetFailure = harness({ assetError: new ArtifactUnavailable() });
    await run(assetFailure);
    expect(statuses(assetFailure).at(-1)).toBe("failed");
    expect(assetFailure.events.at(-1)!.failure_code).toBe("render_asset_unavailable");
    expect(assetFailure.removed).toContain("rj_001");
  });

  test("maps an engine failure and an invalid output to their own codes", async () => {
    const engineFailure = harness({
      render: async () => {
        throw new Error("chrome crashed at /usr/lib/chromium with code 139");
      },
    });
    await run(engineFailure);
    expect(engineFailure.events.at(-1)!.failure_code).toBe("render_engine_failed");
    expect(JSON.stringify(engineFailure.events)).not.toContain("chromium");

    const badOutput = harness({ outputError: new ArtifactUnavailable() });
    await run(badOutput);
    expect(badOutput.events.at(-1)!.failure_code).toBe("render_output_invalid");
    expect(badOutput.removed).toContain("rj_001");
  });

  test("cancellation aborts the render, waits for it, and closes the job as cancelled", async () => {
    let aborted = false;
    const subject = harness({
      render: async (request) => {
        request.signal.addEventListener("abort", () => {
          aborted = true;
        });
        await new Promise<void>((resolve) => {
          request.signal.addEventListener("abort", () => setTimeout(resolve, 5));
        });
        throw new Error("render cancelled");
      },
    });

    await subject.execution.start("rj_001", "dsp_001");
    await subject.started;
    await subject.execution.cancel("rj_001");
    await subject.execution.whenIdle();

    expect(aborted).toBe(true);
    expect(statuses(subject).at(-1)).toBe("cancelled");
    expect(subject.events.at(-1)!.failure_code).toBeUndefined();
    expect(subject.removed).toContain("rj_001");
  });

  test("a cancellation that arrives while the dispatch is being claimed is not lost", async () => {
    const subject = harness({ pauseClaim: true });

    const starting = subject.execution.start("rj_001", "dsp_001");
    // The claim is genuinely in flight: no sleep, no guess about scheduling.
    await subject.claiming;
    await subject.execution.cancel("rj_001");
    subject.releaseClaim();
    await starting;
    await subject.execution.whenIdle();

    // Nothing was fetched and no browser was ever asked to render.
    expect(subject.fetches).toEqual([]);
    expect(subject.requests).toEqual([]);
    expect(statuses(subject)).not.toContain("completed");
    for (const event of subject.events) {
      expect(event.status).toBe("cancelled");
      expect(event.failure_code).toBeUndefined();
    }
    expect(JSON.stringify(subject.events)).not.toContain("/srv/artifacts");
    expect(subject.execution.status().active).toBeNull();

    // The dispatch stays consumed, so the cancelled identity cannot run later.
    await run(subject);
    expect(subject.fetches).toEqual([]);
    expect(subject.requests).toEqual([]);
  });

  test("the hard deadline aborts the render and reports the deadline code", async () => {
    const subject = harness({
      config: { deadlineSeconds: 0.02 },
      render: async (request) => {
        await new Promise<void>((resolve) => {
          request.signal.addEventListener("abort", () => resolve());
        });
        throw new Error("render timed out");
      },
    });
    await run(subject);

    expect(statuses(subject).at(-1)).toBe("failed");
    expect(subject.events.at(-1)!.failure_code).toBe("render_deadline_exceeded");
    expect(subject.removed).toContain("rj_001");
  });

  test("a late report from a finished render is never published", async () => {
    let late: ((progress: EngineProgress) => void) | null = null;
    const subject = harness({
      render: async (request) => {
        late = request.onProgress;
      },
    });
    await run(subject);

    const published = subject.events.length;
    late!(frames(99, 990, 990));
    expect(subject.events).toHaveLength(published);
  });

  test("holds exactly one slot and releases it once the job is terminal", async () => {
    const subject: Harness = harness({ render: () => subject.finished });

    await subject.execution.start("rj_001", "dsp_001");
    expect(subject.execution.status().active?.render_job_id).toBe("rj_001");
    await expect(subject.execution.start("rj_002", "dsp_002")).rejects.toMatchObject({
      code: "render_busy",
    });

    subject.release();
    await subject.execution.whenIdle();
    expect(subject.execution.status().active).toBeNull();
    await run(subject, "rj_002", "dsp_002");
    expect(subject.requests).toHaveLength(2);
  });

  test("a repeated start of the running dispatch is accepted without a second render", async () => {
    const subject: Harness = harness({ render: () => subject.finished });

    await subject.execution.start("rj_001", "dsp_001");
    await subject.execution.start("rj_001", "dsp_001");
    subject.release();
    await subject.execution.whenIdle();

    expect(subject.requests).toHaveLength(1);
  });

  test("a start for the running job under another dispatch is refused", async () => {
    const subject: Harness = harness({ render: () => subject.finished });

    await subject.execution.start("rj_001", "dsp_001");
    await expect(subject.execution.start("rj_001", "dsp_002")).rejects.toMatchObject({
      code: "render_busy",
    });
    subject.release();
    await subject.execution.whenIdle();
  });

  test("a repeated start of a terminal dispatch renders nothing a second time", async () => {
    for (const closed of [
      harness(),
      harness({ bundleError: new RenderBundleInvalid() }),
      harness({ render: async () => { throw new Error("chrome crashed"); } }),
    ]) {
      await run(closed);
      const settled = [...closed.events];
      const rendered = closed.requests.length;

      await closed.execution.start("rj_001", "dsp_001");
      await closed.execution.whenIdle();

      expect(closed.fetches).toEqual(["rj_001"]);
      expect(closed.requests).toHaveLength(rendered);
      expect(closed.events).toEqual(settled);
      expect(closed.execution.status().active).toBeNull();
    }
  });

  test("a replayed cancelled dispatch is not started again", async () => {
    const subject = harness({
      render: async (request) => {
        await new Promise<void>((resolve) => {
          request.signal.addEventListener("abort", () => resolve());
        });
        throw new Error("render cancelled");
      },
    });

    await subject.execution.start("rj_001", "dsp_001");
    await subject.started;
    await subject.execution.cancel("rj_001");
    await subject.execution.whenIdle();
    const settled = [...subject.events];

    await subject.execution.start("rj_001", "dsp_001");
    await subject.execution.whenIdle();

    expect(subject.requests).toHaveLength(1);
    expect(subject.events).toEqual(settled);
  });

  test("a new identity still takes the slot a terminal render released", async () => {
    const subject = harness();
    await run(subject);

    // Another job, and another dispatch of the same job, are both genuinely new.
    await run(subject, "rj_002", "dsp_002");
    await run(subject, "rj_001", "dsp_002");

    expect(subject.fetches).toEqual(["rj_001", "rj_002", "rj_001"]);
    expect(subject.requests).toHaveLength(3);
  });

  test("no identity is ever forgotten, however many dispatches followed it", async () => {
    const claims = new Set<string>();
    const subject = harness({ claims });
    for (let index = 0; index < 200; index += 1) {
      await run(subject, `rj_${index}`, `dsp_${index}`);
    }
    const settled = [...subject.events];

    // The very first identity, long past any window, is still a replay, and
    // is still one after the process that claimed it is gone.
    subject.bindTo("dsp_0");
    await subject.execution.start("rj_0", "dsp_0");
    await subject.execution.whenIdle();

    const restarted = harness({ claims });
    restarted.bindTo("dsp_0");
    await restarted.execution.start("rj_0", "dsp_0");
    await restarted.execution.whenIdle();

    expect(subject.fetches).toHaveLength(200);
    expect(subject.requests).toHaveLength(200);
    expect(subject.events).toEqual(settled);
    expect(restarted.fetches).toHaveLength(0);
    expect(restarted.requests).toHaveLength(0);
    expect(restarted.execution.status().active).toBeNull();
  });

  test("a dispatch settled before a restart is never rendered a second time", async () => {
    // The artifact root is the only thing that outlives a renderer process, so
    // the claims it holds are all a restarted one has to go on.
    const claims = new Set<string>();
    const before = harness({
      claims,
      publishError: new Error("POST http://api:8000/events failed: ECONNREFUSED"),
    });

    await run(before, "rj_001", "dsp_001");

    // The render really ran, and not one lifecycle report got through, so the
    // control plane still believes this job is active and would serve it again.
    expect(before.requests).toHaveLength(1);
    expect(before.events).toHaveLength(0);
    expect(before.warnings).toContain("render_event_publish_failed");

    const after = harness({ claims });
    await after.execution.start("rj_001", "dsp_001");
    await after.execution.whenIdle();

    expect(after.fetches).toHaveLength(0);
    expect(after.requests).toHaveLength(0);
    expect(after.events).toHaveLength(0);
    expect(after.removed).toHaveLength(0);
    expect(after.execution.status().active).toBeNull();
  });

  test("a restarted renderer still starts a dispatch nobody claimed", async () => {
    const claims = new Set<string>();
    await run(harness({ claims }), "rj_001", "dsp_001");

    const after = harness({ claims });
    await run(after, "rj_001", "dsp_002");

    expect(after.requests).toHaveLength(1);
    expect(after.events.at(-1)).toMatchObject({ status: "completed", dispatch_id: "dsp_002" });
  });

  test("a claim that cannot be taken starts nothing and says nothing", async () => {
    const subject = harness({ claimError: new ArtifactUnavailable() });

    await expect(subject.execution.start("rj_001", "dsp_001")).rejects.toBeInstanceOf(
      ArtifactUnavailable,
    );
    await subject.execution.whenIdle();

    expect(subject.fetches).toHaveLength(0);
    expect(subject.requests).toHaveLength(0);
    expect(subject.events).toHaveLength(0);
    expect(subject.removed).toHaveLength(0);
    expect(subject.execution.status().active).toBeNull();
  });

  test("a start the control plane no longer considers active never reaches the engine", async () => {
    // A restarted renderer remembers nothing, so the authority is the control
    // plane: it refuses the bundle of a job that already finished.
    const restarted = harness({ bundleError: new ControlPlaneUnavailable() });

    await restarted.execution.start("rj_001", "dsp_001");
    await restarted.execution.whenIdle();

    expect(restarted.requests).toHaveLength(0);
    expect(restarted.removed).toContain("rj_001");
    expect(restarted.events.at(-1)).toMatchObject({
      status: "failed",
      failure_code: "render_bundle_invalid",
    });
  });

  test("a publication that cannot be delivered is reported as a bounded warning", async () => {
    const subject = harness({ publishError: new Error("POST http://api:8000 failed: ECONNREFUSED") });
    await run(subject);

    expect(subject.warnings.length).toBeGreaterThan(0);
    expect(new Set(subject.warnings)).toEqual(new Set(["render_event_publish_failed"]));
    expect(JSON.stringify(subject.warnings)).not.toContain("ECONNREFUSED");
    expect(JSON.stringify(subject.warnings)).not.toContain("api:8000");
  });

  test("a cleanup that fails is reported without the path or the exception", async () => {
    const subject = harness({
      bundleError: new RenderBundleInvalid(),
      removeError: new Error("EACCES: unlink '/srv/artifacts/temp/rj_001/output.mp4'"),
    });
    await run(subject);

    expect(subject.warnings).toContain("render_temporary_output_cleanup_failed");
    expect(JSON.stringify(subject.warnings)).not.toContain("/srv/artifacts");
    expect(JSON.stringify(subject.warnings)).not.toContain("EACCES");
    // Degradation stays visible without changing what the job reports.
    expect(statuses(subject).at(-1)).toBe("failed");
  });

  test("cancelling an unknown or finished job changes nothing", async () => {
    const subject = harness();
    await subject.execution.cancel("rj_404");
    await run(subject);
    const published = subject.events.length;
    await subject.execution.cancel("rj_001");
    expect(subject.events).toHaveLength(published);
  });
});

describe("the private dispatch surface", () => {
  function requestTo(path: string, init: RequestInit = {}): Request {
    return new Request(`http://renderer:8080${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${CREDENTIAL}`, "Content-Type": "application/json" },
      ...init,
    });
  }

  function handlerFor(subject: Harness) {
    return createFetchHandler(subject.execution, CREDENTIAL);
  }

  test("compares the internal credential at one fixed width, whatever is presented", async () => {
    expect(credentialMatches(CREDENTIAL, CREDENTIAL)).toBe(true);
    // Far shorter, exactly as long, and far longer than the real credential.
    expect(credentialMatches(CREDENTIAL, "x")).toBe(false);
    expect(credentialMatches(CREDENTIAL, "internal-credential-valuX")).toBe(false);
    expect(credentialMatches(CREDENTIAL, "x".repeat(1_000_000))).toBe(false);
    expect(credentialMatches(CREDENTIAL, null)).toBe(false);

    // The compared width must be the digest size alone. Padding both sides to
    // whichever happened to be longer makes the work a caller can observe a
    // function of the credential's own length.
    const source = await Bun.file(new URL("./server.ts", import.meta.url)).text();
    expect(source).toContain("timingSafeEqual");
    expect(source).toContain('createHash("sha256")');
    expect(source).not.toContain("Buffer.concat");
  });

  test("refuses every request that does not carry the internal credential", async () => {
    const subject = harness();
    const handle = handlerFor(subject);
    const unauthorized = [
      requestTo("/internal/render-jobs/rj_001/start", { headers: {} }),
      requestTo("/internal/render-jobs/rj_001/start", {
        headers: { Authorization: "Bearer creator-api-key" },
      }),
    ];
    for (const request of unauthorized) {
      const response = await handle(request);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ code: "renderer_unauthorized" });
    }
    expect(subject.requests).toHaveLength(0);
  });

  test("requires the internal credential for the health route too", async () => {
    const handle = handlerFor(harness());
    const probe = (init: RequestInit) =>
      handle(new Request("http://renderer:8080/health", { method: "GET", ...init }));

    const authorized = await probe({ headers: { Authorization: `Bearer ${CREDENTIAL}` } });
    expect(authorized.status).toBe(200);
    expect(await authorized.json()).toEqual({ status: "ok" });

    const refused = [
      {},
      { headers: { Authorization: "Bearer " } },
      { headers: { Authorization: CREDENTIAL } },
      { headers: { Authorization: "Bearer x" } },
      { headers: { Authorization: `Bearer ${CREDENTIAL}x` } },
      { headers: { Authorization: `Bearer ${"x".repeat(4096)}` } },
    ];
    for (const init of refused) {
      const response = await probe(init);
      expect(response.status).toBe(401);
      // One fixed body, so no reply hints at the credential's length or content.
      expect(await response.text()).toBe(JSON.stringify({ code: "renderer_unauthorized" }));
    }
  });

  test("starts one job and reports the busy slot to a second caller", async () => {
    const subject: Harness = harness({ render: () => subject.finished });
    const handle = handlerFor(subject);

    const accepted = await handle(
      requestTo("/internal/render-jobs/rj_001/start", {
        body: JSON.stringify({ dispatch_id: "dsp_001" }),
      }),
    );
    expect(accepted.status).toBe(202);

    const busy = await handle(
      requestTo("/internal/render-jobs/rj_002/start", {
        body: JSON.stringify({ dispatch_id: "dsp_002" }),
      }),
    );
    expect(busy.status).toBe(409);
    expect(await busy.json()).toEqual({ code: "render_busy" });

    subject.release();
    await subject.execution.whenIdle();
  });

  test("answers a start whose claim failed with a fixed code and no detail", async () => {
    const subject = harness({ claimError: new ArtifactUnavailable() });
    const response = await handlerFor(subject)(
      requestTo("/internal/render-jobs/rj_001/start", {
        body: JSON.stringify({ dispatch_id: "dsp_001" }),
      }),
    );

    expect(response.status).toBe(422);
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({ code: "renderer_request_invalid" });
    expect(body).not.toContain("/srv/artifacts");
    expect(body).not.toContain("claim");
    expect(subject.requests).toHaveLength(0);
  });

  test("a replayed start is accepted without being run again", async () => {
    const claims = new Set<string>();
    await run(harness({ claims }), "rj_001", "dsp_001");

    const after = harness({ claims });
    const response = await handlerFor(after)(
      requestTo("/internal/render-jobs/rj_001/start", {
        body: JSON.stringify({ dispatch_id: "dsp_001" }),
      }),
    );

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: true });
    expect(after.fetches).toHaveLength(0);
    expect(after.requests).toHaveLength(0);
    expect(after.events).toHaveLength(0);
  });

  test("accepts a cancel for any identity and answers the same way twice", async () => {
    const subject = harness();
    const handle = handlerFor(subject);
    for (const _attempt of [0, 1]) {
      const response = await handle(requestTo("/internal/render-jobs/rj_001/cancel", { body: "" }));
      expect(response.status).toBe(202);
      expect(await response.json()).toEqual({ accepted: true });
    }
  });

  test("refuses a body or identity it does not trust, with a fixed code", async () => {
    const subject = harness();
    const handle = handlerFor(subject);
    const rejected = [
      requestTo("/internal/render-jobs/rj_001/start", { body: "not json" }),
      requestTo("/internal/render-jobs/rj_001/start", { body: JSON.stringify({}) }),
      requestTo("/internal/render-jobs/rj_001/start", {
        body: JSON.stringify({ dispatch_id: "dsp_001", codec: "vp9" }),
      }),
      requestTo("/internal/render-jobs/..%2Fetc/start", {
        body: JSON.stringify({ dispatch_id: "dsp_001" }),
      }),
    ];
    for (const request of rejected) {
      const response = await handle(request);
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ code: "renderer_request_invalid" });
    }
    expect(subject.requests).toHaveLength(0);
  });

  test("publishes no other route and never echoes the path it refused", async () => {
    const subject = harness();
    const handle = handlerFor(subject);
    const response = await handle(
      requestTo("/internal/render-jobs/rj_001/secret", { method: "GET" }),
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe(JSON.stringify({ code: "renderer_route_unknown" }));
  });
});

describe("the renderer's media transfer", () => {
  test("assets are downloaded before they are verified", async () => {
    const subject = harness();
    await run(subject);

    const media = subject.trace.filter(
      (step) => !step.startsWith("event:") && !step.endsWith("-signal"),
    );
    expect(media.slice(0, 3)).toEqual(["fetch:asset_1", "receive:asset_1", "verify"]);
  });

  test("an asset download failure is render_asset_unavailable", async () => {
    const subject = harness({ fetchAssetError: new ControlPlaneUnavailable() });
    await run(subject);

    expect(subject.requests).toHaveLength(0);
    expect(subject.events.at(-1)).toMatchObject({
      status: "failed",
      failure_code: "render_asset_unavailable",
    });
  });

  test("the output is uploaded before completed", async () => {
    const subject = harness();
    await run(subject);

    const upload = subject.trace.findIndex((step) => step.startsWith("upload:rj_001:"));
    const completed = subject.trace.indexOf("event:completed");
    expect(upload).toBeGreaterThan(-1);
    expect(upload).toBeLessThan(completed);
    expect(subject.trace[upload]).toBe("upload:rj_001:/srv/artifacts/temp/rj_001/output.mp4");
  });

  test("an upload failure is render_output_invalid and never completed", async () => {
    const subject = harness({ uploadError: new ControlPlaneUnavailable() });
    await run(subject);

    expect(statuses(subject)).not.toContain("completed");
    expect(subject.events.at(-1)).toMatchObject({
      status: "failed",
      failure_code: "render_output_invalid",
    });
  });

  test("the local output and assets are removed after a completed render", async () => {
    const subject = harness();
    await run(subject);

    expect(statuses(subject).at(-1)).toBe("completed");
    expect(subject.removed).toContain("rj_001");
    expect(subject.trace).toContain("remove-assets:rj_001");
  });
});

describe("the renderer's transfers stop with the render", () => {
  test("both transfers carry the render's abort signal", async () => {
    const subject = harness();
    await run(subject);

    expect(subject.trace).toContain("fetch-signal");
    expect(subject.trace).toContain("upload-signal");
  });
});

describe("the style modules a render bundles", () => {
  const sha256 = (source: string) => createHash("sha256").update(source, "utf8").digest("hex");
  const styled = (source: string) =>
    testBundle({ style_modules: [{ slot: "caption", sha256: sha256(source), source }] });

  async function inTemp(action: (root: string) => Promise<void>): Promise<void> {
    const root = await mkdtemp(join(tmpdir(), "thoth-render-style-"));
    try {
      await action(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }

  test("a bundle without modules hands the engine no staged directory", async () => {
    const subject = harness();
    await run(subject);

    expect(subject.requests[0]!.styleModulesDir).toBeNull();
  });

  test("re-gates and stages each module next to the job's bundle directory", async () => {
    await inTemp(async (root) => {
      const caption = "export default function Caption() {\n  return null;\n}\n";
      const subject = harness({ bundle: styled(caption), tempRoot: root });
      await run(subject);

      const dir = join(root, "rj_001", "style-modules");
      expect(subject.requests[0]!.styleModulesDir).toBe(join(root, "rj_001", "bundle", "..", "style-modules"));
      expect(await readFile(join(dir, "caption.tsx"), "utf8")).toBe(caption);
      expect(statuses(subject).at(-1)).toBe("completed");
    });
  });

  test("a module the gate refuses fails the render before any browser starts", async () => {
    await inTemp(async (root) => {
      const subject = harness({
        bundle: styled('export default function Caption() {\n  fetch("https://x.test");\n  return null;\n}\n'),
        tempRoot: root,
      });
      await run(subject);

      expect(subject.requests).toHaveLength(0);
      expect(subject.warnings).toContain("style_module_refused");
      expect(subject.events.at(-1)).toMatchObject({ status: "failed", failure_code: "render_bundle_invalid" });
    });
  });
});
