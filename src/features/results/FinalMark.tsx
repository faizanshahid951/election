import { useLanguage } from "../../app/providers/LanguageContext";
import { sharedText } from "../../shared/language/sharedLabels";

export function FinalMark() {
  const { language } = useLanguage();
  return <b className="count-final-mark" aria-hidden="true">{sharedText(language).final}</b>;
}
