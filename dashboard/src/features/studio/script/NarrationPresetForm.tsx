// The project's narration preset (spec 2026-10-31, decision 2).
import { useEffect, useState } from "react";

import { LoadError } from "@/components/Feedback";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  StudioImportRequestError,
  type ControlPlaneClient,
  type NarrationPreset,
} from "@/api/control-plane";
import { useLocale } from "@/lib/locale";
import type { MessageKey } from "@/lib/i18n";

const TEXT_FIELDS = ["language", "voice_id", "voice_model"] as const;
const NUMBER_FIELDS = [
  ["target_seconds", 1],
  ["words_per_second", 0.1],
  ["duck_volume", 0.01],
  ["leak_volume", 0.01],
  ["lead_in_seconds", 0.1],
  ["max_sfx_cues", 1],
] as const;

export function NarrationPresetForm({
  client,
  projectId,
}: {
  client: Pick<ControlPlaneClient, "getNarrationPreset" | "saveNarrationPreset">;
  projectId: string;
}) {
  const { t } = useLocale();
  const [preset, setPreset] = useState<NarrationPreset | null>(null);
  const [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState<MessageKey | null>(null);

  useEffect(() => {
    setFailed(false);
    void client.getNarrationPreset(projectId).then(
      (stored) => {
        setPreset(stored.preset);
        setRevision(stored.revision);
      },
      () => setFailed(true),
    );
  }, [client, projectId, attempt]);

  if (failed && !preset) return <LoadError message={t("studio.narration.presetError")} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!preset) return null;
  const save = async () => {
    try {
      const stored = await client.saveNarrationPreset(projectId, preset, revision);
      setRevision(stored.revision);
      setMessage("studio.narration.presetSaved");
    } catch (error) {
      setMessage(
        error instanceof StudioImportRequestError && error.code === "narration_preset_conflict"
          ? "studio.narration.presetConflict"
          : "common.unavailable",
      );
    }
  };
  const field = (name: string) => t(`studio.narration.field.${name}` as MessageKey);
  return (
    <section aria-label={t("studio.narration.preset")}>
      <Card>
        <CardHeader>
          <CardTitle>{t("studio.narration.preset")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {TEXT_FIELDS.map((name) => (
            <Field key={name} label={field(name)}>
              <Input value={preset[name] ?? ""} onChange={(event) => setPreset({ ...preset, [name]: event.target.value })} />
            </Field>
          ))}
          {NUMBER_FIELDS.map(([name, step]) => (
            <Field key={name} label={field(name)}>
              <Input
                type="number"
                step={step}
                value={preset[name] ?? 0}
                onChange={(event) => setPreset({ ...preset, [name]: Number(event.target.value) })}
              />
            </Field>
          ))}
        </CardContent>
        <CardFooter className="flex-wrap gap-3">
          <Button variant="outline" onClick={save}>{t("studio.narration.presetSave")}</Button>
          {message ? (
            <span role="status" className={message === "studio.narration.presetSaved" ? "text-sm text-muted-ink" : "text-sm text-status-failed"}>
              {t(message)}
            </span>
          ) : null}
        </CardFooter>
      </Card>
    </section>
  );
}
