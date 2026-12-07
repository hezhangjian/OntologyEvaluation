import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import "./LanguageToggle.css";

export function LanguageToggle() {
  const { i18n, t } = useTranslation();
  const isZhCN = i18n.resolvedLanguage === "zh-CN";
  const nextLocale = isZhCN ? "en-US" : "zh-CN";
  const actionLabel = isZhCN
    ? t("language.switchToEnglish")
    : t("language.switchToChinese");

  return (
    <button
      aria-label={actionLabel}
      className="language-toggle"
      onClick={() => void i18n.changeLanguage(nextLocale)}
      title={actionLabel}
      type="button"
    >
      <Languages aria-hidden="true" size={14} />
      <span>{isZhCN ? t("language.zhCNShort") : t("language.english")}</span>
    </button>
  );
}
