import { useTranslation } from "react-i18next";
import { matchPath, Navigate, Route, Routes, useLocation } from "react-router";
import { AppHeader } from "@/components/app-header/AppHeader";
import {
  BreadcrumbProvider,
  useOverrideBreadcrumbs,
} from "@/components/app-header/BreadcrumbContext";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { ToastProvider } from "@/context/ToastContext";
import { findActiveNavItem } from "@/navigation";
import { ConnectorsPage } from "@/pages/connectors/ConnectorsPage";
import { DataSourcesPage } from "@/pages/data-sources/DataSourcesPage";
import { DatasetDetailPage } from "@/pages/datasets/DatasetDetailPage";
import { DatasetsPage } from "@/pages/datasets/DatasetsPage";
import { OverviewPage } from "@/pages/overview/OverviewPage";
import { PlatformsPage } from "@/pages/platforms/PlatformsPage";
import { ReportsPage } from "@/pages/reports/ReportsPage";
import { SettingsPage } from "@/pages/settings/SettingsPage";
import { TaskDetailPage } from "@/pages/tasks/TaskDetailPage";
import { TasksPage } from "@/pages/tasks/TasksPage";
import "./App.css";

function AppShell() {
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const overrideBreadcrumbs = useOverrideBreadcrumbs();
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
      <Sidebar />
      <div className="app-workspace">
        <AppHeader breadcrumbs={overrideBreadcrumbs ?? defaultBreadcrumbs} />
        <main className="app-content">
          <Routes>
            <Route element={<OverviewPage />} path="/" />
            <Route element={<TasksPage />} path="/tasks" />
            <Route element={<TaskDetailPage />} path="/tasks/:taskId" />
            <Route element={<Navigate replace to="/tasks" />} path="/evaluations/*" />
            <Route element={<ReportsPage />} path="/reports/*" />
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
        </main>
      </div>
    </div>
  );
}

function App() {
  return (
    <ToastProvider>
      <BreadcrumbProvider>
        <AppShell />
      </BreadcrumbProvider>
    </ToastProvider>
  );
}

export default App;
