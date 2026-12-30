import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, authStorage } from "../../shared/api/api";
import { agentPhoneError } from "./phoneNumber";
import { compareStationNumbers } from "../registry/stationFilters";
import { useCandidateContest } from "../candidate/candidateContest";
import { AddAgentForm } from "./AddAgentForm";
import { EmptyState } from "../../shared/components/ui";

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

type StationOption = { id: string; stationNumber: string; name: string; contestId: string };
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

function stationLabel(station?: { stationNumber: string; name: string } | null) {
  if (!station) return "";
  return `${station.stationNumber} · ${station.name}`;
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
  const contestKey = selection?.contests.map((row) => row.id).join(",") || "";
  const [electionId, setElectionId] = useState("all");
  const [halqaId, setHalqaId] = useState("all");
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
  const [contactEdit, setContactEdit] = useState<{ userId: string; phone: string; error: string } | null>(null);
  const [savingContact, setSavingContact] = useState(false);

  const load = async (requested = "") => {
    if (user?.role === "CANDIDATE" && !selection?.ready) return;
    try {
      setLoading(true);
      setError("");
      const data = await api.get(requested ? `/agents/assignments?contestId=${encodeURIComponent(requested)}` : "/agents/assignments");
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
    void load(user?.role === "CANDIDATE" && halqaId !== "all" ? halqaId : "");
  }, [halqaId, selection?.ready, contestKey]);

  useEffect(() => {
    if (!adding) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setAdding(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [adding]);

  useEffect(() => {
    if (!canCreate || !selection?.ready || !selection.contests.length) return undefined;
    let live = true;
    void Promise.all(
      selection.contests.map(async (contest) => {
        const [roster, reported] = await Promise.all([
          api.get(`/polling/contests/${encodeURIComponent(contest.id)}`),
          api.get(`/results/party-reported/candidate?contestId=${encodeURIComponent(contest.id)}`).catch(() => ({ recentSubmissions: [] })),
        ]);
        return {
          stations: ((roster.stations || []) as Omit<StationOption, "contestId">[]).map((station) => ({ ...station, contestId: contest.id })),
          history: (reported.recentSubmissions || []) as HistoryRow[],
        };
      }),
    )
      .then((groups) => {
        if (!live) return;
        setStations(groups.flatMap((group) => group.stations).sort((left, right) => compareStationNumbers(left.stationNumber, right.stationNumber)));
        setHistory(groups.flatMap((group) => group.history));
      })
      .catch(() => {
        if (!live) return;
        setStations([]);
        setHistory([]);
      });
    return () => {
      live = false;
    };
  }, [canCreate, selection?.ready, contestKey]);

  useEffect(() => {
    if (!selectedId || !rows.length) return;
    const match = rows.find((row) => row.id === selectedId || row.user?.id === selectedId || row.userId === selectedId);
    if (match) setSelected(match);
  }, [selectedId, rows]);

  const elections = useMemo(
    () => [...new Map((selection?.contests || []).map((row) => [row.constituency.election.id || row.constituency.election.title, row.constituency.election.title])).entries()],
    [selection?.contests],
  );
  const halqas = (selection?.contests || []).filter(
    (row) => electionId === "all" || (row.constituency.election.id || row.constituency.election.title) === electionId,
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const allowed = new Set(halqas.map((row) => row.id));
    return rows.filter((row) => {
      if (canCreate && electionId !== "all" && row.contest?.id && !allowed.has(row.contest.id) && !row.id.startsWith("unassigned:")) return false;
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
  }, [rows, search, statusFilter, canCreate, electionId, halqas]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const detailBase = canCreate ? "/candidate/agents" : "/party-admin/agents";
  async function resendCredentials(row: AgentRow) {
    try {
      setResendId(row.user.id);
      const rowContest = row.contest?.id || "";
      const res = await api.post(`/agents/${row.user.id}/resend-credentials${rowContest ? `?contestId=${encodeURIComponent(rowContest)}` : ""}`);
      notify(res.message || "Replacement credentials emailed.");
      await load();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Could not resend credentials.");
    } finally {
      setResendId(null);
    }
  }

  async function saveContact(event: FormEvent, userId: string) {
    event.preventDefault();
    if (!contactEdit || contactEdit.userId !== userId) return;
    const problem = agentPhoneError(contactEdit.phone);
    if (problem) {
      setContactEdit({ ...contactEdit, error: problem });
      return;
    }
    try {
      setSavingContact(true);
      const res = await api.patch(`/agents/${userId}/contact`, { phone: contactEdit.phone.trim() });
      notify(res.message || "Phone number saved.");
      setContactEdit(null);
      await load(user?.role === "CANDIDATE" && halqaId !== "all" ? halqaId : "");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not save the phone number.";
      setContactEdit((current) => (current && current.userId === userId ? { ...current, error: message } : current));
      notify(message);
    } finally {
      setSavingContact(false);
    }
  }

  async function runAssignment(action: () => Promise<void>, success: string) {
    if (!canCreate) return;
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
    const base = row.contest?.id ? `/polling/contests/${encodeURIComponent(row.contest.id)}` : "";
    if (!base) return;
    const body = { stationId, userId: row.user.id };
    const assigned = Boolean(row.pollingStation) && !row.id.startsWith("unassigned:");
    void runAssignment(async () => {
      if (assigned) await api.patch(`${base}/assignments/${row.id}`, body);
      else await api.post(`${base}/assignments`, body);
    }, assigned ? "Station updated." : "Agent assigned.");
  }

  function removeStation(row: AgentRow) {
    if (row.id.startsWith("unassigned:")) return;
    if (!window.confirm(`Remove ${row.user?.fullName || "this agent"} from this polling station?`)) return;
    const base = row.contest?.id ? `/polling/contests/${encodeURIComponent(row.contest.id)}` : "";
    if (!base) return;
    void runAssignment(
      () => api.file(`${base}/assignments/${row.id}`, { method: "DELETE" }).then(() => undefined),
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
    <div className="agent-directory-pager">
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
    <section className="agent-directory">
      <header className="agent-directory-head">
        <div>
          <h1>{canCreate ? "Polling Agents" : "Agent directory"}</h1>
          {canCreate ? null : (
            <p>Polling agents for {user?.organizationName || "your party"}. View-only for Party Admin. Candidates add agents.</p>
          )}
        </div>
        <div className="agent-directory-head-actions">
          {canCreate ? null : (
            <button type="button" className="button secondary" onClick={() => void load()} disabled={loading}>
              {loading ? "Refreshing…" : "Refresh"}
            </button>
          )}
          {canCreate ? (
            <button type="button" className="button primary agent-directory-add" onClick={() => setAdding(true)}>
              Add Agent
            </button>
          ) : null}
        </div>
      </header>

      <div className="agent-directory-toolbar">
        {canCreate ? (
          <>
            <div className="agent-directory-field">
              <select
                aria-label="Election"
                value={electionId}
                onChange={(event) => {
                  setElectionId(event.target.value);
                  setHalqaId("all");
                  setPage(1);
                }}
              >
                <option value="all">All elections</option>
                {elections.map(([id, title]) => (
                  <option key={id} value={id}>{title}</option>
                ))}
              </select>
            </div>
            <div className="agent-directory-field">
              <select
                aria-label="Constituency"
                value={halqas.some((row) => row.id === halqaId) ? halqaId : "all"}
                onChange={(event) => {
                  setHalqaId(event.target.value);
                  setPage(1);
                }}
              >
                <option value="all">All Halqas</option>
                {halqas.map((row) => (
                  <option key={row.id} value={row.id}>
                    {[row.constituency.code, row.constituency.name, row.constituency.electionType?.name].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : null}
        <div className="agent-directory-field agent-directory-field-search">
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
        <div className="agent-directory-field">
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
      </div>

      {error ? <p className="agent-directory-alert" role="alert">{error}</p> : null}

      {loading && pageRows.length === 0 ? (
        <div className="agent-directory-loading" role="status" aria-label="Loading agents">
          <span className="agent-directory-spinner" />
        </div>
      ) : null}
      {!loading && pageRows.length === 0 ? (
        <div className="agent-directory-empty">
          <EmptyState
            title={error ? "Could not load agents" : "No matching agents"}
            body={canCreate ? "Add an agent or adjust search and filters." : "No agents assigned in this party yet."}
          />
        </div>
      ) : null}
      {pageRows.length > 0 ? (
        <ul className="agent-directory-list">
          {pageRows.map((row) => {
            const status = setupStatus(row.user?.status || "");
            const reported = row.reportingStatus === "reported";
            const assignedStation = stationLabel(row.pollingStation);
            const halqa = row.halqa || "—";
            const showResend = canCreate && row.user?.status === "INVITED";
            const showRemove = canCreate && Boolean(row.pollingStation) && !row.id.startsWith("unassigned:");
            const showEdit = canCreate && Boolean(row.user?.id);
            const showAside = Boolean(row.user?.status) || !canCreate || showResend || showRemove || showEdit;
            const editingContact = showEdit && contactEdit?.userId === row.user.id;
            return (
              <li key={row.id} className={`agent-directory-card${showAside ? " has-aside" : ""}${selected?.id === row.id ? " is-selected" : ""}`}>
                <div className="agent-directory-person">
                  <span className="agent-directory-avatar" aria-hidden="true">{initials(row.user?.fullName || "")}</span>
                  <div className="agent-directory-identity">
                    {canCreate ? (
                      <button type="button" className="agent-directory-name" onClick={() => openDetails(row)}>
                        {row.user?.fullName}
                      </button>
                    ) : (
                      <strong className="agent-directory-name">{row.user?.fullName}</strong>
                    )}
                    <span className="agent-directory-email" title={row.user?.email || undefined}>{row.user?.email}</span>
                    <span className={`agent-directory-phone${row.user?.phone ? "" : " is-missing"}`} title={row.user?.phone || "Not provided"}>
                      {row.user?.phone || "Not provided"}
                    </span>
                    {editingContact ? (
                      <form className="agent-directory-contact-edit" onSubmit={(event) => saveContact(event, row.user.id)}>
                        <label>
                          <span>Phone</span>
                          <input
                            type="tel"
                            value={contactEdit?.phone || ""}
                            onChange={(event) => setContactEdit({ userId: row.user.id, phone: event.target.value, error: "" })}
                            placeholder="03XX XXXXXXX"
                            autoComplete="tel"
                            inputMode="tel"
                          />
                        </label>
                        <small className="agent-phone-hint">Pakistan (+92). International numbers start with + and a country code.</small>
                        {contactEdit?.error ? <p className="form-note" role="alert">{contactEdit.error}</p> : null}
                        <div className="agent-directory-contact-actions">
                          <button type="submit" className="button primary small" disabled={savingContact}>
                            {savingContact ? "Saving…" : "Save"}
                          </button>
                          <button type="button" className="agent-directory-text" disabled={savingContact} onClick={() => setContactEdit(null)}>
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : null}
                  </div>
                </div>
                <div className="agent-directory-station">
                  <span className="agent-directory-label">Station</span>
                  {canCreate ? (
                    <div className="agent-directory-station-control">
                      <select
                        className="agent-directory-station-select"
                        aria-label={`Station for ${row.user?.fullName || "agent"}`}
                        title={assignedStation || "Assign station"}
                        value={row.pollingStation?.id || ""}
                        disabled={busy || !stations.some((station) => station.contestId === row.contest?.id)}
                        onChange={(event) => saveStation(row, event.target.value)}
                      >
                        {row.pollingStation ? null : <option value="">Assign station</option>}
                        {row.pollingStation && !stations.some((station) => station.id === row.pollingStation?.id) ? (
                          <option value={row.pollingStation.id}>
                            {row.pollingStation.stationNumber} · {row.pollingStation.name}
                          </option>
                        ) : null}
                        {stations.filter((station) => station.contestId === row.contest?.id).map((station) => (
                          <option key={station.id} value={station.id}>
                            {station.stationNumber} · {station.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <span className={`agent-directory-station-text${assignedStation ? "" : " is-empty"}`} title={assignedStation || "Unassigned"}>
                      {assignedStation || "Unassigned"}
                    </span>
                  )}
                </div>
                <div className="agent-directory-halqa">
                  <span className="agent-directory-label">Constituency / Halqa</span>
                  <span className={`agent-directory-halqa-text${row.halqa ? "" : " is-empty"}`} title={row.halqa || undefined}>{halqa}</span>
                </div>
                {showAside ? (
                  <div className="agent-directory-aside">
                    <div className="agent-directory-badges">
                      {row.user?.status ? <span className={`agent-directory-pill is-${status.tone}`}>{status.label}</span> : null}
                      {canCreate ? null : (
                        <span className={`agent-directory-pill ${reported ? "is-green" : "is-amber"}`}>
                          {reported ? "Reported" : "Pending"}
                        </span>
                      )}
                    </div>
                    {canCreate ? null : (
                      <div className="agent-directory-submitted">
                        <span className="agent-directory-kicker">Last submission</span>
                        <span>{formatTime(row.lastSubmittedAt)}</span>
                      </div>
                    )}
                    {showResend || showRemove || showEdit || !canCreate ? (
                      <div className="agent-directory-row-actions">
                        {showResend ? (
                          <button
                            type="button"
                            className="button secondary small agent-directory-action"
                            disabled={resendId === row.user.id}
                            onClick={() => resendCredentials(row)}
                          >
                            {resendId === row.user.id ? "Sending…" : "Resend"}
                          </button>
                        ) : null}
                        {showRemove ? (
                          <button type="button" className="button secondary small agent-directory-action is-danger" disabled={busy} onClick={() => removeStation(row)}>
                            Remove
                          </button>
                        ) : null}
                        {showEdit ? (
                          <button
                            type="button"
                            className="button secondary small agent-directory-action"
                            onClick={() => setContactEdit({ userId: row.user.id, phone: row.user.phone || "", error: "" })}
                          >
                            Edit contact
                          </button>
                        ) : null}
                        {canCreate ? null : (
                          <button type="button" className="button secondary small agent-directory-details" onClick={() => openDetails(row)}>
                            Details
                          </button>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {canCreate && totalPages > 1 ? pager : null}

      {canCreate && selected ? (
        <section className="agent-directory-detail">
          <div className="agent-directory-detail-head">
            <h2>{selected.user?.fullName}</h2>
            <button
              type="button"
              className="agent-directory-text"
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
            <table className="agent-directory-history-table">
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
        <section className="agent-directory-detail">
          <div className="agent-directory-detail-head">
            <h2>{selected.user?.fullName}</h2>
            <button
              type="button"
              className="agent-directory-text"
              onClick={() => {
                setSelected(null);
                navigate(detailBase);
              }}
            >
              Close
            </button>
          </div>
          <dl className="agent-directory-facts">
            <div>
              <dt>Email / Contact</dt>
              <dd>
                {selected.user?.email}
                {` · ${selected.user?.phone || "Not provided"}`}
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
        </section>
      ) : null}

      {canCreate ? null : pager}
      {adding ? (
        <div className="agent-drawer-layer">
          <button type="button" className="agent-drawer-scrim" aria-label="Close add agent" onClick={() => setAdding(false)} />
          <aside className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="add-agent-title">
            <header className="agent-drawer-head">
              <h2 id="add-agent-title">Add Agent</h2>
              <button type="button" className="agent-directory-text" onClick={() => setAdding(false)}>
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
