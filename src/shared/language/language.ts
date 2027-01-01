export type Language = "EN" | "UR";

export const LANGUAGE_STORAGE_KEY = "ec-language";
export const DEFAULT_LANGUAGE: Language = "EN";

export function isLanguage(value: unknown): value is Language {
  return value === "EN" || value === "UR";
}

export function readStoredLanguage(): Language {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return isLanguage(stored) ? stored : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

const ENGLISH_ONLY_AUTH_PATHS = new Set([
  "/login",
  "/activate",
  "/invitation/accept",
  "/activate-invite",
  "/registration/status",
  "/forgot-password",
  "/reset-password",
  "/account-setup",
  "/password-reset/success",
  "/change-password",
  "/register/party-admin",
  "/register/candidate",
  "/register/agent",
  "/request-access",
]);

export function isEnglishOnlyAuthPath(pathname: string) {
  return ENGLISH_ONLY_AUTH_PATHS.has(pathname);
}

export function languageForPath(language: Language, pathname: string): Language {
  return isEnglishOnlyAuthPath(pathname) ? DEFAULT_LANGUAGE : language;
}

export function applyLanguage(language: Language) {
  const root = document.documentElement;
  const urdu = language === "UR";
  root.lang = urdu ? "ur" : "en";
  root.dir = urdu ? "rtl" : "ltr";
}

export function applyDocumentLanguage(language: Language, pathname = "") {
  applyLanguage(languageForPath(language, pathname));
}

export function saveLanguage(language: Language) {
  const next = isLanguage(language) ? language : DEFAULT_LANGUAGE;
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
  } catch {
    // Keep the in-memory language even if storage is blocked.
  }
  const pathname = typeof window === "undefined" ? "" : window.location.pathname;
  applyDocumentLanguage(next, pathname);
  return next;
}

export function bootLanguage() {
  const pathname = typeof window === "undefined" ? "" : window.location.pathname;
  applyDocumentLanguage(readStoredLanguage(), pathname);
}
