import { useSyncExternalStore } from "react";
import {
  defaultThemeMode,
  isThemeMode,
  readStoredThemeMode,
  resolveThemeMode,
  THEME_STORAGE_KEY,
  writeStoredThemeMode,
  type ResolvedTheme,
  type ThemeMode,
} from "./modes";

type ThemeListener = () => void;

const listeners = new Set<ThemeListener>();

let currentMode: ThemeMode = readStoredThemeMode() ?? defaultThemeMode;

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function applyDocumentTheme(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveThemeMode(mode);

  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.classList.toggle("dark", resolved === "dark");
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
  }

  return resolved;
}

applyDocumentTheme(currentMode);

if (typeof window !== "undefined") {
  if (typeof window.matchMedia === "function") {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener("change", () => {
      if (currentMode === "system") {
        applyDocumentTheme(currentMode);
        notifyListeners();
      }
    });
  }

  window.addEventListener("storage", (event) => {
    if (event.key !== THEME_STORAGE_KEY) {
      return;
    }

    const nextMode = isThemeMode(event.newValue)
      ? event.newValue
      : defaultThemeMode;
    if (nextMode !== currentMode) {
      currentMode = nextMode;
      applyDocumentTheme(currentMode);
      notifyListeners();
    }
  });
}

export function getThemeMode(): ThemeMode {
  return currentMode;
}

export function setThemeMode(nextMode: ThemeMode): void {
  if (nextMode === currentMode) {
    return;
  }

  currentMode = nextMode;
  writeStoredThemeMode(nextMode);
  applyDocumentTheme(nextMode);
  notifyListeners();
}

function subscribeTheme(listener: ThemeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(
    subscribeTheme,
    getThemeMode,
    () => defaultThemeMode,
  );
}

export * from "./modes";
