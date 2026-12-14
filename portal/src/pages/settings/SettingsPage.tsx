import { useState } from "react";
import { Cpu, Scale, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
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
  const [activeCategory, setActiveCategory] =
    useState<SettingsCategoryKey>("llm");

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
                onClick={() => setActiveCategory(category.key)}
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
              onConfigureLlm={() => setActiveCategory("llm")}
            />
          )}
        </div>
      </div>
    </div>
  );
}
