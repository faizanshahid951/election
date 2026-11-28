import { Link } from "react-router-dom";
import { OverviewScene } from "./OverviewScene";

type OverviewLive = {
  kpis?: { label: string; value: string }[];
  activity?: { id: string; action: string; entityType: string; createdAt: string }[];
};

const CARDS = [
  { source: "Organizations", label: "Political Parties", to: "/super-admin/parties" },
  { source: "Elections", label: "Elections", to: "/super-admin/elections" },
  { source: "Constituencies", label: "Constituencies", to: "/super-admin/constituencies" },
  { source: "Polling stations", label: "Polling Stations", to: "/super-admin/stations" },
] as const;

const ACTIVITY_LABELS: Record<string, string> = {
  ORGANIZATION_AND_PARTY_ADMIN_CREATED: "Political party created",
  ORGANIZATION_STATUS_UPDATED: "Political party updated",
  PARTY_ADMIN_CREDENTIALS_ROTATED: "Party Admin setup link sent",
  PARTY_ADMIN_WELCOME_EMAIL: "Party Admin account invited",
  PARTY_ADMIN_ACTIVATED: "Party Admin account updated",
  PARTY_ADMIN_REQUEST_APPROVED: "Party Admin account updated",
  PARTY_ADMIN_REQUEST_REJECTED: "Party Admin request updated",
  ELECTION_CREATED: "Election created",
  ELECTION_UPDATED: "Election updated",
  ELECTION_DRAFT: "Election status changed",
  ELECTION_SCHEDULED: "Election status changed",
  ELECTION_POLLING_ACTIVE: "Election status changed",
  ELECTION_POLLING_CONCLUDED: "Election status changed",
  ELECTION_ARCHIVED: "Election status changed",
  CONSTITUENCY_CREATED: "Constituency created",
  CONSTITUENCY_UPDATED: "Constituency updated",
  CONSTITUENCY_BATCH_CREATED: "Constituencies created",
  CONTEST_CREATED: "Constituency linked to election",
  STATION_CREATED: "Polling station created",
  STATION_UPDATED: "Polling station details updated",
  STATION_ASSOCIATED: "Polling station linked",
  IMPORT_CONFIRMED: "Polling stations imported",
  IMPORT_COMMITTED: "Polling stations imported",
  IMPORT_PREVIEW: "Polling station import previewed",
};

const SECTIONS: Record<string, string> = {
  Organization: "Parties",
  PartyAdminRegistrationRequest: "Parties",
  User: "Parties",
  Election: "Elections",
  Constituency: "Constituencies",
  ElectionContest: "Constituencies",
  PollingStation: "Polling Stations",
  StationImport: "Polling Stations",
};

function activityLabel(action: string) {
  return ACTIVITY_LABELS[action] || action.replace(/_/g, " ").toLowerCase().replace(/^\w/, (letter) => letter.toUpperCase());
}

export function OverviewDashboard({
  live,
  liveError,
}: {
  live: OverviewLive | null;
  liveError: string;
}) {
  const counts = new Map((live?.kpis || []).map((kpi) => [kpi.label, kpi.value]));
  const activity = live?.activity || [];

  return (
    <>
      <div className="overview-hero">
        <div className="page-heading overview-heading">
          <div>
            <h1>Overview</h1>
            <p>Election administration and system setup summary.</p>
          </div>
        </div>
        <OverviewScene />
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

      <section className="overview-activity" aria-labelledby="recent-activity-title">
        <div className="overview-activity-head">
          <h2 id="recent-activity-title">Recent Activity</h2>
          <Link to="/super-admin/activity-log">View full log</Link>
        </div>
        {liveError ? (
          <p className="overview-activity-note" role="alert">
            {liveError}
          </p>
        ) : !live ? (
          <p className="overview-activity-note" role="status">
            Loading recent activity…
          </p>
        ) : activity.length === 0 ? (
          <p className="overview-activity-note">No recent administrative activity.</p>
        ) : (
          <div className="overview-activity-table">
            <table>
              <thead>
                <tr>
                  <th>Activity</th>
                  <th>Section</th>
                  <th>Date & Time</th>
                </tr>
              </thead>
              <tbody>
                {activity.map((row) => (
                  <tr key={row.id}>
                    <td>{activityLabel(row.action)}</td>
                    <td>{SECTIONS[row.entityType] || row.entityType}</td>
                    <td>{new Date(row.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
