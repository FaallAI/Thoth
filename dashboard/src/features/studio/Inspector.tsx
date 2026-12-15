import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { PlainButton, PlainInput, PlainTextarea, PlainSelect } from "@/components/ui/plain";
import { useId, useState, type ReactNode } from "react";

import { useLocale } from "@/lib/locale";

import type { EditableTextClip } from "./editor_state";
import { formatSceneSeconds, parseSceneSeconds } from "./studio_time";

/** Only the fields the guided controls read, so both document versions fit. */
type Scene = { scene_id: string; duration_in_frames: number };
type TextClip = EditableTextClip;
type Ownership = TextClip["ownership"];

type Props = {
  scene?: Scene;
  clip?: TextClip;
  onTextChange: (clipId: string, field: "heading" | "body", value: string) => void;
  onOwnershipChange: (clipId: string, ownership: Ownership) => void;
  onDurationChange: (sceneId: string, durationInFrames: number) => void;
  /** The document's frame rate, for showing durations in seconds. */
  fps: number;
  /** True while another request owns the document, such as a running upgrade. */
  disabled?: boolean;
  /** The text clip or its track is locked: the server refuses text edits, so the fields do too. */
  textLocked?: boolean;
  /** Phone light edits: heading and body only. */
  textOnly?: boolean;
  children?: ReactNode;
  sceneIndex?: number;
  sceneCount?: number;
};

const fieldClass =
  "mt-1 w-full rounded-md border border-input bg-ink/5 px-2.5 py-1.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-copper";

export function Inspector({
  scene,
  clip,
  onTextChange,
  onOwnershipChange,
  onDurationChange,
  fps,
  disabled = false,
  textLocked = false,
  textOnly = false,
  children,
  sceneIndex,
  sceneCount,
}: Props) {
  const { t } = useLocale();
  const headingId = useId();
  const headingErrorId = useId();
  const bodyId = useId();
  const ownershipId = useId();
  const headingInvalid = Boolean(clip && !clip.heading.trim());

  return (
    <aside className="studio-copy-inspector p-4" aria-label={t("studio.pane.inspector")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {sceneIndex === undefined ? null : (
            <p className="text-xs text-muted-ink">
              {t("studio.scene.position", { number: String(sceneIndex + 1).padStart(2, "0"), count: String(sceneCount).padStart(2, "0") })}
            </p>
          )}
          <h2 className="line-clamp-2 text-sm font-semibold break-words text-ink" title={clip?.heading || undefined}>
            {clip?.heading || (sceneIndex === undefined ? t("studio.pane.inspector") : t("studio.scene.name", { number: sceneIndex + 1 }))}
          </h2>
          {clip && sceneIndex !== undefined ? (
            <PlainButton type="button" className="mt-1 text-xs text-copper hover:underline focus-visible:outline-2 focus-visible:outline-copper" onClick={() => document.getElementById(headingId)?.focus()}>
              {t("studio.inspector.editHeading")}
            </PlainButton>
          ) : null}
        </div>
        {scene ? <Badge tone="neutral" className="shrink-0 font-mono">{formatSceneSeconds(scene.duration_in_frames, fps)}s</Badge> : null}
      </div>
      {scene ? (
        <div className="mt-4 space-y-4">
          {clip ? (
          <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={headingId} className="text-xs font-medium text-muted-ink">{t("studio.scene.heading")}</Label>
            <PlainInput
              id={headingId}
              className={fieldClass}
              value={clip?.heading ?? ""}
              maxLength={300}
              required={Boolean(clip)}
              disabled={disabled || textLocked || !clip}
              aria-invalid={headingInvalid}
              aria-describedby={headingInvalid ? headingErrorId : undefined}
              onChange={(event) => { if (clip) onTextChange(clip.clip_id, "heading", event.target.value); }}
            />
            {headingInvalid && (
              <p id={headingErrorId} role="alert" className="mt-1 text-xs text-destructive">
                {t("studio.scene.headingRequired")}
              </p>
            )}
          </div>
          <div>
            <Label htmlFor={bodyId} className="text-xs font-medium text-muted-ink">{t("studio.scene.body")}</Label>
            <PlainTextarea
              id={bodyId}
              className={`${fieldClass} min-h-28 resize-y`}
              value={clip?.body ?? ""}
              maxLength={2_000}
              disabled={disabled || textLocked || !clip}
              onChange={(event) => { if (clip) onTextChange(clip.clip_id, "body", event.target.value); }}
            />
          </div>
          </>
          ) : <p className="text-xs text-muted-ink">{t("studio.scene.noText")}</p>}
          {textLocked ? <p className="text-xs text-muted-foreground">{t("studio.editor.textLocked")}</p> : null}
          {children}
          {textOnly ? null : (
            <details className="studio-scene-settings" open={sceneIndex === undefined ? true : undefined}>
            <summary>{t("studio.scene.settings")}</summary>
            <div>
              <Label htmlFor={ownershipId} className="text-xs font-medium text-muted-ink">{t("studio.scene.ownership")}</Label>
              <PlainSelect
                id={ownershipId}
                className={fieldClass}
                value={clip?.ownership ?? "ai_managed"}
                disabled={disabled || !clip}
                onChange={(event) => { if (clip) onOwnershipChange(clip.clip_id, event.target.value as Ownership); }}
              >
                <option value="ai_managed">{t("studio.scene.ownership.ai_managed")}</option>
                <option value="user_edited">{t("studio.scene.ownership.user_edited")}</option>
                <option value="locked">{t("studio.scene.ownership.locked")}</option>
              </PlainSelect>
            </div>
            <DurationField
              key={scene.scene_id}
              scene={scene}
              fps={fps}
              disabled={disabled}
              onDurationChange={onDurationChange}
            />
            </details>
          )}
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">{t("studio.scene.select")}</p>
      )}
    </aside>
  );
}

/** Holds typed seconds until an explicit commit, so no keystroke or echo edits the document. */
function DurationField({
  scene,
  fps,
  disabled,
  onDurationChange,
}: {
  scene: Scene;
  fps: number;
  disabled: boolean;
  onDurationChange: Props["onDurationChange"];
}) {
  const { t } = useLocale();
  const inputId = useId();
  const errorId = useId();
  const [input, setInput] = useState(() => formatSceneSeconds(scene.duration_in_frames, fps));
  const [durationError, setDurationError] = useState<string | null>(null);
  // A duration changed elsewhere (undo, redo, reload) replaces what is shown.
  const [shownFrames, setShownFrames] = useState(scene.duration_in_frames);
  if (shownFrames !== scene.duration_in_frames) {
    setShownFrames(scene.duration_in_frames);
    setInput(formatSceneSeconds(scene.duration_in_frames, fps));
    setDurationError(null);
  }

  const commit = () => {
    const frames = parseSceneSeconds(input, fps);
    if (frames === null) {
      setDurationError(t("studio.scene.durationError"));
    } else {
      setDurationError(null);
      if (frames !== scene.duration_in_frames) onDurationChange(scene.scene_id, frames);
    }
  };

  return (
    <div>
      <label htmlFor={inputId} className="text-xs font-medium text-muted-ink">{t("studio.scene.duration")}</label>
      <PlainInput
        id={inputId}
        type="text"
        inputMode="decimal"
        className={fieldClass}
        value={input}
        disabled={disabled}
        aria-invalid={durationError !== null}
        aria-describedby={durationError ? errorId : undefined}
        onChange={(event) => setInput(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
      {durationError ? (
        <p id={errorId} role="alert" className="mt-1 text-xs text-destructive">
          {durationError}
        </p>
      ) : null}
    </div>
  );
}
