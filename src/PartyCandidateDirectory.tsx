import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, authStorage } from "./api";
import { DetailGrid, DetailLayout, DetailSection, EmptyState, SetupBadge, SetupPager } from "./ui";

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

type AgentAssignment = {
  id: string;
  userId?: string;
  reportingStatus?: string;
  user?: { fullName?: string; email?: string; phone?: string | null; status?: string };
  pollingStation?: { stationNumber?: string; name?: string } | null;
  contest?: { id?: string; constituency?: { code?: string; name?: string } } | null;
  halqa?: string | null;
};

function setupStatus(status: string) {
  if (status === "INVITED") return { label: "Pending setup", tone: "amber" as const };
  if (status === "PENDING_APPROVAL") return { label: "Pending approval", tone: "amber" as const };
  if (status === "ACTIVE") return { label: "Active", tone: "green" as const };
  if (status === "SUSPENDED") return { label: "Suspended", tone: "red" as const };
  if (status === "DEACTIVATED") return { label: "Deactivated", tone: "red" as const };
  return { label: status.replace(/_/g, " "), tone: "gray" as const };
}

function reportingLabel(status?: string) {
  if (status === "reported") return { label: "Reported", tone: "green" as const };
  if (status === "pending") return { label: "Not reported", tone: "amber" as const };
  return { label: "Not reported", tone: "gray" as const };
}

function halqaLabel(row: PartyCandidate) {
  const seat = row.assignedContest?.constituency;
  if (!seat) return "—";
  return `${seat.code} · ${seat.name}`;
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
  const [agents, setAgents] = useState<AgentAssignment[]>([]);
  const [agentsError, setAgentsError] = useState("");
  const [agentsLoading, setAgentsLoading] = useState(false);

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
    if (!selectedId) {
      setSelected(null);
      return;
    }
    if (!rows.length) return;
    const match = rows.find((row) => row.id === selectedId || row.user.id === selectedId);
    setSelected(match || null);
  }, [selectedId, rows]);

  useEffect(() => {
    if (!selected) {
      setAgents([]);
      setAgentsError("");
      return;
    }
    const contestId = selected.assignedContest?.id;
    let live = true;
    setAgentsLoading(true);
    setAgentsError("");
    api
      .get("/agents/assignments")
      .then((data) => {
        if (!live) return;
        const list = (Array.isArray(data) ? data : []) as AgentAssignment[];
        setAgents(contestId ? list.filter((row) => row.contest?.id === contestId) : []);
      })
      .catch((err: unknown) => {
        if (!live) return;
        setAgents([]);
        setAgentsError(err instanceof Error ? err.message : "Assigned agents could not be loaded.");
      })
      .finally(() => {
        if (live) setAgentsLoading(false);
      });
    return () => {
      live = false;
    };
  }, [selected]);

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

  if (selectedId) {
    const status = selected ? setupStatus(selected.user.status) : null;
    return (
      <DetailLayout
        title={selected?.user.fullName || "Candidate"}
        subtitle={selected ? halqaLabel(selected) : undefined}
        onBack={() => navigate("/party-admin/candidates")}
        badge={status ? <SetupBadge tone={status.tone}>{status.label}</SetupBadge> : undefined}
        actions={
          selected?.user.status === "INVITED" ? (
            <button type="button" className="button secondary" disabled={resendId === selected.user.id} onClick={() => resendCredentials(selected)}>
              {resendId === selected.user.id ? "Sending…" : "Resend credentials"}
            </button>
          ) : null
        }
      >
        {loading ? <p role="status">Loading candidate…</p> : null}
        {error ? <p role="alert">{error}</p> : null}
        {!loading && !selected ? <p>This candidate could not be found.</p> : null}
        {selected ? (
          <>
            <DetailSection title="Candidate">
              <DetailGrid
                items={[
                  { label: "Candidate name", value: selected.user.fullName },
                  { label: "Username", value: selected.user.username || "—" },
                  { label: "Email", value: selected.user.email },
                  { label: "Phone", value: selected.user.phone || "—" },
                  { label: "Account status", value: status?.label || "—" },
                  { label: "Election", value: selected.assignedContest?.constituency.election.title || "Unassigned" },
                  { label: "Constituency / Halqa", value: halqaLabel(selected) },
                ]}
              />
            </DetailSection>
            <DetailSection title="Assigned Polling Agents">
              {agentsLoading ? <p role="status">Loading assigned agents…</p> : null}
              {agentsError ? <p role="alert">{agentsError}</p> : null}
              {!agentsLoading && !agentsError && agents.length === 0 ? (
                <EmptyState title="No assigned polling agents" body="This candidate has no assigned polling agents. Assignment stays with the candidate." />
              ) : null}
              {agents.length ? (
                <div className="setup-table-wrap">
                  <table className="setup-table">
                    <thead>
                      <tr>
                        <th>Agent Name</th>
                        <th>Contact / Email</th>
                        <th>Assigned Polling Station</th>
                        <th>Constituency / Halqa</th>
                        <th>Account Status</th>
                        <th>Reporting Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {agents.map((agent) => {
                        const account = setupStatus(agent.user?.status || "ACTIVE");
                        const reporting = reportingLabel(agent.reportingStatus);
                        const station = agent.pollingStation
                          ? `${agent.pollingStation.stationNumber || "—"} · ${agent.pollingStation.name || "—"}`
                          : "Unassigned";
                        const seat = agent.halqa
                          || (agent.contest?.constituency
                            ? `${agent.contest.constituency.code} · ${agent.contest.constituency.name}`
                            : halqaLabel(selected));
                        return (
                          <tr key={agent.id}>
                            <td>{agent.user?.fullName || "—"}</td>
                            <td>{[agent.user?.email, agent.user?.phone].filter(Boolean).join(" · ") || "—"}</td>
                            <td><span className="setup-clip" title={station}>{station}</span></td>
                            <td><span className="setup-clip" title={seat}>{seat}</span></td>
                            <td><SetupBadge tone={account.tone}>{account.label}</SetupBadge></td>
                            <td><SetupBadge tone={reporting.tone}>{reporting.label}</SetupBadge></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </DetailSection>
          </>
        ) : null}
      </DetailLayout>
    );
  }

  return (
    <section className="setup-page">
      <div className="setup-heading">
        <div>
          <h1>Candidates</h1>
          <p>Candidates for {partyName}.</p>
        </div>
        <div className="setup-actions">
          <button type="button" className="button secondary" onClick={load} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <Link className="button primary" to="/party-admin/candidates/create">
            Add Candidate
          </Link>
        </div>
      </div>
      <div className="setup-toolbar">
        <input
          aria-label="Search candidates"
          placeholder="Search name, username, or constituency"
          value={search}
          onChange={(e) => applySearch(e.target.value)}
        />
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
      <div className="setup-table-wrap">
        <table className="setup-table">
          <thead>
            <tr>
              <th>Candidate Name</th>
              <th>Username</th>
              <th>Election</th>
              <th>Constituency / Halqa</th>
              <th>Account Status</th>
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
                <tr key={row.id}>
                  <td>
                    <strong>{row.user.fullName}</strong>
                    <div className="sa-cell-meta">{row.user.email}</div>
                  </td>
                  <td>{row.user.username || "—"}</td>
                  <td><span className="setup-clip" title={row.assignedContest?.constituency.election.title}>{row.assignedContest?.constituency.election.title || "Unassigned"}</span></td>
                  <td><span className="setup-clip" title={halqaLabel(row)}>{halqaLabel(row)}</span></td>
                  <td>
                    <SetupBadge tone={status.tone}>{status.label}</SetupBadge>
                  </td>
                  <td>
                    <button type="button" className="button secondary small" onClick={() => openDetails(row)}>
                      View Details
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <SetupPager
        page={page}
        pages={totalPages}
        total={filtered.length}
        onPage={(next) => setPage(next)}
      />
    </section>
  );
}
