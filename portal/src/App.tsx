import { useTranslation } from "react-i18next";
import { matchPath, Route, Routes, useLocation } from "react-router";
import { AppHeader } from "@/components/app-header/AppHeader";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { findActiveNavItem } from "@/navigation";
import { ConnectorsPage } from "@/pages/connectors/ConnectorsPage";
import { DatasetsPage } from "@/pages/datasets/DatasetsPage";
import { PlatformsPage } from "@/pages/platforms/PlatformsPage";
import { SettingsPage } from "@/pages/settings/SettingsPage";
import "./App.css";

function App() {
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const activeItem = findActiveNavItem(pathname);
  const isSettingsPage =
    matchPath({ end: false, path: "/settings" }, pathname) !== null;
  const breadcrumbs = activeItem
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
        <AppHeader breadcrumbs={breadcrumbs} />
        <main className="app-content">
          <Routes>
            <Route element={null} path="/" />
            <Route element={null} path="/evaluations/*" />
            <Route element={null} path="/reports/*" />
            <Route element={<DatasetsPage />} path="/datasets/*" />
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

export default App;
