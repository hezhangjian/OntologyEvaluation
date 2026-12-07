import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import {
  defaultLocale,
  detectInitialLocale,
  resolveLocale,
  supportedLocales,
  writeStoredLocale,
  type SupportedLocale,
} from "./locales";
import { resources, type enUS } from "./resources";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    returnNull: false;
  }

  interface ResourceNamespaceMap {
    translation: typeof enUS;
  }
}

function syncDocumentLang(locale: SupportedLocale): void {
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }
}

const initialLocale = detectInitialLocale();
syncDocumentLang(initialLocale);

i18next.on("languageChanged", (lng) => {
  const locale = resolveLocale(lng);
  syncDocumentLang(locale);
  writeStoredLocale(locale);
});

void i18next.use(initReactI18next).init({
  defaultNS: "translation",
  fallbackLng: defaultLocale,
  initAsync: false,
  interpolation: {
    escapeValue: false,
  },
  lng: initialLocale,
  resources,
  returnNull: false,
  supportedLngs: supportedLocales,
});

export { i18next };
export * from "./locales";
