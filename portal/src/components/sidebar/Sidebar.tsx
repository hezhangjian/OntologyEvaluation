import { Fragment, useState, type MouseEvent } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, NavLink } from "react-router";
import { navSections, primaryNavItems } from "@/navigation";
import "./Sidebar.css";

const SIDEBAR_COLLAPSED_KEY = "ontology-evaluation.sidebar-collapsed";
const INTERACTIVE_SELECTOR =
  'a, button, input, select, textarea, [role="button"]';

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

export function Sidebar({
  mobileOpen = false,
  onMobileClose,
}: {
  mobileOpen?: boolean;
  onMobileClose?: () => void;
} = {}) {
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
    <>
      {mobileOpen && (
        <div
          aria-hidden="true"
          className="sidebar-mobile-backdrop"
          onClick={onMobileClose}
        />
      )}
      <aside
        className={[
          "sidebar",
          collapsed ? "is-collapsed" : "",
          mobileOpen ? "is-mobile-open" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        onClick={handleRailClick}
      >
        <div className="sidebar-header">
          {!collapsed && (
            <Link
              aria-label="Ontology Evaluation"
              className="sidebar-brand"
              to="/"
            >
              <img
                alt=""
                aria-hidden="true"
                className="sidebar-logo"
                src="/ontology-evaluation-icon.svg"
              />
              <span aria-hidden="true" className="sidebar-title">
                <span>Ontology</span>
                <span>Evaluation</span>
              </span>
            </Link>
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
                  size={18}
                />
              </>
            ) : (
              <PanelLeftClose aria-hidden="true" size={18} />
            )}
          </button>
        </div>

        <nav aria-label={t("sidebar.navLabel")} className="sidebar-nav">
          {navSections.map((section, sectionIndex) => {
            const sectionItems = primaryNavItems.filter(
              (item) => item.section === section,
            );

            return (
              <Fragment key={section}>
                {sectionIndex > 0 && (
                  <div aria-hidden="true" className="sidebar-nav-divider" />
                )}
                <div className="sidebar-nav-section">
                  {sectionItems.map((item) => {
                    const Icon = item.icon;
                    const label = t(`nav.${item.key}`);

                    return (
                      <NavLink
                        aria-label={collapsed ? label : undefined}
                        className={({ isActive }) =>
                          isActive
                            ? "sidebar-nav-link is-active"
                            : "sidebar-nav-link"
                        }
                        key={item.key}
                        onClick={onMobileClose}
                        title={collapsed ? label : undefined}
                        to={item.href}
                      >
                        <Icon
                          aria-hidden="true"
                          className="sidebar-nav-icon"
                          size={18}
                        />
                        {!collapsed && (
                          <span className="sidebar-nav-label">{label}</span>
                        )}
                      </NavLink>
                    );
                  })}
                </div>
              </Fragment>
            );
          })}
        </nav>
      </aside>
    </>
  );
}
