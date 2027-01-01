import { useLanguage } from "../../app/providers/LanguageContext";

export function LanguageToggle({ className = "" }: { className?: string }) {
  const { language, setLanguage } = useLanguage();
  const next = language === "EN" ? "UR" : "EN";
  const label = language === "UR" ? "انگریزی پر جائیں" : "Switch to Urdu";

  return (
    <button
      type="button"
      className={className ? `language ${className}` : "language"}
      aria-label={label}
      title={label}
      onClick={() => setLanguage(next)}
    >
      <span className={language === "EN" ? "active" : ""} lang="en">EN</span>
      <span className={language === "UR" ? "active" : ""} lang="ur">اردو</span>
    </button>
  );
}
