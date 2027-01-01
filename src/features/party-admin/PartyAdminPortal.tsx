import { useEffect, useRef, useState } from "react";
import { api, authStorage } from "../../shared/api/api";
import { readRecordArray, UNEXPECTED_LIST_RESPONSE } from "../../shared/api/readArrayResponse";
import { EmptyState } from "../../shared/components/ui";
import { AddCandidateForm } from "./AddCandidateForm";
import { AgentDirectory } from "../agent-directory/AgentDirectory";
import { alignLiveSubscriptions, watchContests } from "../../shared/live/liveResults";
import { cachedPartyDashboard, loadPartyDashboard, partyScopeKey } from "./partyDashboard";
import type { ComparisonRow, PartyRow } from "./partyHalqaData";
import { PartyHalqaMap } from "./overview/PartyHalqaMap";

interface PartyAdminPortalProps {
  notify: (msg: string) => void;
  mode?: "dashboard" | "candidate-requests" | "create-candidate" | "agents";
}

const pendingInflight = new Map<string, Promise<any>>();

type PendingContest = { id: string; title: string };
type PendingRequest = {
  id: string;
  fullName: string;
  email?: string;
  phone?: string;
  requestedConstituencyCode?: string;
  createdAt?: string;
  contests?: PendingContest[];
};

function readPendingRequests(value: unknown): PendingRequest[] {
  const rows = readRecordArray<PendingRequest>(value);
  for (const row of rows) {
    if (typeof row.id !== "string" || typeof row.fullName !== "string") {
      throw new Error(UNEXPECTED_LIST_RESPONSE);
    }
    if (row.contests != null) {
      const contests = readRecordArray<PendingContest>(row.contests);
      if (contests.some((contest) => typeof contest.id !== "string")) {
        throw new Error(UNEXPECTED_LIST_RESPONSE);
      }
    }
  }
  return rows;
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

if (typeof window !== "undefined") {
  window.addEventListener("ec-session-ended", () => {
    pendingInflight.clear();
  });
}

export function PartyAdminPortal({ notify, mode = "dashboard" }: PartyAdminPortalProps) {
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [contestSelection, setContestSelection] = useState<Record<string,string>>({});
  const [loading, setLoading] = useState(mode !== "dashboard" && mode !== "create-candidate");
  const [pendingError, setPendingError] = useState("");
  const cachedDashboard = cachedPartyDashboard();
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
      setPendingError("");
      const res = await loadPending(scope);
      if (partyScopeKey() !== scope) return;
      setPendingRequests(readPendingRequests(res));
    } catch (err: any) {
      const message = err.message || "Failed to load pending candidates";
      setPendingError(message);
      notify(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === "create-candidate" || mode === "dashboard") return;
    fetchPending();
  }, [mode]);

  useEffect(() => {
    if (mode !== "dashboard") return undefined;
    let cancelled = false;
    let epoch = 0;
    const scope = partyScopeKey();
    const load = (fresh = false) => {
      const token = ++epoch;
      return loadPartyDashboard(scope, fresh)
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
        {pendingError ? <p role="alert">{pendingError}</p> : null}
        {loading ? <p role="status">Loading applications…</p> : null}
        {!loading && !pendingError && pendingRequests.length === 0 ? (
          <EmptyState
            title="No pending applications"
            body="No pending candidate registration applications for this party."
          />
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
                <option value="">Select contest</option>{(Array.isArray(req.contests) ? req.contests : []).map((c:{id:string;title:string})=><option key={c.id} value={c.id}>{c.title}</option>)}
              </select></label>
              <dl>
                <div>
                  <dt>Contact</dt>
                  <dd>{req.email} · {req.phone}</dd>
                </div>
                <div>
                  <dt>Submitted</dt>
                  <dd>{req.createdAt ? new Date(req.createdAt).toLocaleString() : "—"}</dd>
                </div>
              </dl>
              <div style={{ padding: "0.75rem 0 0", borderTop: "1px solid var(--line)", display: "flex", gap: "0.5rem", justifyContent: "flex-end" }}>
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
