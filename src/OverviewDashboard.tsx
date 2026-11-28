import type { ReactNode } from "react";

type IconName = "arrow" | "clock";

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    arrow: <path d="m9 18 6-6-6-6" />,
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  };
  return (
    <svg aria-hidden="true" className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

type OverviewLive = {
  election?: { title?: string; status?: string; isSynthetic?: boolean } | null;
  kpis?: { label: string; value: string; helper: string; tone: string }[];
  activity?: { id: string; action: string; entityType: string; createdAt: string; user?: { fullName?: string } | null }[];
};

const SETUP_METRICS = ["Elections", "Constituencies", "Organizations", "Polling stations"];

export function OverviewDashboard({
  live,
  liveError,
  onOpenActivity,
}: {
  live: OverviewLive | null;
  liveError: string;
  onOpenActivity: () => void;
}) {
  const metrics = SETUP_METRICS.map((label) => (live?.kpis || []).find((kpi) => kpi.label === label)).filter(
    (kpi): kpi is { label: string; value: string; helper: string; tone: string } => Boolean(kpi),
  );
  const election = live?.election;

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="breadcrumbs">
            <span>Election Command</span>
            <strong>Overview</strong>
          </div>
          <h1>Platform overview</h1>
          <p>Setup status for parties, elections, constituencies, and polling stations.</p>
        </div>
      </div>

      {liveError ? (
        <p role="alert" className="empty-search">
          {liveError}
        </p>
      ) : null}
      {!live && !liveError ? <p className="empty-search">Loading setup status…</p> : null}

      <section className="kpi-grid" aria-label="Setup summary">
        {metrics.map((kpi) => (
          <article className={`kpi-card kpi-${kpi.tone}`} key={kpi.label}>
            <div className="kpi-top">
              <span>{kpi.label}</span>
            </div>
            <strong className="kpi-value">{kpi.value}</strong>
            <small>{kpi.helper}</small>
          </article>
        ))}
      </section>

      <section className="lower-grid">
        <article className="panel">
          <div className="panel-header">
            <div>
              <h2>System health</h2>
              <p>Registry service status</p>
            </div>
          </div>
          <div className="attention-list">
            <div className="attention-static">
              <span className="attention-copy">
                <strong>Registry</strong>
                <small>{live ? "The setup service responded." : "Waiting for the setup service."}</small>
              </span>
              <b>{live ? "Ready" : "—"}</b>
            </div>
            <div className="attention-static">
              <span className="attention-copy">
                <strong>Latest election</strong>
                <small>
                  {election
                    ? `${election.title || "Untitled"} · ${(election.status || "").replace(/_/g, " ").toLowerCase()}${election.isSynthetic ? " · synthetic" : ""}`
                    : "No election has been created."}
                </small>
              </span>
            </div>
          </div>
        </article>
        <article className="panel updates-panel">
          <div className="panel-header">
            <div>
              <h2>Recent administration</h2>
              <p>Security and setup audit records</p>
            </div>
            <button className="text-button" onClick={onOpenActivity}>
              Activity log <Icon name="arrow" size={14} />
            </button>
          </div>
          <div className="feed">
            {(live?.activity || []).map((item) => (
              <div key={item.id}>
                <span className="feed-avatar">{(item.user?.fullName || "EC").slice(0, 2).toUpperCase()}</span>
                <span className="feed-copy">
                  <span>
                    <strong>{item.user?.fullName || "System"}</strong> {item.action.replace(/_/g, " ").toLowerCase()} · {item.entityType}
                  </span>
                  <small>
                    <Icon name="clock" size={12} />
                    {new Date(item.createdAt).toLocaleString()}
                  </small>
                </span>
              </div>
            ))}
            {!live?.activity?.length ? <p className="empty-search">No audit events in scope.</p> : null}
          </div>
        </article>
      </section>
    </>
  );
}
