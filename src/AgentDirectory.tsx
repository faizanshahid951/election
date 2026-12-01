import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, authStorage } from "./api";
import { useCandidateContest } from "./candidateContest";
import { AddAgentForm } from "./AddAgentForm";
import { EmptyState } from "./ui";

type AgentRow = {
  id: string;
  userId?: string;
  status?: string;
  user: {
    id: string;
    fullName: string;
    username?: string | null;
    email: string;
    phone?: string | null;
    status: string;
  };
  pollingStation?: { id: string; stationNumber: string; name: string } | null;
  contest?: { id: string; contestTitle: string; constituency?: { code: string; name: string } } | null;
  halqa?: string | null;
  reportingStatus?: string;
  lastSubmittedAt?: string | null;
  latestVotes?: number | null;
};

type StationOption = { id: string; stationNumber: string; name: string };
type HistoryRow = {
  submissionId?: string;
  agentName?: string;
  pollingStation?: string;
  votesAdded?: number;
  stationTotal?: number;
  submittedAt?: string;
  status?: string;
};

const PAGE_SIZE = 20;

function setupStatus(status: string) {
  if (status === "INVITED") return { label: "Pending setup", tone: "amber" };
  if (status === "PENDING_APPROVAL") return { label: "Pending approval", tone: "amber" };
  if (status === "ACTIVE") return { label: "Active", tone: "green" };
  if (status === "SUSPENDED") return { label: "Suspended", tone: "red" };
  if (status === "DEACTIVATED") return { label: "Deactivated", tone: "red" };
  return { label: status.replace(/_/g, " "), tone: "gray" };
}

function initials(name: string) {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "");
  return letters.join("") || "?";
}

function formatTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function AgentDirectory({
  notify,
  selectedId,
  canCreate = false,
}: {
  notify: (msg: string) => void;
  selectedId?: string;
  canCreate?: boolean;
}) {
  const navigate = useNavigate();
  const user = authStorage.getUser();
  const selection = useCandidateContest();
  const contestId = user?.role === "CANDIDATE" ? selection?.contestId || "" : "";
  const [rows, setRows] = useState<AgentRow[]>([]);
  const [stations, setStations] = useState<StationOption[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AgentRow | null>(null);
  const [resendId, setResendId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (user?.role === "CANDIDATE" && !contestId) return;
    const requested = contestId;
    try {
      setLoading(true);
      setError("");
      const data = await api.get(requested ? `/agents/assignments?contestId=${encodeURIComponent(requested)}` : "/agents/assignments");
      if (user?.role === "CANDIDATE" && requested !== contestId) return;
      setRows(Array.isArray(data) ? data.filter((row: AgentRow) => !requested || row.contest?.id === requested || String(row.id).startsWith("unassigned:")) : []);
    } catch (err: unknown) {
      setRows([]);
      setError(err instanceof Error ? err.message : "Failed to load agents");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setRows([]);
    setSelected(null);
    setStations([]);
    setHistory([]);
    if (user?.role === "CANDIDATE" && !selection?.ready) return;
    void load();
  }, [contestId, selection?.ready]);

  useEffect(() => {
    if (!adding) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setAdding(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [adding]);

  useEffect(() => {
    if (!canCreate || !contestId) return;
    let live = true;
    api
      .get(`/polling/contests/${encodeURIComponent(contestId)}`)
      .then((res) => {
        if (live) setStations((res.stations || []) as StationOption[]);
      })
      .catch(() => {
        if (live) setStations([]);
      });
    api
      .get(`/results/party-reported/candidate?contestId=${encodeURIComponent(contestId)}`)
      .then((res) => {
        if (live) setHistory(res.recentSubmissions || []);
      })
      .catch(() => {
        if (live) setHistory([]);
      });
    return () => {
      live = false;
    };
  }, [canCreate, contestId]);

  useEffect(() => {
    if (!selectedId || !rows.length) return;
    const match = rows.find((row) => row.id === selectedId || row.user?.id === selectedId || row.userId === selectedId);
    if (match) setSelected(match);
  }, [selectedId, rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter && row.user?.status !== statusFilter) return false;
      if (!q) return true;
      const hay = [
        row.user?.fullName,
        row.user?.username,
        row.user?.email,
        row.user?.phone,
        row.pollingStation?.stationNumber,
        row.pollingStation?.name,
        row.contest?.contestTitle,
        row.halqa,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const detailBase = canCreate ? "/candidate/agents" : "/party-admin/agents";
  const assignmentBase = contestId ? `/polling/contests/${encodeURIComponent(contestId)}` : "";

  async function resendCredentials(row: AgentRow) {
    try {
      setResendId(row.user.id);
      const res = await api.post(`/agents/${row.user.id}/resend-credentials${contestId ? `?contestId=${encodeURIComponent(contestId)}` : ""}`);
      notify(res.message || "Replacement credentials emailed.");
      await load();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Could not resend credentials.");
    } finally {
      setResendId(null);
    }
  }

  async function runAssignment(action: () => Promise<void>, success: string) {
    if (!canCreate || !assignmentBase) return;
    try {
      setBusy(true);
      await action();
      notify(success);
      await load();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Assignment could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  function openDetails(row: AgentRow) {
    setSelected(row);
    navigate(`${detailBase}/${row.user?.id || row.id}`);
  }

  function saveStation(row: AgentRow, stationId: string) {
    if (!stationId || stationId === row.pollingStation?.id) return;
    const body = { stationId, userId: row.user.id };
    const assigned = Boolean(row.pollingStation) && !row.id.startsWith("unassigned:");
    void runAssignment(async () => {
      if (assigned) await api.patch(`${assignmentBase}/assignments/${row.id}`, body);
      else await api.post(`${assignmentBase}/assignments`, body);
    }, assigned ? "Station updated." : "Agent assigned.");
  }

  function removeStation(row: AgentRow) {
    if (row.id.startsWith("unassigned:")) return;
    if (!window.confirm(`Remove ${row.user?.fullName || "this agent"} from this polling station?`)) return;
    void runAssignment(
      () => api.file(`${assignmentBase}/assignments/${row.id}`, { method: "DELETE" }).then(() => undefined),
      "Agent removed.",
    );
  }

  const selectedHistory = history.filter((row) => {
    if (!selected) return false;
    const agentMatch = row.agentName === selected.user?.fullName;
    const stationMatch = selected.pollingStation
      ? (row.pollingStation || "").includes(selected.pollingStation.stationNumber)
      : true;
    return agentMatch && stationMatch;
  });

  const pager = (
    <div className={canCreate ? "candidate-agent-pager" : "ops-panel-head"}>
      <button type="button" className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
        Previous
      </button>
      <span>
        Page {page} of {totalPages} · {filtered.length} records
      </span>
      <button type="button" className="button secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
        Next
      </button>
    </div>
  );

  return (
    <section className={`sa-portal ops-panel candidate-agents${canCreate ? " candidate-agent-page" : ""}`}>
      <div className="sa-portal-head">
        <div>
          <h2>{canCreate ? "Polling Agents" : "Agent directory"}</h2>
          {canCreate ? null : (
            <p>Polling agents for {user?.organizationName || "your party"}. View-only for Party Admin. Candidates add agents.</p>
          )}
        </div>
        <div className="sa-head-actions">
          {canCreate ? null : (
            <button type="button" className="button secondary" onClick={load} disabled={loading}>
              {loading ? "Refreshing…" : "Refresh"}
            </button>
          )}
          {canCreate ? (
            <button type="button" className="button primary" onClick={() => setAdding(true)}>
              Add Agent
            </button>
          ) : null}
        </div>
      </div>

      <div className={canCreate ? "candidate-agent-toolbar" : "ops-panel-head"}>
        <div className="ops-search">
          <input
            aria-label="Search agents"
            placeholder="Search name, email, or station"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
              setSelected(null);
            }}
          />
        </div>
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All statuses</option>
          <option value="INVITED">Pending setup</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
        </select>
      </div>

      {error && <p role="alert">{error}</p>}

      <div className="ops-table-wrap sa-table-wrap">
        <table className="ops-table sa-table">
          <thead>
            <tr>
              {canCreate ? (
                <>
                  <th>Agent</th>
                  <th>Station</th>
                  <th></th>
                </>
              ) : (
                <>
                  <th>Agent Name</th>
                  <th>Email / Contact</th>
                  <th>Assigned Polling Station</th>
                  <th>Constituency / Halqa</th>
                  <th>Account Status</th>
                  <th>Reporting Status</th>
                  <th>Last Submission</th>
                  <th>Actions</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td className="agent-list-loader-cell" colSpan={canCreate ? 3 : 8}>
                  <div className="agent-list-loader" role="status" aria-label="Loading agents">
                    <span className="agent-list-spinner" />
                  </div>
                </td>
              </tr>
            ) : null}
            {!loading && pageRows.length === 0 && (
              <tr>
                <td colSpan={canCreate ? 3 : 8}>
                  <EmptyState
                    title={error ? "Could not load agents" : "No matching agents"}
                    body={canCreate ? "Add an agent or adjust search and filters." : "No agents assigned in this party yet."}
                  />
                </td>
              </tr>
            )}
            {pageRows.map((row) => {
              const status = setupStatus(row.user?.status || "");
              const reported = row.reportingStatus === "reported";
              return (
                <tr key={row.id} className={selected?.id === row.id ? "is-selected" : undefined}>
                  {canCreate ? (
                    <>
                      <td>
                        <div className="agent-who">
                          <span className="agent-avatar" aria-hidden="true">{initials(row.user?.fullName || "")}</span>
                          <span>
                            <button type="button" className="agent-name-button" onClick={() => openDetails(row)}>
                              {row.user?.fullName}
                            </button>
                            <span className="sa-cell-meta">{row.user?.email}</span>
                            {row.user?.status && row.user.status !== "ACTIVE" ? (
                              <span className={`agent-state ${status.tone}`}>{status.label}</span>
                            ) : null}
                          </span>
                        </div>
                      </td>
                      <td>
                        <select
                          className="agent-station-select"
                          aria-label={`Station for ${row.user?.fullName || "agent"}`}
                          value={row.pollingStation?.id || ""}
                          disabled={busy || !stations.length}
                          onChange={(event) => saveStation(row, event.target.value)}
                        >
                          {row.pollingStation ? null : <option value="">Assign station</option>}
                          {row.pollingStation && !stations.some((station) => station.id === row.pollingStation?.id) ? (
                            <option value={row.pollingStation.id}>
                              {row.pollingStation.stationNumber} · {row.pollingStation.name}
                            </option>
                          ) : null}
                          {stations.map((station) => (
                            <option key={station.id} value={station.id}>
                              {station.stationNumber} · {station.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <div className="sa-decision">
                          {row.user?.status === "INVITED" ? (
                            <button
                              type="button"
                              className="agent-text-action"
                              disabled={resendId === row.user.id}
                              onClick={() => resendCredentials(row)}
                            >
                              {resendId === row.user.id ? "Sending…" : "Resend"}
                            </button>
                          ) : null}
                          {row.pollingStation && !row.id.startsWith("unassigned:") ? (
                            <button type="button" className="agent-text-action" disabled={busy} onClick={() => removeStation(row)}>
                              Remove
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </>
                  ) : (
                    <>
                  <td>
                    <strong>{row.user?.fullName}</strong>
                  </td>
                  <td>
                    {row.user?.email}
                    {row.user?.phone ? <div className="sa-cell-meta">{row.user.phone}</div> : null}
                  </td>
                  <td>
                    {row.pollingStation
                      ? `${row.pollingStation.stationNumber} · ${row.pollingStation.name}`
                      : "Unassigned"}
                  </td>
                  <td>{row.halqa || "—"}</td>
                  <td>
                    <span className={`ops-badge ${status.tone}`}>{status.label}</span>
                  </td>
                  <td>
                    <span className={`ops-badge ${reported ? "green" : "amber"}`}>
                      {reported ? "Reported" : "Pending"}
                    </span>
                  </td>
                  <td>{formatTime(row.lastSubmittedAt)}</td>
                  <td>
                    <div className="sa-decision">
                      <button type="button" className="button secondary small" onClick={() => openDetails(row)}>
                        Details
                      </button>
                    </div>
                  </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canCreate && totalPages > 1 ? pager : null}

      {canCreate && selected ? (
        <section className="agent-history">
          <div className="agent-history-head">
            <h2>{selected.user?.fullName}</h2>
            <button
              type="button"
              className="agent-text-action"
              onClick={() => {
                setSelected(null);
                navigate(detailBase);
              }}
            >
              Close
            </button>
          </div>
          {selectedHistory.length === 0 ? (
            <p>No submissions yet.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Station</th>
                  <th>Added</th>
                  <th>Total</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {selectedHistory.map((row, index) => (
                  <tr key={row.submissionId || `${row.submittedAt}-${index}`}>
                    <td>{row.pollingStation || "—"}</td>
                    <td>{row.votesAdded ?? "—"}</td>
                    <td>{row.stationTotal ?? "—"}</td>
                    <td>{formatTime(row.submittedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : null}

      {!canCreate && selected ? (
        <div className="ops-panel">
          <div className="ops-panel-head">
            <h2>{selected.user?.fullName}</h2>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setSelected(null);
                navigate(detailBase);
              }}
            >
              Close
            </button>
          </div>
          <dl>
            <div>
              <dt>Email / Contact</dt>
              <dd>
                {selected.user?.email}
                {selected.user?.phone ? ` · ${selected.user.phone}` : ""}
              </dd>
            </div>
            <div>
              <dt>Account status</dt>
              <dd>{setupStatus(selected.user?.status || "").label}</dd>
            </div>
            <div>
              <dt>Assigned polling station</dt>
              <dd>
                {selected.pollingStation
                  ? `${selected.pollingStation.stationNumber} · ${selected.pollingStation.name}`
                  : "Unassigned"}
              </dd>
            </div>
            <div>
              <dt>Constituency / Halqa</dt>
              <dd>{selected.halqa || "—"}</dd>
            </div>
            <div>
              <dt>Reporting status</dt>
              <dd>{selected.reportingStatus === "reported" ? "Reported" : "Pending"}</dd>
            </div>
            <div>
              <dt>Last submission</dt>
              <dd>{formatTime(selected.lastSubmittedAt)}</dd>
            </div>
          </dl>
        </div>
      ) : null}

      {canCreate ? null : pager}
      {adding ? (
        <div className="agent-drawer-layer">
          <button type="button" className="agent-drawer-scrim" aria-label="Close add agent" onClick={() => setAdding(false)} />
          <aside className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="add-agent-title">
            <header className="agent-drawer-head">
              <h2 id="add-agent-title">Add Agent</h2>
              <button type="button" className="agent-text-action" onClick={() => setAdding(false)}>
                Close
              </button>
            </header>
            <AddAgentForm
              variant="drawer"
              notify={notify}
              onCreated={() => {
                setAdding(false);
                void load();
              }}
            />
          </aside>
        </div>
      ) : null}
    </section>
  );
}
