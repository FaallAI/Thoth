// New run (DESIGN §8.2): the link with its platform detected live, then the options.
import { FormDialog } from "@/components/FormDialog";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import { Field, NativeSelect } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { PlainInput } from "@/components/ui/plain";
import { Link2 } from "lucide-react";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import { PlanLimitError, type ControlPlaneClient, type Project, type StylePreset, type WorkflowRequest } from "@/api/control-plane";
import { PlatformIcon } from "@/components/PlatformIcon";
import { Button } from "@/components/ui/button";
import { ALL_PROJECTS } from "@/lib/active-project";
import { LOCALES } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";
import { detectPlatform, PLATFORM_NAMES } from "@/lib/platforms";

export type NewRunClient = Pick<ControlPlaneClient, "listStylePresets" | "startProjectWorkflow">;

/**
 * Starts a run in the active project, or in a project chosen here when the list shows all of
 * them. A failed start may still have started the run (a 503 can come after it), so a retry
 * of the same request reuses its idempotency key and the server returns that run, not a twin.
 */
export function NewRunDialog({
  client,
  open,
  onOpenChange,
  projectId,
  projects,
  initialUrl = "",
  finalFocus,
  onStarted,
}: {
  client: NewRunClient;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string | null;
  projects: Project[];
  initialUrl?: string;
  finalFocus?: React.RefObject<HTMLButtonElement | null>;
  onStarted: (workflowId: string) => void;
}) {
  const { t } = useLocale();
  const [url, setUrl] = useState(initialUrl);
  const [styles, setStyles] = useState<StylePreset[]>([]);
  const [style, setStyle] = useState("");
  const [review, setReview] = useState(true);
  const [language, setLanguage] = useState("id");
  const chosen = projectId && projectId !== ALL_PROJECTS ? projectId : "";
  const [target, setTarget] = useState(chosen);
  const [error, setError] = useState<"failed" | "limit" | "styles" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const attempt = useRef<{ body: string; key: string } | null>(null);

  useEffect(() => {
    if (open) {
      setUrl(initialUrl);
      setTarget(chosen);
      setError(null);
    }
  }, [open, initialUrl, chosen]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    client.listStylePresets().then(
      (presets) => {
        if (!live) return;
        setStyles(presets);
        setStyle((current) => current || presets[0]?.preset_id || "");
      },
      () => live && setError("styles"),
    );
    return () => {
      live = false;
    };
  }, [client, open]);

  const platform = detectPlatform(url);
  const refused = url.trim() !== "" && platform === null;

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!platform || !target || !style) return;
    setError(null);
    setSubmitting(true);
    const request: WorkflowRequest = {
      source: { url: url.trim(), intent: "produce_video" },
      style: { preset_id: style },
      output: { format: "mp4", language },
      review: { require_publish_approval: review },
    };
    const body = JSON.stringify([target, request]);
    const key = attempt.current?.body === body ? attempt.current.key : crypto.randomUUID();
    attempt.current = { body, key };
    try {
      const { workflow_id } = await client.startProjectWorkflow(target, request, key);
      attempt.current = null;
      onOpenChange(false);
      onStarted(workflow_id);
    } catch (failure) {
      setError(failure instanceof PlanLimitError ? "limit" : "failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} finalFocus={finalFocus} title={t("newRun.title")} description={t("newRun.intro")}>
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="new-run-link" className="font-medium text-ink">{t("newRun.link")}</label>
          <InputGroup className="h-10">
            <InputGroupAddon>
              {platform ? (
                <span className="flex items-center gap-1.5 text-ink">
                  <PlatformIcon platform={platform} className="size-4" />
                  {PLATFORM_NAMES[platform]}
                </span>
              ) : (
                <Link2 aria-hidden="true" />
              )}
            </InputGroupAddon>
            <InputGroupInput
              id="new-run-link"
              autoFocus
              type="url"
              required
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder={t("newRun.placeholder")}
              aria-invalid={refused || undefined}
              aria-describedby={refused ? "new-run-refused" : undefined}
            />
          </InputGroup>
          {refused && (
            <p id="new-run-refused" className="text-status-failed">
              {t("newRun.unsupported")}
            </p>
          )}
        </div>
        {!chosen && (
          <Field label={t("newRun.project")}>
            <NativeSelect required value={target} onChange={(event) => setTarget(event.target.value)}>
              <option value="">{t("newRun.chooseProject")}</option>
              {projects.map((project) => (
                <option key={project.project_id} value={project.project_id}>
                  {project.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("newRun.style")}>
            <NativeSelect required value={style} onChange={(event) => setStyle(event.target.value)}>
              {styles.map((preset) => (
                <option key={preset.preset_id} value={preset.preset_id}>
                  {preset.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t("newRun.language")}>
            <NativeSelect value={language} onChange={(event) => setLanguage(event.target.value)}>
              {[...LOCALES].reverse().map((option) => (
                <option key={option} value={option}>
                  {t(`language.${option}`)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-ink has-checked:bg-muted/40">
          <PlainInput type="checkbox" checked={review} onChange={(event) => setReview(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-copper" />
          <span>
            <span className="font-medium">{t("newRun.review")}</span>
            <span className="block text-muted-ink">{t("newRun.reviewHint")}</span>
          </span>
        </label>
        {error && (
          <p role="alert" className="text-sm text-status-failed">
            {t(error === "limit" ? "newRun.limit" : error === "styles" ? "newRun.stylesFailed" : "newRun.failed")}
            {error === "limit" && (
              <a className="ml-2 underline" href="/billing">
                {t("newRun.billing")}
              </a>
            )}
          </p>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>{t("common.cancel")}</DialogClose>
          <Button type="submit" loading={submitting} disabled={!platform || !target || !style}>
            {t(submitting ? "newRun.starting" : "newRun.start")}
          </Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}
