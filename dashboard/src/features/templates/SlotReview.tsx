// Review of a custom style's code slots: check the gate result, probe in the sandbox, look at the
// evidence, approve. Module text and error messages are model-written: always rendered as text.
import { useEffect, useState } from "react";

import { TemplatesRequestError, type SlotModule, type StyleTemplateView, type TemplatesClient } from "@/api/templates-skills";
import { Panel } from "@/components/Panel";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

type Props = {
  template: StyleTemplateView;
  client: Pick<TemplatesClient, "probeSlot" | "approveSlot" | "probeEvidence">;
  canWrite: boolean;
  onChanged: (template: StyleTemplateView) => void;
};

/** A probed slot waits for the person's approval. */
export const SLOT_TONE: Record<string, BadgeTone> = { probed: "waiting", approved: "done", failed: "failed" };

const ERRORS: Record<string, MessageKey> = {
  style_probe_unavailable: "templates.slots.error.unavailable",
  style_probe_busy: "templates.slots.error.busy",
  media_store_unavailable: "templates.slots.error.media",
  slot_not_probed: "templates.slots.error.notProbed",
  style_revision_conflict: "templates.slots.error.conflict",
  slot_too_large: "templates.slots.error.tooLarge",
  style_package_too_large: "templates.slots.error.packageTooLarge",
};

export function SlotReview(props: Props) {
  const { t } = useLocale();
  if (Object.keys(props.template.slots ?? {}).length === 0) return null;
  return <Panel title={t("templates.slots")}><SlotList {...props} /></Panel>;
}

export function SlotList({ template, client, canWrite, onChanged }: Props) {
  return (
    <div className="divide-y divide-hairline">
      {Object.entries(template.slots ?? {}).map(([slot, module]) => (
        <Slot key={slot} id={template.template_id} slot={slot} module={module} client={client} canWrite={canWrite} onChanged={onChanged} />
      ))}
    </div>
  );
}

function Slot({ id, slot, module, client, canWrite, onChanged }: {
  id: string; slot: string; module: SlotModule; client: Props["client"]; canWrite: boolean; onChanged: Props["onChanged"];
}) {
  const { t } = useLocale();
  const [busy, setBusy] = useState<"probe" | "approve" | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);

  async function run(kind: "probe" | "approve") {
    setBusy(kind);
    setError(null);
    try {
      onChanged(await (kind === "probe" ? client.probeSlot(id, slot) : client.approveSlot(id, slot)));
    } catch (failure) {
      const code = failure instanceof TemplatesRequestError ? failure.code : null;
      setError((code && ERRORS[code]) || "templates.slots.error.failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-2 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-ink">{slot}</span>
        <Badge tone={SLOT_TONE[module.status] ?? "neutral"}>{t(`templates.slots.status.${module.status}` as MessageKey)}</Badge>
        <code className="flex-1 text-xs text-muted-ink">{module.sha256.slice(0, 12)}</code>
        {canWrite && (
          <Button variant="outline" disabled={busy !== null} onClick={() => void run("probe")}>
            {t(busy === "probe" ? "templates.slots.probing" : "templates.slots.probe")}
          </Button>
        )}
        {canWrite && module.status === "probed" && (
          <Button disabled={busy !== null} onClick={() => void run("approve")}>{t("templates.slots.approve")}</Button>
        )}
      </div>
      {canWrite && module.status === "approved" && <p className="text-xs text-muted-ink">{t("templates.slots.reprobeHint")}</p>}
      {busy === "probe" && <p role="status" className="text-sm text-muted-ink">{t("templates.slots.probeWait")}</p>}
      {error && <p role="status" className="text-sm text-status-failed">{t(error)}</p>}
      {module.status === "failed" && module.gate_errors.length > 0 && (
        <ul aria-label={t("templates.slots.gateErrors")} className="list-disc pl-5 text-sm text-status-failed [overflow-wrap:anywhere]">
          {module.gate_errors.map((message, index) => <li key={index}>{message}</li>)}
        </ul>
      )}
      {module.probe && (module.status === "probed" || module.status === "approved") && (
        <Evidence id={id} slot={slot} stills={module.probe.still_locations.length} sha={module.sha256} renderedAt={module.probe.rendered_at} client={client} />
      )}
    </div>
  );
}

/** The clip and stills come from an authenticated route: fetched as blobs, shown by object URL. */
function Evidence({ id, slot, stills, sha, renderedAt, client }: { id: string; slot: string; stills: number; sha: string; renderedAt: string; client: Props["client"] }) {
  const { t } = useLocale();
  const [urls, setUrls] = useState<{ clip: string | null; stills: string[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const made: string[] = [];
    const load = async (name: string) => {
      const blob = await client.probeEvidence(id, slot, name);
      if (!live) return "";
      const url = URL.createObjectURL(blob);
      made.push(url);
      return url;
    };
    Promise.all([load("clip.mp4"), ...Array.from({ length: stills }, (_, index) => load(`still-${index}.png`))]).then(
      ([clip, ...rest]) => live && setUrls({ clip: clip!, stills: rest }),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
      made.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [client, id, slot, stills, sha, renderedAt]);

  if (failed) return <p role="status" className="text-sm text-status-failed">{t("templates.slots.error.evidence")}</p>;
  if (!urls) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {urls.clip && <video controls src={urls.clip} aria-label={t("templates.slots.clip", { slot })} className="max-h-48 max-w-full rounded-lg" />}
      {urls.stills.map((url, index) => <img key={index} src={url} alt={t("templates.slots.still", { slot, n: index + 1 })} className="max-h-48 max-w-full rounded-lg" />)}
    </div>
  );
}
