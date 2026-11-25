import { useState, useEffect } from "react";
import { api, authStorage } from "./api";
import { watchContests } from "./liveResults";

interface PartyAdminPortalProps {
  notify: (msg: string) => void;
}

export function PartyAdminPortal({ notify }: PartyAdminPortalProps) {
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [contestSelection, setContestSelection] = useState<Record<string,string>>({});
  const [loading, setLoading] = useState(false);
  const [dashboard, setDashboard] = useState<any>(null);
  const [dashboardError, setDashboardError] = useState("");
  const [province, setProvince] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitePhone, setInvitePhone] = useState("");
  const [inviteContest, setInviteContest] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [agentRequests, setAgentRequests] = useState<any[]>([]);
  const [activationLink, setActivationLink] = useState("");
  const user = authStorage.getUser();

  const fetchPending = async () => {
    try {
      setLoading(true);
      const [res, agents] = await Promise.all([
        api.get("/party/candidates/pending"),
        api.get("/agents/requests").catch(() => []),
      ]);
      setPendingRequests(res);
      setAgentRequests(agents);
    } catch (err: any) {
      notify(err.message || "Failed to load pending candidates");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPending();
    const load = () =>
      api
        .get(`/results/party/dashboard${province ? `?province=${encodeURIComponent(province)}` : ""}`)
        .then((data) => {
          setDashboard(data);
          setDashboardError("");
        })
        .catch((err) => {
          setDashboard(null);
          setDashboardError(err.message || "Authorized results could not be loaded.");
        });
    load();
  }, [province]);
  useEffect(() => {
    if (!dashboard?.contests?.length) return;
    return watchContests(
      dashboard.contests.map((row: { contestId: string }) => row.contestId),
      () => api.get(`/results/party/dashboard${province ? `?province=${encodeURIComponent(province)}` : ""}`).then(setDashboard).catch(() => undefined),
    );
  }, [dashboard?.contests?.length, province]);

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

  const inviteCandidate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post("/party/candidates/invite", {
        fullName: inviteName,
        email: inviteEmail,
        phone: invitePhone,
        contestId: inviteContest,
      });
      setInviteToken(res.invitationToken);
      notify(res.message);
    } catch (err: any) {
      notify(err.message || "Invitation failed");
    }
  };

  return (
    <section className="ops-panel" style={{ marginTop: "1.5rem" }}>
      <div className="ops-panel-head">
        <div>
          <h2>Candidate & Agent Requests</h2>
          <p>Approve applicants for {user?.organizationName || "your party"}. After approval they can sign in with the password they registered. Agent station assignment stays with the Candidate.</p>
        </div>
        <button className="button secondary" onClick={fetchPending} disabled={loading}>
          {loading ? "Refreshing..." : "Refresh applications"}
        </button>
      </div>

      {activationLink ? <p style={{ padding: "0 1.25rem" }}>Activation link: <code>{activationLink}</code></p> : null}
      <div style={{ padding: "0 1.25rem 1rem" }}>
        <h3>Agent applications</h3>
        {agentRequests.filter((r) => r.status === "SUBMITTED").map((req) => (
          <article key={req.id} style={{ marginBottom: "0.75rem" }}>
            <strong>{req.fullName}</strong> · {req.email} · {req.contest?.constituency?.code}
            <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.35rem" }}>
              <button className="button primary" type="button" onClick={async () => {
                const res = await api.post(`/agents/requests/${req.id}/approve`, {});
                setActivationLink(res.activationUrl);
                notify(res.message);
                fetchPending();
              }}>Approve agent</button>
              <button className="button secondary" type="button" onClick={async () => {
                await api.post(`/agents/requests/${req.id}/reject`, { rejectionReason: "Not authorized for this constituency." });
                fetchPending();
              }}>Reject</button>
            </div>
          </article>
        ))}
        {agentRequests.filter((r) => r.status === "SUBMITTED").length === 0 ? <p>No pending agent applications.</p> : null}
      </div>
      <form onSubmit={inviteCandidate} className="form-grid" style={{ padding: "1rem 1.25rem" }}>
        <label>
          <span>Full name</span>
          <input required value={inviteName} onChange={(e) => setInviteName(e.target.value)} />
        </label>
        <label>
          <span>Email</span>
          <input type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
        </label>
        <label>
          <span>Phone</span>
          <input required value={invitePhone} onChange={(e) => setInvitePhone(e.target.value)} />
        </label>
        <label>
          <span>Contest ID</span>
          <input required value={inviteContest} onChange={(e) => setInviteContest(e.target.value)} placeholder="Assigned contest UUID" />
        </label>
        <button className="button primary" type="submit">Invite candidate</button>
        {inviteToken ? <p>Activation token: <code>{inviteToken}</code></p> : null}
      </form>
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
      <div style={{ padding: "0 1.25rem 1.25rem" }}>
        <h3 style={{ color: "#F3F4F6" }}>Internal party monitoring</h3>
        <label style={{ color: "#9CA3AF" }}>
          Province
          <input value={province} onChange={(event) => setProvince(event.target.value)} placeholder="Filter by province" />
        </label>
        {!dashboard && !dashboardError && <p style={{ color: "#9CA3AF" }}>Loading authorized results…</p>}
        {dashboardError && <p role="alert" style={{ color: "#FCA5A5" }}>{dashboardError}</p>}
        {dashboard && (
          <>
            <p style={{ color: "#9CA3AF" }}>{dashboard.partyWideReportedValidBallots?.note}</p>
            <p style={{ color: "#F3F4F6" }}>
              Candidates {dashboard.activeCandidates}. Constituencies {dashboard.constituencies}. Reported stations {dashboard.reportedStations} of {dashboard.expectedStations}. Pending {dashboard.pendingStations}. Leading {dashboard.leading}. Trailing {dashboard.trailing}. Tied {dashboard.tied}. No result {dashboard.noResult}. Evidence pending {dashboard.evidencePending}.
            </p>
            <p style={{ color: "#F3F4F6" }}>Reported valid ballots across this view: {dashboard.partyWideReportedValidBallots?.value}</p>
            <ul>
              {(dashboard.contests || []).map((contest: { contestId: string; contestTitle?: string; organizationStatus?: string; reportedStations?: number; expectedStations?: number; margin?: number | null; constituency?: { code?: string }; candidates?: { id: string; candidateName: string; votes: number | null }[] }) => (
                <li key={contest.contestId} style={{ color: "#F3F4F6", marginBottom: "0.75rem" }}>
                  <strong>{contest.constituency?.code} · {contest.contestTitle}</strong>
                  <div>{contest.organizationStatus} · {contest.reportedStations}/{contest.expectedStations} stations · margin {contest.margin ?? "—"}</div>
                  <div>
                    {(contest.candidates || []).map((candidate: { id: string; candidateName: string; votes: number | null }) => (
                      <span key={candidate.id}>{candidate.candidateName}: {candidate.votes === null ? "no result" : candidate.votes}. </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            {dashboard.contests?.length === 0 && <p style={{ color: "#9CA3AF" }}>No authorized contests in this filter.</p>}
          </>
        )}
      </div>
    </section>
  );
}
