import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { applyTheme, readStoredTheme, saveTheme, type Theme } from "../theme/theme";

export function ThemeToggle({ language }: { language: "EN" | "UR" }) {
  const [theme, setTheme] = useState<Theme>(() => readStoredTheme());
  const next = theme === "dark" ? "light" : "dark";
  const label = language === "UR"
    ? (next === "dark" ? "ڈارک موڈ پر جائیں" : "لائٹ موڈ پر جائیں")
    : (next === "dark" ? "Switch to dark mode" : "Switch to light mode");

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== "ec-theme") return;
      const stored = readStoredTheme();
      setTheme(stored);
      applyTheme(stored);
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={label}
      title={label}
      onClick={() => {
        saveTheme(next);
        setTheme(next);
      }}
    >
      <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
    </button>
  );
}
