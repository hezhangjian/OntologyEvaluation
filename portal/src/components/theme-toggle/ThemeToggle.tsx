import { useRef, type KeyboardEvent } from "react";
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  setThemeMode,
  themeModes,
  useThemeMode,
  type ThemeMode,
} from "../../theme";
import "./ThemeToggle.css";

const MODE_ICONS: Record<ThemeMode, LucideIcon> = {
  dark: Moon,
  light: Sun,
  system: Monitor,
};

export function ThemeToggle() {
  const mode = useThemeMode();
  const { t } = useTranslation();
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex = -1;

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % themeModes.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + themeModes.length) % themeModes.length;
    }

    if (nextIndex !== -1) {
      event.preventDefault();
      const nextMode = themeModes[nextIndex];
      setThemeMode(nextMode);
      buttonRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div
      aria-label={t("theme.groupLabel")}
      className="theme-toggle"
      role="radiogroup"
    >
      {themeModes.map((itemMode, index) => {
        const Icon = MODE_ICONS[itemMode];
        const isActive = mode === itemMode;
        const label = t(`theme.${itemMode}`);

        return (
          <button
            aria-checked={isActive}
            aria-label={label}
            className={
              isActive ? "theme-toggle-item is-active" : "theme-toggle-item"
            }
            key={itemMode}
            onClick={() => setThemeMode(itemMode)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            ref={(element) => {
              buttonRefs.current[index] = element;
            }}
            role="radio"
            tabIndex={isActive ? 0 : -1}
            title={label}
            type="button"
          >
            <Icon aria-hidden="true" size={14} />
          </button>
        );
      })}
    </div>
  );
}
