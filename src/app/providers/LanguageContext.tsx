import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import {
  applyDocumentLanguage,
  isLanguage,
  LANGUAGE_STORAGE_KEY,
  readStoredLanguage,
  saveLanguage,
  type Language,
} from "../../shared/language/language";

type LanguageContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [language, setLanguageState] = useState<Language>(() => readStoredLanguage());

  const setLanguage = useCallback((next: Language) => {
    const stored = saveLanguage(isLanguage(next) ? next : readStoredLanguage());
    setLanguageState(stored);
  }, []);

  useEffect(() => {
    applyDocumentLanguage(language, pathname);
  }, [language, pathname]);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== LANGUAGE_STORAGE_KEY) return;
      const stored = readStoredLanguage();
      setLanguageState(stored);
      applyDocumentLanguage(stored, window.location.pathname);
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const value = useContext(LanguageContext);
  if (!value) throw new Error("useLanguage must be used within LanguageProvider");
  return value;
}
