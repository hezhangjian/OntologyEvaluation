export const supportedLocales = ["en-US", "zh-CN"] as const;

export type SupportedLocale = (typeof supportedLocales)[number];

export const defaultLocale: SupportedLocale = "en-US";

const LOCALE_STORAGE_KEY = "ontology-evaluation.locale";

export function matchLocale(locale?: string | null): SupportedLocale | null {
  if (!locale) {
    return null;
  }

  const normalized = locale.trim().replaceAll("_", "-").toLowerCase();

  if (normalized === "zh" || normalized.startsWith("zh-")) {
    return "zh-CN";
  }

  if (normalized === "en" || normalized.startsWith("en-")) {
    return "en-US";
  }

  return null;
}

export function resolveLocale(locale?: string | null): SupportedLocale {
  return matchLocale(locale) ?? defaultLocale;
}

export function readStoredLocale(): SupportedLocale | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return matchLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeStoredLocale(locale: SupportedLocale): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage failures in restricted browsing contexts.
  }
}

export function detectInitialLocale(): SupportedLocale {
  const stored = readStoredLocale();
  if (stored) {
    return stored;
  }

  if (typeof navigator !== "undefined") {
    const candidates = navigator.languages?.length
      ? navigator.languages
      : [navigator.language];

    for (const candidate of candidates) {
      const matched = matchLocale(candidate);
      if (matched) {
        return matched;
      }
    }
  }

  return defaultLocale;
}
