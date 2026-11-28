import { isRouteErrorResponse, Link, useRouteError } from "react-router-dom";

export function RouteError() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : "An unexpected error occurred.";

  return (
    <section className="ops-panel sa-portal" style={{ margin: "24px auto", maxWidth: 560 }}>
      <div className="sa-portal-head">
        <div>
          <h2>Something went wrong</h2>
          <p>{message}</p>
        </div>
        <Link className="button primary" to="/">Go home</Link>
      </div>
    </section>
  );
}
