import { Fragment, type ReactNode } from "react";
import { ChevronRight, Menu } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { LanguageToggle } from "@/components/language-toggle/LanguageToggle";
import { SettingsButton } from "@/components/settings-button/SettingsButton";
import { ThemeToggle } from "@/components/theme-toggle/ThemeToggle";
import "./AppHeader.css";

export interface HeaderBreadcrumbItem {
  href?: string;
  label: string;
}

export interface AppHeaderProps {
  actions?: ReactNode;
  breadcrumbs?: readonly HeaderBreadcrumbItem[];
  onOpenMobileMenu?: () => void;
}

function isExternalHref(href: string): boolean {
  return /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href);
}

export function AppHeader({
  actions,
  breadcrumbs,
  onOpenMobileMenu,
}: AppHeaderProps) {
  const { t } = useTranslation();
  const items: readonly HeaderBreadcrumbItem[] =
    breadcrumbs ?? [{ label: t("header.overview") }];

  return (
    <header className="app-header">
      <div className="app-header-left">
        {onOpenMobileMenu && (
          <button
            aria-label={t("sidebar.expand")}
            className="app-header-mobile-menu"
            onClick={onOpenMobileMenu}
            type="button"
          >
            <Menu aria-hidden="true" size={18} />
          </button>
        )}
        <nav
          aria-label={t("header.breadcrumbLabel")}
          className="app-header-breadcrumbs"
        >
          <ol className="app-header-breadcrumb-list">
            {items.map((item, index) => {
              const isCurrent = index === items.length - 1;
              const itemHref = item.href;
              return (
                <Fragment key={`${item.label}-${index}`}>
                  {index > 0 && (
                    <li
                      aria-hidden="true"
                      className="app-header-breadcrumb-sep"
                    >
                      <ChevronRight size={14} />
                    </li>
                  )}
                  <li className="app-header-breadcrumb-item">
                    {itemHref && !isCurrent ? (
                      isExternalHref(itemHref) ? (
                        <a
                          className="app-header-breadcrumb-link"
                          href={itemHref}
                        >
                          {item.label}
                        </a>
                      ) : (
                        <Link
                          className="app-header-breadcrumb-link"
                          to={itemHref}
                        >
                          {item.label}
                        </Link>
                      )
                    ) : (
                      <span
                        aria-current={isCurrent ? "page" : undefined}
                        className={
                          isCurrent
                            ? "app-header-breadcrumb-current"
                            : "app-header-breadcrumb-parent"
                        }
                      >
                        {item.label}
                      </span>
                    )}
                  </li>
                </Fragment>
              );
            })}
          </ol>
        </nav>
      </div>

      <div className="app-header-utilities">
        {actions && <div className="app-header-actions">{actions}</div>}
        <SettingsButton />
        <ThemeToggle />
        <LanguageToggle />
      </div>
    </header>
  );
}
