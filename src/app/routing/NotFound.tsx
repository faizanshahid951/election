import { Link, useLocation } from "react-router-dom";
import { useLanguage } from "../providers/LanguageContext";
import { languageForPath } from "../../shared/language/language";
import { sharedText } from "../../shared/language/sharedLabels";
import { pageDir } from "../../shared/language/uiText";

export function NotFound() {
  const { language } = useLanguage();
  const text = sharedText(language);
  return (
    <section className="ops-panel sa-portal" style={{ margin: "24px auto", maxWidth: 560 }} dir={pageDir(language)}>
      <div className="sa-portal-head">
        <div>
          <h2>{text.pageNotFound}</h2>
          <p>{text.pageNotFoundBody}</p>
        </div>
        <Link className="button primary" to="/">{text.goHome}</Link>
      </div>
    </section>
  );
}

export function Unauthorized() {
  const { language } = useLanguage();
  const text = sharedText(language);
  return (
    <section className="ops-panel sa-portal" dir={pageDir(language)}>
      <div className="sa-portal-head">
        <div>
          <h2>{text.notAuthorized}</h2>
          <p>{text.notAuthorizedBody}</p>
        </div>
        <Link className="button primary" to="/">{text.openDashboard}</Link>
      </div>
    </section>
  );
}

export function AuthLoading() {
  const { language } = useLanguage();
  const { pathname } = useLocation();
  const displayLanguage = languageForPath(language, pathname);
  const text = sharedText(displayLanguage);
  return (
    <div className="route-loading" role="status" dir={pageDir(displayLanguage)}>
      <span />
      <strong>{text.checkingSession}</strong>
    </div>
  );
}
