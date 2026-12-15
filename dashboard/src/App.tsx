import { useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { ProjectSwitcher } from "@/components/ProjectSwitcher";
import { GuidedStudio } from "@/features/studio/GuidedStudio";
import { StudioImportGate } from "@/features/studio/StudioImportGate";
import { PresetsPage } from "@/features/studio/PresetsPage";
import { StudioDocumentsPage } from "@/features/studio/StudioDocumentsPage";
import { RunsPage } from "@/features/workflows/RunsPage";
import { RunDetailPage } from "@/features/workflows/RunDetailPage";
import { SourceAccounts } from "@/components/SourceAccounts";
import { sourceAccountsClient } from "@/api/source-accounts";
import { controlPlaneClient, type Project, type WorkflowRun } from "@/api/control-plane";
import { AppShell, NAV } from "@/components/AppShell";
import { CommandPalette } from "@/components/CommandPalette";
import { ActivityProvider } from "@/features/activity/activity";
import { InboxPage } from "@/features/activity/InboxPage";
import { InboxBell, RunTray } from "@/features/activity/TopBarActivity";
import { authClient } from "@/api/auth";
import { AuthGate } from "@/features/auth/AuthGate";
import { useAuth } from "@/features/auth/auth-context";
import { SettingsPage } from "@/features/settings/SettingsPage";
import { AssetsPage } from "@/features/library/AssetsPage";
import { StyleWorkshopRoute } from "@/features/templates/StyleWorkshop";
import { TemplatesPage } from "@/features/templates/TemplatesPage";
import { UsagePage } from "@/features/usage/UsagePage";
import { BillingPage } from "@/features/billing/BillingPage";
import { LoginPage } from "@/features/auth/LoginPage";
import { VerifyPage } from "@/features/auth/VerifyPage";
import { ALL_PROJECTS, useActiveProject } from "@/lib/active-project";
import type { MessageKey } from "@/lib/i18n";
import { LocaleProvider, useLocale } from "@/lib/locale";
import { documentLabel } from "@/lib/document-label";

/** Each page's title, what it is for and its column, by path prefix; the longest prefix wins. Runs
 *  and Studio are project pages: the project in view takes the place of the description. */
const PAGES: { path: string; title: MessageKey; about?: MessageKey; project?: boolean; narrow?: boolean; parent?: { to: string; label: MessageKey } }[] = [
  { path: "/workflows", title: "nav.runs", project: true },
  { path: "/studio/presets", title: "studio.presets.title", project: true },
  { path: "/studio", title: "nav.studio", project: true },
  { path: "/assets", title: "nav.assets", about: "library.subtitle" },
  { path: "/templates/workshop", title: "workshop.title", about: "workshop.about", parent: { to: "/templates", label: "nav.templates" } },
  { path: "/templates", title: "nav.templates", about: "templates.subtitle" },
  { path: "/inbox", title: "nav.inbox", about: "page.about.inbox", narrow: true },
  { path: "/usage", title: "nav.usage", about: "page.about.usage" },
  { path: "/billing", title: "nav.billing", about: "page.about.billing", narrow: true },
  { path: "/accounts", title: "page.accounts", about: "page.about.accounts" },
  { path: "/settings", title: "page.settings", about: "page.about.settings", narrow: true },
];

function pageFor(pathname: string) {
  return PAGES.find((page) => pathname.startsWith(page.path)) ?? PAGES[0];
}

/** The router lives here rather than in main.tsx, so tests render <App /> as before (ruling P5). */
export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LocaleProvider><LoginPage /></LocaleProvider>} />
        <Route path="/login/verify" element={<LocaleProvider><VerifyPage /></LocaleProvider>} />
        <Route path="*" element={<LocaleProvider><AuthGate><SignedInLocale><Shell /></SignedInLocale></AuthGate></LocaleProvider>} />
      </Routes>
    </BrowserRouter>
  );
}

/** The signed-in language: the user's saved choice, saved again on every change (spec D1). */
function SignedInLocale({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const save = me.user_id ? async (locale: "en" | "id") => void (await authClient.updateMe({ locale })) : undefined;
  return <LocaleProvider serverLocale={me.locale ?? null} save={save}>{children}</LocaleProvider>;
}

function Shell() {
  const navigate = useNavigate();
  const location = useLocation();
  const { me } = useAuth();
  const { t } = useLocale();
  const [projectId, setProjectId] = useActiveProject();
  const [loadedProjects, setProjects] = useState<Project[] | null>(null);
  const projects = loadedProjects ?? [];
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const inStudio = /^\/studio\/[^/]+\/[^/]+/.test(location.pathname);
  const page = pageFor(location.pathname);
  // A run's own header names it; the shell's page title would repeat "Runs" above it.
  const ownHeading = inStudio || /^\/workflows\/[^/]+/.test(location.pathname);
  const group = NAV.find((item) => page.path.startsWith(item.path))?.group;
  const project = projects.find((item) => item.project_id === projectId);
  const about = page.about ? t(page.about)
    : !page.project ? null
    : project ? t("project.current", { name: project.name })
    : projectId === ALL_PROJECTS ? t("project.all") : null;
  const switcher = (
    <ProjectSwitcher compact projectId={projectId} allLabel={t("project.all")} onSelect={setProjectId} onProjectsChanged={setProjects} />
  );
  // Studio works inside one project; "All projects" is for the run list (DESIGN §9).
  const studioProject = projectId === ALL_PROJECTS ? null : projectId;
  const palette = (
    <CommandPalette
      pages={NAV.filter((item) => !item.admin || me.platform_admin).map((item) => ({ path: item.path, label: t(item.label), icon: item.icon }))}
      projects={projects}
      runs={runs}
      onNavigate={(path) => navigate(path)}
      onProject={setProjectId}
    />
  );

  const notice = (lines: string[]) => (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 p-8 text-sm text-muted-foreground">
      {lines.map((line, index) => <p key={line} className={index ? "text-xs" : undefined}>{line}</p>)}
    </div>
  );
  const needsProject = notice([t(loadedProjects?.length === 0 ? "project.first" : "project.choose"), t("project.hint")]);
  const platformOnly = notice([t("page.platformOnly")]);

  return (
    <ActivityProvider client={controlPlaneClient}>
    <AppShell
      me={me}
      crumbs={ownHeading
        ? [{ to: page.path, label: t(page.title) }, { label: t("nav.details") }]
        : [...(page.parent ? [{ to: page.parent.to, label: t(page.parent.label) }] : group ? [{ label: t(group) }] : []), { label: t(page.title) }]}
      switcher={switcher}
      palette={palette}
      activity={<><RunTray projects={projects} /><InboxBell /></>}
      chrome={!inStudio}
      onSignOut={(forget) => void authClient.logout(forget).finally(() => window.location.assign("/login"))}
    >
      <main
        id="workspace"
        tabIndex={-1}
        className={inStudio
          ? "flex h-dvh min-h-[560px] min-w-0 lg:min-h-0 lg:overflow-y-auto"
          : "min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pt-2 pb-4 md:px-6 md:pb-6"}
      >
        <div className={inStudio ? "contents" : `mx-auto ${page.narrow && !ownHeading ? "max-w-3xl" : "max-w-[1200px]"}`}>
        {!ownHeading && (
          <div className="mt-2 mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 md:mt-4">
            <div className="min-w-0">
              <h1 className="text-xl/7 font-semibold text-ink">{t(page.title)}</h1>
              {about && <p className="max-w-prose text-sm text-muted-ink">{about}</p>}
            </div>
            <div id="dashboard-page-actions" className="flex flex-wrap items-center gap-2 empty:hidden" />
          </div>
        )}
        <Routes>
          <Route path="/" element={<Navigate to="/workflows" replace />} />
          <Route path="/workflows" element={<RunsPage client={controlPlaneClient} projectId={projectId} projects={projects} onRuns={setRuns} />} />
          <Route path="/workflows/:workflowId" element={<WorkflowDetailRoute projects={projects} />} />
          <Route path="/inbox" element={<InboxPage projects={projects} />} />
          <Route path="/studio" element={studioProject ? <StudioDocumentsPage key={studioProject} client={controlPlaneClient} projectId={studioProject} /> : needsProject} />
          <Route path="/studio/presets" element={studioProject ? <PresetsPage client={controlPlaneClient} projectId={studioProject} narration={controlPlaneClient} /> : needsProject} />
          <Route path="/studio/:projectId/:documentId" element={<StudioDocumentRoute workspaceControls={switcher} projects={projects} />} />
          <Route path="/accounts" element={me.platform_admin ? <SourceAccounts client={sourceAccountsClient} /> : platformOnly} />
          <Route path="/accounts/proxies" element={<Navigate to="/accounts#proxies" replace />} />
          <Route path="/assets" element={<AssetsPage />} />
          <Route path="/templates" element={<TemplatesPage me={me} projects={projects} projectId={projectId} onOpenWorkshop={(id) => navigate(id ? `/templates/workshop?template=${encodeURIComponent(id)}` : "/templates/workshop")} />} />
          <Route path="/templates/workshop" element={<StyleWorkshopRoute me={me} />} />
          <Route path="/usage" element={<UsagePage />} />
          <Route path="/billing" element={<BillingPage />} />
          <Route path="/settings" element={<SettingsPage me={me} />} />
          <Route path="/settings/tokens" element={<Navigate to="/settings" replace />} />
          <Route path="*" element={<Navigate to="/workflows" replace />} />
        </Routes>
        </div>
      </main>
    </AppShell>
    </ActivityProvider>
  );
}

function WorkflowDetailRoute({ projects }: { projects: Project[] }) {
  const { workflowId = "" } = useParams();
  const navigate = useNavigate();
  return (
    <RunDetailPage
      key={workflowId}
      client={controlPlaneClient}
      workflowId={workflowId}
      projects={projects}
      onOpenStudio={(project, document, resolve) =>
        navigate(`/studio/${encodeURIComponent(project)}/${encodeURIComponent(document)}${resolve ? "?resolve=1" : ""}`)
      }
    />
  );
}

/** Studio from its URL alone; "Resolve source items" opens the gate without a Content Set. */
function StudioDocumentRoute({ workspaceControls, projects }: { workspaceControls: ReactNode; projects: Project[] }) {
  const { projectId = "", documentId = "" } = useParams();
  const navigate = useNavigate();
  // `opened` rises on every return from the gate, so Studio reloads the revision decisions saved.
  const [opened, setOpened] = useState(0);
  const [searchParams] = useSearchParams();
  // `?resolve=1`: a workflow import left an item unresolved, so the gate opens with the draft.
  const [resolving, setResolving] = useState(() => searchParams.get("resolve") === "1");
  const [title, setTitle] = useState<string>();
  useEffect(() => {
    let live = true;
    controlPlaneClient.getEditDocument(projectId, documentId).then(
      (document) => { if (live) setTitle(documentLabel(document)); },
      () => {},
    );
    return () => { live = false; };
  }, [projectId, documentId, opened]);
  const reopen = () => {
    setResolving(false);
    setOpened((n) => n + 1);
  };
  return (
    <>
      <GuidedStudio
        key={`${documentId}:${opened}`}
        client={controlPlaneClient}
        projectId={projectId}
        documentId={documentId}
        documentTitle={title}
        projectName={projects.find((project) => project.project_id === projectId)?.name}
        workspaceControls={workspaceControls}
        onBack={() => navigate("/studio")}
        onResolveImports={() => setResolving(true)}
      />
      {resolving ? (
        <StudioImportGate client={controlPlaneClient} projectId={projectId} documentId={documentId} onClose={reopen} onOpen={reopen} />
      ) : null}
    </>
  );
}
