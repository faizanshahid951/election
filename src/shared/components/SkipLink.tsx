import { useLanguage } from "../../app/providers/LanguageContext";
import { sharedText } from "../language/sharedLabels";

export function SkipLink({ href = "#main-content" }: { href?: string }) {
  const { language } = useLanguage();
  return (
    <a className="skip-link" href={href}>
      {sharedText(language).skipToMain}
    </a>
  );
}
