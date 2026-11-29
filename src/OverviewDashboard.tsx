import { Link } from "react-router-dom";

type OverviewCount = { label: string; value: string; key?: string };

type OverviewLive = {
  kpis?: OverviewCount[];
  unfinished?: OverviewCount[];
};

const CARDS = [
  { source: "Organizations", label: "Political Parties", to: "/super-admin/parties" },
  { source: "Elections", label: "Elections", to: "/super-admin/elections" },
  { source: "Constituencies", label: "Constituencies", to: "/super-admin/constituencies" },
  { source: "Polling stations", label: "Polling Stations", to: "/super-admin/stations" },
] as const;

const UNFINISHED = [
  {
    key: "draftElections",
    label: "Draft elections",
    hint: "Status is Draft",
    to: "/super-admin/elections",
  },
  {
    key: "partiesWithInvitedAdmins",
    label: "Parties with invited admins",
    hint: "A party admin account is still Invited",
    to: "/super-admin/parties",
  },
  {
    key: "constituenciesWithoutStationLinks",
    label: "Constituencies without stations",
    hint: "No polling station is linked",
    to: "/super-admin/constituencies",
  },
] as const;

export function OverviewDashboard({
  live,
  liveError,
}: {
  live: OverviewLive | null;
  liveError: string;
}) {
  const counts = new Map((live?.kpis || []).map((kpi) => [kpi.label, kpi.value]));
  const unfinished = new Map((live?.unfinished || []).map((row) => [row.key || row.label, row.value]));

  return (
    <>
      <div className="page-heading overview-heading">
        <div>
          <h1>Overview</h1>
          <p>Election administration and system setup summary.</p>
        </div>
      </div>

      {liveError ? (
        <p role="alert" className="empty-search">
          {liveError}
        </p>
      ) : null}
      {!live && !liveError ? <p className="empty-search">Loading setup status…</p> : null}

      <section className="kpi-grid overview-metrics" aria-label="Setup summary">
        {CARDS.map((card) => (
          <Link className="kpi-card overview-stat" key={card.label} to={card.to}>
            <div className="kpi-top">
              <span>{card.label}</span>
            </div>
            <strong className="kpi-value">{counts.get(card.source) ?? (live ? "0" : "—")}</strong>
            <span className="overview-stat-arrow" aria-hidden="true">
              →
            </span>
          </Link>
        ))}
      </section>

      <section className="overview-unfinished" aria-labelledby="unfinished-setup-title">
        <div className="overview-unfinished-head">
          <h2 id="unfinished-setup-title">Unfinished setup</h2>
        </div>
        <div className="overview-unfinished-grid">
          {UNFINISHED.map((card) => (
            <Link className="kpi-card overview-stat overview-unfinished-card" key={card.key} to={card.to}>
              <div className="kpi-top">
                <span>{card.label}</span>
              </div>
              <strong className="kpi-value">{unfinished.get(card.key) ?? (live ? "0" : "—")}</strong>
              <small className="overview-unfinished-hint">{card.hint}</small>
              <span className="overview-stat-arrow" aria-hidden="true">
                →
              </span>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
