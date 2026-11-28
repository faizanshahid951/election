import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { api, authStorage } from "./api";
import { watchContests } from "./liveResults";
import { AgentDirectory } from "./AgentDirectory";
import { AddAgentForm } from "./AddAgentForm";
import { EmptyState } from "./ui";

interface CandidatePortalProps {
  notify: (msg: string) => void;
  mode?: "dashboard" | "agents" | "create-agent";
  selectedAgentId?: string;
}

type RecentSubmission = {
  submissionId: string;
  agentName: string;
  pollingStation: string;
  votesAdded: number | null;
  stationTotal: number | null;
  submittedAt: string;
  voteEventKind?: string;
  status: string;
};

type CandidateReported = {
  label: string;
  candidateName: string;
  politicalParty?: string;
  election: string;
  constituency: { code: string; name: string };
  contestId: string;
  totalPartyReportedVotes: number;
  totalPollingStations: number;
  stationsReported: number;
  stationsPending: number;
  reportingProgressPercent: number;
  lastReportedAt: string | null;
  recentSubmissions?: RecentSubmission[];
};

function formatTime(value?: string | null) {
  if (!value) return "Not reported";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function CandidatePortal({ notify, mode = "dashboard", selectedAgentId }: CandidatePortalProps) {
  const [dashboard, setDashboard] = useState<CandidateReported | null>(null);
  const [dashboardError, setDashboardError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);
  const user = authStorage.getUser();

  useEffect(() => {
    if (mode !== "dashboard") return;
    let cancelled = false;
    const load = () =>
      api
        .get("/results/party-reported/candidate")
        .then((data) => {
          if (cancelled) return;
          setDashboard(data);
          setDashboardError("");
        })
        .catch((err) => {
          if (cancelled) return;
          setDashboard(null);
          setDashboardError(err.message || "Authorized results could not be loaded.");
        });
    load();
    const contest = user?.candidateProfile?.assignedContestId;
    const stopWatch = contest ? watchContests([contest], load) : undefined;
    const interval = window.setInterval(load, 20000);
    return () => {
      cancelled = true;
      stopWatch?.();
      window.clearInterval(interval);
    };
  }, [mode, user?.candidateProfile?.assignedContestId, reloadToken]);

  if (mode === "create-agent") {
    return <AddAgentForm notify={notify} />;
  }
  if (mode === "agents") {
    return <AgentDirectory notify={notify} selectedId={selectedAgentId} canCreate />;
  }

  const recent = dashboard?.recentSubmissions || [];
  const partyName = dashboard?.politicalParty || user?.organizationName || "Your party";

  return (
    <section className="candidate-overview">
      <header className="candidate-overview-head">
        <div>
          <p className="candidate-overview-kicker">Overview</p>
          <h1>Election reporting</h1>
          <p className="party-reported-label">{dashboard?.label || "Party-Reported Votes (Partial)"}</p>
        </div>
        <Link className="button primary" to="/candidate/results">
          Open Election Results
        </Link>
      </header>

      {!dashboard && !dashboardError ? (
        <p className="candidate-overview-status">Loading authorized results…</p>
      ) : null}
      {dashboardError ? (
        <p className="candidate-overview-status" role="alert">
          {dashboardError}{" "}
          <button type="button" className="button secondary" onClick={() => setReloadToken((value) => value + 1)}>
            Retry
          </button>
        </p>
      ) : null}

      {dashboard ? (
        <>
          <dl className="candidate-identity-grid">
            <div>
              <dt>Candidate Name</dt>
              <dd>{dashboard.candidateName}</dd>
            </div>
            <div>
              <dt>Political Party</dt>
              <dd>{partyName}</dd>
            </div>
            <div>
              <dt>Authorized Election</dt>
              <dd>{dashboard.election}</dd>
            </div>
            <div>
              <dt>Constituency / Halqa</dt>
              <dd>
                {dashboard.constituency.code} · {dashboard.constituency.name}
              </dd>
            </div>
          </dl>

          <div className="candidate-summary-cards">
            <article>
              <span>Total Party-Reported Candidate Votes</span>
              <strong>{dashboard.totalPartyReportedVotes}</strong>
              <small>Party-Reported Votes (Partial)</small>
            </article>
            <article>
              <span>Total Polling Stations</span>
              <strong>{dashboard.totalPollingStations}</strong>
              <small>Stations in your assigned contest</small>
            </article>
            <article>
              <span>Stations Reported</span>
              <strong>{dashboard.stationsReported}</strong>
              <small>Unique stations with an accepted report</small>
            </article>
            <article>
              <span>Stations Pending</span>
              <strong>{dashboard.stationsPending}</strong>
              <small>Missing stations stay Pending, not zero</small>
            </article>
          </div>

          <section className="candidate-overview-panel">
            <div className="candidate-progress-head">
              <div>
                <h2>Station reporting progress</h2>
                <p>
                  {dashboard.stationsReported} of {dashboard.totalPollingStations} unique polling stations reported.
                </p>
              </div>
              <strong>{dashboard.reportingProgressPercent}%</strong>
            </div>
            <div
              className="candidate-progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={dashboard.reportingProgressPercent}
              aria-label="Station reporting progress"
            >
              <span style={{ width: `${Math.min(100, Math.max(0, dashboard.reportingProgressPercent))}%` }} />
            </div>
            <p className="candidate-last-update">
              Last accepted reporting update: <strong>{formatTime(dashboard.lastReportedAt)}</strong>
            </p>
            <Link className="candidate-results-link" to="/candidate/results">
              View full Election Results
            </Link>
          </section>

          <section className="candidate-overview-panel">
            <h2>Recent Polling Agent submissions</h2>
            <p>Provisional party-reported counts for your contest, including incremental additions. An unreported contestant is not counted as zero.</p>
            {recent.length === 0 ? (
              <EmptyState
                title="No submissions yet"
                body="Accepted polling agent reports for your assigned contest will appear here."
              />
            ) : (
              <div className="sa-table-wrap party-reported-table">
                <table className="sa-table">
                  <thead>
                    <tr>
                      <th>Agent Name</th>
                      <th>Polling Station</th>
                      <th>New Votes Added</th>
                      <th>Updated Station Total</th>
                      <th>Submission Timestamp</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((row) => (
                      <tr key={row.submissionId}>
                        <td>{row.agentName}</td>
                        <td>{row.pollingStation}</td>
                        <td>{row.votesAdded ?? "Not reported"}</td>
                        <td>{row.stationTotal ?? "Not reported"}</td>
                        <td>{formatTime(row.submittedAt)}</td>
                        <td>{row.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </section>
  );
}
