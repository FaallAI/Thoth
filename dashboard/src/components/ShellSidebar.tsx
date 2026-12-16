// The sidebar's content: project, pages and the signed-in person. The frame's sidebar and the
// phone drawer both draw it.
import { LogOut, MoreHorizontal, Settings } from "lucide-react";
import { useState, type ComponentType, type ReactNode } from "react";
import { NavLink } from "react-router";

import type { Me } from "@/api/auth";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { PlainButton } from "@/components/ui/plain";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useActivity } from "@/features/activity/activity";
import { LOCALES, type MessageKey } from "@/lib/i18n";
import { initials } from "@/lib/initials";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

export type NavItem = {
  path: string;
  label: MessageKey;
  icon: ComponentType<{ className?: string }>;
  admin?: boolean;
  /** The caption above its group; an item without one sits at the foot of the sidebar. */
  group?: "nav.group.work" | "nav.group.manage";
};

const ROW = "flex min-h-8 w-full min-w-0 items-center gap-2 rounded-lg p-2 text-sm leading-4 text-ink hover:bg-raised pointer-coarse:min-h-11";

function NavRows({ items, rail, quiet, label, onPick }: { items: NavItem[]; rail: boolean; /** The small rows at the foot. */ quiet?: boolean; label?: string; onPick?: () => void }) {
  const { t } = useLocale();
  const activity = useActivity();
  // Live counts (DESIGN §4): running runs beside Runs, decisions waiting beside Inbox.
  const running = activity ? activity.active.filter((run) => run.status !== "awaiting_approval").length : 0;
  const waiting = activity?.waiting ?? 0;
  const counts: Record<string, { value: number; label: string; dot: string; tint: string }> = {
    "/workflows": { value: running, label: t("nav.countRunning", { count: running }), dot: "bg-status-running", tint: "border-status-running/25 bg-status-running/15 text-status-running" },
    "/inbox": { value: waiting, label: t("nav.countWaiting", { count: waiting }), dot: "bg-status-waiting", tint: "border-status-waiting/25 bg-status-waiting/15 text-status-waiting" },
  };
  return (
    <ul aria-label={label} className="flex flex-col gap-1">
      {items.map((item) => {
        const count = counts[item.path]?.value ? counts[item.path] : null;
        return (
          <li key={item.path}>
            <Tooltip disabled={!rail}>
              <TooltipTrigger
                delay={300}
                render={
                  <NavLink
                    to={item.path}
                    onClick={onPick}
                    className={cn(ROW, quiet && !rail && "min-h-7 py-1.5 text-xs", "relative aria-[current=page]:bg-raised aria-[current=page]:font-medium", rail && "justify-center")}
                  />
                }
              >
                <item.icon className="size-4 shrink-0" />
                <span className={rail ? "sr-only" : "flex-1 truncate"}>{t(item.label)}</span>
                {count && (
                  <>
                    <span
                      aria-hidden="true"
                      className={rail
                        ? cn("absolute top-1 right-1 size-1.5 rounded-full", count.dot)
                        : cn("grid h-[18px] min-w-[23px] shrink-0 place-items-center rounded-sm border px-1 text-xs leading-none font-medium tabular-nums", count.tint)}
                    >
                      {rail ? null : count.value}
                    </span>
                    <span className="sr-only">{`, ${count.label}`}</span>
                  </>
                )}
                {item.admin && !rail && (
                  <span className="inline-flex h-[18px] shrink-0 items-center rounded-sm border border-hairline bg-ink/5 px-1 text-xs leading-none text-muted-ink">{t("nav.admin")}</span>
                )}
              </TooltipTrigger>
              <TooltipContent side="right">{count ? `${t(item.label)}, ${count.label}` : t(item.label)}</TooltipContent>
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
}

function AccountMenu({ me, rail, onPick, onSignOut }: { me: Me; rail: boolean; onPick?: () => void; onSignOut: (forgetBrowser: boolean) => void }) {
  const { locale, setLocale, t } = useLocale();
  const [open, setOpen] = useState(false);
  const signOut = (forget: boolean) => () => {
    setOpen(false);
    onSignOut(forget);
  };
  const name = me.display_name ?? me.email ?? me.workspace.name;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={t("topbar.account")}
        className={cn(
          "flex w-full min-w-0 items-center gap-2 text-left text-sm text-ink hover:bg-raised",
          rail ? "size-8 justify-center rounded-lg" : "h-[38px] rounded-lg border border-hairline bg-well p-1.5 shadow-sm pointer-coarse:h-11",
        )}
      >
        <Avatar size="sm" className="rounded-md after:rounded-md">
          <AvatarFallback className="rounded-md bg-ink font-semibold text-well">{initials(me)}</AvatarFallback>
        </Avatar>
        {!rail && (
          <>
            <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
            <MoreHorizontal aria-hidden="true" className="mr-1 size-4 shrink-0 text-muted-ink" />
          </>
        )}
      </PopoverTrigger>
      <PopoverContent side={rail ? "right" : "top"} align={rail ? "end" : "start"} sideOffset={8} className="w-60 gap-0 p-1">
        <div className="px-2 py-1.5">
          <p className="truncate font-medium text-ink">{name}</p>
          {me.email && <p className="truncate text-xs text-muted-ink">{me.email}</p>}
          <p className="truncate text-xs text-faint">{me.workspace.name}</p>
        </div>
        <hr className="-mx-1 my-1 border-hairline" />
        <p id="avatar-language" className="px-2 py-1 text-xs text-muted-ink">{t("avatar.language")}</p>
        <div role="group" aria-labelledby="avatar-language" className="mx-1 mb-1 grid grid-cols-2 gap-0.5 rounded-lg bg-well p-0.5">
          {LOCALES.map((option) => (
            <PlainButton
              key={option}
              type="button"
              aria-pressed={locale === option}
              onClick={() => void setLocale(option)}
              className={cn("rounded-md px-1 py-1 text-xs text-muted-ink hover:text-ink pointer-coarse:min-h-11", locale === option && "bg-raised text-ink")}
            >
              {t(`language.${option}`)}
            </PlainButton>
          ))}
        </div>
        <hr className="-mx-1 my-1 border-hairline" />
        <NavLink to="/settings" onClick={() => { setOpen(false); onPick?.(); }} className={cn(ROW, "rounded-md")}>
          <Settings aria-hidden="true" className="size-4 shrink-0" />
          {t("avatar.settings")}
        </NavLink>
        <PlainButton type="button" onClick={signOut(false)} className={cn(ROW, "rounded-md text-left")}>
          <LogOut aria-hidden="true" className="size-4 shrink-0" />
          {t("avatar.signOut")}
        </PlainButton>
        <PlainButton type="button" onClick={signOut(true)} className={cn(ROW, "rounded-md pl-8 text-left text-muted-ink")}>
          {t("avatar.signOutForget")}
        </PlainButton>
      </PopoverContent>
    </Popover>
  );
}

export function ShellSidebar({ items, me, switcher, rail = false, onPick, onSignOut }: {
  items: NavItem[];
  me: Me;
  switcher: ReactNode;
  /** Icons only, with the names in tooltips. */
  rail?: boolean;
  /** Runs when a page is chosen: the drawer closes. */
  onPick?: () => void;
  onSignOut: (forgetBrowser: boolean) => void;
}) {
  const { t } = useLocale();
  return (
    <div data-rail={rail} className="group flex min-h-0 flex-1 flex-col">
      <div className={cn("p-2", onPick && "pr-12")}>{switcher}</div>
      <nav aria-label={t("nav.main")} className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
        {(["nav.group.work", "nav.group.manage"] as const).map((group) => (
          <div key={group} className="p-2">
            {!rail && <p aria-hidden="true" className="flex h-8 items-center px-2 text-xs font-medium text-muted-ink">{t(group)}</p>}
            <NavRows items={items.filter((item) => item.group === group)} rail={rail} label={t(group)} onPick={onPick} />
          </div>
        ))}
        <div className="mt-auto p-2">
          <NavRows items={items.filter((item) => !item.group)} rail={rail} quiet onPick={onPick} />
        </div>
      </nav>
      <div className="px-2 pb-3">
        <AccountMenu me={me} rail={rail} onPick={onPick} onSignOut={onSignOut} />
      </div>
    </div>
  );
}
