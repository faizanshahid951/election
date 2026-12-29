import { Link } from "react-router-dom";

export function NotFound() {
  return (
    <section className="ops-panel sa-portal" style={{ margin: "24px auto", maxWidth: 560 }}>
      <div className="sa-portal-head">
        <div>
          <h2>Page not found</h2>
          <p>This URL is not a valid Election Command page.</p>
        </div>
        <Link className="button primary" to="/">Go home</Link>
      </div>
    </section>
  );
}

export function Unauthorized() {
  return (
    <section className="ops-panel sa-portal">
      <div className="sa-portal-head">
        <div>
          <h2>Not authorized</h2>
          <p>Your role cannot open this route. Organizational data stays isolated on the server.</p>
        </div>
        <Link className="button primary" to="/">Open your dashboard</Link>
      </div>
    </section>
  );
}

export function AuthLoading() {
  return (
    <div className="route-loading" role="status">
      <span />
      <strong>Checking session…</strong>
    </div>
  );
}
