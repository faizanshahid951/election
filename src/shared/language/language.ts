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

export function applyLanguage(language: Language) {
  const root = document.documentElement;
  root.lang = language === "UR" ? "ur" : "en";
}

export function saveLanguage(language: Language) {
  const next = isLanguage(language) ? language : DEFAULT_LANGUAGE;
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
  } catch {
    // Keep the in-memory language even if storage is blocked.
  }
  applyLanguage(next);
  return next;
}

export function bootLanguage() {
  applyLanguage(readStoredLanguage());
}
