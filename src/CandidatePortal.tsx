import { useState, useEffect } from "react";
import { api, authStorage } from "./api";
import { watchContests } from "./liveResults";

interface CandidatePortalProps {
  notify: (msg: string) => void;
}

export function CandidatePortal({ notify }: CandidatePortalProps) {
  const [stationId, setStationId] = useState("");
  const [contestId, setContestId] = useState("");
  const [emailOrPhone, setEmailOrPhone] = useState("");
  const [generatedInvite, setGeneratedInvite] = useState<any | null>(null);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [dashboard, setDashboard] = useState<any>(null);
  const [dashboardError, setDashboardError] = useState("");
  const [stationQuery, setStationQuery] = useState("");
  const [stationStatus, setStationStatus] = useState("");
  const [agentRequests, setAgentRequests] = useState<any[]>([]);
  const [assignAgentId, setAssignAgentId] = useState("");
  const [activationLink, setActivationLink] = useState("");

  const user = authStorage.getUser();

  const fetchAssignments = async () => {
    try {
      setLoading(true);
      const res = await api.get("/agents/assignments");
      setAssignments(res);
      const requests = await api.get("/agents/requests").catch(() => []);
      setAgentRequests(requests);
    } catch (err: any) {
      // Graceful fallback
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAssignments();
    if (user?.candidateProfile?.assignedContestId) {
      setContestId(user.candidateProfile.assignedContestId);
    }
    const load = () =>
      api
        .get("/results/candidate/dashboard")
        .then((data) => {
          setDashboard(data);
          setDashboardError("");
        })
        .catch((err) => {
          setDashboard(null);
          setDashboardError(err.message || "Authorized results could not be loaded.");
        });
    load();
    const contest = user?.candidateProfile?.assignedContestId;
    return contest ? watchContests([contest], load) : undefined;
  }, []);

  const handleInviteAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      if (!stationId) {
        notify("Select a polling station before issuing an invitation.");
        setLoading(false);
        return;
      }
      const res = await api.post("/agents/invite", {
        emailOrPhone,
        pollingStationId: stationId,
        contestId: contestId || user?.candidateProfile?.assignedContestId,
      });
      notify(res.message);
      setGeneratedInvite(res);
      setEmailOrPhone("");
      fetchAssignments();
    } catch (err: any) {
      notify(err.message || "Failed to issue agent invitation");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="ops-panel" style={{ marginTop: "1.5rem" }}>
      <div className="ops-panel-head">
        <div>
          <h2>Candidate Operational Command</h2>
          <p>
            Candidate: <strong>{user?.fullName}</strong> · Contest: {user?.candidateProfile?.assignedContestId ? "Assigned" : "General Contest"}
          </p>
        </div>
      </div>

      <div style={{ padding: "1.25rem" }}>
        <h3>Agent Requests</h3>
        <p>Applications for your authorized constituency. After approval they can sign in; station assignment is still required.</p>
        {activationLink ? <p>Activation link: <code>{activationLink}</code></p> : null}
        {agentRequests.map((req) => (
          <article key={req.id} style={{ marginBottom: "0.75rem" }}>
            <strong>{req.fullName}</strong> · {req.email} · {req.status}
            {req.status === "SUBMITTED" && (
              <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.35rem" }}>
                <button className="button primary" type="button" onClick={async () => {
                  const res = await api.post(`/agents/requests/${req.id}/approve`, {});
                  setActivationLink(res.activationUrl);
                  notify(res.message);
                  fetchAssignments();
                }}>Approve</button>
                <button className="button secondary" type="button" onClick={async () => {
                  await api.post(`/agents/requests/${req.id}/reject`, { rejectionReason: "Not authorized." });
                  fetchAssignments();
                }}>Reject</button>
              </div>
            )}
          </article>
        ))}
        <form onSubmit={async (e) => {
          e.preventDefault();
          try {
            const res = await api.post("/agents/assign", {
              agentUserId: assignAgentId,
              pollingStationId: stationId,
              contestId: contestId || user?.candidateProfile?.assignedContestId,
            });
            notify(res.message);
            fetchAssignments();
          } catch (err: any) {
            notify(err.message);
          }
        }} style={{ marginTop: "1rem" }}>
          <h4>Assign activated agent to a station</h4>
          <input placeholder="Agent user ID" value={assignAgentId} onChange={(e) => setAssignAgentId(e.target.value)} />
          <input placeholder="Polling station ID" value={stationId} onChange={(e) => setStationId(e.target.value)} />
          <button className="button primary" type="submit">Assign station</button>
        </form>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1.5rem", padding: "1.25rem" }}>
        {/* Agent Invitation Form */}
        <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "10px", padding: "1.25rem" }}>
          <h3 style={{ margin: "0 0 0.5rem", color: "#F3F4F6", fontSize: "1rem" }}>Invite Polling Agent</h3>
          <p style={{ margin: "0 0 1rem", color: "#9CA3AF", fontSize: "0.85rem" }}>
            Generate a secure, single-use, 48-hour expiring invitation token for your assigned contest station.
          </p>
          <form onSubmit={handleInviteAgent}>
            <label style={{ display: "block", marginBottom: "0.75rem" }}>
              <span style={{ display: "block", fontSize: "0.8rem", color: "#9CA3AF", marginBottom: "0.25rem" }}>Agent Email or Phone</span>
              <input
                required
                value={emailOrPhone}
                onChange={(e) => setEmailOrPhone(e.target.value)}
                placeholder="agent@polling.pk or 03001234567"
                style={{ width: "100%", padding: "0.5rem 0.75rem", background: "#111827", border: "1px solid #374151", borderRadius: "6px", color: "#fff" }}
              />
            </label>
            <label style={{ display: "block", marginBottom: "0.75rem" }}>
              <span style={{ display: "block", fontSize: "0.8rem", color: "#9CA3AF", marginBottom: "0.25rem" }}>Polling Station ID / Code</span>
              <input
                value={stationId}
                onChange={(e) => setStationId(e.target.value)}
                placeholder="Leave blank for auto-default station"
                style={{ width: "100%", padding: "0.5rem 0.75rem", background: "#111827", border: "1px solid #374151", borderRadius: "6px", color: "#fff" }}
              />
            </label>
            <button className="button primary" style={{ marginTop: "0.5rem" }} disabled={loading}>
              {loading ? "Generating..." : "Generate Invitation Token"}
            </button>
          </form>

          {generatedInvite && (
            <div style={{ marginTop: "1rem", padding: "1rem", background: "rgba(16, 185, 129, 0.1)", border: "1px solid rgba(16, 185, 129, 0.3)", borderRadius: "8px" }}>
              <strong style={{ display: "block", color: "#34D399", fontSize: "0.85rem", marginBottom: "0.25rem" }}>
                ✓ Single-Use Invitation Generated
              </strong>
              <div style={{ fontSize: "0.8rem", color: "#D1D5DB", wordBreak: "break-all" }}>
                Token: <code style={{ color: "#FBBF24" }}>{generatedInvite.invitationToken}</code>
              </div>
              <small style={{ display: "block", color: "#9CA3AF", marginTop: "0.5rem" }}>
                Deliver this token to the agent. It expires on: {new Date(generatedInvite.expiresAt).toLocaleString()}
              </small>
            </div>
          )}
        </div>

        {/* Assigned Agents Roster */}
        <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "10px", padding: "1.25rem" }}>
          <h3 style={{ margin: "0 0 0.5rem", color: "#F3F4F6", fontSize: "1rem" }}>Station Agents Roster</h3>
          <p style={{ margin: "0 0 1rem", color: "#9CA3AF", fontSize: "0.85rem" }}>
            Activated polling agents assigned to your contest polling stations.
          </p>
          {assignments.length === 0 ? (
            <div style={{ color: "#6B7280", fontSize: "0.85rem", textAlign: "center", padding: "2rem 0" }}>
              No activated polling agents recorded yet.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
              {assignments.map((a) => (
                <div key={a.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0.5rem 0.75rem", background: "#111827", borderRadius: "6px" }}>
                  <div>
                    <strong style={{ display: "block", color: "#F3F4F6", fontSize: "0.85rem" }}>{a.user?.fullName}</strong>
                    <small style={{ color: "#9CA3AF" }}>{a.user?.email || a.user?.phone} · Station {a.pollingStation?.stationNumber}</small>
                  </div>
                  <span className="badge badge-green">ACTIVE</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <div style={{ padding: "0 1.25rem 1.25rem" }}>
        <h3 style={{ color: "#F3F4F6" }}>Internal provisional contest result</h3>
        {!dashboard && !dashboardError && <p style={{ color: "#9CA3AF" }}>Loading authorized results…</p>}
        {dashboardError && <p role="alert" style={{ color: "#FCA5A5" }}>{dashboardError}</p>}
        {dashboard && (
          <>
            <p style={{ color: "#9CA3AF" }}>{dashboard.label}</p>
            <p style={{ color: "#F3F4F6" }}>
              {dashboard.constituency?.code} · {dashboard.constituency?.name} · {dashboard.election}
            </p>
            <p style={{ color: "#F3F4F6" }}>
              {dashboard.reportedStations} of {dashboard.expectedStations} stations reported ({dashboard.coveragePercent}% station coverage). Pending {dashboard.pendingStations}. Evidence pending {dashboard.evidencePending}. Status {dashboard.organizationStatus}. Margin {dashboard.margin ?? "—"}.
            </p>
            <p style={{ color: "#9CA3AF" }}>Updated {dashboard.lastUpdated ? new Date(dashboard.lastUpdated).toLocaleString() : "no accepted result yet"}</p>
            <ul>
              {(dashboard.candidates || []).map((candidate: { id: string; candidateName: string; partyName: string; votes: number | null; rank?: number }) => (
                <li key={candidate.id} style={{ color: "#F3F4F6" }}>
                  {candidate.candidateName} · {candidate.partyName}: {candidate.votes === null ? "no reported result" : candidate.votes} {candidate.rank ? `· rank ${candidate.rank}` : ""}
                </li>
              ))}
            </ul>
            <label style={{ color: "#9CA3AF" }}>
              Search stations
              <input value={stationQuery} onChange={(event) => setStationQuery(event.target.value)} />
            </label>
            <label style={{ color: "#9CA3AF" }}>
              Status
              <select value={stationStatus} onChange={(event) => setStationStatus(event.target.value)}>
                <option value="">All</option>
                <option value="reported">Reported</option>
                <option value="pending">Pending</option>
              </select>
            </label>
            <ul>
              {(dashboard.stations || [])
                .filter((station: { stationNumber?: string; name?: string; reportingStatus?: string }) => !stationQuery || `${station.stationNumber} ${station.name}`.toLowerCase().includes(stationQuery.toLowerCase()))
                .filter((station: { reportingStatus?: string }) => !stationStatus || station.reportingStatus === stationStatus)
                .map((station: { pollingStationId: string; stationNumber?: string; name?: string; reportingStatus?: string; votes: number | null }) => (
                  <li key={station.pollingStationId} style={{ color: "#F3F4F6" }}>
                    {station.stationNumber} · {station.name} · {station.reportingStatus} · {station.votes === null ? "not reported" : `${station.votes} votes`}
                  </li>
                ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
