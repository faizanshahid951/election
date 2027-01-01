import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useLanguage } from "../providers/LanguageContext";
import { sharedText } from "../../shared/language/sharedLabels";
import { pageDir } from "../../shared/language/uiText";

export function RouteErrorPanel({ onRetry }: { onRetry?: () => void }) {
  const { language } = useLanguage();
  const text = sharedText(language);
  return (
    <section className="ops-panel sa-portal" style={{ margin: "24px auto", maxWidth: 560 }} dir={pageDir(language)}>
      <div className="sa-portal-head">
        <div>
          <h2>{text.somethingWrong}</h2>
          <p>{text.somethingWrongBody}</p>
        </div>
        <div className="ops-title-actions">
          {onRetry ? (
            <button type="button" className="button secondary" onClick={onRetry}>
              {text.tryAgain}
            </button>
          ) : null}
          <Link className="button primary" to="/">
            {text.goHome}
          </Link>
        </div>
      </div>
    </section>
  );
}

export function RouteError() {
  return <RouteErrorPanel onRetry={() => window.location.reload()} />;
}

type BoundaryProps = { children: ReactNode; resetKey: string };
type BoundaryState = { hasError: boolean };

class RouteErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  componentDidUpdate(prevProps: BoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return <RouteErrorPanel onRetry={() => this.setState({ hasError: false })} />;
    }
    return this.props.children;
  }
}

export function AppErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  return <RouteErrorBoundary resetKey={location.pathname}>{children}</RouteErrorBoundary>;
}
