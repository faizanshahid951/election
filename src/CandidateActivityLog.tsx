import { useEffect, useState } from "react";
import { api } from "./api";
import { useCandidateContest } from "./candidateContest";
import { watchContests } from "./liveResults";
import { EmptyState } from "./ui";

type AuditRow = {
  id: string;
  action: string;
  actorName?: string;
  actionLabel?: string;
  constituency?: string | null;
  pollingStation?: string | null;
  detail?: string | null;
  status?: string;
  timestamp?: string;
  createdAt?: string;
  user?: { fullName?: string; role?: string } | null;
};

function formatTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function CandidateActivityLog({ notify }: { notify: (msg: string) => void }) {
  const selection = useCandidateContest();
  const contestId = selection?.contestId || "";
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [action, setAction] = useState("");
  const [error, setError] = useState("");

  const load = () => {
    if (!contestId) return;
    const requested = contestId;
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (action) params.set("action", action);
    params.set("contestId", requested);
    params.set("take", "100");
    api
      .get(`/audit-logs?${params.toString()}`)
      .then((data) => {
        if (requested !== contestId) return;
        setRows(data.rows || []);
        setTotal(data.total || 0);
        setError("");
      })
      .catch((err: Error) => {
        setError(err.message || "Activity history could not be loaded.");
        notify(err.message || "Activity history could not be loaded.");
      });
  };

  useEffect(() => {
    setRows([]);
    setTotal(0);
    if (!selection?.ready || !contestId) return undefined;
    load();
    const stop = watchContests([contestId], load);
    return () => stop();
  }, [selection?.ready, contestId, action]);

  return (
    <section className="sa-portal ops-panel candidate-activity">
      <div className="sa-portal-head">
        <div>
          <h2>Activity History</h2>
          <p>Authorized audit records for your contest. Events are not invented and vote totals cannot be changed here.</p>
        </div>
        <button type="button" className="button secondary" onClick={load}>
          Refresh
        </button>
      </div>

      <div className="ops-context-bar">
        <label>
          Search
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") load();
            }}
            placeholder="Actor, action, or record"
          />
        </label>
        <label>
          Action
          <select
            value={action}
            onChange={(e) => setAction(e.target.value)}
          >
            <option value="">All actions</option>
            <option value="PARTY_REPORTED_CANDIDATE_VOTES_ACCEPTED">Initial vote addition</option>
            <option value="PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT">Incremental vote addition</option>
            <option value="EVIDENCE_ATTACHED">Form-45 evidence</option>
            <option value="AGENT_ASSIGNED">Agent assigned</option>
            <option value="AGENT_REASSIGNED">Agent moved</option>
            <option value="AGENT_UNASSIGNED">Agent unassigned</option>
            <option value="POLLING_AGENT_ACCOUNT_CREATED">Agent created</option>
          </select>
        </label>
        <button type="button" className="button secondary" onClick={load}>
          Apply
        </button>
      </div>

      {error ? <p role="alert">{error}</p> : null}

      <div className="sa-table-wrap">
        <table className="sa-table">
          <thead>
            <tr>
              <th>Actor / Agent Name</th>
              <th>Action</th>
              <th>Constituency</th>
              <th>Polling Station</th>
              <th>Detail</th>
              <th>Timestamp</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7}>
                  <EmptyState title="No activity in scope" body="Authorized assignments, vote additions, and evidence uploads appear here after they are recorded." />
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.actorName || row.user?.fullName || "System"}</td>
                  <td>{row.actionLabel || row.action}</td>
                  <td>{row.constituency || "—"}</td>
                  <td>{row.pollingStation || "—"}</td>
                  <td>{row.detail || "—"}</td>
                  <td>{formatTime(row.timestamp || row.createdAt)}</td>
                  <td>
                    <span className={`ops-badge ${row.status === "Accepted" ? "green" : "gray"}`}>{row.status || "Recorded"}</span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p>
        Showing {rows.length} of {total} authorized records.
      </p>
    </section>
  );
}
