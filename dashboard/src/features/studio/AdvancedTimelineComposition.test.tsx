/// <reference types="bun-types" />

import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";

import type { EditDocumentV2 } from "@/api/control-plane";
import type { StyleModules } from "@thoth/style-sdk";
import { previewComposition } from "./preview";
import { applyTimelineOperation } from "./timeline_domain";
import { typedTimelineDocument } from "./timeline-test-fixtures";

/** Props the media primitives received, in render order, per test. */
const mediaProps: { audio: Record<string, unknown>[]; video: Record<string, unknown>[]; mounts: number } = { audio: [], video: [], mounts: 0 };

/** The frame `useCurrentFrame` reports inside a clip's sequence. */
const currentFrame = { value: 0 };
/** Every composition the server root registered, in registration order. */
const registrations: Record<string, unknown>[] = [];

/** What the composition asked Remotion to wait for, and how the wait ended. */
const renderDelay: { delayed: string[]; continued: number[]; cancelled: unknown[] } = {
  delayed: [],
  continued: [],
  cancelled: [],
};

// Remotion primitives need a composition context that no unit test provides, so
// they are replaced with inert markers that keep the real rendering decisions
// (ordering, ranges, source lookup) under test.
mock.module("remotion", () => ({
  AbsoluteFill: ({ children, ...rest }: { children?: ReactNode }) => <div {...rest}>{children}</div>,
  Sequence: ({
    children,
    from,
    durationInFrames,
    name,
    premountFor,
  }: {
    children?: ReactNode;
    from: number;
    durationInFrames: number;
    name?: string;
    premountFor?: number;
  }) => (
    <div
      data-testid="sequence"
      data-name={name}
      data-from={from}
      data-duration={durationInFrames}
      data-premount={premountFor}
    >
      {children}
    </div>
  ),
  // Volume is a frame callback, which no DOM attribute can carry, so it is
  // captured instead of spread.
  Audio: ({ volume, ...rest }: Record<string, unknown>) => {
    mediaProps.audio.push({ volume, ...rest });
    return <div data-testid="audio" {...rest} />;
  },
  Img: (props: Record<string, unknown>) => <div data-testid="img" {...props} />,
  // Narration (spec 2026-10-31): a held clip is drawn inside Freeze past its source.
  // Freeze stays mounted and switches on through `active`, so the clip never remounts.
  Freeze: ({ frame, active, children }: { frame: number; active?: (f: number) => boolean; children?: ReactNode }) =>
    typeof active === "function" && active(currentFrame.value) ? (
      <div data-testid="freeze" data-frame={frame}>
        {children}
      </div>
    ) : (
      <div data-testid="freeze-idle">{children}</div>
    ),
  // The server root registers compositions instead of rendering them, so the
  // registration itself is what the test inspects.
  Composition: (props: Record<string, unknown>) => {
    registrations.push(props);
    return null;
  },
  registerRoot: () => undefined,
  // A render delay is the composition's decision to make, so the scope is
  // recorded rather than reimplemented; the real one throws out of the page.
  useCurrentFrame: () => currentFrame.value,
  useDelayRender: () => ({
    delayRender: (label?: string) => {
      renderDelay.delayed.push(label ?? "");
      return renderDelay.delayed.length;
    },
    continueRender: (handle: number) => renderDelay.continued.push(handle),
    cancelRender: (error: unknown) => renderDelay.cancelled.push(error),
  }),
}));

// The WebCodecs video tag needs a real decoder; its props are what the composition decides.
mock.module("@remotion/media", () => ({
  Video: ({ disallowFallbackToOffthreadVideo, volume, playbackRate, preservePitch, onVideoFrame, ...rest }: Record<string, unknown>) => {
    // Speed (Tier 3a) is captured too: a boolean prop cannot sit on a div.
    mediaProps.video.push({ volume, playbackRate, preservePitch, onVideoFrame });
    useEffect(() => {
      mediaProps.mounts += 1;
    }, []);
    return (
      <div
        data-testid="video"
        data-no-fallback={String(disallowFallbackToOffthreadVideo === true)}
        {...rest}
      />
    );
  },
}));

const { AdvancedTimelineComposition, COMPOSITION_ID, StyleSlotsProvider, headingFitChars, volumeAt } = await import("@thoth/remotion-composition");
const { RenderRoot } = await import("@thoth/remotion-composition/register");

afterEach(() => {
  currentFrame.value = 0;
  mediaProps.audio.length = 0;
  mediaProps.video.length = 0;
  registrations.length = 0;
  renderDelay.delayed.length = 0;
  renderDelay.continued.length = 0;
  renderDelay.cancelled.length = 0;
  cleanup();
});

/** Let the font registration settle, the way a real page would between paints. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Replace the inert registry with one whose faces never arrive. */
function withUnloadableFonts(): () => void {
  const scope = globalThis as unknown as Record<string, unknown>;
  const previous = scope.FontFace;
  scope.FontFace = class {
    load() {
      return Promise.reject(new Error("font unavailable"));
    }
  };
  return () => {
    scope.FontFace = previous;
  };
}

/** The rendered volume callback of the audio clip at `index`. */
function volumeOf(index: number): (frame: number) => number {
  const volume = mediaProps.audio[index]?.volume;
  if (typeof volume !== "function") throw new Error("audio volume must be a frame callback");
  return volume as (frame: number) => number;
}

function documentV2(): EditDocumentV2 {
  return {
    schema_version: 2,
    document_id: "document_002",
    project_id: "project_001",
    revision: 4,
    canvas: { width: 1080, height: 1920, fps: 30, duration_in_frames: 300 },
    template: { template_id: "vertical_text_story", version: 1 },
    scenes: [
      {
        scene_id: "scene_001",
        role: "source",
        start_frame: 0,
        duration_in_frames: 300,
        clip_ids: ["clip_video"],
      },
    ],
    asset_refs: [
      {
        asset_id: "asset_video",
        project_id: "project_001",
        kind: "video",
        has_audio: true,
        validation_state: "ready",
      },
    ],
    tracks: [
      {
        track_id: "track_overlay",
        kind: "overlay",
        label: "Overlay",
        order: 2,
        hidden: false,
        muted: false,
        locked: false,
        clip_ids: ["clip_overlay", "clip_text"],
      },
      {
        track_id: "track_main",
        kind: "main_video",
        label: "Main",
        order: 0,
        hidden: false,
        muted: false,
        locked: true,
        clip_ids: ["clip_video"],
      },
      {
        track_id: "track_music",
        kind: "music",
        label: "Music",
        order: 1,
        hidden: false,
        muted: true,
        locked: false,
        clip_ids: ["clip_music"],
      },
      {
        track_id: "track_hidden",
        kind: "caption",
        label: "Captions",
        order: 3,
        hidden: true,
        muted: false,
        locked: false,
        clip_ids: ["clip_caption"],
      },
    ],
    clips: [
      {
        kind: "video", speed: 1,
        clip_id: "clip_video",
        track_id: "track_main",
        asset_id: "asset_video",
        from_frame: 0,
        duration_in_frames: 300,
        source_from_frame: 30,
        ownership: "ai_managed",
        hidden: false,
        locked: true,
        fit: "cover",
        blur_enabled: false,
        fade_in_frames: 0,
        fade_out_frames: 0,
        motion: "none",
        hold_after_source: false,
        emphasis: { highlight: false, arrow: false },
      },
      {
        kind: "audio", speed: 1,
        clip_id: "clip_music",
        track_id: "track_music",
        asset_id: "asset_video",
        from_frame: 0,
        duration_in_frames: 120,
        source_from_frame: 0,
        ownership: "ai_managed",
        hidden: false,
        locked: false,
        volume: 0.8,
        fade_in_frames: 0,
        fade_out_frames: 0,
      },
      {
        kind: "overlay",
        clip_id: "clip_overlay",
        track_id: "track_overlay",
        preset_id: "badge",
        parameters: { text: "Sumber", accent_slot: "title" },
        from_frame: 10,
        duration_in_frames: 40,
        ownership: "ai_managed",
        hidden: false,
        locked: false,
      },
      {
        kind: "text",
        clip_id: "clip_text",
        track_id: "track_overlay",
        from_frame: 60,
        duration_in_frames: 60,
        heading: "<script>alert(1)</script>",
        body: "Body & tail",
        style_slot: "title",
        ownership: "ai_managed",
        hidden: false,
        locked: false,
      },
      {
        kind: "caption",
        clip_id: "clip_caption",
        track_id: "track_hidden",
        from_frame: 0,
        duration_in_frames: 90,
        style_slot: "source",
        cues: [{ from_frame: 0, duration_in_frames: 30, text: "Hidden cue" }],
        ownership: "ai_managed",
        hidden: false,
        locked: false,
      },
    ],
  };
}

const SOURCES = { asset_video: "/api/v1/projects/project_001/editor-assets/asset_video/preview" };

test("the browser preview and the server registration share one component and one ID", () => {
  expect(COMPOSITION_ID).toBe("advanced-timeline-v1");
  expect(previewComposition(documentV2()).component).toBe(AdvancedTimelineComposition);

  render(<RenderRoot />);
  expect(registrations).toHaveLength(1);
  expect(registrations[0]!.id).toBe(COMPOSITION_ID);
  // The server wraps the same composition in the style's slot provider (none without a style), so
  // the two draw the same markup from the same document.
  const Registered = registrations[0]!.component as typeof AdvancedTimelineComposition;
  const props = { document: documentV2(), previewSources: SOURCES };
  const server = render(<Registered {...props} />).container.innerHTML;
  cleanup();
  expect(server).toBe(render(<AdvancedTimelineComposition {...props} />).container.innerHTML);
});

// Remotion validates this at registration, inside the bundle, where the only
// thing that escapes is a fixed failure code. An ID it refuses therefore fails
// every render with no diagnosis attached, so it is checked here instead.
const REMOTION_ALLOWS = /^[a-zA-Z0-9-一-鿿]+$/;

const withHeadingSlot = (slot: string) => {
  const document = documentV2();
  const text = document.clips!.find((clip) => clip.kind === "text") as { style_slot: string };
  text.style_slot = slot;
  return document;
};

test("a heading at the top or lower sits on a scrim and stops at two lines", () => {
  for (const slot of ["title_top", "title_lower"]) {
    render(<AdvancedTimelineComposition document={withHeadingSlot(slot)} previewSources={SOURCES} />);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(screen.getByTestId(`heading-${slot}`).contains(heading)).toBe(true);
    expect(heading.getAttribute("style")).toContain("line-clamp: 2");
    cleanup();
  }
});

test("a heading in the old slots draws as it always has, so old drafts and goldens do not move", () => {
  for (const slot of ["title", "source", "background:url(x)"]) {
    render(<AdvancedTimelineComposition document={withHeadingSlot(slot)} previewSources={SOURCES} />);
    expect(screen.queryByTestId(`heading-${slot}`)).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).getAttribute("style")).not.toContain("line-clamp");
    cleanup();
  }
});

// Operator, 2026-11-12: a source's @account read as a big mid-frame title; it belongs in a corner.
const withText = (slot: string, heading: string, body: string) => {
  const document = documentV2();
  const text = document.clips!.find((clip) => clip.kind === "text") as { style_slot: string; heading: string; body: string };
  Object.assign(text, { style_slot: slot, heading, body });
  return document;
};

test("a credit sits small in a lower corner, an old draft's bare @account too", () => {
  for (const [slot, heading] of [["credit", "@kompastv"], ["source", "@cnnindonesia"]] as const) {
    render(<AdvancedTimelineComposition document={withText(slot, heading, "")} previewSources={SOURCES} />);
    const credit = screen.getByTestId("credit");
    expect(credit.textContent).toBe(heading);
    expect(credit.getAttribute("style")).toContain("justify-content: flex-end");
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    cleanup();
  }
});

test("a credit stays clear of TikTok's bottom band and above two lines of low captions", () => {
  // Side review, 2026-11-12: at 12% from the bottom TikTok's name and description covered it.
  render(<AdvancedTimelineComposition document={withText("credit", "@kompastv", "")} previewSources={SOURCES} />);
  const bottom = Number.parseFloat(screen.getByTestId("credit").style.paddingBottom);
  // The safe zone ends at 18%; a two-line caption in the low lane reaches about 26%.
  expect(bottom).toBeGreaterThanOrEqual(1920 * 0.26);
  expect(bottom).toBeLessThan(1920 * 0.33);
});

test("a quote under an @account keeps the middle", () => {
  render(<AdvancedTimelineComposition document={withText("source", "@viewer", "A quote")} previewSources={SOURCES} />);
  expect(screen.queryByTestId("credit")).toBeNull();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("@viewer");
});

test("captions give way while a narrator card fills the frame", () => {
  // Stage1, 2026-11-12: Style B's kinetic words ran over its white card.
  const document = withText("card", "Beneran mau mundur?", "");
  const text = document.clips!.find((clip) => clip.kind === "text")!;
  Object.assign(text, { from_frame: 0, duration_in_frames: 60 });
  document.tracks!.find((track) => track.track_id === "track_hidden")!.hidden = false;

  currentFrame.value = 10;
  render(<AdvancedTimelineComposition document={document} previewSources={SOURCES} />);
  expect(screen.getByTestId("text-card")).toBeDefined();
  expect(screen.queryAllByTestId("caption-cue")).toHaveLength(0);
  cleanup();

  currentFrame.value = 70;
  render(<AdvancedTimelineComposition document={document} previewSources={SOURCES} />);
  expect(screen.getAllByTestId("caption-cue")).toHaveLength(1);
});

test("kinetic words step down to the low lane while a heading holds the middle", () => {
  // Carried since effects-v1 (2026-11-10): Style B's centred words ran over a Middle heading.
  const document = withText("title", "Judul di tengah", "");
  Object.assign(document.clips!.find((clip) => clip.kind === "text")!, { from_frame: 0, duration_in_frames: 60 });
  document.tracks!.find((track) => track.track_id === "track_hidden")!.hidden = false;
  Object.assign(document.clips!.find((clip) => clip.kind === "caption")!, { style_slot: "kinetic" });
  const lane = () => screen.getByTestId("caption-lane").getAttribute("data-lane");

  currentFrame.value = 10;
  render(<AdvancedTimelineComposition document={document} previewSources={SOURCES} />);
  expect(lane()).toBe("low");
  cleanup();

  currentFrame.value = 70;
  render(<AdvancedTimelineComposition document={document} previewSources={SOURCES} />);
  expect(lane()).toBe("middle");
  cleanup();

  // A heading at the top leaves the middle to the words.
  Object.assign(document.clips!.find((clip) => clip.kind === "text")!, { style_slot: "title_top" });
  currentFrame.value = 10;
  render(<AdvancedTimelineComposition document={document} previewSources={SOURCES} />);
  expect(lane()).toBe("middle");
});

test("while playing, a video mounts two seconds before its cut so the preview never stops to load it", () => {
  const premount = (name: string) =>
    screen.getAllByTestId("sequence").find((node) => node.getAttribute("data-name") === name)!.getAttribute("data-premount");
  render(<AdvancedTimelineComposition document={documentV2()} previewSources={SOURCES} premount />);
  expect(premount("clip_video")).toBe("60"); // Remotion Studio's own default (spec 2026-11-18)
  expect(premount("clip_text")).toBeNull();
  cleanup();
  // A held frame mounts nothing early: a hidden copy of a playing movie shifted its pixels, and
  // the template release parity gate caught it (CI, 2026-11-12).
  render(<AdvancedTimelineComposition document={documentV2()} previewSources={SOURCES} />);
  expect(premount("clip_video")).toBeNull();
});

test("two lines of heading hold about as many characters as the canvas is wide", () => {
  expect(headingFitChars({ width: 1080 })).toBe(58);
  expect(headingFitChars({ width: 1920 })).toBeGreaterThan(58);
});

test("the shared composition ID is one Remotion agrees to register", () => {
  expect(COMPOSITION_ID).toMatch(REMOTION_ALLOWS);
});

test("the registered composition takes its timing from the document, not from a default", () => {
  render(<RenderRoot />);
  const calculateMetadata = registrations[0]!.calculateMetadata as (input: {
    props: { document: EditDocumentV2 };
  }) => { width: number; height: number; fps: number; durationInFrames: number };

  expect(calculateMetadata({ props: { document: documentV2() } })).toEqual({
    width: 1080,
    height: 1920,
    fps: 30,
    durationInFrames: 300,
  });
});

test("renders visible lanes back to front in track order", () => {
  render(<AdvancedTimelineComposition document={documentV2()} previewSources={SOURCES} />);
  expect(
    screen.getAllByTestId("sequence").map((node) => node.getAttribute("data-name")),
  ).toEqual(["clip_video", "clip_music", "clip_overlay", "clip_text"]);
});

test("gives each clip its own frame range and keeps locked clips visible", () => {
  render(<AdvancedTimelineComposition document={documentV2()} previewSources={SOURCES} />);
  const ranges = Object.fromEntries(
    screen
      .getAllByTestId("sequence")
      .map((node) => [
        node.getAttribute("data-name"),
        [Number(node.getAttribute("data-from")), Number(node.getAttribute("data-duration"))],
      ]),
  );
  expect(ranges).toEqual({
    clip_video: [0, 300],
    clip_music: [0, 120],
    clip_overlay: [10, 40],
    clip_text: [60, 60],
  });
});

test("hidden tracks and hidden clips render nothing at all", () => {
  const document = documentV2();
  document.clips![3]!.hidden = true;
  render(<AdvancedTimelineComposition document={document} previewSources={SOURCES} />);
  const names = screen.getAllByTestId("sequence").map((node) => node.getAttribute("data-name"));
  expect(names).not.toContain("clip_caption");
  expect(names).not.toContain("clip_text");
});

test("a muted track silences its audio instead of dropping the clip", () => {
  render(<AdvancedTimelineComposition document={documentV2()} previewSources={SOURCES} />);
  expect(screen.getByTestId("audio")).toBeDefined();
  const volume = volumeOf(0);
  expect([volume(0), volume(60), volume(120)]).toEqual([0, 0, 0]);
});

test("clip text is rendered as text, never as markup", () => {
  render(<AdvancedTimelineComposition document={documentV2()} previewSources={SOURCES} />);
  expect(screen.getByText("<script>alert(1)</script>")).toBeDefined();
  expect(document.querySelector("script")).toBeNull();
});

test("only registered overlay presets render, unknown presets are dropped", () => {
  const edited = documentV2();
  render(<AdvancedTimelineComposition document={edited} previewSources={SOURCES} />);
  expect(screen.getByTestId("overlay-badge").textContent).toBe("Sumber");

  cleanup();
  const spoofed = documentV2();
  (spoofed.clips![2] as { preset_id: string }).preset_id = "../../etc/passwd";
  render(<AdvancedTimelineComposition document={spoofed} previewSources={SOURCES} />);
  expect(screen.queryByTestId("overlay-badge")).toBeNull();
  expect(screen.queryByText("../../etc/passwd")).toBeNull();
});

test("media sources are looked up by asset ID and trimmed at the source frame", () => {
  render(<AdvancedTimelineComposition document={documentV2()} previewSources={SOURCES} />);
  const video = screen.getByTestId("video");
  expect(video.getAttribute("src")).toBe(SOURCES.asset_video);
  expect(video.getAttribute("trimBefore")).toBe("30");
  expect(video.getAttribute("crossOrigin")).toBeNull();
});

test("a missing or unsafe source becomes a placeholder and reports preview_unavailable", () => {
  const reported: string[] = [];
  render(
    <AdvancedTimelineComposition
      document={documentV2()}
      previewSources={{ asset_video: "https://cdn.example.test/leak.mp4" }}
      onPreviewUnavailable={(assetId) => reported.push(assetId)}
    />,
  );
  expect(screen.queryByTestId("video")).toBeNull();
  // The video draws a placeholder; the audio clip on the same asset is reported but draws
  // nothing, since audio has no picture to replace (2026-11-01).
  expect(screen.getAllByTestId("preview-unavailable")).toHaveLength(1);
  expect(reported).toEqual(["asset_video", "asset_video"]);
});

const TYPED_SOURCES = {
  asset_video: "/api/v1/projects/project_001/editor-assets/asset_video/preview",
  asset_music: "/api/v1/projects/project_001/editor-assets/asset_music/preview",
};

test("fit, crop, and position shape how a video fills the canvas", () => {
  render(<AdvancedTimelineComposition document={typedTimelineDocument()} previewSources={TYPED_SOURCES} />);
  const [plain, shaped] = screen.getAllByTestId("video") as HTMLElement[];
  const frames = screen.getAllByTestId("clip-frame") as HTMLElement[];

  expect(plain!.getAttribute("objectFit")).toBe("cover");
  expect([plain!.style.width, plain!.style.height, plain!.style.left, plain!.style.top]).toEqual([
    "100%",
    "100%",
    "0%",
    "0%",
  ]);
  expect(frames[0]!.style.transform).toBe("translate(0%, 0%) scale(1)");

  // A half-wide, 60%-tall crop has to enlarge the frame and shift it back.
  expect(shaped!.getAttribute("objectFit")).toBe("contain");
  expect([shaped!.style.width, shaped!.style.height, shaped!.style.left, shaped!.style.top]).toEqual([
    "200%",
    "166.6667%",
    "-20%",
    "-33.3333%",
  ]);
  expect(frames[1]!.style.overflow).toBe("hidden");
  // Offsets are canvas fractions, so a quarter right and half up reads as a percentage.
  expect(frames[1]!.style.transform).toBe("translate(25%, -50%) scale(1.5)");
});

test("offsets at the edge of the stored range span the whole canvas", () => {
  const document = typedTimelineDocument();
  const clip = document.clips![1] as { position: { x: number; y: number; scale: number } };
  clip.position = { x: -1, y: 1, scale: 4 };
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  expect(screen.getAllByTestId("clip-frame")[1]!.style.transform).toBe(
    "translate(-100%, 100%) scale(4)",
  );
});

test("fade in and fade out bound the volume at start, middle, and end", () => {
  render(<AdvancedTimelineComposition document={typedTimelineDocument()} previewSources={TYPED_SOURCES} />);
  const volume = volumeOf(0);
  // Stored volume 0.4, 150 frames, 12 in, 24 out.
  expect(volume(0)).toBe(0);
  expect(volume(6)).toBeCloseTo(0.2, 6);
  expect(volume(12)).toBeCloseTo(0.4, 6);
  expect(volume(75)).toBeCloseTo(0.4, 6);
  expect(volume(138)).toBeCloseTo(0.2, 6);
  expect(volume(150)).toBe(0);
  expect(volume(400)).toBe(0);
});

test("a clip without fades keeps its stored volume from the first frame", () => {
  const document = typedTimelineDocument();
  const audio = document.clips![4] as { fade_in_frames: number; fade_out_frames: number };
  audio.fade_in_frames = 0;
  audio.fade_out_frames = 0;
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  const volume = volumeOf(0);
  expect([volume(0), volume(75), volume(150)]).toEqual([0.4, 0.4, 0.4]);
});

test("overlay parameters reach only the registered preset and a trusted accent", () => {
  render(<AdvancedTimelineComposition document={typedTimelineDocument()} previewSources={TYPED_SOURCES} />);
  const overlay = screen.getByTestId("overlay-lower_third");
  expect(overlay.textContent).toBe("Headline");
  expect(overlay.getAttribute("data-accent")).toBe("accent_primary");
});

test("an unknown accent slot falls back and never becomes markup or style", () => {
  const document = typedTimelineDocument();
  (document.clips![2] as { parameters: { accent_slot: string } }).parameters.accent_slot =
    "url(javascript:alert(1))";
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  const overlay = screen.getByTestId("overlay-lower_third");
  expect(overlay.getAttribute("data-accent")).toBe("default");
  // Styling is a registry lookup, so the stored slot never reaches the style attribute.
  expect(overlay.getAttribute("style") ?? "").not.toContain("javascript");
  expect(overlay.style.color).toBe("#ffffff");
});

test("caption cues use a trusted style and stay timed inside their clip", () => {
  render(<AdvancedTimelineComposition document={typedTimelineDocument()} previewSources={TYPED_SOURCES} />);
  const cues = screen.getAllByTestId("caption-cue") as HTMLElement[];
  expect(cues.map((cue) => cue.textContent)).toEqual(["First cue", "Second cue"]);
  expect(cues.every((cue) => cue.getAttribute("data-caption-style") === "caption_default")).toBe(true);

  const ranges = screen
    .getAllByTestId("sequence")
    .filter((node) => node.getAttribute("data-name")?.startsWith("clip_caption_cue"))
    .map((node) => [
      Number(node.getAttribute("data-from")),
      Number(node.getAttribute("data-duration")),
    ]);
  expect(ranges).toEqual([
    [0, 30],
    [30, 60],
  ]);
});

test("a caption style chosen in Studio reaches every cue the composition renders", () => {
  const document = applyTimelineOperation(
    typedTimelineDocument(),
    { kind: "set_caption_style", operation_id: "op_style", clip_id: "clip_caption", style_slot: "source" },
    {},
  );
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  const cues = screen.getAllByTestId("caption-cue") as HTMLElement[];
  expect(cues.map((cue) => cue.getAttribute("data-caption-style"))).toEqual(["source", "source"]);
});

test("an unregistered caption style falls back instead of taking the raw string", () => {
  const document = typedTimelineDocument();
  (document.clips![3] as { style_slot: string }).style_slot = "background:url(x);color:red";
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  const cue = (screen.getAllByTestId("caption-cue") as HTMLElement[])[0]!;
  expect(cue.getAttribute("data-caption-style")).toBe("default");
  // The unregistered slot is dropped whole; none of it survives as CSS.
  expect(cue.getAttribute("style") ?? "").not.toContain("url(");
});

const STILL_SOURCE = "/api/v1/projects/project_001/editor-assets/asset_still/preview";

test("an image asset renders through Img and a video asset through Video", () => {
  render(
    <AdvancedTimelineComposition
      document={typedTimelineDocument()}
      previewSources={{ ...TYPED_SOURCES, asset_still: STILL_SOURCE }}
    />,
  );

  const image = screen.getByTestId("img");
  expect(image.getAttribute("src")).toBe(STILL_SOURCE);
  // A still has no source timeline, so it never carries a trim.
  expect(image.getAttribute("startFrom")).toBeNull();
  expect(image.style.objectFit).toBe("contain");
  expect(screen.getAllByTestId("video")).toHaveLength(2);
});

test("a visual clip whose asset reference is missing or not visual stays unavailable", () => {
  const document = typedTimelineDocument();
  document.asset_refs = document.asset_refs!.filter((ref) => ref.asset_id !== "asset_still");
  const sources = { ...TYPED_SOURCES, asset_still: STILL_SOURCE };
  render(<AdvancedTimelineComposition document={document} previewSources={sources} />);
  expect(screen.queryByTestId("img")).toBeNull();
  expect(screen.getAllByTestId("preview-unavailable")).toHaveLength(1);

  cleanup();
  const mismatched = typedTimelineDocument();
  mismatched.asset_refs = mismatched.asset_refs!.map((ref) =>
    ref.asset_id === "asset_still" ? { ...ref, kind: "audio" as const } : ref,
  );
  render(<AdvancedTimelineComposition document={mismatched} previewSources={sources} />);
  expect(screen.queryByTestId("img")).toBeNull();
  expect(screen.getAllByTestId("preview-unavailable")).toHaveLength(1);
});

test("the composition root draws with the font family this package ships", () => {
  const { container } = render(<AdvancedTimelineComposition document={documentV2()} />);

  const root = container.firstElementChild as HTMLElement;
  expect(root.style.fontFamily).toContain("ThothComposition");
});

test("the render waits until both font weights are registered", async () => {
  render(<AdvancedTimelineComposition document={documentV2()} />);

  expect(renderDelay.delayed).toHaveLength(1);
  expect(renderDelay.continued).toHaveLength(0);
  await settle();
  expect(renderDelay.continued).toHaveLength(1);
  expect(renderDelay.cancelled).toEqual([]);
});

test("a font that will not load cancels the render instead of drawing a substitute", async () => {
  const restore = withUnloadableFonts();
  try {
    render(<AdvancedTimelineComposition document={documentV2()} />);
    await settle();

    expect(renderDelay.cancelled).toHaveLength(1);
    expect(renderDelay.continued).toEqual([]);
  } finally {
    restore();
  }
});

test("video is drawn by the frame-accurate decoder, which may still fall back", () => {
  // The HTML5 video element mis-seeks under load (parity frame 90, 2026-10-21). A source
  // headless Chrome cannot decode (HEVC) must still render through the fallback decoder.
  render(<AdvancedTimelineComposition document={documentV2()} previewSources={SOURCES} />);
  const drawn = screen.getByTestId("video");
  expect(drawn.getAttribute("trimBefore")).toBe("30");
  expect(drawn.getAttribute("data-no-fallback")).toBe("false");
});

/** documentV2 with one subtitle band on its video clip, blur switched as given. */
function blurred(enabled: boolean, window: [number, number] | null = null): EditDocumentV2 {
  const document = documentV2();
  const video = document.clips!.find((clip) => clip.clip_id === "clip_video")!;
  Object.assign(video, {
    blur_enabled: enabled,
    blur_regions: [
      {
        x: 0.1,
        y: 0.65,
        w: 0.8,
        h: 0.09,
        from_frame: window?.[0] ?? null,
        to_frame: window?.[1] ?? null,
      },
    ],
  });
  return document;
}

test("blur off draws nothing", () => {
  render(<AdvancedTimelineComposition document={blurred(false)} previewSources={SOURCES} />);
  expect(screen.queryByTestId("blur-region")).toBeNull();
});

test("blur on draws each region with a backdrop blur", () => {
  render(<AdvancedTimelineComposition document={blurred(true)} previewSources={SOURCES} />);
  const region = screen.getByTestId("blur-region") as HTMLElement;
  expect(region.style.backdropFilter).toMatch(/^blur\(\d+(\.\d+)?px\)$/);
});

test("a windowed region renders inside a Sequence offset by the trim", () => {
  // The clip starts 30 source frames in, so source frames 60-120 are clip frames 30-90.
  render(<AdvancedTimelineComposition document={blurred(true, [60, 120])} previewSources={SOURCES} />);
  const region = screen.getByTestId("blur-region");
  const window = region.closest('[data-testid="sequence"]') as HTMLElement;
  expect([window.getAttribute("data-from"), window.getAttribute("data-duration")]).toEqual(["30", "60"]);
});

test("an image clip ignores blur", () => {
  const document = blurred(true);
  document.asset_refs![0]!.kind = "image";
  render(<AdvancedTimelineComposition document={document} previewSources={SOURCES} />);
  expect(screen.queryByTestId("blur-region")).toBeNull();
});

// Story mode (spec 2026-10-27 5.3): motion and emphasis, drawn alike in preview and render.
type StoryClip = { motion?: string; emphasis?: { highlight: boolean; arrow: boolean } };

function storyDocument(fields: StoryClip): EditDocumentV2 {
  const document = typedTimelineDocument();
  Object.assign(document.clips![1]!, fields);
  return document;
}

test("a clip without motion or emphasis draws exactly what it drew before", () => {
  render(<AdvancedTimelineComposition document={storyDocument({})} previewSources={TYPED_SOURCES} />);
  expect(screen.getAllByTestId("clip-frame")[1]!.style.transform).toBe("translate(25%, -50%) scale(1.5)");
  expect(screen.queryByTestId("clip-highlight")).toBeNull();
  expect(screen.queryByTestId("clip-arrow")).toBeNull();
});

test("slow zoom starts at the stored placement and ends 8% larger", () => {
  const document = storyDocument({ motion: "slow_zoom" });
  const last = document.clips![1]!.duration_in_frames - 1;
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  expect(screen.getAllByTestId("clip-frame")[1]!.style.transform).toBe("translate(25%, -50%) scale(1.5)");
  cleanup();

  currentFrame.value = last;
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  expect(screen.getAllByTestId("clip-frame")[1]!.style.transform).toBe(`translate(25%, -50%) scale(${1.5 * 1.08})`);
});

test("pan starts 3% of the canvas width to the left", () => {
  render(<AdvancedTimelineComposition document={storyDocument({ motion: "pan" })} previewSources={TYPED_SOURCES} />);
  expect(screen.getAllByTestId("clip-frame")[1]!.style.transform).toBe("translate(22%, -50%) scale(1.5)");
});

test("highlight draws a 6px copper outline and arrow a 120px copper arrow", () => {
  render(
    <AdvancedTimelineComposition
      document={storyDocument({ emphasis: { highlight: true, arrow: true } })}
      previewSources={TYPED_SOURCES}
    />,
  );
  const highlight = screen.getByTestId("clip-highlight") as HTMLElement;
  expect([highlight.style.outlineWidth, highlight.style.outlineStyle, highlight.style.outlineColor]).toEqual([
    "6px",
    "solid",
    "#d49a79",
  ]);
  const arrow = screen.getByTestId("clip-arrow");
  expect(arrow.getAttribute("width")).toBe("120");
  expect(arrow.getAttribute("fill")).toBe("#d49a79");
});

test("a hidden-arrow emphasis draws the highlight only", () => {
  render(
    <AdvancedTimelineComposition
      document={storyDocument({ emphasis: { highlight: true, arrow: false } })}
      previewSources={TYPED_SOURCES}
    />,
  );
  expect(screen.getByTestId("clip-highlight")).toBeDefined();
  expect(screen.queryByTestId("clip-arrow")).toBeNull();
});

test("the arrow points up from below when the card has no room above it", () => {
  const document = storyDocument({ emphasis: { highlight: false, arrow: true } });
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  // This clip sits half a canvas up, so its top edge is above the canvas.
  const below = screen.getByTestId("clip-arrow");
  expect(below.getAttribute("data-placement")).toBe("below");
  expect(below.style.transform).toContain("rotate(180deg)");
  cleanup();

  const low = storyDocument({ emphasis: { highlight: false, arrow: true } });
  (low.clips![1] as { position: unknown }).position = { x: 0, y: 0.2, scale: 0.5 };
  render(<AdvancedTimelineComposition document={low} previewSources={TYPED_SOURCES} />);
  expect(screen.getByTestId("clip-arrow").getAttribute("data-placement")).toBe("above");
});

// Narration (spec 2026-10-31): word-highlight captions, keyframed volume, held clips.
test("volumeAt holds before the first keyframe, interpolates between, and holds after the last", () => {
  const keys = [
    { frame: 10, volume: 1 },
    { frame: 20, volume: 0.2 },
  ];
  expect(volumeAt(0, keys, 0.5)).toBe(1);
  expect(volumeAt(15, keys, 0.5)).toBeCloseTo(0.6);
  expect(volumeAt(40, keys, 0.5)).toBe(0.2);
  expect(volumeAt(5, [], 0.5)).toBe(0.5);
});

test("a video clip without keyframes passes no volume, and with keyframes follows the curve", () => {
  render(<AdvancedTimelineComposition document={typedTimelineDocument()} previewSources={TYPED_SOURCES} />);
  expect(mediaProps.video.every((props) => props.volume === undefined)).toBe(true);
  cleanup();
  mediaProps.video.length = 0;

  const document = typedTimelineDocument();
  Object.assign(document.clips![1]!, { volume_keyframes: [{ frame: 0, volume: 1 }, { frame: 10, volume: 0.12 }] });
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  const volume = mediaProps.video.find((props) => typeof props.volume === "function")!.volume as (f: number) => number;
  expect(volume(10)).toBeCloseTo(0.12);
});

test("an audio clip's keyframes scale its own volume and still fade", () => {
  const document = typedTimelineDocument();
  const audio = document.clips!.find((clip) => clip.kind === "audio")!;
  Object.assign(audio, { volume: 1, fade_in_frames: 0, fade_out_frames: 0, volume_keyframes: [{ frame: 0, volume: 0.45 }] });
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  const volume = mediaProps.audio[0]!.volume as (f: number) => number;
  expect(volume(5)).toBeCloseTo(0.45);
});

test("a word-highlight cue draws its words and marks the one being spoken", () => {
  const document = typedTimelineDocument();
  const caption = document.clips!.find((clip) => clip.kind === "caption")! as Extract<
    NonNullable<EditDocumentV2["clips"]>[number],
    { kind: "caption" }
  >;
  caption.style_slot = "word_highlight";
  caption.cues = [
    {
      from_frame: 0,
      duration_in_frames: 20,
      text: "Halo semua",
      words: [
        { from_frame: 0, duration_in_frames: 10, text: "Halo" },
        { from_frame: 10, duration_in_frames: 10, text: "semua" },
      ],
    },
  ];
  currentFrame.value = 12;
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  const words = screen.getAllByTestId("caption-word") as HTMLElement[];
  expect(words.map((word) => [word.textContent, word.getAttribute("data-active")])).toEqual([
    ["Halo", "false"],
    ["semua", "true"],
  ]);
});

test("a held clip freezes on its last source frame only past its source", () => {
  const document = typedTimelineDocument();
  const clip = document.clips![1]! as Extract<NonNullable<EditDocumentV2["clips"]>[number], { kind: "video" }>;
  const asset = document.asset_refs!.find((ref) => ref.asset_id === clip.asset_id)!;
  const remaining = 10;
  asset.duration_in_frames = 200;
  Object.assign(clip, { hold_after_source: true, source_from_frame: 200 - remaining });

  currentFrame.value = remaining - 1;
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  expect(screen.queryByTestId("freeze")).toBeNull();
  // The same Freeze element before and after, so the decoder is never remounted.
  expect(screen.getByTestId("freeze-idle")).toBeTruthy();
  cleanup();

  currentFrame.value = remaining + 5;
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  expect(screen.getByTestId("freeze").getAttribute("data-frame")).toBe(String(remaining - 1));
});


test("ducking keeps the operator's own audio volume", () => {
  const document = typedTimelineDocument();
  const audio = document.clips!.find((clip) => clip.kind === "audio")!;
  Object.assign(audio, { volume: 0.5, fade_in_frames: 0, fade_out_frames: 0, volume_keyframes: [{ frame: 0, volume: 0.12 }] });
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  const volume = mediaProps.audio[0]!.volume as (f: number) => number;
  expect(volume(5)).toBeCloseTo(0.06);
});


test("an audio clip without a source draws nothing over the picture, but is still reported", () => {
  // Audio has no picture: a missing voice must never blank the frame (2026-11-01).
  const reported: string[] = [];
  render(
    <AdvancedTimelineComposition
      document={typedTimelineDocument()}
      previewSources={{ asset_video: TYPED_SOURCES.asset_video }}
      onPreviewUnavailable={(assetId) => reported.push(assetId)}
    />,
  );
  expect(screen.queryAllByText("Audio preview unavailable")).toHaveLength(0);
  expect(reported).toContain("asset_music");
});

// Tier 2 (spec 2026-11-08 §6): video clips fade their picture and their own sound.
function fadedVideoDocument(): EditDocumentV2 {
  const document = documentV2();
  const video = document.clips!.find((clip) => clip.clip_id === "clip_video")!;
  Object.assign(video, { duration_in_frames: 60, fade_in_frames: 10, fade_out_frames: 10 });
  return document;
}

test("a video clip fades in and out", () => {
  const opacities = [0, 5, 30, 59].map((frame) => {
    currentFrame.value = frame;
    render(<AdvancedTimelineComposition document={fadedVideoDocument()} previewSources={SOURCES} />);
    const opacity = Number(screen.getByTestId("clip-fade").style.opacity);
    cleanup();
    return opacity;
  });
  expect(opacities[0]).toBe(0);
  expect(opacities[1]).toBeCloseTo(0.5);
  expect(opacities[2]).toBe(1);
  expect(opacities[3]).toBeCloseTo(0.1, 1);
  render(<AdvancedTimelineComposition document={fadedVideoDocument()} previewSources={SOURCES} />);
  const volume = mediaProps.video.at(-1)?.volume as (frame: number) => number;
  expect(volume(5)).toBeCloseTo(0.5);
});

test("a video clip without fades is drawn as before, fully opaque", () => {
  render(<AdvancedTimelineComposition document={documentV2()} previewSources={SOURCES} />);
  expect(screen.queryByTestId("clip-fade")).toBeNull();
  expect(mediaProps.video.every((props) => props.volume === undefined)).toBe(true);
});

// Tier 3a (spec 2026-11-08 section 7): a clip plays its source at its speed, and keeps its pitch.
test("a 2x video clip plays at 2x and keeps its pitch", () => {
  const document = documentV2();
  Object.assign(document.clips!.find((clip) => clip.kind === "video")!, { speed: 2 });
  render(<AdvancedTimelineComposition document={document} previewSources={SOURCES} />);
  expect(mediaProps.video[0]).toMatchObject({ playbackRate: 2, preservePitch: true });
});

test("a video clip at normal speed passes no speed, so its render is unchanged", () => {
  render(<AdvancedTimelineComposition document={documentV2()} previewSources={SOURCES} />);
  expect(mediaProps.video[0]!.playbackRate).toBeUndefined();
  expect(mediaProps.video[0]!.preservePitch).toBeUndefined();
});

test("an audio clip plays at its speed", () => {
  const document = documentV2();
  Object.assign(document.clips!.find((clip) => clip.kind === "audio")!, { speed: 0.5 });
  render(<AdvancedTimelineComposition document={document} previewSources={SOURCES} />);
  expect(mediaProps.audio[0]).toMatchObject({ playbackRate: 0.5 });
});

test("a held 2x clip freezes where its source ends at that speed", () => {
  const document = typedTimelineDocument();
  const clip = document.clips![1]! as Extract<NonNullable<EditDocumentV2["clips"]>[number], { kind: "video" }>;
  const asset = document.asset_refs!.find((ref) => ref.asset_id === clip.asset_id)!;
  asset.duration_in_frames = 200;
  // 20 source frames left at 2x last 10 timeline frames.
  Object.assign(clip, { hold_after_source: true, source_from_frame: 180, speed: 2 });
  currentFrame.value = 15;
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  expect(screen.getByTestId("freeze").getAttribute("data-frame")).toBe("9");
});

// Studio effects layer (spec 2026-11-09): moves, blur-fill, dim, marks, two caption styles, cards.
type Effects = StoryClip & { moves?: unknown[]; background?: string; dim?: number };
const effectsDocument = (fields: Effects) => storyDocument(fields as StoryClip);
const MARK = { kind: "box", x: 0.2, y: 0.2, w: 0.3, h: 0.2, from_frame: 0, to_frame: 600, side: "top", color: "alert" };

test("blur-fill, dim and a mark draw on the clip", () => {
  render(
    <AdvancedTimelineComposition
      document={effectsDocument({
        background: "blur_fill",
        dim: 0.5,
        emphasis: { highlight: false, arrow: false, marks: [MARK] } as StoryClip["emphasis"],
      })}
      previewSources={TYPED_SOURCES}
    />,
  );
  expect(screen.getByTestId("clip-blur-fill")).toBeDefined();
  expect((screen.getByTestId("clip-dim") as HTMLElement).style.opacity).toBe("0.5");
  expect(screen.getByTestId("clip-mark").getAttribute("data-mark-kind")).toBe("box");
});

test("blur-fill blurs an eighth-size copy and scales it up, so a render stays cheap", () => {
  // A full-canvas blur(48px) made a 60 s render five times slower (plan Task 8, 2026-11-10).
  render(<AdvancedTimelineComposition document={effectsDocument({ background: "blur_fill" })} previewSources={TYPED_SOURCES} />);
  const layer = screen.getByTestId("clip-blur-fill-layer") as HTMLElement;
  expect(layer.style.width).toBe("12.5%");
  expect(layer.style.transform).toContain("scale(8.8)");
});

test("a movie's blur-fill blurs each frame inside its small canvas, never as a CSS filter", () => {
  // A CSS blur over a layer that changes every frame re-rasterizes every frame (plan Task 8, 2026-11-10).
  mediaProps.video.length = 0;
  render(<AdvancedTimelineComposition document={effectsDocument({ background: "blur_fill" })} previewSources={TYPED_SOURCES} />);
  const canvas = screen.getByTestId("clip-blur-fill").querySelector("canvas")!;
  expect(canvas.style.filter).toBe("");
  const calls: unknown[][] = [];
  const context = {
    filter: "none",
    clearRect: (...args: unknown[]) => calls.push(["clear", ...args]),
    drawImage: (...args: unknown[]) => calls.push(["draw", context.filter, ...args.slice(1)]),
  };
  canvas.getContext = (() => context) as never;
  const onVideoFrame = mediaProps.video.map((props) => props.onVideoFrame).find((call) => typeof call === "function") as (image: unknown) => void;
  onVideoFrame({ displayWidth: canvas.width * 2, displayHeight: canvas.height });
  // The last frame is cleared, then the frame covers the canvas plus 3 sigma (18 px) on every side, so
  // the blur's transparent edge falls outside the canvas (review 2026-11-10).
  const [width, height] = [canvas.width + 36, canvas.height + 36];
  const scale = Math.max(width / (canvas.width * 2), height / canvas.height);
  expect(calls).toEqual([
    ["clear", 0, 0, canvas.width, canvas.height],
    ["draw", "blur(6px)", (canvas.width - canvas.width * 2 * scale) / 2, (canvas.height - canvas.height * scale) / 2, canvas.width * 2 * scale, canvas.height * scale],
  ]);
});

test("the blur-fill frame callback survives a re-render and still reaches the mounted canvas", () => {
  // Remotion 4.0.545's Player kept the first callback while every render made a new one and
  // re-attached the canvas, so the Studio preview lost the blurred background (f1, 2026-11-26).
  mediaProps.video.length = 0;
  const document = effectsDocument({ background: "blur_fill" });
  const { rerender } = render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  const callbacks = () => mediaProps.video.map((props) => props.onVideoFrame).filter((call) => typeof call === "function");
  const first = callbacks()[0] as (image: unknown) => void;
  rerender(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  expect(callbacks().at(-1)).toBe(first);
  const canvas = screen.getByTestId("clip-blur-fill").querySelector("canvas")!;
  const calls: string[] = [];
  canvas.getContext = (() => ({ filter: "none", clearRect: () => calls.push("clear"), drawImage: () => calls.push("draw") })) as never;
  first({ displayWidth: canvas.width, displayHeight: canvas.height });
  expect(calls).toEqual(["clear", "draw"]);
});

test("turning blur-fill on remounts the clip's video, so a paused preview draws the background", () => {
  // A paused player does not redraw for a new frame callback (review 2026-11-10).
  // A clip that already has an effect keeps its layers, so only a key makes the video remount.
  const { rerender } = render(<AdvancedTimelineComposition document={effectsDocument({ dim: 0.3 })} previewSources={TYPED_SOURCES} />);
  const before = mediaProps.mounts;
  rerender(<AdvancedTimelineComposition document={effectsDocument({ dim: 0.3, background: "blur_fill" })} previewSources={TYPED_SOURCES} />);
  expect(mediaProps.mounts).toBe(before + 1);
});

test("blur-fill on a video draws the clip's own frames, with no second decoder", () => {
  // A second Video of the same source made a 60 s render five times slower (plan Task 8, 2026-11-10).
  mediaProps.video.length = 0;
  render(<AdvancedTimelineComposition document={effectsDocument({ background: "blur_fill" })} previewSources={TYPED_SOURCES} />);
  expect(screen.getByTestId("clip-blur-fill").querySelector('[data-testid="video"]')).toBeNull();
  expect(mediaProps.video.some((props) => typeof props.onVideoFrame === "function")).toBe(true);
  expect(screen.getByTestId("clip-blur-fill").querySelector("canvas")).not.toBeNull();
});

test("dim veils only its own clip's picture", () => {
  // Spec 2026-11-09, 3.3: "a black veil over the clip's own picture" (review 2026-11-10).
  render(
    <AdvancedTimelineComposition
      document={effectsDocument({ dim: 0.4, fit: "fill", position: { x: 0.1, y: 0, scale: 0.5 } } as Effects)}
      previewSources={TYPED_SOURCES}
    />,
  );
  const veil = screen.getByTestId("clip-dim") as HTMLElement;
  expect(veil.style.width).toBe("50%");
  expect(veil.style.left).toBe("35%");
});

test("with blur-fill, dim veils the whole canvas, the blurred copy being part of the clip", () => {
  render(
    <AdvancedTimelineComposition
      document={effectsDocument({ dim: 0.4, background: "blur_fill", fit: "fill", position: { x: 0, y: 0, scale: 0.5 } } as Effects)}
      previewSources={TYPED_SOURCES}
    />,
  );
  expect((screen.getByTestId("clip-dim") as HTMLElement).style.width).toBe("");
});

test("a clip without effects draws no blur-fill, dim or marks", () => {
  render(<AdvancedTimelineComposition document={storyDocument({})} previewSources={TYPED_SOURCES} />);
  expect(screen.queryByTestId("clip-blur-fill")).toBeNull();
  expect(screen.queryByTestId("clip-dim")).toBeNull();
  expect(screen.queryByTestId("clip-mark")).toBeNull();
});

test("moves draw through their keyframes, stacked on the placement", () => {
  const moves = [
    { frame: 0, scale: 1, x: 0, y: 0, ease: "linear" },
    { frame: 10, scale: 2, x: 0, y: 0.1, ease: "linear" },
  ];
  currentFrame.value = 5;
  render(<AdvancedTimelineComposition document={effectsDocument({ moves })} previewSources={TYPED_SOURCES} />);
  expect(screen.getAllByTestId("clip-frame")[1]!.style.transform).toBe("translate(25%, -45%) scale(2.25)");
});

function captionDocument(style: string, words?: { text: string; from_frame: number; duration_in_frames: number }[]) {
  const document = typedTimelineDocument();
  const caption = document.clips!.find((clip) => clip.kind === "caption")! as Extract<
    NonNullable<EditDocumentV2["clips"]>[number],
    { kind: "caption" }
  >;
  caption.style_slot = style;
  caption.cues = [{ from_frame: 0, duration_in_frames: 60, text: "Kok bisa ya? Siapa yang merintahin?", ...(words ? { words } : {}) }];
  return document;
}

test("kinetic shows one group of words at a time", () => {
  const words = ["Kok", "bisa", "ya?", "Siapa", "yang", "merintahin?"].map((text, i) => ({ text, from_frame: i * 10, duration_in_frames: 10 }));
  currentFrame.value = 35;
  render(<AdvancedTimelineComposition document={captionDocument("kinetic", words)} previewSources={TYPED_SOURCES} />);
  const cue = screen.getByTestId("caption-cue");
  expect(cue.getAttribute("data-caption-style")).toBe("kinetic");
  expect(cue.textContent).toBe("Siapa yang merintahin?");
});

test("kinetic cue without words keeps its text", () => {
  render(<AdvancedTimelineComposition document={captionDocument("kinetic")} previewSources={TYPED_SOURCES} />);
  expect(screen.getByTestId("caption-cue").textContent).toBe("Kok bisa ya? Siapa yang merintahin?");
});

test("a card text clip draws a white card", () => {
  const document = typedTimelineDocument();
  document.clips!.push({
    kind: "text", clip_id: "clip_card", track_id: "track_overlay", from_frame: 0, duration_in_frames: 30,
    ownership: "ai_managed", hidden: false, locked: false, heading: "Siapa yang merintahin?", body: "", style_slot: "card",
  } as never);
  document.tracks.find((track) => track.track_id === "track_overlay")!.clip_ids!.push("clip_card");
  render(<AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />);
  const card = screen.getByTestId("text-card") as HTMLElement;
  expect(card.style.backgroundColor).toBe("#ffffff");
  expect(card.textContent).toBe("Siapa yang merintahin?");
});

// Style slots (plan 2026-12-08, Task 2): with no provider and no module, every layer draws exactly
// as it did before the slots existed. The digests were captured from the composition before the
// slot wiring, drawing the effects-v1 capsule with every clip mounted at one clip-relative frame.
const EFFECTS_V1_DIGESTS: Record<number, string> = {
  0: "e379f6ded8420bea42746fe92ae58dc2ed809ba8e6718a0b812075c7c15eb4e8",
  20: "fa0dd6db11ad03a186ea01ad9b2521d6b18d813932ab47b82afcab0ba4788407",
  40: "5930c4565cd528ec21608e5bfd57611d8ce4ea95ea01cac43020cb4dd9a7f2f4",
  60: "fb3b6e0414c6c055d443e90d7c3e63ee96f04ab9d590a1bbdd1211b04bbe660d",
  90: "fb3b6e0414c6c055d443e90d7c3e63ee96f04ab9d590a1bbdd1211b04bbe660d",
};

test("without a provider every clip renders as today", async () => {
  const { createHash } = await import("node:crypto");
  const document = (await Bun.file(
    new URL("../../../../packages/remotion-composition/releases/effects-v1/document.json", import.meta.url),
  ).json()) as EditDocumentV2;
  const sources = Object.fromEntries((document.asset_refs ?? []).map((ref) => [ref.asset_id, `/public/${ref.asset_id}.bin`]));
  const digests: Record<number, string> = {};
  for (const frame of Object.keys(EFFECTS_V1_DIGESTS).map(Number)) {
    currentFrame.value = frame;
    const { container, unmount } = render(<AdvancedTimelineComposition document={document} previewSources={sources} />);
    digests[frame] = createHash("sha256").update(container.innerHTML).digest("hex");
    unmount();
  }
  expect(digests).toEqual(EFFECTS_V1_DIGESTS);
});

const slotCaption: StyleModules = { caption: ({ text }) => <p data-testid="slot-caption">{text}</p> };

test("a caption module replaces the cue look", () => {
  render(
    <StyleSlotsProvider modules={slotCaption}>
      <AdvancedTimelineComposition document={captionDocument("boxed")} previewSources={TYPED_SOURCES} />
    </StyleSlotsProvider>,
  );
  expect(screen.getByTestId("slot-caption").textContent).toBe("Kok bisa ya? Siapa yang merintahin?");
  expect(screen.queryByTestId("caption-cue")).toBeNull();
});

test("a throwing caption module falls back to the built-in cue", () => {
  const warn = spyOn(console, "warn").mockImplementation(() => undefined);
  const error = spyOn(console, "error").mockImplementation(() => undefined);
  const Broken = () => {
    throw new Error("module failed");
  };
  render(
    <StyleSlotsProvider modules={{ caption: Broken }}>
      <AdvancedTimelineComposition document={captionDocument("boxed")} previewSources={TYPED_SOURCES} />
    </StyleSlotsProvider>,
  );
  expect(screen.getByTestId("caption-cue").textContent).toBe("Kok bisa ya? Siapa yang merintahin?");
  expect(warn.mock.calls.filter(([name]) => name === "style_slot_failed")).toEqual([["style_slot_failed", "caption"]]);
  warn.mockRestore();
  error.mockRestore();
});

test("a slot that falls back is reported to the provider's listener, with its name only", () => {
  // Task 8: the isolated preview frame tells Studio a slot fell back; the render passes no listener.
  const error = spyOn(console, "error").mockImplementation(() => undefined);
  const warn = spyOn(console, "warn").mockImplementation(() => undefined);
  const failed: unknown[][] = [];
  const Broken = () => {
    throw new Error("module failed with a long message that must never travel");
  };
  render(
    <StyleSlotsProvider modules={{ caption: Broken }} onSlotFailed={(...args: unknown[]) => failed.push(args)}>
      <AdvancedTimelineComposition document={captionDocument("boxed")} previewSources={TYPED_SOURCES} />
    </StyleSlotsProvider>,
  );
  expect(screen.getByTestId("caption-cue").textContent).toBe("Kok bisa ya? Siapa yang merintahin?");
  expect(failed).toEqual([["caption"]]);
  warn.mockRestore();
  error.mockRestore();
});

/** Two video clips meeting on frame 30: a hard cut. */
function cutDocument() {
  const document = typedTimelineDocument();
  const [first, next] = ["clip_a", "clip_b"].map((id) => document.clips!.find((clip) => clip.clip_id === id)!);
  first!.duration_in_frames = 30;
  Object.assign(next!, { from_frame: 30, duration_in_frames: 30 });
  return document;
}

const slotTransition: StyleModules = {
  transition: ({ progress, side, children }) => (
    <div data-testid="slot-transition" data-side={side} data-progress={progress}>
      {children}
    </div>
  ),
};

test("transition animates only the window around a hard cut and rests elsewhere", () => {
  const document = cutDocument();
  const seen = (frame: number) => {
    currentFrame.value = frame;
    const { unmount } = render(
      <StyleSlotsProvider modules={slotTransition}>
        <AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />
      </StyleSlotsProvider>,
    );
    const wrapped = screen.queryAllByTestId("slot-transition").map((node) => [node.dataset.side, Number(node.dataset.progress)]);
    unmount();
    return wrapped;
  };
  // Frames are clip-relative: clip_a is out over 22..29, clip_b is in over 0..7. Outside, a module
  // rests where it is invisible: out at 0 before its window, in at 1 after it.
  expect(seen(21)).toEqual([["out", 0], ["in", 1]]);
  expect(seen(22)).toEqual([["out", 0], ["in", 1]]);
  expect(seen(29)).toEqual([["out", 1], ["in", 1]]);
  expect(seen(0)).toEqual([["out", 0], ["in", 0]]);
  expect(seen(7)).toEqual([["out", 0], ["in", 1]]);
  expect(seen(8)).toEqual([["out", 0], ["in", 1]]);
  // A module never moves a clip: the sequences carry the document's own timing.
  currentFrame.value = 0;
  render(
    <StyleSlotsProvider modules={slotTransition}>
      <AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />
    </StyleSlotsProvider>,
  );
  const timing = (name: string) => {
    const node = screen.getAllByTestId("sequence").find((sequence) => sequence.dataset.name === name)!;
    return [node.dataset.from, node.dataset.duration];
  };
  expect(timing("clip_a")).toEqual(["0", "30"]);
  expect(timing("clip_b")).toEqual(["30", "30"]);
});

test("the media never remounts when a transition window opens or closes", () => {
  const document = cutDocument();
  const tree = () => (
    <StyleSlotsProvider modules={slotTransition}>
      <AdvancedTimelineComposition document={document} previewSources={TYPED_SOURCES} />
    </StyleSlotsProvider>
  );
  currentFrame.value = 21;
  const view = render(tree());
  const mounted = mediaProps.mounts;
  expect(mounted).toBeGreaterThan(0);
  for (const frame of [22, 29, 30, 37, 38, 3, 8]) {
    currentFrame.value = frame;
    view.rerender(tree());
  }
  expect(mediaProps.mounts).toBe(mounted);
});

test("a clip that is not on a hard cut gets no transition", () => {
  currentFrame.value = 0;
  render(
    <StyleSlotsProvider modules={slotTransition}>
      <AdvancedTimelineComposition document={typedTimelineDocument()} previewSources={TYPED_SOURCES} />
    </StyleSlotsProvider>,
  );
  expect(screen.queryByTestId("slot-transition")).toBeNull();
});
