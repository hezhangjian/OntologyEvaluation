import { useState, type MouseEvent } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import "./Sidebar.css";

const SIDEBAR_COLLAPSED_KEY = "ontology-evaluation.sidebar-collapsed";
const INTERACTIVE_SELECTOR = 'a, button, input, select, textarea, [role="button"]';

function readInitialCollapsed(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed: boolean): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed));
  } catch {
    // Ignore storage failures in restricted browsing contexts.
  }
}

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(readInitialCollapsed);
  const { t } = useTranslation();
  const toggleLabel = collapsed ? t("sidebar.expand") : t("sidebar.collapse");

  const updateCollapsed = (next: boolean) => {
    setCollapsed(next);
    writeCollapsed(next);
  };

  const handleRailClick = (event: MouseEvent<HTMLElement>) => {
    if (!collapsed || !(event.target instanceof Element)) {
      return;
    }

    if (!event.target.closest(INTERACTIVE_SELECTOR)) {
      updateCollapsed(false);
    }
  };

  return (
    <aside
      className={collapsed ? "sidebar is-collapsed" : "sidebar"}
      onClick={handleRailClick}
    >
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
          onClick={() => updateCollapsed(!collapsed)}
          title={toggleLabel}
          type="button"
        >
          {collapsed ? (
            <>
              <img
                alt=""
                aria-hidden="true"
                className="sidebar-collapsed-logo"
                src="/ontology-evaluation-icon.svg"
              />
              <PanelLeftOpen
                aria-hidden="true"
                className="sidebar-collapsed-open-icon"
                size={20}
              />
            </>
          ) : (
            <PanelLeftClose aria-hidden="true" size={20} />
          )}
        </button>
      </div>

      <div className="sidebar-divider" />
    </aside>
  );
}
