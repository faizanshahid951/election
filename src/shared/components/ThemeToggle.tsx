import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Icon } from "./Icon";
import { applyTheme, readActiveTheme, readStoredTheme, revealTheme, type Theme } from "../theme/theme";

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
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const target = readActiveTheme() === "dark" ? "light" : "dark";
        revealTheme(target, {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        }, (applied) => {
          flushSync(() => setTheme(applied));
        });
      }}
    >
      <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
    </button>
  );
}
