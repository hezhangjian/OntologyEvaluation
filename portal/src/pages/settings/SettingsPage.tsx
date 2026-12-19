import { Cpu, Scale, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { JudgeSettingsPanel } from "./JudgeSettingsPanel";
import { LlmSettingsPanel } from "./LlmSettingsPanel";
import "./SettingsPage.css";

type SettingsCategoryKey = "llm" | "judge";

interface SettingsCategory {
  icon: LucideIcon;
  key: SettingsCategoryKey;
}

const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  {
    icon: Cpu,
    key: "llm",
  },
  {
    icon: Scale,
    key: "judge",
  },
];

export function SettingsPage() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const activeCategory: SettingsCategoryKey = pathname.endsWith("/judge")
    ? "judge"
    : "llm";

  const selectCategory = (key: SettingsCategoryKey) => {
    navigate(`/settings/${key}`, {
      replace: true,
    });
  };

  return (
    <div className="settings-page">
      <div className="settings-layout">
        <nav
          aria-label={t("settings.categoriesLabel")}
          className="settings-nav"
        >
          {SETTINGS_CATEGORIES.map((category) => {
            const Icon = category.icon;
            const isActive = activeCategory === category.key;

            return (
              <button
                aria-current={isActive ? "page" : undefined}
                className={
                  isActive ? "settings-nav-item is-active" : "settings-nav-item"
                }
                key={category.key}
                onClick={() => selectCategory(category.key)}
                type="button"
              >
                <Icon aria-hidden="true" size={16} />
                <span>{t(`settings.${category.key}.tabLabel`)}</span>
              </button>
            );
          })}
        </nav>

        <div className="settings-content">
          {activeCategory === "llm" && <LlmSettingsPanel />}
          {activeCategory === "judge" && (
            <JudgeSettingsPanel
              onConfigureLlm={() => selectCategory("llm")}
            />
          )}
        </div>
      </div>
    </div>
  );
}
