import { useState, useEffect } from "react";
import { api, authStorage } from "./api";
import { AddCandidateForm } from "./AddCandidateForm";
import { AgentDirectory } from "./AgentDirectory";
import { watchContests } from "./liveResults";
import { PartyReportedStationsTable } from "./PartyReportedStationsTable";

type PartyReportedRow = {
  contestId: string;
  halqa: string;
  candidateName: string;
  election: string;
  reportedVotes: number;
  stationsReported: number;
  totalStations: number;
  reportingPercent: number;
  lastUpdated: string | null;
};

type StationRow = {
  pollingStationId: string;
  stationNumber?: string;
  name?: string;
  reportingStatus?: string;
  votes: number | null;
  photoStatus?: string;
  form45EvidenceStatus?: string;
  countingStatus?: string;
  countingStatusLabel?: string;
  submittedAt?: string | null;
  agentName?: string;
  candidateName?: string;
  halqa?: string;
  submissionStatus?: string;
};

function formatTime(value?: string | null) {
  if (!value) return "Not reported";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

interface PartyAdminPortalProps {
  notify: (msg: string) => void;
  mode?: "dashboard" | "candidate-requests" | "create-candidate" | "agents";
}

export function PartyAdminPortal({ notify, mode = "dashboard" }: PartyAdminPortalProps) {
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [contestSelection, setContestSelection] = useState<Record<string,string>>({});
  const [loading, setLoading] = useState(false);
  const [dashboard, setDashboard] = useState<{ label: string; rows: PartyReportedRow[] } | null>(null);
  const [dashboardError, setDashboardError] = useState("");
  const [details, setDetails] = useState<{
    contestId: string;
    candidateName: string;
    halqa: string;
    election: string;
    label: string;
    totalPartyReportedVotes: number;
    stationsReported: number;
    totalStations: number;
    stationsPending: number;
    lastReportedAt: string | null;
    stations: StationRow[];
  } | null>(null);
  const [detailsError, setDetailsError] = useState("");
  const [activationLink, setActivationLink] = useState("");
  const user = authStorage.getUser();

  const fetchPending = async () => {
    try {
      setLoading(true);
      const res = await api.get("/party/candidates/pending");
      setPendingRequests(res);
    } catch (err: any) {
      notify(err.message || "Failed to load pending candidates");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === "create-candidate") return;
    fetchPending();
  }, [mode]);

  useEffect(() => {
    if (mode !== "dashboard") return;
    let cancelled = false;
    const load = () =>
      api
        .get("/results/party-reported/party")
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
    const ids = (dashboard?.rows || []).map((row) => row.contestId);
    const stopWatch = ids.length ? watchContests(ids, load) : undefined;
    const interval = window.setInterval(load, 20000);
    return () => {
      cancelled = true;
      stopWatch?.();
      window.clearInterval(interval);
    };
  }, [mode, dashboard?.rows?.map((row) => row.contestId).join(",")]);

  useEffect(() => {
    if (mode !== "dashboard" || !details?.contestId) return;
    const contestId = details.contestId;
    const refresh = () =>
      api
        .get(`/results/party-reported/contests/${contestId}/stations`)
        .then(setDetails)
        .catch(() => undefined);
    return watchContests([contestId], refresh);
  }, [mode, details?.contestId]);

  const handleApprove = async (requestId: string, contestId: string) => {
    try {
      const res = await api.post(`/party/candidates/${requestId}/approve`, {contestId});
      setActivationLink(res.activationUrl || res.invitationToken || "");
      notify(res.message);
      fetchPending();
    } catch (err: any) {
      notify(err.message || "Failed to approve candidate");
    }
  };

  const handleReject = async (requestId: string) => {
    try {
      const res = await api.post(`/party/candidates/${requestId}/reject`, {
        rejectionReason: "Incomplete documentation or unverified affiliation.",
      });
      notify(res.message);
      fetchPending();
    } catch (err: any) {
      notify(err.message || "Failed to reject candidate");
    }
  };

  const title = mode === "dashboard" ? "Overview" : mode === "agents" ? "Agents" : "Candidate requests";

  function refreshDashboard() {
    setDashboardError("");
    api
      .get("/results/party-reported/party")
      .then((data) => {
        setDashboard(data);
        setDashboardError("");
      })
      .catch((err) => {
        setDashboard(null);
        setDashboardError(err.message || "Authorized results could not be loaded.");
      });
  }

  if (mode === "create-candidate") {
    return <AddCandidateForm notify={notify} />;
  }
  if (mode === "agents") {
    return <AgentDirectory notify={notify} canCreate={false} />;
  }

  return (
    <section className={mode === "dashboard" ? "setup-page" : "ops-panel"}>
      <div className={mode === "dashboard" ? "setup-heading" : "ops-panel-head"}>
        <div>
          <h1>{title}</h1>
          {mode === "dashboard" ? <p>Authorized party reporting for {user?.organizationName || "your party"}.</p> : null}
          {mode === "candidate-requests" ? (
            <p>Approve applicants for {user?.organizationName || "your party"}. After approval they sign in with the password they registered.</p>
          ) : null}
        </div>
        {mode === "dashboard" ? (
          <button className="button secondary" onClick={refreshDashboard}>
            Refresh
          </button>
        ) : (
          <button className="button secondary" onClick={fetchPending} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh applications"}
          </button>
        )}
      </div>

      {activationLink && mode !== "dashboard" ? <p style={{ padding: "0 1.25rem" }}>Activation link: <code>{activationLink}</code></p> : null}
      {mode === "candidate-requests" && (
      <div className="candidate-directory">
        {pendingRequests.length === 0 ? (
          <div style={{ padding: "2rem", textAlign: "center", color: "#9CA3AF" }}>
            No pending candidate registration applications for this party.
          </div>
        ) : (
          pendingRequests.map((req) => (
            <article key={req.id}>
              <div className="candidate-card-head">
                <div className="candidate-photo small">
                  {req.fullName.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <h3>{req.fullName}</h3>
                  <p>Constituency requested: <strong>{req.requestedConstituencyCode}</strong></p>
                </div>
              </div>
              <label>Contest <select value={contestSelection[req.id] || (req.contests?.length === 1 ? req.contests[0].id : "")}
                onChange={e=>setContestSelection({...contestSelection,[req.id]:e.target.value})}>
                <option value="">Select contest</option>{req.contests?.map((c:{id:string;title:string})=><option key={c.id} value={c.id}>{c.title}</option>)}
              </select></label>
              <dl style={{ padding: "0 1.25rem 1rem", fontSize: "0.85rem", color: "#9CA3AF" }}>
                <div>
                  <dt style={{ color: "#6B7280" }}>Contact</dt>
                  <dd style={{ color: "#F3F4F6" }}>{req.email} · {req.phone}</dd>
                </div>
                <div style={{ marginTop: "0.5rem" }}>
                  <dt style={{ color: "#6B7280" }}>Submitted</dt>
                  <dd style={{ color: "#F3F4F6" }}>{new Date(req.createdAt).toLocaleString()}</dd>
                </div>
              </dl>
              <div style={{ padding: "0.75rem 1.25rem", borderTop: "1px solid rgba(255,255,255,0.06)", display: "flex", gap: "0.5rem", justifyContent: "flex-end" }}>
                <button
                  className="button secondary"
                  style={{ fontSize: "0.8rem", padding: "0.35rem 0.75rem" }}
                  onClick={() => handleReject(req.id)}
                >
                  Reject
                </button>
                <button
                  className="button primary"
                  style={{ fontSize: "0.8rem", padding: "0.35rem 0.75rem" }}
                  disabled={!contestSelection[req.id] && req.contests?.length!==1}
                  onClick={() => handleApprove(req.id, contestSelection[req.id] || req.contests[0].id)}
                >
                  Approve Nomination
                </button>
              </div>
            </article>
          ))
        )}
      </div>
      )}
      {mode === "dashboard" && (
      <div className="party-reported">
        <h2>Party-Reported Votes</h2>
        {dashboard?.label ? <p className="party-reported-note">{dashboard.label}</p> : null}
        {!dashboard && !dashboardError && <p>Loading authorized results…</p>}
        {dashboardError ? <p role="alert">{dashboardError}</p> : null}
        {dashboard ? (
          <>
            <div className="setup-table-wrap party-reported-table">
              <table className="setup-table">
                <thead>
                  <tr>
                    <th>Halqa</th>
                    <th>Candidate Name</th>
                    <th>Election</th>
                    <th>Votes Cast for Candidate</th>
                    <th>Stations Reported / Total Stations</th>
                    <th>Reporting Percentage</th>
                    <th>Last Updated</th>
                    <th>View Details</th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.rows.map((row) => (
                    <tr key={row.contestId}>
                      <td>{row.halqa}</td>
                      <td>{row.candidateName}</td>
                      <td>{row.election}</td>
                      <td>{row.reportedVotes}</td>
                      <td>
                        {row.stationsReported} / {row.totalStations}
                      </td>
                      <td>{row.reportingPercent}%</td>
                      <td>{formatTime(row.lastUpdated)}</td>
                      <td>
                        <button
                          type="button"
                          className="button secondary small"
                          onClick={async () => {
                            setDetailsError("");
                            try {
                              const data = await api.get(`/results/party-reported/contests/${row.contestId}/stations`);
                              setDetails(data);
                            } catch (err: unknown) {
                              setDetails(null);
                              setDetailsError(err instanceof Error ? err.message : "Could not load station details.");
                            }
                          }}
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {dashboard.rows.length === 0 ? <p>No authorized candidate contests for this party.</p> : null}
            {detailsError ? <p role="alert">{detailsError}</p> : null}
            {details ? (
              <div className="party-reported-details">
                <h3>
                  {details.candidateName} · {details.halqa}
                </h3>
                <p>
                  {details.label}. {details.election}. {details.stationsReported} of {details.totalStations} stations
                  reported. Total party-reported votes {details.totalPartyReportedVotes}. Last updated{" "}
                  {formatTime(details.lastReportedAt)}.
                </p>
                <PartyReportedStationsTable
                  stations={details.stations}
                  candidateName={details.candidateName}
                  halqa={details.halqa}
                />
              </div>
            ) : null}
          </>
        ) : null}
      </div>
      )}
    </section>
  );
}
