import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, authStorage } from "./api";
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
  const contestId = user?.candidateProfile?.assignedContestId || "";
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
  const [busy, setBusy] = useState(false);
  const [assignStationId, setAssignStationId] = useState("");
  const [mode, setMode] = useState<"assign" | "move" | "">("");

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const data = await api.get("/agents/assignments");
      setRows(Array.isArray(data) ? data : []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load agents");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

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
      .get("/results/party-reported/candidate")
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
      const res = await api.post(`/agents/${row.user.id}/resend-credentials`);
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
      setMode("");
      setAssignStationId("");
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
          <p>
            Polling agents for {user?.organizationName || "your party"}
            {canCreate
              ? ". Assignments stay inside your authorized contest. Credentials are emailed, not displayed."
              : ". View-only for Party Admin. Candidates add agents."}
          </p>
        </div>
        <div className="sa-head-actions">
          <button type="button" className="button secondary" onClick={load} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          {canCreate ? (
            <Link className="button primary" to="/candidate/agents/create">
              Add Agent
            </Link>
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
      {loading ? <p role="status">Loading records…</p> : null}

      <div className="ops-table-wrap sa-table-wrap">
        <table className="ops-table sa-table">
          <thead>
            <tr>
              <th>Agent Name</th>
              <th>Email / Contact</th>
              <th>Assigned Polling Station</th>
              <th>Constituency / Halqa</th>
              <th>Account Status</th>
              <th>Reporting Status</th>
              <th>Last Submission</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {!loading && pageRows.length === 0 && (
              <tr>
                <td colSpan={8}>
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
                      {canCreate && row.pollingStation ? (
                        <>
                          <button
                            type="button"
                            className="button secondary small"
                            onClick={() => {
                              setSelected(row);
                              setMode("move");
                              setAssignStationId("");
                            }}
                          >
                            Move
                          </button>
                          <button
                            type="button"
                            className="button secondary small"
                            disabled={busy || row.id.startsWith("unassigned:")}
                            onClick={() =>
                              runAssignment(
                                () => api.file(`${assignmentBase}/assignments/${row.id}`, { method: "DELETE" }).then(() => undefined),
                                "Agent unassigned.",
                              )
                            }
                          >
                            Unassign
                          </button>
                        </>
                      ) : null}
                      {canCreate ? (
                        <button
                          type="button"
                          className="button secondary small"
                          onClick={() => {
                            setSelected(row);
                            setMode("assign");
                            setAssignStationId("");
                          }}
                        >
                          Assign
                        </button>
                      ) : null}
                      {canCreate && row.user?.status === "INVITED" ? (
                        <button
                          type="button"
                          className="button secondary small"
                          disabled={resendId === row.user.id}
                          onClick={() => resendCredentials(row)}
                        >
                          {resendId === row.user.id ? "Sending…" : "Resend credentials"}
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canCreate ? pager : null}

      {canCreate && selected && mode ? (
        <div className="ops-panel">
          <div className="ops-panel-head">
            <h3>{mode === "move" ? "Move agent" : "Assign agent"}</h3>
            <button type="button" className="button secondary" onClick={() => setMode("")}>
              Close
            </button>
          </div>
          <p>
            {selected.user?.fullName}. Station changes use your authorized contest only and are written to the audit log.
          </p>
          <label>
            Polling station
            <select value={assignStationId} onChange={(e) => setAssignStationId(e.target.value)}>
              <option value="">Select station</option>
              {stations.map((station) => (
                <option key={station.id} value={station.id}>
                  {station.stationNumber} · {station.name}
                </option>
              ))}
            </select>
          </label>
          <div className="sa-head-actions" style={{ padding: "12px 0" }}>
            <button
              type="button"
              className="button primary"
              disabled={busy || !assignStationId}
              onClick={() =>
                runAssignment(async () => {
                  const body = { stationId: assignStationId, userId: selected.user.id };
                  if (mode === "move" && selected.pollingStation && !selected.id.startsWith("unassigned:")) {
                    await api.patch(`${assignmentBase}/assignments/${selected.id}`, body);
                  } else {
                    await api.post(`${assignmentBase}/assignments`, body);
                  }
                }, mode === "move" ? "Agent moved." : "Agent assigned.")
              }
            >
              {busy ? "Saving…" : "Save assignment"}
            </button>
          </div>
        </div>
      ) : null}

      {selected && (
        <div className="ops-panel">
          <div className="ops-panel-head">
            <h2>{selected.user?.fullName}</h2>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setSelected(null);
                setMode("");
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
          {canCreate ? (
            <>
              <h3>Accepted vote submission history</h3>
              {selectedHistory.length === 0 ? (
                <EmptyState
                  title="No accepted submissions"
                  body="Accepted party-reported increments for this agent will appear here. Vote totals cannot be edited."
                />
              ) : (
                <div className="sa-table-wrap">
                  <table className="sa-table">
                    <thead>
                      <tr>
                        <th>Polling Station</th>
                        <th>New Votes Added</th>
                        <th>Updated Station Total</th>
                        <th>Submitted</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedHistory.map((row, index) => (
                        <tr key={row.submissionId || `${row.submittedAt}-${index}`}>
                          <td>{row.pollingStation || "—"}</td>
                          <td>{row.votesAdded ?? "—"}</td>
                          <td>{row.stationTotal ?? "—"}</td>
                          <td>{formatTime(row.submittedAt)}</td>
                          <td>{row.status || "Accepted"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {canCreate ? null : pager}
    </section>
  );
}
