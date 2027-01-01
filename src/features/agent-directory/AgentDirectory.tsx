import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, authStorage } from "../../shared/api/api";
import { agentPhoneError } from "./phoneNumber";
import { compareStationNumbers } from "../registry/stationFilters";
import { useCandidateContest } from "../candidate/candidateContest";
import { AddAgentForm } from "./AddAgentForm";
import { EmptyState } from "../../shared/components/ui";
import { useShell } from "../../app/layout/shellContext";
import { pageDir } from "../../shared/language/uiText";
import { fill, sharedText } from "../../shared/language/sharedLabels";
import { agentDirectoryText, agentPhoneMessage, agentStatusLabel } from "./agentDirectoryLabels";
import { useDialogFocus } from "../../shared/a11y/useDialogFocus";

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

function setupStatus(status: string, language: "EN" | "UR") {
  const label = agentStatusLabel(status, language);
  if (status === "INVITED" || status === "PENDING_APPROVAL") return { label, tone: "amber" };
  if (status === "ACTIVE") return { label, tone: "green" };
  if (status === "SUSPENDED" || status === "DEACTIVATED") return { label, tone: "red" };
  return { label, tone: "gray" };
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
}: {
  notify: (msg: string) => void;
  selectedId?: string;
}) {
  const navigate = useNavigate();
  const user = authStorage.getUser();
  const selection = useCandidateContest();
  const { language } = useShell();
  const text = agentDirectoryText(language);
  const shared = sharedText(language);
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
  const addDrawerRef = useRef<HTMLElement>(null);
  const [addingBusy, setAddingBusy] = useState(false);
  useDialogFocus({ open: adding, containerRef: addDrawerRef, onClose: () => setAdding(false), canClose: !addingBusy });

  const load = async (requested = "") => {
    if (user?.role === "CANDIDATE" && !selection?.ready) return;
    try {
      setLoading(true);
      setError("");
      const data = await api.get(requested ? `/agents/assignments?contestId=${encodeURIComponent(requested)}` : "/agents/assignments");
      setRows(Array.isArray(data) ? data.filter((row: AgentRow) => !requested || row.contest?.id === requested || String(row.id).startsWith("unassigned:")) : []);
    } catch (err: unknown) {
      setRows([]);
      setError(err instanceof Error ? err.message : text.loadFailedFallback);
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
    if (!selection?.ready || !selection.contests.length) return undefined;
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
  }, [selection?.ready, contestKey]);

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
      if (electionId !== "all" && row.contest?.id && !allowed.has(row.contest.id) && !row.id.startsWith("unassigned:")) return false;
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
  }, [rows, search, statusFilter, electionId, halqas]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const detailBase = "/candidate/agents";
  async function resendCredentials(row: AgentRow) {
    try {
      setResendId(row.user.id);
      const rowContest = row.contest?.id || "";
      const res = await api.post(`/agents/${row.user.id}/resend-credentials${rowContest ? `?contestId=${encodeURIComponent(rowContest)}` : ""}`);
      notify(res.message || text.credentialsEmailed);
      await load();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : text.resendFailed);
    } finally {
      setResendId(null);
    }
  }

  async function saveContact(event: FormEvent, userId: string) {
    event.preventDefault();
    if (!contactEdit || contactEdit.userId !== userId) return;
    const problem = agentPhoneError(contactEdit.phone);
    if (problem) {
      setContactEdit({ ...contactEdit, error: agentPhoneMessage(problem, language) });
      return;
    }
    try {
      setSavingContact(true);
      const res = await api.patch(`/agents/${userId}/contact`, { phone: contactEdit.phone.trim() });
      notify(res.message || text.phoneSaved);
      setContactEdit(null);
      await load(user?.role === "CANDIDATE" && halqaId !== "all" ? halqaId : "");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : text.phoneSaveFailed;
      setContactEdit((current) => (current && current.userId === userId ? { ...current, error: message } : current));
      notify(message);
    } finally {
      setSavingContact(false);
    }
  }

  async function runAssignment(action: () => Promise<void>, success: string) {
    try {
      setBusy(true);
      await action();
      notify(success);
      await load();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : text.assignmentFailed);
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
    }, assigned ? text.stationUpdated : text.agentAssigned);
  }

  function removeStation(row: AgentRow) {
    if (row.id.startsWith("unassigned:")) return;
    if (!window.confirm(fill(text.removeConfirm, { name: row.user?.fullName || text.thisAgent }))) return;
    const base = row.contest?.id ? `/polling/contests/${encodeURIComponent(row.contest.id)}` : "";
    if (!base) return;
    void runAssignment(
      () => api.file(`${base}/assignments/${row.id}`, { method: "DELETE" }).then(() => undefined),
      text.agentRemoved,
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
        {shared.previous}
      </button>
      <span>
        {fill(shared.pageOf, { page, pages: totalPages, total: filtered.length })}
      </span>
      <button type="button" className="button secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
        {shared.next}
      </button>
    </div>
  );

  return (
    <section className="agent-directory" dir={pageDir(language)}>
      <header className="agent-directory-head">
        <div>
          <h1>{text.title}</h1>
        </div>
        <div className="agent-directory-head-actions">
          <button type="button" className="button primary agent-directory-add" onClick={() => setAdding(true)}>
            {text.add}
          </button>
        </div>
      </header>

      <div className="agent-directory-toolbar">
        <div className="agent-directory-field">
          <select
            aria-label={text.election}
            value={electionId}
            onChange={(event) => {
              setElectionId(event.target.value);
              setHalqaId("all");
              setPage(1);
            }}
          >
            <option value="all">{text.allElections}</option>
            {elections.map(([id, title]) => (
              <option key={id} value={id}>{title}</option>
            ))}
          </select>
        </div>
        <div className="agent-directory-field">
          <select
            aria-label={text.constituency}
            value={halqas.some((row) => row.id === halqaId) ? halqaId : "all"}
            onChange={(event) => {
              setHalqaId(event.target.value);
              setPage(1);
            }}
          >
            <option value="all">{text.allHalqas}</option>
            {halqas.map((row) => (
              <option key={row.id} value={row.id}>
                {[row.constituency.code, row.constituency.name, row.constituency.electionType?.name].filter(Boolean).join(" · ")}
              </option>
            ))}
          </select>
        </div>
        <div className="agent-directory-field agent-directory-field-search">
          <input
            aria-label={text.search}
            placeholder={text.searchPlaceholder}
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
            aria-label={text.filterStatus}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{text.allStatuses}</option>
            <option value="INVITED">{text.pendingSetup}</option>
            <option value="ACTIVE">{text.active}</option>
            <option value="SUSPENDED">{text.suspended}</option>
          </select>
        </div>
      </div>

      {error ? <p className="agent-directory-alert" role="alert">{error}</p> : null}

      {loading && pageRows.length === 0 ? (
        <div className="agent-directory-loading" role="status" aria-label={text.loading}>
          <span className="agent-directory-spinner" />
        </div>
      ) : null}
      {!loading && pageRows.length === 0 ? (
        <div className="agent-directory-empty">
          <EmptyState
            title={error ? text.loadFailed : text.empty}
            body={text.emptyBody}
          />
        </div>
      ) : null}
      {pageRows.length > 0 ? (
        <ul className="agent-directory-list">
          {pageRows.map((row) => {
            const status = setupStatus(row.user?.status || "", language);
            const assignedStation = stationLabel(row.pollingStation);
            const halqa = row.halqa || "—";
            const showResend = row.user?.status === "INVITED";
            const showRemove = Boolean(row.pollingStation) && !row.id.startsWith("unassigned:");
            const showEdit = Boolean(row.user?.id);
            const showAside = Boolean(row.user?.status) || showResend || showRemove || showEdit;
            const editingContact = showEdit && contactEdit?.userId === row.user.id;
            return (
              <li key={row.id} className={`agent-directory-card${showAside ? " has-aside" : ""}${selected?.id === row.id ? " is-selected" : ""}`}>
                <div className="agent-directory-person">
                  <span className="agent-directory-avatar" aria-hidden="true">{initials(row.user?.fullName || "")}</span>
                  <div className="agent-directory-identity">
                    <button type="button" className="agent-directory-name" onClick={() => openDetails(row)}>
                      {row.user?.fullName}
                    </button>
                    <span className="agent-directory-email" title={row.user?.email || undefined} dir="ltr">{row.user?.email}</span>
                    <span className={`agent-directory-phone${row.user?.phone ? "" : " is-missing"}`} title={row.user?.phone || text.notProvided} dir={row.user?.phone ? "ltr" : undefined}>
                      {row.user?.phone || text.notProvided}
                    </span>
                    {editingContact ? (
                      <form className="agent-directory-contact-edit" onSubmit={(event) => saveContact(event, row.user.id)}>
                        <label>
                          <span>{text.phone}</span>
                          <input
                            type="tel"
                            value={contactEdit?.phone || ""}
                            onChange={(event) => setContactEdit({ userId: row.user.id, phone: event.target.value, error: "" })}
                            placeholder="03XX XXXXXXX"
                            autoComplete="tel"
                            inputMode="tel"
                            dir="ltr"
                          />
                        </label>
                        <small className="agent-phone-hint">{text.phoneHint}</small>
                        {contactEdit?.error ? <p className="form-note" role="alert">{contactEdit.error}</p> : null}
                        <div className="agent-directory-contact-actions">
                          <button type="submit" className="button primary small" disabled={savingContact}>
                            {savingContact ? text.saving : text.save}
                          </button>
                          <button type="button" className="agent-directory-text" disabled={savingContact} onClick={() => setContactEdit(null)}>
                            {text.cancel}
                          </button>
                        </div>
                      </form>
                    ) : null}
                  </div>
                </div>
                <div className="agent-directory-station">
                  <span className="agent-directory-label">{text.station}</span>
                  <div className="agent-directory-station-control">
                    <select
                      className="agent-directory-station-select"
                      aria-label={fill(text.stationFor, { name: row.user?.fullName || text.agent })}
                      title={assignedStation || text.assignStation}
                      value={row.pollingStation?.id || ""}
                      disabled={busy || !stations.some((station) => station.contestId === row.contest?.id)}
                      onChange={(event) => saveStation(row, event.target.value)}
                    >
                      {row.pollingStation ? null : <option value="">{text.assignStation}</option>}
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
                </div>
                <div className="agent-directory-halqa">
                  <span className="agent-directory-label">{text.constituencyHalqa}</span>
                  <span className={`agent-directory-halqa-text${row.halqa ? "" : " is-empty"}`} title={row.halqa || undefined}>{halqa}</span>
                </div>
                {showAside ? (
                  <div className="agent-directory-aside">
                    <div className="agent-directory-badges">
                      {row.user?.status ? <span className={`agent-directory-pill is-${status.tone}`}>{status.label}</span> : null}
                    </div>
                    {showResend || showRemove || showEdit ? (
                      <div className="agent-directory-row-actions">
                        {showResend ? (
                          <button
                            type="button"
                            className="button secondary small agent-directory-action"
                            disabled={resendId === row.user.id}
                            onClick={() => resendCredentials(row)}
                          >
                            {resendId === row.user.id ? text.sending : text.resend}
                          </button>
                        ) : null}
                        {showRemove ? (
                          <button type="button" className="button secondary small agent-directory-action is-danger" disabled={busy} onClick={() => removeStation(row)}>
                            {text.remove}
                          </button>
                        ) : null}
                        {showEdit ? (
                          <button
                            type="button"
                            className="button secondary small agent-directory-action"
                            onClick={() => setContactEdit({ userId: row.user.id, phone: row.user.phone || "", error: "" })}
                          >
                            {text.editContact}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {totalPages > 1 ? pager : null}

      {selected ? (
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
              {text.close}
            </button>
          </div>
          {selectedHistory.length === 0 ? (
            <p>{text.noSubmissions}</p>
          ) : (
            <table className="agent-directory-history-table">
              <thead>
                <tr>
                  <th>{text.station}</th>
                  <th>{text.added}</th>
                  <th>{text.total}</th>
                  <th>{text.when}</th>
                </tr>
              </thead>
              <tbody>
                {selectedHistory.map((row, index) => (
                  <tr key={row.submissionId || `${row.submittedAt}-${index}`}>
                    <td dir="ltr">{row.pollingStation || "—"}</td>
                    <td dir="ltr">{row.votesAdded ?? "—"}</td>
                    <td dir="ltr">{row.stationTotal ?? "—"}</td>
                    <td dir="ltr">{formatTime(row.submittedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : null}

      {adding ? (
        <div className="agent-drawer-layer">
          <button type="button" className="agent-drawer-scrim" aria-label={text.closeAdd} onClick={() => { if (!addingBusy) setAdding(false); }} />
          <aside ref={addDrawerRef} className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="add-agent-title" dir={pageDir(language)}>
            <header className="agent-drawer-head">
              <h2 id="add-agent-title">{text.add}</h2>
              <button type="button" className="agent-directory-text" onClick={() => setAdding(false)} disabled={addingBusy}>
                {text.close}
              </button>
            </header>
            <AddAgentForm
              variant="drawer"
              notify={notify}
              onBusyChange={setAddingBusy}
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
