import { useEffect, useId, useState } from "react";
import { ArrowUpRight, Eye, EyeOff, Focus, Lock, LockOpen, MousePointerClick, MoveHorizontal, MoveVertical, PanelRight, Square, Volume2, VolumeX, X, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";

import type { EditDocumentOperation, EditDocumentV2 } from "@/api/control-plane";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale";
import { setPositionPreset, type PositionPreset } from "./story/story_edits";
import { slipClip, slipRange } from "./timeline_edits";
import { IconToggle, NumberField, ReadOnlyRow, Row, Section, SelectRow, SliderRow, TextBox, TimeField, Tool } from "./InspectorFields";
import { PanelHead } from "./PanelHead";
import { clipLabel } from "./TimelineClip";
import { issueSentence } from "./IssuesPanel";
import { formatTimecode, sourceSpan, timelineIssues, trackName } from "./timeline_domain";
import { MOVE_PRESETS, movePreset } from "./move_presets";
import { speedPercent, type Move } from "@thoth/remotion-composition";

/** The speeds a clip may play at; the server accepts exactly these (Tier 3a). */
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

type Props = {
  document: EditDocumentV2;
  selectedClipId: string;
  selectedTrackId: string;
  onOperation: (operation: EditDocumentOperation) => void;
  /** The clip's human name (spec 2026-11-01); absent, the Timeline's own words for it. */
  labelOf?: (clip: NonNullable<EditDocumentV2["clips"]>[number]) => string;
  /** At 1024 an Inspector with nothing selected folds to a narrow rail (spec 2026-11-08 §5.1). */
  rail?: boolean;
  /** Where Punch in lands (spec 2026-11-09); absent, the clip's first frame. */
  playheadFrame?: number;
};

const MOVE_ICONS: Record<(typeof MOVE_PRESETS)[number], LucideIcon> = {
  punch_in: Focus,
  push_in: ZoomIn,
  pan_across: MoveHorizontal,
  scroll_down: MoveVertical,
  pull_out: ZoomOut,
};

const newId = () => `op_${crypto.randomUUID()}`;

/** Shown wherever a persisted optional field carries no value. */
const NOT_SET = "—";

const PRESETS: PositionPreset[] = ["top", "middle", "lower"];

/** Omit distributed over the operation union, so each member keeps its own fields. */
type OperationDraft = EditDocumentOperation extends infer T
  ? T extends EditDocumentOperation
    ? Omit<T, "operation_id">
    : never
  : never;

/** A fraction as a percent with at most one decimal, and back, without float noise. */
const percentOf = (fraction: number) => String(Math.round(fraction * 1000) / 10);
const fractionOf = (percent: number) => Math.round(percent * 100) / 10000;
/** The server's longest fade (`FadeFrames`). */
const MAX_FADE_FRAMES = 300;

/** Where a text clip's heading sits, Style B's card included (spec 2026-11-09, 3.6 and 3.7). */
const TEXT_PLACES = [
  ["title_top", "top"],
  ["title", "middle"],
  ["title_lower", "lower"],
  ["card", "card"],
] as const;

type VideoClipOf = Extract<NonNullable<EditDocumentV2["clips"]>[number], { kind: "video" }>;
type MarkOf = NonNullable<NonNullable<VideoClipOf["emphasis"]>["marks"]>[number];

/**
 * Background, Dim, Moves and Marks for one video clip (spec 2026-11-09, 3.7). Every change is one
 * operation, so one undo step; marks are shown in clip time and stored in source frames.
 */
function EffectsFields({
  clip,
  fps,
  frozen,
  playheadFrame,
  onOperation,
  onProblem,
}: {
  clip: VideoClipOf;
  fps: number;
  frozen: boolean;
  playheadFrame: number;
  onOperation: (operation: EditDocumentOperation) => void;
  onProblem: (problem: string | null) => void;
}) {
  const { t } = useLocale();
  const ids = { background: useId(), dim: useId() };
  const send = (operation: OperationDraft) =>
    onOperation({ ...operation, operation_id: newId() } as EditDocumentOperation);
  const moves = (clip.moves ?? []) as Move[];
  const marks = clip.emphasis?.marks ?? [];
  const speed = speedPercent(clip);
  // A split or trim can leave a mark's window starting before the clip or ending after it.
  const toClip = (source: number) =>
    Math.min(clip.duration_in_frames, Math.max(0, Math.round(((source - clip.source_from_frame) * 100) / speed)));
  const toSource = (frame: number) => clip.source_from_frame + Math.floor((frame * speed) / 100);
  const stored = Math.round((clip.dim ?? 0) * 100);
  const [dim, setDim] = useState(stored);
  useEffect(() => setDim(stored), [stored]);
  const commitDim = () => {
    if (dim !== stored) send({ kind: "set_clip_dim", clip_id: clip.clip_id, dim: dim / 100 });
  };
  const setMoves = (next: Move[]) => send({ kind: "set_clip_moves", clip_id: clip.clip_id, moves: next });
  const setMarks = (next: MarkOf[]) => send({ kind: "set_clip_marks", clip_id: clip.clip_id, marks: next });
  const addMark = (kind: "box" | "arrow") =>
    setMarks([
      ...marks,
      {
        kind,
        ...(kind === "box" ? { x: 0.35, y: 0.35, w: 0.3, h: 0.3 } : { x: 0.5, y: 0.5, w: 0, h: 0 }),
        side: "top",
        from_frame: clip.source_from_frame,
        to_frame: toSource(clip.duration_in_frames),
        color: "accent",
      },
    ]);
  const updateMark = (index: number, change: Partial<MarkOf>) => {
    const next = { ...marks[index]!, ...change };
    if (next.to_frame <= next.from_frame) {
      onProblem(t("studio.effects.markWindow"));
      return false as const;
    }
    if (next.kind === "box" && (next.x + (next.w ?? 0) > 1 || next.y + (next.h ?? 0) > 1)) {
      onProblem(t("studio.effects.markInside"));
      return false as const;
    }
    onProblem(null);
    setMarks(marks.map((mark, at) => (at === index ? next : mark)));
  };
  const percentField = (index: number, name: string, key: "x" | "y" | "w" | "h") => (
    <NumberField
      label={`${name} ${t(`studio.effects.mark.${key}`)}`}
      prefix={key.toUpperCase()}
      unit="%"
      shown={percentOf(marks[index]![key] ?? 0)}
      disabled={frozen}
      onCommit={(value) => {
        if (!(value >= 0 && value <= 100) || ((key === "w" || key === "h") && value === 0)) {
          onProblem(t("studio.timeline.outOfRange", { low: key === "w" || key === "h" ? "0.1" : "0", high: "100" }));
          return false;
        }
        return updateMark(index, { [key]: fractionOf(value) });
      }}
    />
  );

  return (
    <>
      <SelectRow
        id={ids.background}
        label={t("studio.effects.background")}
        value={clip.background ?? "none"}
        disabled={frozen}
        onChange={(event) =>
          send({ kind: "set_clip_background", clip_id: clip.clip_id, background: event.target.value as "none" | "blur_fill" })
        }
      >
        {(["none", "blur_fill"] as const).map((value) => (
          <option key={value} value={value}>
            {t(`studio.effects.background.${value}`)}
          </option>
        ))}
      </SelectRow>
      <SliderRow
        id={ids.dim}
        label={t("studio.effects.dim")}
        shown={`${dim}%`}
        min={0}
        max={80}
        step={5}
        value={dim}
        disabled={frozen}
        onChange={(event) => setDim(Number(event.target.value))}
        onPointerUp={commitDim}
        onKeyUp={commitDim}
        onBlur={commitDim}
      />
      <div role="group" aria-label={t("studio.effects.moves")} className="flex flex-col gap-1.5">
        <div className="flex min-h-6 items-center justify-between text-xs text-muted-ink">
          {t("studio.effects.moves")}
          {moves.length ? (
            <Button type="button" variant="ghost" size="xs" className="text-muted-ink pointer-coarse:h-11" disabled={frozen} onClick={() => setMoves([])}>
              {t("studio.effects.clearMoves")}
            </Button>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {MOVE_PRESETS.map((kind) => {
            const Icon = MOVE_ICONS[kind];
            return (
              <Tool
                key={kind}
                // The long one takes a line of its own, which leaves the other four in pairs.
                className={kind === "punch_in" ? "col-span-2" : undefined}
                icon={<Icon aria-hidden="true" />}
                disabled={frozen}
                onClick={() =>
                  setMoves(movePreset(kind, clip.duration_in_frames, fps, playheadFrame - clip.from_frame, moves))
                }
              >
                {t(`studio.effects.preset.${kind}`)}
              </Tool>
            );
          })}
        </div>
        {moves.map((move, index) => {
          const time = formatTimecode(move.frame, fps);
          const remove = t("studio.effects.removeKeyframe", { time });
          return (
            <div key={move.frame} className="flex items-center justify-between rounded-md bg-raised/60 pr-0.5 pl-2 text-xs text-ink tabular-nums">
              <span>{`${time} · ${Math.round(move.scale * 100)}%`}</span>
              <Button type="button" variant="ghost" size="icon-xs" className="text-muted-ink pointer-coarse:size-11" disabled={frozen} aria-label={remove} title={remove} onClick={() => setMoves(moves.filter((_, at) => at !== index))}>
                <X aria-hidden="true" />
              </Button>
            </div>
          );
        })}
      </div>
      <div role="group" aria-label={t("studio.effects.marks")} className="flex flex-col gap-1.5">
        <span className="pt-1.5 text-xs text-muted-ink">{t("studio.effects.marks")}</span>
        <div className="grid grid-cols-2 gap-1.5">
          <Tool icon={<Square aria-hidden="true" />} disabled={frozen} onClick={() => addMark("box")}>
            {t("studio.effects.addBox")}
          </Tool>
          <Tool icon={<ArrowUpRight aria-hidden="true" />} disabled={frozen} onClick={() => addMark("arrow")}>
            {t("studio.effects.addArrow")}
          </Tool>
        </div>
        {marks.map((mark, index) => {
          const name = t(`studio.effects.mark.${mark.kind}`, { n: String(index + 1) });
          const remove = t("studio.effects.removeMark", { name });
          return (
            <div key={index} role="group" aria-label={name} className="flex flex-col gap-1.5 rounded-lg border border-hairline p-2">
              <div className="flex items-center justify-between text-xs font-medium text-ink">
                {name}
                <Button type="button" variant="ghost" size="icon-xs" className="text-muted-ink pointer-coarse:size-11" disabled={frozen} aria-label={remove} title={remove} onClick={() => setMarks(marks.filter((_, at) => at !== index))}>
                  <X aria-hidden="true" />
                </Button>
              </div>
              <Row label={t("studio.timeline.position")}>
                {percentField(index, name, "x")}
                {percentField(index, name, "y")}
              </Row>
              {mark.kind === "box" ? (
                <Row label={t("studio.effects.mark.size")}>
                  {percentField(index, name, "w")}
                  {percentField(index, name, "h")}
                </Row>
              ) : null}
              <Row label={t("studio.inspector.shown")}>
                <TimeField
                  label={`${name} ${t("studio.effects.mark.from")}`}
                  frame={toClip(mark.from_frame)}
                  fps={fps}
                  disabled={frozen}
                  onCommit={(frame) => updateMark(index, { from_frame: Math.max(0, toSource(frame)) })}
                />
                <TimeField
                  label={`${name} ${t("studio.effects.mark.to")}`}
                  prefix="–"
                  frame={toClip(mark.to_frame)}
                  fps={fps}
                  disabled={frozen}
                  onCommit={(frame) => updateMark(index, { to_frame: Math.max(1, toSource(frame)) })}
                />
              </Row>
              <SelectRow
                id={`${clip.clip_id}_mark_${index}_color`}
                label={t("studio.effects.mark.color")}
                value={mark.color ?? "accent"}
                disabled={frozen}
                onChange={(event) => updateMark(index, { color: event.target.value as "accent" | "alert" })}
              >
                {(["accent", "alert"] as const).map((color) => (
                  <option key={color} value={color}>
                    {t(`studio.effects.color.${color}`)}
                  </option>
                ))}
              </SelectRow>
              {mark.kind === "arrow" ? (
                <SelectRow
                  id={`${clip.clip_id}_mark_${index}_side`}
                  label={t("studio.effects.mark.side")}
                  value={mark.side ?? "top"}
                  disabled={frozen}
                  onChange={(event) => updateMark(index, { side: event.target.value as "top" | "bottom" | "left" | "right" })}
                >
                  {(["top", "bottom", "left", "right"] as const).map((side) => (
                    <option key={side} value={side}>
                      {t(`studio.effects.side.${side}`)}
                    </option>
                  ))}
                </SelectRow>
              ) : null}
            </div>
          );
        })}
      </div>
    </>
  );
}

export function TimelineInspector({
  document,
  selectedClipId,
  selectedTrackId,
  onOperation,
  labelOf,
  rail = false,
  playheadFrame = 0,
}: Props) {
  const { t, plural } = useLocale();
  const ids = {
    volume: useId(),
    ownership: useId(),
    fit: useId(),
    speed: useId(),
    textPlace: useId(),
  };
  const fps = document.canvas.fps;
  const clip = document.clips?.find((candidate) => candidate.clip_id === selectedClipId);
  // The selected clip's own warnings (spec 2026-11-01, goal 7).
  const clipIssues = clip ? timelineIssues(document).filter((issue) => issue.target.kind === "clip" && issue.target.id === clip.clip_id) : [];
  const track = document.tracks.find(
    (candidate) => candidate.track_id === (clip?.track_id ?? selectedTrackId),
  );
  const frozen = clip?.locked === true || track?.locked === true;
  // Why the last typed value was refused; it belongs to one clip and clears with the selection.
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setProblem(null), [selectedClipId]);
  /** Refuse a typed value in place, saying what the field takes (carried minor, 2026-11-09). */
  const outOfRange = (low: number | string, high: number | string) => {
    setProblem(t("studio.timeline.outOfRange", { low: String(low), high: String(high) }));
    return false as const;
  };

  // Every control emits the same typed operation the timeline gestures emit.
  const emit = (operation: OperationDraft) =>
    onOperation({ ...operation, operation_id: newId() } as EditDocumentOperation);

  type Video = Extract<NonNullable<EditDocumentV2["clips"]>[number], { kind: "video" }>;

  /** Crop as the share cut from each side, in percent (spec 2026-11-08 §6). */
  const cropFields = (video: Video) => {
    const crop = video.crop ?? { left: 0, top: 0, width: 1, height: 1 };
    const sides = { left: crop.left, top: crop.top, right: 1 - crop.left - crop.width, bottom: 1 - crop.top - crop.height };
    const set = (side: keyof typeof sides, percent: number) => {
      if (!(percent >= 0 && percent <= 100)) return outOfRange(0, 100);
      const next = { ...sides, [side]: fractionOf(percent) };
      const width = Math.round((1 - next.left - next.right) * 10000) / 10000;
      const height = Math.round((1 - next.top - next.bottom) * 10000) / 10000;
      if (width <= 0 || height <= 0) {
        setProblem(t("studio.timeline.cropNone"));
        return false;
      }
      setProblem(null);
      emit({ kind: "set_clip_crop", clip_id: video.clip_id, crop: { left: next.left, top: next.top, width, height } });
    };
    const side = (name: keyof typeof sides, label: "studio.timeline.cropLeft" | "studio.timeline.cropTop" | "studio.timeline.cropRight" | "studio.timeline.cropBottom") => (
      <NumberField
        label={t(label)}
        prefix={t(`studio.effects.side.${name}`)}
        unit="%"
        shown={percentOf(sides[name])}
        disabled={frozen}
        onCommit={(percent) => set(name, percent)}
      />
    );
    return (
      <div role="group" aria-label={t("studio.timeline.crop")} className="flex flex-col gap-1.5">
        <Row
          label={t("studio.timeline.crop")}
          reset={video.crop ? {
            label: t("studio.timeline.resetCrop"),
            disabled: frozen,
            onClick: () => emit({ kind: "set_clip_crop", clip_id: video.clip_id, crop: null }),
          } : undefined}
        >
          {side("left", "studio.timeline.cropLeft")}
          {side("right", "studio.timeline.cropRight")}
        </Row>
        <Row label="">
          {side("top", "studio.timeline.cropTop")}
          {side("bottom", "studio.timeline.cropBottom")}
        </Row>
      </div>
    );
  };

  /** Offset in percent of the canvas and scale in percent (spec 2026-11-08 §6). */
  const positionFields = (video: Video) => {
    const position = video.position ?? { x: 0, y: 0, scale: 1 };
    const place = (next: Partial<typeof position>) =>
      emit({ kind: "set_clip_position", clip_id: video.clip_id, position: { ...position, ...next } });
    const within = (low: number, high: number, apply: (percent: number) => void) => (percent: number) =>
      percent >= low && percent <= high ? (setProblem(null), apply(percent)) : outOfRange(low, high);
    const moved = position.x !== 0 || position.y !== 0 || position.scale !== 1;
    return (
      <div role="group" aria-label={t("studio.timeline.position")} className="flex flex-col gap-1.5">
        {video.position ? (
          <Row label={t("studio.timeline.place")}>
            <div className="col-span-2 flex flex-wrap gap-1.5">
              {PRESETS.map((preset) => (
                <Tool key={preset} className="flex-auto justify-center" disabled={frozen} onClick={() => setPositionPreset(document, [video.clip_id], preset).forEach(onOperation)}>
                  {t(`studio.inspector.position.${preset}`)}
                </Tool>
              ))}
            </div>
          </Row>
        ) : null}
        <Row
          label={t("studio.timeline.position")}
          reset={moved ? { label: t("studio.timeline.resetPosition"), disabled: frozen, onClick: () => place({ x: 0, y: 0, scale: 1 }) } : undefined}
        >
          <NumberField
            label={t("studio.timeline.positionX")}
            prefix="X"
            unit="%"
            shown={percentOf(position.x)}
            disabled={frozen}
            onCommit={within(-100, 100, (percent) => place({ x: fractionOf(percent) }))}
          />
          <NumberField
            label={t("studio.timeline.positionY")}
            prefix="Y"
            unit="%"
            shown={percentOf(position.y)}
            disabled={frozen}
            onCommit={within(-100, 100, (percent) => place({ y: fractionOf(percent) }))}
          />
        </Row>
        <Row label={t("studio.timeline.scale")}>
          <NumberField
            label={t("studio.timeline.scale")}
            unit="%"
            shown={percentOf(position.scale)}
            disabled={frozen}
            onCommit={within(1, 400, (percent) => place({ scale: fractionOf(percent) }))}
          />
        </Row>
      </div>
    );
  };

  /** Speed from the presets (Tier 3a): the clip keeps its place and plays more or less source. */
  const speedField = (sped: { clip_id: string; asset_id: string; duration_in_frames: number; source_from_frame?: number; speed?: number; hold_after_source?: boolean }) => {
    const asset = document.asset_refs?.find((ref) => ref.asset_id === sped.asset_id);
    if (asset?.kind === "image") return null;
    const choose = (speed: (typeof SPEEDS)[number]) => {
      const room = asset?.duration_in_frames;
      const needed = (sped.source_from_frame ?? 0) + sourceSpan({ duration_in_frames: sped.duration_in_frames, speed });
      if (room != null && needed > room && !sped.hold_after_source) {
        setProblem(t("studio.menu.reason.no_source"));
        return;
      }
      setProblem(null);
      emit({ kind: "set_clip_speed", clip_id: sped.clip_id, speed });
    };
    return (
      <SelectRow
        id={ids.speed}
        label={t("studio.timeline.speed")}
        value={String(sped.speed ?? 1)}
        disabled={frozen}
        onChange={(event) => choose(Number(event.target.value) as (typeof SPEEDS)[number])}
      >
        {SPEEDS.map((speed) => (
          <option key={speed} value={String(speed)}>
            {`${speed}×`}
          </option>
        ))}
      </SelectRow>
    );
  };

  /** Where the clip starts in its source, in seconds: slip by number (Tier 3a). */
  const sourceStartField = (slipped: NonNullable<EditDocumentV2["clips"]>[number]) => {
    const range = slipRange(document, slipped);
    if (range === "still" || !("source_from_frame" in slipped)) return null;
    const tenths = (frames: number) => String(Math.floor((frames / fps) * 10) / 10);
    const set = (seconds: number) => {
      const frames = Math.round(seconds * fps);
      const max = typeof range === "string" ? 0 : range.max;
      if (!(frames >= 0)) return outOfRange(0, tenths(max));
      if (frames > max) {
        setProblem(t("studio.timeline.sourceStartMax", { seconds: tenths(max) }));
        return false;
      }
      setProblem(null);
      slipClip(document, slipped.clip_id, frames).operations.forEach(onOperation);
    };
    return (
      <Row label={t("studio.timeline.sourceStartShort")}>
        <NumberField
          label={t("studio.timeline.sourceStart")}
          unit={t("studio.timeline.secondsUnit")}
          shown={String(Math.round((slipped.source_from_frame / fps) * 10) / 10)}
          disabled={frozen}
          onCommit={set}
        />
      </Row>
    );
  };

  /** Fade in and out in seconds, on a video or audio clip (spec 2026-11-08 §6). */
  const fadeFields = (faded: { clip_id: string; duration_in_frames: number; fade_in_frames?: number; fade_out_frames?: number }) => {
    const fades = { in: faded.fade_in_frames ?? 0, out: faded.fade_out_frames ?? 0 };
    const seconds = (frames: number) => String(Math.round((frames / fps) * 10) / 10);
    const set = (side: "in" | "out", value: number) => {
      const frames = Math.round(value * fps);
      if (!(frames >= 0)) return outOfRange(0, seconds(MAX_FADE_FRAMES));
      if (frames > MAX_FADE_FRAMES) {
        setProblem(t("studio.timeline.fadeMax", { seconds: seconds(MAX_FADE_FRAMES) }));
        return false;
      }
      const next = { ...fades, [side]: frames };
      if (next.in + next.out > faded.duration_in_frames) {
        setProblem(t("studio.timeline.fadesTooLong"));
        return false;
      }
      setProblem(null);
      emit({ kind: "set_clip_fades", clip_id: faded.clip_id, fade_in_frames: next.in, fade_out_frames: next.out });
    };
    return (
      <Row label={t("studio.timeline.fade")}>
        {(["in", "out"] as const).map((side) => (
          <NumberField
            key={side}
            label={t(side === "in" ? "studio.timeline.fadeIn" : "studio.timeline.fadeOut")}
            prefix={t(side === "in" ? "studio.timeline.fadeInShort" : "studio.timeline.fadeOutShort")}
            unit={t("studio.timeline.secondsUnit")}
            shown={seconds(fades[side])}
            disabled={frozen}
            onCommit={(value) => set(side, value)}
          />
        ))}
      </Row>
    );
  };

  if (rail && !clip && !track) {
    return (
      <aside
        className="flex min-h-0 flex-col items-center bg-surface pt-3 text-faint lg:border-l lg:border-hairline"
        aria-label={t("studio.timeline.inspector")}
      >
        <PanelRight aria-hidden="true" size={16} />
        <span className="sr-only">{t("studio.timeline.selectSomething")}</span>
      </aside>
    );
  }

  const title = clip ? (labelOf?.(clip) ?? clipLabel(t, clip)) : track ? trackName(t, document, track) : t("studio.pane.inspector");
  const end = clip ? clip.from_frame + clip.duration_in_frames : 0;
  const issues = clip || track ? 0 : timelineIssues(document).length;
  // The same two switches on a clip and on a track; only the operation differs.
  const hiddenToggle = (hidden: boolean, disabled: boolean, onChange: (on: boolean) => void) => (
    <IconToggle label={t("studio.timeline.hidden")} icon={hidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />} checked={hidden} disabled={disabled} onChange={onChange} />
  );
  const lockedToggle = (locked: boolean, onChange: (on: boolean) => void) => (
    <IconToggle label={t("studio.timeline.lockedField")} icon={locked ? <Lock aria-hidden="true" /> : <LockOpen aria-hidden="true" />} checked={locked} onChange={onChange} />
  );
  return (
    <aside className="flex min-h-0 min-w-0 flex-col bg-surface lg:border-l lg:border-hairline" aria-label={t("studio.timeline.inspector")}>
      <PanelHead title={title}>
        {clip ? (
          <>
            {hiddenToggle(clip.hidden === true, frozen, (hidden) => emit({ kind: "set_clip_hidden", clip_id: clip.clip_id, hidden }))}
            {lockedToggle(clip.locked === true, (locked) => emit({ kind: "set_clip_locked", clip_id: clip.clip_id, locked }))}
          </>
        ) : track ? (
          <>
            {hiddenToggle(track.hidden === true, track.locked === true, (hidden) => emit({ kind: "set_track_visibility", track_id: track.track_id, hidden }))}
            <IconToggle
              label={t("studio.timeline.muted")}
              icon={track.muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
              checked={track.muted === true}
              disabled={track.locked === true}
              onChange={(muted) => emit({ kind: "set_track_muted", track_id: track.track_id, muted })}
            />
            {lockedToggle(track.locked === true, (locked) => emit({ kind: "set_track_locked", track_id: track.track_id, locked }))}
          </>
        ) : null}
      </PanelHead>
      <div className="min-h-0 flex-1 overflow-auto">
        {clip ? (
          <>
            <div className="flex flex-wrap justify-between gap-x-3 border-b border-hairline px-4 py-2 text-xs text-muted-ink">
              {track ? <span>{t("studio.timeline.track", { track: trackName(t, document, track) })}</span> : null}
              <span className="tabular-nums">{t("studio.story.seconds", { seconds: (clip.duration_in_frames / fps).toFixed(1) })}</span>
              {frozen ? (
                <span className="mt-1 flex w-full items-center gap-1.5 text-ink">
                  <Lock aria-hidden="true" className="size-3.5 shrink-0" />
                  <span>{t(clip.locked ? "studio.timeline.locked" : "studio.timeline.trackLocked")}</span>
                </span>
              ) : null}
            </div>
            {problem ? (
              // It stays in view: the field it is about may be far down the panel.
              <p role="alert" className="sticky top-0 z-10 border-b border-hairline bg-surface px-4 py-2 text-xs text-destructive">
                {problem}
              </p>
            ) : null}

            <Section title={t("studio.timeline.section.timing")}>
              <Row label={t("studio.timeline.start")}>
                <TimeField
                  label={t("studio.timeline.startTime")}
                  frame={clip.from_frame}
                  fps={fps}
                  disabled={frozen}
                  onCommit={(frame) =>
                    emit({ kind: "move_clip", clip_id: clip.clip_id, target_track_id: clip.track_id, from_frame: frame, ripple: false })
                  }
                />
                <TextBox
                  label={t("studio.timeline.startFrame")}
                  unit="f"
                  type="number"
                  min={0}
                  value={clip.from_frame}
                  disabled={frozen}
                  onChange={(event) =>
                    emit({ kind: "trim_clip_start", clip_id: clip.clip_id, from_frame: Number(event.target.value) })
                  }
                />
              </Row>
              <Row label={t("studio.timeline.end")}>
                <TimeField
                  label={t("studio.timeline.endTime")}
                  frame={end}
                  fps={fps}
                  disabled={frozen}
                  onCommit={(frame) => emit({ kind: "trim_clip_end", clip_id: clip.clip_id, end_frame: frame })}
                />
                <TextBox
                  label={t("studio.timeline.endFrame")}
                  unit="f"
                  type="number"
                  min={1}
                  value={end}
                  disabled={frozen}
                  onChange={(event) =>
                    emit({ kind: "trim_clip_end", clip_id: clip.clip_id, end_frame: Number(event.target.value) })
                  }
                />
              </Row>
              {clip.kind === "video" || clip.kind === "audio" ? (
                <>
                  {speedField(clip)}
                  {sourceStartField(clip)}
                  {fadeFields(clip)}
                </>
              ) : null}
            </Section>

            {clip.kind === "video" ? (
              <>
                <Section title={t("studio.timeline.section.transform")}>
                  <SelectRow
                    id={ids.fit}
                    label={t("studio.timeline.fit")}
                    value={clip.fit}
                    disabled={frozen}
                    onChange={(event) =>
                      emit({ kind: "set_clip_fit", clip_id: clip.clip_id, fit: event.target.value as typeof clip.fit })
                    }
                  >
                    {(["cover", "contain", "fill"] as const).map((fit) => (
                      <option key={fit} value={fit}>
                        {t(`studio.timeline.fit.${fit}`)}
                      </option>
                    ))}
                  </SelectRow>
                  {positionFields(clip)}
                  {cropFields(clip)}
                  {clip.blur_regions?.length ? (
                    // Detected subtitles arrive switched off: muting and blurring the speech leaves
                    // the viewer neither the words nor the text until narration replaces it.
                    <div className="flex flex-col gap-1.5 pt-1.5 text-xs text-muted-ink">
                      <span>{plural("studio.timeline.subtitles", clip.blur_regions.length)}</span>
                      {clip.blur_enabled ? (
                        <Tool className="justify-center" disabled={frozen} onClick={() => emit({ kind: "set_clip_blur", clip_id: clip.clip_id, blur_enabled: false })}>
                          {t("studio.timeline.removeBlur")}
                        </Tool>
                      ) : (
                        <Tool
                          className="justify-center"
                          disabled={frozen}
                          onClick={() => {
                            emit({ kind: "set_clip_blur", clip_id: clip.clip_id, blur_enabled: true });
                            emit({ kind: "set_track_muted", track_id: clip.track_id, muted: true });
                          }}
                        >
                          {t("studio.timeline.blurAndMute")}
                        </Tool>
                      )}
                    </div>
                  ) : null}
                </Section>
                <Section title={t("studio.timeline.section.effects")}>
                  <EffectsFields
                    clip={clip}
                    fps={fps}
                    frozen={frozen}
                    playheadFrame={playheadFrame}
                    onOperation={onOperation}
                    onProblem={setProblem}
                  />
                </Section>
              </>
            ) : null}

            {clip.kind === "audio" ? (
              <Section title={t("studio.timeline.section.audio")}>
                <SliderRow
                  id={ids.volume}
                  label={t("studio.timeline.volume")}
                  shown={`${Math.round((clip.volume ?? 1) * 100)}%`}
                  min={0}
                  max={1}
                  step={0.1}
                  value={clip.volume ?? 1}
                  disabled={frozen}
                  onChange={(event) =>
                    emit({ kind: "set_clip_volume", clip_id: clip.clip_id, volume: Number(event.target.value) })
                  }
                />
              </Section>
            ) : null}

            {clip.kind === "overlay" ? (
              <Section title={t("studio.timeline.section.content")}>
                <dl className="flex flex-col gap-1">
                  <ReadOnlyRow label={t("studio.timeline.overlayPreset")} value={clip.preset_id} />
                  <ReadOnlyRow label={t("studio.timeline.overlayText")} value={clip.parameters?.text ?? NOT_SET} />
                  <ReadOnlyRow label={t("studio.timeline.overlayAccent")} value={clip.parameters?.accent_slot ?? NOT_SET} />
                </dl>
              </Section>
            ) : null}
            {clip.kind === "text" ? (
              <Section title={t("studio.timeline.section.content")}>
                <SelectRow
                  id={ids.textPlace}
                  label={t("studio.inspector.headingPlace")}
                  // Any older slot draws mid-frame, so it reads as Middle, as in Story.
                  value={TEXT_PLACES.some(([slot]) => slot === clip.style_slot) ? clip.style_slot : "title"}
                  disabled={frozen}
                  onChange={(event) =>
                    emit({
                      kind: "set_text_place",
                      clip_id: clip.clip_id,
                      style_slot: event.target.value as (typeof TEXT_PLACES)[number][0],
                    })
                  }
                >
                  {TEXT_PLACES.map(([slot, label]) => (
                    <option key={slot} value={slot}>
                      {t(`studio.inspector.position.${label}`)}
                    </option>
                  ))}
                </SelectRow>
              </Section>
            ) : null}
            {clip.kind === "caption" ? (
              <Section title={t("studio.timeline.section.content")}>
                <dl>
                  <ReadOnlyRow label={t("studio.timeline.captionStyle")} value={clip.style_slot} />
                </dl>
                <ul aria-label={t("studio.timeline.captionCues")} className="flex flex-col gap-1 text-xs leading-5">
                  {clip.cues.map((cue, index) => (
                    <li key={index} className="grid grid-cols-[5rem_minmax(0,1fr)] gap-1.5">
                      <span className="text-muted-ink tabular-nums">{formatTimecode(clip.from_frame + cue.from_frame, fps)}</span>
                      <span className="min-w-0 break-words text-ink">{cue.text}</span>
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}

            <Section title={t("studio.timeline.section.clip")}>
              <SelectRow
                id={ids.ownership}
                label={t("studio.timeline.ownership")}
                value={clip.ownership}
                disabled={frozen}
                onChange={(event) =>
                  emit({
                    kind: "set_ownership",
                    clip_id: clip.clip_id,
                    ownership: event.target.value as "ai_managed" | "user_edited" | "locked",
                  })
                }
              >
                {(["ai_managed", "user_edited", "locked"] as const).map((value) => (
                  <option key={value} value={value}>
                    {t(`studio.timeline.ownership.${value}`)}
                  </option>
                ))}
              </SelectRow>
            </Section>
            {clipIssues.length ? (
              <Section title={t("studio.issues.forClip", { count: clipIssues.length })}>
                <ul className="space-y-1 text-xs text-status-waiting">
                  {clipIssues.map((issue) => (
                    <li key={issue.issue_id}>{issueSentence(t, document, issue)}</li>
                  ))}
                </ul>
              </Section>
            ) : null}
          </>
        ) : track ? (
          <Section title={t("studio.timeline.section.track")}>
            <dl>
              <ReadOnlyRow label={t("studio.inspector.clips")} value={String(track.clip_ids?.length ?? 0)} />
            </dl>
            {track.clip_ids?.length === 0 && track.locked !== true ? (
              <Tool className="justify-center" onClick={() => emit({ kind: "remove_empty_track", track_id: track.track_id })}>
                {t("studio.timeline.removeEmptyTrack")}
              </Tool>
            ) : null}
          </Section>
        ) : (
          <>
            <div className="flex items-center gap-2.5 border-b border-hairline px-4 py-3 text-[13px] text-ink">
              <MousePointerClick aria-hidden="true" className="size-4 shrink-0 text-muted-ink" />
              <p>{t("studio.timeline.selectSomething")}</p>
            </div>
            <Section title={t("studio.inspector.draft")}>
              <dl className="flex flex-col gap-1">
                <ReadOnlyRow label={t("studio.inspector.draftLength")} value={formatTimecode(document.canvas.duration_in_frames, fps)} />
                <ReadOnlyRow label={t("studio.inspector.frameSize")} value={`${document.canvas.width} × ${document.canvas.height} · ${fps} fps`} />
                <ReadOnlyRow label={t("studio.inspector.clips")} value={String(document.clips?.length ?? 0)} />
                <ReadOnlyRow label={t("studio.inspector.toCheck")} value={issues ? String(issues) : t("studio.issues.none")} />
              </dl>
            </Section>
          </>
        )}
      </div>
    </aside>
  );
}
