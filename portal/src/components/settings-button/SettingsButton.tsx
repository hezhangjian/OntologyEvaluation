import { Settings } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useMatch } from "react-router";
import "./SettingsButton.css";

export function SettingsButton() {
  const { t } = useTranslation();
  const isActive = useMatch("/settings/*") !== null;
  const label = t("settings.title");

  return (
    <Link
      aria-current={isActive ? "page" : undefined}
      aria-label={label}
      className={isActive ? "settings-button is-active" : "settings-button"}
      title={label}
      to="/settings"
    >
      <Settings aria-hidden="true" size={14} />
    </Link>
  );
}
