import { useTranslation } from "react-i18next";
import { Route, Routes, useLocation } from "react-router";
import { AppHeader } from "./components/app-header/AppHeader";
import { Sidebar } from "./components/sidebar/Sidebar";
import { findActiveNavItem } from "./navigation";
import "./App.css";

function App() {
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const activeItem = findActiveNavItem(pathname);
  const breadcrumbs = activeItem
    ? [{ label: t(`nav.${activeItem.key}`) }]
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
            <Route element={null} path="/datasets/*" />
            <Route element={null} path="/platforms/*" />
            <Route element={null} path="*" />
          </Routes>
        </main>
      </div>
    </div>
  );
}

export default App;
