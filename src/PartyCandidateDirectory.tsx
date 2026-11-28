import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, authStorage } from "./api";
import { EmptyState } from "./ui";

type PartyCandidate = {
  id: string;
  electoralSymbol: string | null;
  user: {
    id: string;
    fullName: string;
    username: string | null;
    email: string;
    phone: string | null;
    status: string;
  };
  assignedContest: {
    id: string;
    contestTitle: string;
    constituency: {
      id: string;
      code: string;
      name: string;
      election: { id: string; title: string; status: string };
    };
  } | null;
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

export function PartyCandidateDirectory({
  notify,
  selectedId,
}: {
  notify: (msg: string) => void;
  selectedId?: string;
}) {
  const navigate = useNavigate();
  const partyName = authStorage.getUser()?.organizationName || "your party";
  const [rows, setRows] = useState<PartyCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [electionId, setElectionId] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<PartyCandidate | null>(null);
  const [resendId, setResendId] = useState<string | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const data = await api.get("/party/candidates");
      setRows(Array.isArray(data) ? data : []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load candidates");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!selectedId || !rows.length) return;
    const match = rows.find((row) => row.id === selectedId || row.user.id === selectedId);
    if (match) setSelected(match);
  }, [selectedId, rows]);

  const elections = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      const election = row.assignedContest?.constituency.election;
      if (election) map.set(election.id, election.title);
    }
    return [...map.entries()];
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (electionId && row.assignedContest?.constituency.election.id !== electionId) return false;
      if (statusFilter && row.user.status !== statusFilter) return false;
      if (!q) return true;
      const hay = [
        row.user.fullName,
        row.user.username,
        row.user.email,
        row.assignedContest?.contestTitle,
        row.assignedContest?.constituency.code,
        row.assignedContest?.constituency.election.title,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, search, electionId, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function applySearch(value: string) {
    setSearch(value);
    setPage(1);
    setSelected(null);
  }

  async function resendCredentials(row: PartyCandidate) {
    try {
      setResendId(row.user.id);
      const res = await api.post(`/party/candidates/${row.user.id}/resend-credentials`);
      notify(res.message || "Replacement credentials emailed.");
      await load();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Could not resend credentials.");
    } finally {
      setResendId(null);
    }
  }

  function openDetails(row: PartyCandidate) {
    setSelected(row);
    navigate(`/party-admin/candidates/${row.id}`);
  }

  return (
    <section className="sa-portal ops-panel">
      <div className="sa-portal-head">
        <div>
          <h2>Candidate directory</h2>
          <p>Candidates for {partyName}. Status reflects account setup, not ballot result.</p>
        </div>
        <div className="sa-head-actions">
          <button type="button" className="button secondary" onClick={load} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <Link className="button primary" to="/party-admin/candidates/create">
            + Add Candidate
          </Link>
        </div>
      </div>

      <div className="ops-panel-head">
        <h2>Candidates</h2>
        <div className="ops-search">
          <input
            aria-label="Search candidates"
            placeholder="Search name, username, or constituency"
            value={search}
            onChange={(e) => applySearch(e.target.value)}
          />
        </div>
      </div>
      <div className="ops-context-bar">
        <select aria-label="Filter by election" value={electionId} onChange={(e) => { setElectionId(e.target.value); setPage(1); }}>
          <option value="">All elections</option>
          {elections.map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        <select aria-label="Filter by status" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          <option value="INVITED">Pending setup</option>
          <option value="PENDING_APPROVAL">Pending approval</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="DEACTIVATED">Deactivated</option>
        </select>
      </div>

      {error && <p role="alert">{error}</p>}
      {loading ? <p role="status">Loading records…</p> : null}

      <div className="ops-table-wrap sa-table-wrap">
        <table className="ops-table sa-table">
          <thead>
            <tr>
              <th>Candidate Name</th>
              <th>Username</th>
              <th>Election</th>
              <th>Constituency</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {!loading && pageRows.length === 0 && (
              <tr>
                <td colSpan={6}>
                  <EmptyState
                    title={error ? "Could not load candidates" : "No matching candidates"}
                    body="Add a candidate or adjust search and filters."
                  />
                </td>
              </tr>
            )}
            {pageRows.map((row) => {
              const status = setupStatus(row.user.status);
              return (
                <tr key={row.id} className={selected?.id === row.id ? "is-selected" : undefined}>
                  <td>
                    <strong>{row.user.fullName}</strong>
                    <div className="sa-cell-meta">{row.user.email}</div>
                  </td>
                  <td>{row.user.username || "—"}</td>
                  <td>{row.assignedContest?.constituency.election.title || "Unassigned"}</td>
                  <td>
                    {row.assignedContest
                      ? `${row.assignedContest.constituency.code} · ${row.assignedContest.contestTitle}`
                      : "—"}
                  </td>
                  <td>
                    <span className={`ops-badge ${status.tone}`}>{status.label}</span>
                  </td>
                  <td>
                    <div className="sa-decision">
                      <button type="button" className="button secondary small" onClick={() => openDetails(row)}>
                        View Details
                      </button>
                      {row.user.status === "INVITED" ? (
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

      {selected && (
        <div className="ops-panel">
          <div className="ops-panel-head">
            <h2>{selected.user.fullName}</h2>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setSelected(null);
                navigate("/party-admin/candidates");
              }}
            >
              Close
            </button>
          </div>
          <dl>
            <div>
              <dt>Username</dt>
              <dd>{selected.user.username || "—"}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{selected.user.email}</dd>
            </div>
            <div>
              <dt>Phone</dt>
              <dd>{selected.user.phone || "—"}</dd>
            </div>
            <div>
              <dt>Account setup</dt>
              <dd>{setupStatus(selected.user.status).label}</dd>
            </div>
            <div>
              <dt>Election</dt>
              <dd>{selected.assignedContest?.constituency.election.title || "Unassigned"}</dd>
            </div>
            <div>
              <dt>Constituency</dt>
              <dd>
                {selected.assignedContest
                  ? `${selected.assignedContest.constituency.code} · ${selected.assignedContest.constituency.name}`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Contest</dt>
              <dd>{selected.assignedContest?.contestTitle || "—"}</dd>
            </div>
          </dl>
        </div>
      )}

      <div className="ops-panel-head">
        <button
          type="button"
          className="button secondary"
          disabled={page === 1}
          onClick={() => {
            setPage(page - 1);
            setSelected(null);
          }}
        >
          Previous
        </button>
        <span>
          Page {page} of {totalPages} · {filtered.length} records
        </span>
        <button
          type="button"
          className="button secondary"
          disabled={page >= totalPages}
          onClick={() => {
            setPage(page + 1);
            setSelected(null);
          }}
        >
          Next
        </button>
      </div>
    </section>
  );
}
