// The app shell: the sidebar, its phone drawer and the page header (DESIGN §4, §5.4; layout from app-shell-1).
import {
  ChevronLeft,
  Clapperboard,
  CreditCard,
  Gauge,
  Inbox,
  Library,
  ListVideo,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link } from "react-router";

import type { Me } from "@/api/auth";
import { ShellSidebar, type NavItem } from "@/components/ShellSidebar";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";

export type { NavItem } from "@/components/ShellSidebar";

/** Sidebar order (§4). */
export const NAV: NavItem[] = [
  { path: "/workflows", label: "nav.runs", icon: ListVideo },
  { path: "/inbox", label: "nav.inbox", icon: Inbox },
  { path: "/studio", label: "nav.studio", icon: Clapperboard },
  { path: "/assets", label: "nav.assets", icon: Library },
  { path: "/templates", label: "nav.templates", icon: Sparkles },
  { path: "/usage", label: "nav.usage", icon: Gauge, section: true },
  { path: "/billing", label: "nav.billing", icon: CreditCard },
  { path: "/accounts", label: "nav.accounts", icon: Users, admin: true },
  { path: "/settings", label: "nav.settings", icon: Settings },
];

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
  title,
  section,
  switcher,
  palette,
  activity,
  onSignOut,
  chrome = true,
  children,
}: {
  me: Me;
  /** The page's name; a page that brings its own heading leaves it out. */
  title?: string;
  /** For such a page: the list it belongs to, as the way back. */
  section?: { to: string; label: string };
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

  if (!chrome) return <div className="dashboard-shell min-h-dvh bg-bg">{children}</div>;
  const sidebar = { items: NAV.filter((item) => !item.admin || me.platform_admin), me, switcher, onSignOut };
  return (
    <div className="dashboard-shell flex h-dvh overflow-hidden bg-bg text-ink">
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
      <div className="flex min-w-0 flex-1 flex-col">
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
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggle}
            aria-label={t(collapsed ? "nav.expand" : "nav.collapse")}
            className="-ml-2 hidden text-muted-ink min-[1025px]:inline-flex"
          >
            {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
          </Button>
          {title && <h1 className="min-w-0 truncate text-base font-semibold text-ink md:text-xl md:leading-7">{title}</h1>}
          {!title && section && (
            <Link to={section.to} className="-ml-1 inline-flex min-w-0 items-center gap-1 rounded-md px-1 text-sm text-muted-ink hover:text-ink pointer-coarse:min-h-11">
              <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
              <span className="truncate">{section.label}</span>
            </Link>
          )}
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
