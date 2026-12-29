import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, authStorage } from "../../shared/api/api";
import { assemblyLabel } from "../../constituencyGroups";
import { AddCandidateForm, type CandidateEditTarget } from "./AddCandidateForm";
import { CandidateImport } from "./CandidateImport";
import { EmptyState, SetupBadge, SetupPager } from "../../shared/components/ui";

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
      electionType?: { id: string; name: string } | null;
      province?: string | null;
    };
  } | null;
  contestRegistrations?: {
    contest: PartyCandidate["assignedContest"];
    lockedReason?: string | null;
  }[];
};

type CandidateSeat = {
  contestId: string;
  constituencyId: string;
  code: string;
  name: string;
  electionId: string;
  electionTitle: string;
  electionTypeId: string;
  electionTypeName: string;
  province: string;
  lockedReason?: string | null;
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
  return { label: "Not reported", tone: status === "pending" ? ("amber" as const) : ("gray" as const) };
}

function seatsOf(row: PartyCandidate): CandidateSeat[] {
  const registered = (row.contestRegistrations || [])
    .map((item) => item.contest)
    .filter((contest): contest is NonNullable<PartyCandidate["assignedContest"]> => Boolean(contest));
  const contests = registered.length ? registered : row.assignedContest ? [row.assignedContest] : [];
  return contests.map((contest) => ({
    contestId: contest.id,
    constituencyId: contest.constituency.id,
    code: contest.constituency.code?.trim() || "",
    name: contest.constituency.name?.trim() || "",
    electionId: contest.constituency.election.id,
    electionTitle: contest.constituency.election.title,
    electionTypeId: contest.constituency.electionType?.id || "",
    electionTypeName: contest.constituency.electionType?.name || "",
    province: contest.constituency.province?.trim() || "",
    lockedReason: row.contestRegistrations?.find((item) => item.contest?.id === contest.id)?.lockedReason || null,
  }));
}

function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

function stacked(values: string[], empty: string) {
  const items = unique(values);
  if (!items.length) return <span>{empty}</span>;
  return (
    <span className="party-candidate-stack">
      {items.map((item) => (
        <span key={item}>{item}</span>
      ))}
    </span>
  );
}

function editTarget(row: PartyCandidate): CandidateEditTarget {
  return {
    userId: row.user.id,
    fullName: row.user.fullName,
    email: row.user.email,
    phone: row.user.phone,
    seats: seatsOf(row),
  };
}

const DIRECTORY_MEMORY_KEY = "ec-candidate-directory";

type DirectoryMemory = {
  search: string;
  electionId: string;
  electionTypeId: string;
  statusFilter: string;
  page: number;
  scroll: number;
  restore: boolean;
};

function readDirectoryMemory() {
  try {
    const raw = sessionStorage.getItem(DIRECTORY_MEMORY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DirectoryMemory;
    return parsed.restore ? parsed : null;
  } catch {
    return null;
  }
}

function halqaText(seat: CandidateSeat) {
  if (seat.code && seat.name) return `${seat.code} · ${seat.name}`;
  return seat.code || seat.name || "No halqa";
}

function assemblyCode(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return "";
  if (/^[A-Za-z0-9_-]{1,6}$/.test(trimmed)) return trimmed.toUpperCase();
  const lower = trimmed.toLowerCase();
  if (lower.includes("ajk")) return "AJK";
  if (lower.includes("gilgit")) return "GB";
  if (lower.includes("local government")) return "LG";
  if (lower.includes("national assembly")) return "NA";
  if (
    lower.includes("provincial") ||
    lower.includes("punjab") ||
    lower.includes("sindh") ||
    lower.includes("kpk") ||
    lower.includes("khyber") ||
    lower.includes("balochistan")
  ) {
    return "PA";
  }
  return trimmed;
}

function assembliesOf(seats: CandidateSeat[]) {
  const seen = new Set<string>();
  const items: { id: string; code: string; name: string }[] = [];
  for (const seat of seats) {
    const id = seat.electionTypeId || seat.electionTypeName;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = seat.electionTypeName || "Assembly";
    items.push({ id, code: assemblyCode(name) || name, name });
  }
  return items;
}

function halqaCount(count: number) {
  return count === 1 ? "1 Halqa" : `${count} Halqas`;
}

function EyeIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
    </svg>
  );
}

function stationLabel(station?: { stationNumber?: string; name?: string } | null) {
  const name = station?.name?.trim();
  const number = station?.stationNumber?.trim();
  if (name && number && name !== number) return `${number} · ${name}`;
  return name || number || "No station";
}

function contactLabel(user?: { email?: string; phone?: string | null }) {
  return [user?.email, user?.phone].filter(Boolean).join(" · ") || "No contact";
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
  const savedDirectory = useRef(readDirectoryMemory());
  const [rows, setRows] = useState<PartyCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState(savedDirectory.current?.search || "");
  const [electionId, setElectionId] = useState(savedDirectory.current?.electionId || "");
  const [electionTypeId, setElectionTypeId] = useState(savedDirectory.current?.electionTypeId || "");
  const [statusFilter, setStatusFilter] = useState(savedDirectory.current?.statusFilter || "");
  const [page, setPage] = useState(savedDirectory.current?.page || 1);
  const [selected, setSelected] = useState<PartyCandidate | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<PartyCandidate | null>(null);
  const [resendId, setResendId] = useState<string | null>(null);
  const [openHalqas, setOpenHalqas] = useState<Set<string>>(() => new Set());
  const [agents, setAgents] = useState<AgentAssignment[]>([]);
  const [agentsError, setAgentsError] = useState("");
  const [agentsLoading, setAgentsLoading] = useState(false);
  const routeSelection = useRef(selectedId);

  useEffect(() => {
    const memory = savedDirectory.current;
    if (!memory) return;
    sessionStorage.setItem(DIRECTORY_MEMORY_KEY, JSON.stringify({ ...memory, restore: false }));
    const frame = window.requestAnimationFrame(() => window.scrollTo(0, memory.scroll || 0));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function rememberDirectory() {
    const memory: DirectoryMemory = {
      search,
      electionId,
      electionTypeId,
      statusFilter,
      page,
      scroll: window.scrollY,
      restore: true,
    };
    sessionStorage.setItem(DIRECTORY_MEMORY_KEY, JSON.stringify(memory));
  }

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
    const previous = routeSelection.current;
    routeSelection.current = selectedId;
    if (selectedId) {
      if (!rows.length) return;
      const match = rows.find((row) => row.id === selectedId || row.user.id === selectedId) || null;
      setSelected(match);
      return;
    }
    if (previous) setSelected(null);
  }, [selectedId, rows]);

  useEffect(() => {
    if (!selected) {
      setAgents([]);
      setAgentsError("");
      return;
    }
    const contestIds = new Set(seatsOf(selected).map((seat) => seat.contestId));
    let live = true;
    setAgentsLoading(true);
    setAgentsError("");
    api
      .get("/agents/assignments")
      .then((data) => {
        if (!live) return;
        const list = (Array.isArray(data) ? data : []) as AgentAssignment[];
        setAgents(contestIds.size ? list.filter((row) => row.contest?.id && contestIds.has(row.contest.id)) : []);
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

  useEffect(() => {
    setSelected((current) => {
      if (!current) return current;
      return rows.find((row) => row.id === current.id) || current;
    });
  }, [rows]);

  const detailOpen = Boolean(selected || selectedId);
  const closeDetails = useCallback(() => {
    setSelected(null);
    if (selectedId) navigate("/party-admin/candidates");
  }, [navigate, selectedId]);

  useEffect(() => {
    if (!adding && !editing && !detailOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (adding) {
        setAdding(false);
        return;
      }
      if (editing) {
        setEditing(null);
        return;
      }
      closeDetails();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [adding, closeDetails, detailOpen, editing]);

  const elections = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      for (const seat of seatsOf(row)) map.set(seat.electionId, seat.electionTitle);
    }
    return [...map.entries()].sort((left, right) => left[1].localeCompare(right[1]));
  }, [rows]);

  const electionTypes = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      for (const seat of seatsOf(row)) {
        if (electionId && seat.electionId !== electionId) continue;
        if (seat.electionTypeId) map.set(seat.electionTypeId, seat.electionTypeName);
      }
    }
    return [...map.entries()].sort((left, right) => left[1].localeCompare(right[1]));
  }, [rows, electionId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      const seats = seatsOf(row).filter((seat) => !electionId || seat.electionId === electionId);
      if (electionId && !seats.length) return false;
      if (electionTypeId && !seats.some((seat) => seat.electionTypeId === electionTypeId)) return false;
      if (statusFilter && row.user.status !== statusFilter) return false;
      if (!q) return true;
      const hay = [row.user.fullName, row.user.email, row.user.phone, ...seatsOf(row).flatMap((seat) => [seat.name, seat.code])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, search, electionId, electionTypeId, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function applySearch(value: string) {
    setSearch(value);
    setPage(1);
  }

  function toggleHalqas(id: string) {
    setOpenHalqas((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openAdd() {
    setSelected(null);
    setAdding(true);
    if (selectedId) navigate("/party-admin/candidates");
  }

  function openDetails(row: PartyCandidate) {
    setAdding(false);
    setSelected(row);
    if (selectedId && selectedId !== row.id && selectedId !== row.user.id) {
      navigate(`/party-admin/candidates/${row.id}`);
    }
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

  const status = selected ? setupStatus(selected.user.status) : null;
  const username = selected?.user.username?.trim();
  const showUsername = Boolean(username && username.toLowerCase() !== selected?.user.email.trim().toLowerCase());
  const selectedSeats = selected ? seatsOf(selected) : [];
  const electionTitles = unique(selectedSeats.map((seat) => seat.electionTitle));
  const electionTypeNames = unique(selectedSeats.map((seat) => seat.electionTypeName));

  return (
    <section className="party-candidate-board" aria-labelledby="party-candidates-title">
      <div className="party-candidate-head">
        <div>
          <h1 id="party-candidates-title">Candidates</h1>
          <p>Candidates for {partyName}.</p>
        </div>
        <div className="party-candidate-actions">
          <button type="button" className="button secondary" onClick={load} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <button type="button" className="button primary" onClick={openAdd}>
            Add Candidate
          </button>
          <button type="button" className="button secondary" onClick={() => setImporting(true)}>
            Import PDF / Excel / CSV
          </button>
        </div>
      </div>
      <div className="party-candidate-toolbar">
        <input
          aria-label="Search candidates"
          placeholder="Search name, email, or constituency code"
          value={search}
          onChange={(e) => applySearch(e.target.value)}
        />
        <select
          aria-label="Filter by election"
          value={electionId}
          onChange={(e) => {
            setElectionId(e.target.value);
            setElectionTypeId("");
            setPage(1);
          }}
        >
          <option value="">All elections</option>
          {elections.map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by assembly"
          value={electionTypeId}
          onChange={(e) => {
            setElectionTypeId(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All assemblies</option>
          {electionTypes.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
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
          <option value="PENDING_APPROVAL">Pending approval</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="DEACTIVATED">Deactivated</option>
        </select>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {loading ? <p role="status">Loading candidates…</p> : null}
      {!loading && pageRows.length === 0 ? (
        <EmptyState
          title={error ? "Could not load candidates" : "No matching candidates"}
          body="Add a candidate or change the search and filters."
        />
      ) : null}
      {pageRows.length ? (
        <>
          <div className="party-candidate-cols" aria-hidden="true">
            <span>Candidate</span>
            <span>Election</span>
            <span>Assembly</span>
            <span>Halqas</span>
            <span>Status</span>
            <span />
          </div>
          <ul className="party-candidate-list">
            {pageRows.map((row) => {
              const rowStatus = setupStatus(row.user.status);
              const seats = seatsOf(row);
              const elections = unique(seats.map((seat) => seat.electionTitle));
              const assemblies = assembliesOf(seats);
              const open = openHalqas.has(row.id);
              const preview = seats.slice(0, 2);
              return (
                <li key={row.id} className={open ? "is-open" : undefined}>
                  <div className="party-candidate-row">
                    <div className="party-candidate-person">
                      <strong>{row.user.fullName}</strong>
                      <span title={row.user.email}>{row.user.email}</span>
                    </div>
                    <div className="party-candidate-election" title={elections.join("\n") || undefined}>
                      {elections.length ? elections.join(", ") : "No election"}
                    </div>
                    <div className="party-candidate-type">
                      {assemblies.length ? (
                        <span className="party-candidate-tags">
                          {assemblies.map((assembly) => (
                            <span key={assembly.id} className="party-candidate-tag" title={assembly.name}>
                              {assembly.code}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span>No election type</span>
                      )}
                    </div>
                    <div className="party-candidate-halqa">
                      {seats.length ? (
                        <>
                          <span className="party-candidate-tags">
                            {preview.map((seat) => (
                              <span key={seat.contestId} className="party-candidate-tag" title={halqaText(seat)}>
                                {seat.code || seat.name || "Halqa"}
                              </span>
                            ))}
                          </span>
                          {seats.length > 2 ? (
                            <button
                              type="button"
                              className="party-candidate-more"
                              aria-expanded={open}
                              onClick={() => toggleHalqas(row.id)}
                            >
                              +{seats.length - 2} more
                            </button>
                          ) : null}
                          <span className="party-candidate-count">{halqaCount(seats.length)}</span>
                        </>
                      ) : (
                        <span>No halqa</span>
                      )}
                    </div>
                    <div className="party-candidate-status">
                      <SetupBadge tone={rowStatus.tone}>{rowStatus.label}</SetupBadge>
                    </div>
                    <div className="party-candidate-row-actions">
                      <button type="button" className="icon-button" title="View Details" aria-label="View Details" onClick={() => openDetails(row)}>
                        <EyeIcon />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        title="Edit Candidate"
                        aria-label="Edit Candidate"
                        onClick={() => {
                          setSelected(null);
                          setAdding(false);
                          setEditing(row);
                        }}
                      >
                        <PencilIcon />
                      </button>
                    </div>
                  </div>
                  {open ? (
                    <div className="party-candidate-expand">
                      <span className="party-candidate-tags">
                        {seats.map((seat) => (
                          <span key={seat.contestId} className="party-candidate-tag" title={halqaText(seat)}>
                            {seat.code || seat.name || "Halqa"}
                          </span>
                        ))}
                      </span>
                      <button type="button" className="party-candidate-more" onClick={() => toggleHalqas(row.id)}>
                        Show less
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      <SetupPager page={page} pages={totalPages} total={filtered.length} onPage={(next) => setPage(next)} />

      {importing ? (
        <CandidateImport
          onClose={() => setImporting(false)}
          onImported={() => void load()}
        />
      ) : null}

      {adding ? (
        <div className="agent-drawer-layer">
          <button type="button" className="agent-drawer-scrim" aria-label="Close add candidate" onClick={() => setAdding(false)} />
          <aside className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="add-candidate-title">
            <header className="agent-drawer-head">
              <h2 id="add-candidate-title">Add Candidate</h2>
              <button type="button" className="button secondary" onClick={() => setAdding(false)}>
                Close
              </button>
            </header>
            <AddCandidateForm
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

      {editing ? (
        <div className="agent-drawer-layer">
          <button type="button" className="agent-drawer-scrim" aria-label="Close edit candidate" onClick={() => setEditing(null)} />
          <aside className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="edit-candidate-title">
            <header className="agent-drawer-head">
              <h2 id="edit-candidate-title">Edit Candidate</h2>
              <button type="button" className="button secondary" onClick={() => setEditing(null)}>
                Close
              </button>
            </header>
            <AddCandidateForm
              variant="drawer"
              notify={notify}
              candidate={editTarget(editing)}
              onCreated={() => {
                setEditing(null);
                void load();
              }}
            />
          </aside>
        </div>
      ) : null}

      {detailOpen && !adding && !editing ? (
        <div className="agent-drawer-layer">
          <button type="button" className="agent-drawer-scrim" aria-label="Close candidate details" onClick={closeDetails} />
          <aside className="agent-drawer candidate-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="candidate-detail-title">
            <header className="agent-drawer-head">
              <h2 id="candidate-detail-title">{selected?.user.fullName || "Candidate"}</h2>
              <button type="button" className="button secondary" onClick={closeDetails}>
                Close
              </button>
            </header>
            <div className="candidate-detail-body">
              {loading && !selected ? <p role="status">Loading candidate…</p> : null}
              {error && !selected ? <p role="alert">{error}</p> : null}
              {!loading && !selected ? <p>This candidate could not be found.</p> : null}
              {selected && status ? (
                <>
                  <dl>
                    <div>
                      <dt>Email</dt>
                      <dd>{selected.user.email}</dd>
                    </div>
                    <div>
                      <dt>Phone</dt>
                      <dd>{selected.user.phone || "No phone"}</dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd>
                        <SetupBadge tone={status.tone}>{status.label}</SetupBadge>
                      </dd>
                    </div>
                    <div>
                      <dt>Election</dt>
                      <dd>{stacked(electionTitles, "No election")}</dd>
                    </div>
                    <div>
                      <dt>Assembly</dt>
                      <dd>{stacked(electionTypeNames, "No assembly")}</dd>
                    </div>
                    {showUsername ? (
                      <div>
                        <dt>Username</dt>
                        <dd>{username}</dd>
                      </div>
                    ) : null}
                  </dl>
                  {selected.user.status === "INVITED" ? (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={resendId === selected.user.id}
                      onClick={() => resendCredentials(selected)}
                    >
                      {resendId === selected.user.id ? "Sending…" : "Resend credentials"}
                    </button>
                  ) : null}
                  <h3 className="candidate-halqa-heading">Assigned Halqas <span>{selectedSeats.length}</span></h3>
                  {selectedSeats.length === 0 ? <p className="candidate-detail-empty">No halqa is assigned.</p> : null}
                  {selectedSeats.length ? (
                    <ul className="candidate-halqa-list">
                      {selectedSeats.map((seat) => {
                        const assembly = assemblyLabel(seat.electionTypeName, seat.province);
                        const label = [halqaText(seat), assembly, seat.electionTitle].filter(Boolean).join(", ");
                        return (
                          <li key={seat.contestId}>
                            <Link
                              className="candidate-halqa-link"
                              to={`/party-admin/dashboard/contests/${seat.contestId}`}
                              state={{ backTo: "/party-admin/candidates" }}
                              aria-label={label}
                              title={label}
                              onClick={rememberDirectory}
                            >
                              <span className="candidate-halqa-copy">
                                <strong>{halqaText(seat)}</strong>
                                <small>{assembly}</small>
                                {seat.electionTitle ? <small>{seat.electionTitle}</small> : null}
                              </span>
                              <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                  <h3>Assigned agents</h3>
                  {agentsLoading ? <p role="status">Loading assigned agents…</p> : null}
                  {agentsError ? <p role="alert">{agentsError}</p> : null}
                  {!agentsLoading && !agentsError && agents.length === 0 ? (
                    <p className="candidate-detail-empty">No assigned agents. Assignment stays with the candidate.</p>
                  ) : null}
                  {agents.length ? (
                    <ul className="candidate-detail-agents">
                      {agents.map((agent) => {
                        const account = setupStatus(agent.user?.status || "ACTIVE");
                        const reporting = reportingLabel(agent.reportingStatus);
                        return (
                          <li key={agent.id}>
                            <strong>{agent.user?.fullName || "Agent"}</strong>
                            <p>{contactLabel(agent.user)}</p>
                            <p>{stationLabel(agent.pollingStation)}</p>
                            <p>
                              <SetupBadge tone={account.tone}>{account.label}</SetupBadge>
                              <SetupBadge tone={reporting.tone}>{reporting.label}</SetupBadge>
                            </p>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </div>
          </aside>
        </div>
      ) : null}
    </section>
  );
}
