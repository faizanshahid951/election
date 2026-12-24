import { useEffect, useRef, useState } from "react";
import { api, authStorage } from "./api";
import { AddCandidateForm } from "./AddCandidateForm";
import { AgentDirectory } from "./AgentDirectory";
import { alignLiveSubscriptions, watchContests } from "./liveResults";
import { PartyHalqaMap, type ComparisonRow, type PartyRow } from "./PartyHalqaMap";

interface PartyAdminPortalProps {
  notify: (msg: string) => void;
  mode?: "dashboard" | "candidate-requests" | "create-candidate" | "agents";
}

type DashboardPayload = { comparison: ComparisonRow[]; party: PartyRow[] };

const pendingInflight = new Map<string, Promise<any>>();
const dashboardInflight = new Map<string, Promise<DashboardPayload>>();
const dashboardCache = new Map<string, DashboardPayload>();

function partyScopeKey() {
  return authStorage.getUser()?.id || "anonymous";
}

function loadPending(scope: string) {
  const existing = pendingInflight.get(scope);
  if (existing) return existing;
  const request = api.get("/party/candidates/pending").finally(() => {
    if (pendingInflight.get(scope) === request) pendingInflight.delete(scope);
  });
  pendingInflight.set(scope, request);
  return request;
}

function loadDashboard(scope: string, fresh: boolean) {
  if (!fresh) {
    const cached = dashboardCache.get(scope);
    if (cached) return Promise.resolve(cached);
  }
  const existing = dashboardInflight.get(scope);
  if (existing) return existing;
  const request = Promise.all([
    api.get("/results/comparison/constituencies"),
    api.get("/results/party-reported/party"),
  ]).then(([comparison, party]) => {
    const payload = {
      comparison: Array.isArray(comparison?.rows) ? comparison.rows : [],
      party: Array.isArray(party?.rows) ? party.rows : [],
    };
    dashboardCache.set(scope, payload);
    return payload;
  }).finally(() => {
    if (dashboardInflight.get(scope) === request) dashboardInflight.delete(scope);
  });
  dashboardInflight.set(scope, request);
  return request;
}

if (typeof window !== "undefined") {
  window.addEventListener("ec-session-ended", () => {
    pendingInflight.clear();
    dashboardInflight.clear();
    dashboardCache.clear();
  });
}

export function PartyAdminPortal({ notify, mode = "dashboard" }: PartyAdminPortalProps) {
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [contestSelection, setContestSelection] = useState<Record<string,string>>({});
  const [loading, setLoading] = useState(false);
  const cachedDashboard = dashboardCache.get(partyScopeKey());
  const [comparisonRows, setComparisonRows] = useState<ComparisonRow[] | null>(cachedDashboard?.comparison || null);
  const [partyRows, setPartyRows] = useState<PartyRow[] | null>(cachedDashboard?.party || null);
  const [dashboardError, setDashboardError] = useState("");
  const [activationLink, setActivationLink] = useState("");
  const user = authStorage.getUser();
  const comparisonRef = useRef(comparisonRows);
  const partyRef = useRef(partyRows);
  comparisonRef.current = comparisonRows;
  partyRef.current = partyRows;
  const contestKey = [...new Set([...(comparisonRows || []).map((row) => row.contestId), ...(partyRows || []).map((row) => row.contestId)])].sort().join(",");

  const fetchPending = async () => {
    const scope = partyScopeKey();
    try {
      setLoading(true);
      const res = await loadPending(scope);
      if (partyScopeKey() !== scope) return;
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
    if (mode !== "dashboard") return undefined;
    let cancelled = false;
    let epoch = 0;
    const scope = partyScopeKey();
    const load = (fresh = false) => {
      const token = ++epoch;
      return loadDashboard(scope, fresh)
        .then((payload) => {
          if (cancelled || token !== epoch || partyScopeKey() !== scope) return;
          setComparisonRows(payload.comparison);
          setPartyRows(payload.party);
          setDashboardError("");
        })
        .catch((err: unknown) => {
          if (cancelled || token !== epoch || partyScopeKey() !== scope) return;
          setDashboardError(err instanceof Error ? err.message : "Results could not be loaded.");
        });
    };
    void load(false);
    const stopWatch = watchContests(() => {
      const ids = new Set<string>();
      for (const row of comparisonRef.current || []) ids.add(row.contestId);
      for (const row of partyRef.current || []) ids.add(row.contestId);
      return [...ids];
    }, () => load(true));
    return () => {
      cancelled = true;
      stopWatch();
    };
  }, [mode]);

  useEffect(() => {
    if (mode !== "dashboard") return;
    alignLiveSubscriptions();
  }, [mode, contestKey]);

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

  if (mode === "create-candidate") {
    return <AddCandidateForm notify={notify} />;
  }
  if (mode === "agents") {
    return <AgentDirectory notify={notify} canCreate={false} />;
  }
  if (mode === "dashboard") {
    return (
      <PartyHalqaMap
        partyRows={partyRows || []}
        comparisonRows={comparisonRows || []}
        error={dashboardError}
        loading={comparisonRows === null && partyRows === null && !dashboardError}
      />
    );
  }

  return (
    <section className="ops-panel">
      <div className="ops-panel-head">
        <div>
          <h1>Candidate requests</h1>
          <p>Approve applicants for {user?.organizationName || "your party"}. After approval they sign in with the password they registered.</p>
        </div>
        <button className="button secondary" onClick={fetchPending} disabled={loading}>
          {loading ? "Refreshing..." : "Refresh applications"}
        </button>
      </div>

      {activationLink ? <p style={{ padding: "0 1.25rem" }}>Activation link: <code>{activationLink}</code></p> : null}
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
    </section>
  );
}
