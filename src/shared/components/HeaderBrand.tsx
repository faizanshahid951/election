import { Link } from "react-router-dom";
import { useLanguage } from "../../app/providers/LanguageContext";
import { sharedText } from "../language/sharedLabels";
import { BrandLogo } from "./BrandLogo";

export function HeaderBrand({ to }: { to: string }) {
  const { language } = useLanguage();
  return (
    <Link className="candidate-header-brand" to={to} aria-label={sharedText(language).electionCommandHome}>
      <BrandLogo />
      <span>
        <strong>Election Command</strong>
      </span>
    </Link>
  );
}
