import type { Language } from "./language";

export function pageDir(language: Language): "rtl" | "ltr" {
  return language === "UR" ? "rtl" : "ltr";
}

export function copyOf<T>(language: Language, dict: Record<Language, T>): T {
  return dict[language] || dict.EN;
}
