// A finished run's results (DESIGN §8.6): the main, real card crops, footage, figures, comments.
import { Building2, Check, Heart, ImageIcon, Play, User, Users } from "lucide-react";
import type { ReactNode } from "react";

import type { ControlPlaneClient } from "@/api/control-plane";
import { MediaPreview } from "@/components/MediaPreview";
import { PlatformIcon } from "@/components/PlatformIcon";
import { Badge } from "@/components/ui/badge";
import { useLocale } from "@/lib/locale";
import { PLATFORM_NAMES } from "@/lib/platforms";
import { cn } from "@/lib/utils";

/** The parts of a Content Set (schema 1) this page shows; the server validates the whole. */
type Media = { location: string; media_type: string; duration_seconds?: number | null };
export type ContentSet = {
  attribution_verdict: "original" | "replaced" | "unresolved" | "none";
  style_a?: boolean;
  main: {
    title?: string;
    owner_handle: string;
    platform: string;
    kind: "video" | "images" | "card";
    video?: Media | null;
    images?: Media[];
    card?: Media | null;
    post_card?: Media | null;
    profile_card?: Media | null;
    profile_page?: Media | null;
  };
  comments: { author: string; text: string; likes: number; card?: Media | null }[];
  figures: { name: string; type: "person" | "organization" | "community"; role?: string }[];
  footage: { platform: string; owner_handle: string; video: Media }[];
};

const FIGURE_ICONS = { person: User, organization: Building2, community: Users } as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-xs font-medium text-muted-ink">{title}</h3>
      {children}
    </section>
  );
}

/** A thumbnail too small for a player's controls: pressing it opens the video larger. */
function Clip({ name, url, className }: { name: string; url: string; className: string }) {
  return (
    <div className="group relative shrink-0">
      <MediaPreview kind="video" name={name} url={url} className={cn("rounded-md bg-well", className)} />
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 m-auto grid size-8 place-items-center rounded-full bg-bg/80 text-ink group-has-[[role=img]]:hidden">
        <Play className="size-3.5" />
      </span>
    </div>
  );
}

export function RunResults({
  set,
  workflowId,
  client,
}: {
  set: ContentSet;
  workflowId: string;
  client: Pick<ControlPlaneClient, "mediaUrl">;
}) {
  const { t, plural, duration, number } = useLocale();
  const url = (media: Media) => client.mediaUrl(workflowId, media.location);
  const main = set.main;
  const still = main.post_card ?? main.card ?? main.images?.[0] ?? null;
  const cards: { label: string; media: Media | null | undefined }[] = [
    { label: t("results.card.post"), media: main.post_card ?? main.card },
    { label: t("results.card.profile"), media: main.profile_card },
    { label: t("results.card.profilePage"), media: main.profile_page },
  ];
  const commentCards = set.comments.filter((comment) => comment.card);
  const verdict = set.attribution_verdict === "none" ? null : set.attribution_verdict;

  return (
    <div className="flex flex-col gap-6 text-sm">
      <Section title={t("results.main")}>
        <div className="flex items-center gap-4">
          {main.video ? (
            <Clip name={main.title ?? `@${main.owner_handle}`} url={url(main.video)} className="h-28 w-20 pointer-coarse:h-28 pointer-coarse:w-20" />
          ) : still ? (
            <img src={url(still)} alt="" className="h-28 w-20 shrink-0 rounded-md bg-well object-cover object-top" />
          ) : null}
          <div className="min-w-0">
            {main.title && <p className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{main.title}</p>}
            <p className="text-sm text-muted-ink">
              @{main.owner_handle} · {PLATFORM_NAMES[main.platform] ?? main.platform}
              {main.video?.duration_seconds ? ` · ${duration(main.video.duration_seconds)}` : ""}
            </p>
            {verdict && (
              <Badge tone={verdict === "unresolved" ? "neutral" : "done"} className="mt-2">
                {verdict !== "unresolved" && <Check aria-hidden="true" />}
                {t(`results.verdict.${verdict}`)}
              </Badge>
            )}
          </div>
        </div>
      </Section>

      <Section title={t("results.cards")}>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {cards.map(({ label, media }) =>
            media ? (
              <figure key={label} className="flex flex-col gap-2">
                <img src={url(media)} alt={label} className="w-full rounded-md bg-well" />
                <figcaption className="text-xs text-muted-ink">{label}</figcaption>
              </figure>
            ) : set.style_a ? (
              <figure key={label} className="flex flex-col gap-2">
                <div className="grid aspect-[4/3] place-items-center rounded-md border border-dashed border-hairline bg-well p-2 text-center text-xs text-faint">{t("results.notCaptured")}</div>
                <figcaption className="text-xs text-muted-ink">{label}</figcaption>
              </figure>
            ) : null,
          )}
          {commentCards.length > 0 && (
            <figure className="flex flex-col gap-2">
              {commentCards.slice(0, 3).map((comment) => (
                <img key={comment.card!.location} src={url(comment.card!)} alt={`@${comment.author}`} className="w-full rounded-md bg-well" />
              ))}
              <figcaption className="text-xs text-muted-ink">{t("results.card.comments", { count: commentCards.length })}</figcaption>
            </figure>
          )}
        </div>
      </Section>

      {set.footage.length > 0 && (
        <Section title={plural("results.footage", set.footage.length)}>
          <div className="flex flex-wrap gap-3">
            {set.footage.map((clip) => (
              <div key={clip.video.location} className="relative">
                <Clip name={`@${clip.owner_handle}`} url={url(clip.video)} className="size-28 pointer-coarse:size-28" />
                <span className="pointer-events-none absolute bottom-1.5 left-1.5 grid size-6 place-items-center rounded-full bg-bg/80 text-ink">
                  <PlatformIcon platform={clip.platform} label className="size-3.5" />
                </span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {set.figures.length > 0 && (
        <Section title={t("results.figures")}>
          <ul className="flex flex-col gap-2.5">
            {set.figures.map((figure) => {
              const Icon = FIGURE_ICONS[figure.type];
              return (
                <li key={figure.name} className="flex items-center gap-3 text-sm">
                  <Icon aria-hidden="true" className="size-4 text-muted-ink" />
                  <span className="text-ink">{figure.name}</span>
                  <span className="text-muted-ink">
                    {t(`results.figure.${figure.type}`)}
                    {figure.role ? ` · ${figure.role}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      {set.comments.length > 0 && (
        <Section title={t("results.comments", { count: set.comments.length })}>
          <ul className="flex flex-col gap-3">
            {set.comments.map((comment, index) => (
              <li key={`${comment.author}-${index}`} className="grid grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1 border-b border-hairline pb-3 text-sm last:border-b-0 sm:grid-cols-[1rem_minmax(0,8rem)_minmax(0,1fr)_auto] sm:gap-x-3">
                {comment.card ? <ImageIcon role="img" aria-label={t("results.hasCard")} className="size-4 text-muted-ink" /> : <span />}
                <span className="text-ink [overflow-wrap:anywhere]">@{comment.author}</span>
                <span className="col-start-2 col-end-4 row-start-2 text-ink [overflow-wrap:anywhere] sm:col-auto sm:row-auto">{comment.text}</span>
                <span className="col-start-3 row-start-1 inline-flex items-center gap-1 text-muted-ink sm:col-auto sm:row-auto">
                  <Heart aria-hidden="true" className="size-3.5" />
                  {number(comment.likes)}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
