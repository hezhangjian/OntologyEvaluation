import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  matchPath,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router";
import { AppHeader } from "@/components/app-header/AppHeader";
import {
  BreadcrumbProvider,
  useOverrideBreadcrumbs,
} from "@/components/app-header/BreadcrumbContext";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { ShortcutsModal } from "@/components/ui/ShortcutsModal";
import { ToastProvider } from "@/context/ToastContext";
import { findActiveNavItem } from "@/navigation";
import "./App.css";

const OverviewPage = lazy(() =>
  import("@/pages/overview/OverviewPage").then((m) => ({
    default: m.OverviewPage,
  })),
);

const TasksPage = lazy(() =>
  import("@/pages/tasks/TasksPage").then((m) => ({
    default: m.TasksPage,
  })),
);
const TaskDetailPage = lazy(() =>
  import("@/pages/tasks/TaskDetailPage").then((m) => ({
    default: m.TaskDetailPage,
  })),
);
const SchedulesPage = lazy(() =>
  import("@/pages/schedules/SchedulesPage").then((m) => ({
    default: m.SchedulesPage,
  })),
);
const ScheduleDetailPage = lazy(() =>
  import("@/pages/schedules/ScheduleDetailPage").then((m) => ({
    default: m.ScheduleDetailPage,
  })),
);
const ReportsPage = lazy(() =>
  import("@/pages/reports/ReportsPage").then((m) => ({
    default: m.ReportsPage,
  })),
);
const ReportComparePage = lazy(() =>
  import("@/pages/reports/ReportComparePage").then((m) => ({
    default: m.ReportComparePage,
  })),
);
const ReportDetailPage = lazy(() =>
  import("@/pages/reports/ReportDetailPage").then((m) => ({
    default: m.ReportDetailPage,
  })),
);
const DatasetsPage = lazy(() =>
  import("@/pages/datasets/DatasetsPage").then((m) => ({
    default: m.DatasetsPage,
  })),
);
const DatasetDetailPage = lazy(() =>
  import("@/pages/datasets/DatasetDetailPage").then((m) => ({
    default: m.DatasetDetailPage,
  })),
);
const DataSourcesPage = lazy(() =>
  import("@/pages/data-sources/DataSourcesPage").then((m) => ({
    default: m.DataSourcesPage,
  })),
);
const ConnectorsPage = lazy(() =>
  import("@/pages/connectors/ConnectorsPage").then((m) => ({
    default: m.ConnectorsPage,
  })),
);
const PlatformsPage = lazy(() =>
  import("@/pages/platforms/PlatformsPage").then((m) => ({
    default: m.PlatformsPage,
  })),
);
const SettingsPage = lazy(() =>
  import("@/pages/settings/SettingsPage").then((m) => ({
    default: m.SettingsPage,
  })),
);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    target.isContentEditable
  );
}

function AppShell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const overrideBreadcrumbs = useOverrideBreadcrumbs();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const gChordTimerRef = useRef<number | null>(null);
  const gChordActiveRef = useRef(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    const clearChord = () => {
      gChordActiveRef.current = false;
      if (gChordTimerRef.current !== null) {
        window.clearTimeout(gChordTimerRef.current);
        gChordTimerRef.current = null;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableElement(e.target)) {
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }
      const lower = e.key.toLowerCase();
      if (gChordActiveRef.current) {
        const destMap: Record<string, string> = {
          o: "/",
          t: "/tasks",
          r: "/reports",
          d: "/datasets",
          p: "/platforms",
          c: "/connectors",
          s: "/settings",
        };
        const dest = destMap[lower];
        clearChord();
        if (dest) {
          e.preventDefault();
          navigate(dest);
        }
        return;
      }
      if (lower === "g") {
        gChordActiveRef.current = true;
        gChordTimerRef.current = window.setTimeout(clearChord, 900);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearChord();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [navigate]);

  const activeItem = findActiveNavItem(pathname);
  const isSettingsPage =
    matchPath({ end: false, path: "/settings" }, pathname) !== null;
  const defaultBreadcrumbs = activeItem
    ? [{ label: t(`nav.${activeItem.key}`) }]
    : isSettingsPage
      ? [{ label: t("settings.title") }]
      : pathname === "/"
        ? undefined
        : [];

  return (
    <div className="app-shell">
      <Sidebar
        mobileOpen={mobileMenuOpen}
        onMobileClose={() => setMobileMenuOpen(false)}
      />
      <div className="app-workspace">
        <AppHeader
          breadcrumbs={overrideBreadcrumbs ?? defaultBreadcrumbs}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />
        <ShortcutsModal
          onClose={() => setShortcutsOpen(false)}
          open={shortcutsOpen}
        />
        <main className="app-content">
          <ErrorBoundary key={pathname}>
            <Suspense
              fallback={
                <div className="oe-page-loading">{t("common.loading")}</div>
              }
            >
              <Routes>
                <Route element={<OverviewPage />} path="/" />
                <Route element={<TasksPage />} path="/tasks" />
                <Route element={<TaskDetailPage />} path="/tasks/:taskId" />
                <Route element={<SchedulesPage />} path="/schedules" />
                <Route
                  element={<ScheduleDetailPage />}
                  path="/schedules/:scheduleId"
                />
                <Route
                  element={<Navigate replace to="/tasks" />}
                  path="/evaluations/*"
                />
                <Route element={<ReportsPage />} path="/reports" />
                <Route
                  element={<ReportComparePage />}
                  path="/reports/compare"
                />
                <Route
                  element={<ReportDetailPage />}
                  path="/reports/:reportId"
                />
                <Route element={<DatasetsPage />} path="/datasets" />
                <Route
                  element={<DatasetDetailPage />}
                  path="/datasets/:datasetId"
                />
                <Route element={<DataSourcesPage />} path="/data-sources/*" />
                <Route element={<ConnectorsPage />} path="/connectors/*" />
                <Route element={<PlatformsPage />} path="/platforms/*" />
                <Route element={<SettingsPage />} path="/settings/*" />
                <Route element={null} path="*" />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <BreadcrumbProvider>
          <AppShell />
        </BreadcrumbProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}

export default App;
