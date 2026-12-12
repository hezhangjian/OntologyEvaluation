import { useTranslation } from "react-i18next";
import { matchPath, Navigate, Route, Routes, useLocation } from "react-router";
import { AppHeader } from "@/components/app-header/AppHeader";
import { Sidebar } from "@/components/sidebar/Sidebar";
import {
  BreadcrumbProvider,
  useActiveBreadcrumbs,
} from "@/context/BreadcrumbContext";
import { findActiveNavItem } from "@/navigation";
import { DatasetDetailPage } from "@/pages/DatasetDetailPage";
import { DatasetsPage } from "@/pages/DatasetsPage";
import { EvaluationDetailPage } from "@/pages/EvaluationDetailPage";
import { EvaluationsPage } from "@/pages/EvaluationsPage";
import { OverviewPage } from "@/pages/OverviewPage";
import { PlatformsPage } from "@/pages/PlatformsPage";
import { ReportDetailPage } from "@/pages/ReportDetailPage";
import { ReportsPage } from "@/pages/ReportsPage";
import { SettingsPage } from "@/pages/settings/SettingsPage";
import "./App.css";

function AppShell() {
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const customBreadcrumbs = useActiveBreadcrumbs();
  const activeItem = findActiveNavItem(pathname);
  const isSettingsPage =
    matchPath({ end: false, path: "/settings" }, pathname) !== null;
  const breadcrumbs =
    customBreadcrumbs ??
    (activeItem
      ? [{ label: t(`nav.${activeItem.key}`) }]
      : isSettingsPage
        ? [{ label: t("settings.title") }]
        : pathname === "/"
          ? undefined
          : []);

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-workspace">
        <AppHeader breadcrumbs={breadcrumbs} />
        <main className="app-content">
          <Routes>
            <Route element={<OverviewPage />} path="/" />
            <Route element={<EvaluationsPage />} path="/evaluations" />
            <Route
              element={<EvaluationDetailPage />}
              path="/evaluations/:evaluationId"
            />
            <Route element={<ReportsPage />} path="/reports" />
            <Route element={<ReportDetailPage />} path="/reports/:reportId" />
            <Route element={<DatasetsPage />} path="/datasets" />
            <Route
              element={<DatasetDetailPage />}
              path="/datasets/:datasetId"
            />
            <Route element={<PlatformsPage />} path="/platforms" />
            <Route element={<SettingsPage />} path="/settings/*" />
            <Route element={<Navigate replace to="/" />} path="*" />
          </Routes>
        </main>
      </div>
    </div>
  );
}

function App() {
  return (
    <BreadcrumbProvider>
      <AppShell />
    </BreadcrumbProvider>
  );
}

export default App;
