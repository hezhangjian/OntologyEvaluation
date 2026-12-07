import { useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import "./Sidebar.css";

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const { t } = useTranslation();
  const toggleLabel = collapsed ? t("sidebar.expand") : t("sidebar.collapse");

  return (
    <aside className={collapsed ? "sidebar is-collapsed" : "sidebar"}>
      <div className="sidebar-header">
        {!collapsed && (
          <div className="sidebar-brand">
            <img
              alt=""
              aria-hidden="true"
              className="sidebar-logo"
              src="/ontology-evaluation-icon.svg"
            />
            <h1 className="sidebar-title">
              Ontology
              <br />
              Evaluation
            </h1>
          </div>
        )}

        <button
          aria-label={toggleLabel}
          className="sidebar-toggle"
          onClick={() => setCollapsed((prev) => !prev)}
          title={toggleLabel}
          type="button"
        >
          {collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
        </button>
      </div>

      <div className="sidebar-divider" />
    </aside>
  );
}
