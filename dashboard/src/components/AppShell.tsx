// The app shell: the sidebar, its phone drawer and the page header (DESIGN §4, §5.4; layout from app-shell-1).
import {
  ChevronRight,
  Clapperboard,
  CreditCard,
  Gauge,
  Inbox,
  Library,
  ListVideo,
  Menu,
  Settings,
  Sparkles,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link } from "react-router";

import type { Me } from "@/api/auth";
import { ShellSidebar, type NavItem } from "@/components/ShellSidebar";
import { Button } from "@/components/ui/button";
import { PlainButton } from "@/components/ui/plain";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

export type { NavItem } from "@/components/ShellSidebar";

/** Sidebar order (§4). */
export const NAV: NavItem[] = [
  { path: "/workflows", label: "nav.runs", icon: ListVideo, group: "nav.group.work" },
  { path: "/inbox", label: "nav.inbox", icon: Inbox, group: "nav.group.work" },
  { path: "/studio", label: "nav.studio", icon: Clapperboard, group: "nav.group.work" },
  { path: "/assets", label: "nav.assets", icon: Library, group: "nav.group.work" },
  { path: "/templates", label: "nav.templates", icon: Sparkles, group: "nav.group.work" },
  { path: "/usage", label: "nav.usage", icon: Gauge, group: "nav.group.manage" },
  { path: "/billing", label: "nav.billing", icon: CreditCard, group: "nav.group.manage" },
  { path: "/accounts", label: "nav.accounts", icon: Users, admin: true, group: "nav.group.manage" },
  { path: "/settings", label: "nav.settings", icon: Settings },
];

/** Half of the handle's bar. */
const HALF = "h-2 w-0.5 bg-ink/40 transition-transform duration-150 group-hover/handle:bg-ink/60 motion-reduce:transition-none";

const COLLAPSED_KEY = "thoth.sidebarCollapsed";

function storedCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function onResize(changed: () => void) {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
}

/** At 1024 px and below the sidebar is always the icon rail. */
const isNarrow = () => window.innerWidth <= 1024;

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/**
 * A sidebar of 256 px that folds into a 48 px rail, by choice or at 1024 px and below, and turns
 * into a drawer under 768 px. Only the page scrolls. `chrome={false}` hides both the sidebar and
 * the header, for the full-screen Studio editor.
 */
export function AppShell({
  me,
  crumbs = [],
  switcher,
  palette,
  activity,
  onSignOut,
  chrome = true,
  children,
}: {
  me: Me;
  /** The trail in the header: the group or the list a page belongs to, then the page. */
  crumbs?: { label: string; to?: string }[];
  switcher: ReactNode;
  palette: ReactNode;
  /** The run tray and the inbox bell (§4). */
  activity?: ReactNode;
  onSignOut: (forgetBrowser: boolean) => void;
  chrome?: boolean;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const [collapsed, setCollapsed] = useState(storedCollapsed);
  const [drawer, setDrawer] = useState(false);
  const narrow = useSyncExternalStore(onResize, isNarrow, () => false);
  const rail = collapsed || narrow;
  const toggle = useCallback(() => {
    setCollapsed((was) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, was ? "0" : "1");
      } catch {
        // A per-viewer convenience only.
      }
      return !was;
    });
  }, []);
  useEffect(() => {
    if (!chrome) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "b" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (typing(event.target) || isNarrow()) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chrome, toggle]);

  if (!chrome) return <div className="min-h-dvh text-[14px] bg-bg">{children}</div>;
  const sidebar = { items: NAV.filter((item) => !item.admin || me.platform_admin), me, switcher, onSignOut };
  return (
    <div className="flex text-[14px] h-dvh overflow-hidden bg-bg text-ink">
      <a href="#workspace" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-raised focus:px-3 focus:py-2">
        {t("nav.skip")}
      </a>
      <div
        className={cn(
          "hidden shrink-0 flex-col overflow-hidden border-r border-hairline bg-surface transition-[width] duration-200 ease-linear motion-reduce:transition-none md:flex",
          rail ? "w-[49px]" : "w-64",
        )}
      >
        <ShellSidebar {...sidebar} rail={rail} />
      </div>
      <div className="relative flex min-w-0 flex-1 flex-col bg-well">
        {/* The handle on the sidebar's edge. Under the pointer it bends towards where the sidebar goes. */}
        <Tooltip>
          <TooltipTrigger
            render={
              <PlainButton
                type="button"
                onClick={toggle}
                aria-label={t(collapsed ? "nav.expand" : "nav.collapse")}
                className="group/handle absolute top-1/2 left-px z-10 hidden h-8 w-4 -translate-y-1/2 flex-col items-center justify-center rounded-md min-[1025px]:flex"
              />
            }
          >
            <span aria-hidden="true" className={cn(HALF, "rounded-t-full", collapsed ? "group-hover/handle:-rotate-40" : "group-hover/handle:rotate-40")} />
            <span aria-hidden="true" className={cn(HALF, "rounded-b-full", collapsed ? "group-hover/handle:rotate-40" : "group-hover/handle:-rotate-40")} />
          </TooltipTrigger>
          <TooltipContent side="right">{t(collapsed ? "nav.expand" : "nav.collapse")}</TooltipContent>
        </Tooltip>
        <header className="flex h-12 shrink-0 items-center gap-2 px-4 pointer-coarse:h-14 md:px-6">
          <Sheet open={drawer} onOpenChange={setDrawer}>
            <SheetTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("nav.menu")} className="-ml-1 md:hidden" />}>
              <Menu aria-hidden="true" />
            </SheetTrigger>
            <SheetContent side="left" className="gap-0 bg-surface p-0 data-[side=left]:w-72">
              <SheetTitle className="sr-only">{t("nav.menu")}</SheetTitle>
              <ShellSidebar {...sidebar} onPick={() => setDrawer(false)} />
            </SheetContent>
          </Sheet>
          <nav aria-label={t("nav.breadcrumb")} className="min-w-0">
            <ol className="flex min-w-0 items-center gap-1.5 text-sm text-muted-ink">
              {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1;
                return (
                  // A phone has room for one name: the list to go back to, or else the page.
                  <li key={crumb.label} className={cn("flex min-w-0 items-center gap-1.5", crumbs.length > 1 && (crumbs.some((item) => item.to) ? !crumb.to : !last) && "max-md:hidden")}>
                    {index > 0 && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 max-md:hidden" />}
                    {crumb.to
                      ? <Link to={crumb.to} className="truncate rounded-md hover:text-ink pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{crumb.label}</Link>
                      : <span aria-current={last ? "page" : undefined} className={cn("truncate", last && "text-ink")}>{crumb.label}</span>}
                  </li>
                );
              })}
            </ol>
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {palette}
            {activity}
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}
