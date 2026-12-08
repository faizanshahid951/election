import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "./api";
import { BulkImportButton } from "./BulkImportDialog";
import { useCandidateContest } from "./candidateContest";
import { watchContests } from "./liveResults";
import { EmptyState } from "./ui";

type ContestRow = {
  contestId: string;
  election: string;
  electionId: string;
  constituency: string;
  ownCandidate: string | null;
  ownVotes: number | null;
  highestOpponentVotes: number | null;
  ownVoteShare: string | null;
  voteDifference: number | null;
  status: string;
  stationsReported: number;
  totalStations: number;
  reportingProgress: number | null;
  coverageLabel?: string;
  coverageNote?: string;
  highestOpponentContestantId?: string | null;
  lastUpdated: string | null;
};

type Contestant = {
  contestantId: string;
  displayName: string | null;
  affiliation: string | null;
  partyName: string | null;
  votes: number;
  voteShare: string | null;
  isOwn: boolean;
};

type StationRow = {
  pollingStationId: string;
  stationNumber: string;
  stationName: string;
  assignedAgent: string | null;
  submittingAgent: string | null;
  submittedAt: string | null;
  submissionId: string | null;
  evidenceStatus: string;
  evidenceUploadedAt?: string | null;
  verificationStatus?: string | null;
  mismatch?: boolean;
  evidenceFiles: { id: string; submissionId?: string; createdAt?: string | null }[];
  reportingStatuses: string[];
  status: string;
  finalResultStatus?: string;
  ownVotes: number | null;
  highestOpponentVotes: number | null;
  ownVoteShare: string | null;
  voteDifference: number | null;
  voteShareDifference: string | null;
  contestants: Contestant[];
  ownCandidate: string | null;
};

const PAGE_SIZE = 8;

function formatTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function signed(value: number | null) {
  if (value === null || value === undefined) return "—";
  return value > 0 ? `+${value}` : String(value);
}

function affiliation(row: Contestant) {
  if (row.affiliation === "INDEPENDENT") return "Independent";
  return row.partyName || "Party";
}

function statusClass(status: string) {
  if (status.startsWith("Leading")) return "green";
  if (status.startsWith("Trailing")) return "amber";
  if (status.startsWith("Tied")) return "green";
  return "";
}

export function RoleResults({
  mode,
  contestId,
  stationId,
}: {
  mode: "party" | "candidate";
  contestId?: string;
  stationId?: string;
}) {
  const selection = useCandidateContest();
  const activeContestId = mode === "candidate" ? selection?.contestId || "" : contestId || "";
  const [rows, setRows] = useState<ContestRow[]>([]);
  const [stations, setStations] = useState<StationRow[]>([]);
  const [detail, setDetail] = useState<StationRow | null>(null);
  const [context, setContext] = useState<{ election?: string; constituency?: string; ownCandidate?: string | null; label?: string; coverageNote?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [election, setElection] = useState("all");
  const [sort, setSort] = useState<{ key: string; direction: "asc" | "desc" }>({ key: "constituency", direction: "asc" });
  const [page, setPage] = useState(0);
  const [evidenceUrl, setEvidenceUrl] = useState<string | null>(null);
  const [evidenceError, setEvidenceError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [form49, setForm49] = useState<{ id: string; candidateName: string; validVotes: number; position: number | null; status: string; election: { title: string }; constituency: { code: string; name: string }; organization: { code: string } }[]>([]);

  useEffect(() => {
    let live = true;
    const load = async () => {
      setLoading(true);
      try {
        if (mode === "party" && !activeContestId) {
          const [data, imported] = await Promise.all([
            api.get("/results/comparison/constituencies"),
            api.get("/imports/results"),
          ]);
          if (!live) return;
          setRows(data.rows || []);
          setForm49(imported || []);
          setContext({ label: data.label });
        } else if (activeContestId && stationId) {
          const data = await api.get(`/results/comparison/contests/${activeContestId}/stations/${stationId}`);
          if (!live) return;
          setDetail(data);
          setContext({ election: data.election, constituency: data.constituency, ownCandidate: data.ownCandidate, label: data.label });
        } else if (activeContestId) {
          const data = await api.get(`/results/comparison/contests/${activeContestId}/stations`);
          if (!live) return;
          setStations(data.stations || []);
          setContext({ election: data.election, constituency: data.constituency, ownCandidate: data.ownCandidate, label: data.label, coverageNote: data.coverage?.coverageNote });
        }
        if (live) setError("");
      } catch (err) {
        if (!live) return;
        setError(err instanceof Error ? err.message : "Results could not be loaded.");
      } finally {
        if (live) setLoading(false);
      }
    };
    let stop = () => {};
    void load();
    const watched = activeContestId ? [activeContestId] : [];
    if (watched.length) stop = watchContests(watched, () => { void load(); });
    return () => {
      live = false;
      stop();
    };
  }, [mode, activeContestId, stationId, reloadKey]);

  useEffect(() => {
    if (mode !== "party" || activeContestId || !rows.length) return undefined;
    return watchContests(rows.map((row) => row.contestId), () => {
      api.get("/results/comparison/constituencies").then((data) => setRows(data.rows || [])).catch(() => undefined);
    });
  }, [mode, activeContestId, rows.map((row) => row.contestId).join(",")]);

  useEffect(() => {
    setPage(0);
    setSort({ key: mode === "party" && !activeContestId ? "constituency" : "stationNumber", direction: "asc" });
  }, [mode, activeContestId, stationId]);

  useEffect(() => {
    setPage(0);
  }, [search, status, election, sort.key, sort.direction]);

  useEffect(() => () => {
    if (evidenceUrl) URL.revokeObjectURL(evidenceUrl);
  }, [evidenceUrl]);

  const elections = useMemo(() => [...new Set(rows.map((row) => row.election))], [rows]);
  const source = mode === "party" && !activeContestId ? rows : stations;
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    const list = (source as (ContestRow | StationRow)[]).filter((row) => {
      if (status !== "all" && !row.status.startsWith(status)) return false;
      if ("election" in row && election !== "all" && row.election !== election) return false;
      if (!query) return true;
      const haystack = "constituency" in row
        ? `${row.election} ${row.constituency} ${row.ownCandidate || ""}`
        : `${row.stationNumber} ${row.stationName} ${row.assignedAgent || row.submittingAgent || ""}`;
      return haystack.toLowerCase().includes(query);
    });
    const direction = sort.direction === "asc" ? 1 : -1;
    return [...list].sort((left, right) => {
      const a = (left as Record<string, unknown>)[sort.key];
      const b = (right as Record<string, unknown>)[sort.key];
      if (typeof a === "number" && typeof b === "number") return (a - b) * direction;
      return String(a ?? "").localeCompare(String(b ?? "")) * direction;
    });
  }, [source, search, status, election, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  function toggleSort(key: string) {
    setSort((current) => current.key === key ? { key, direction: current.direction === "asc" ? "desc" : "asc" } : { key, direction: "asc" });
  }

  function closeEvidence() {
    if (evidenceUrl) URL.revokeObjectURL(evidenceUrl);
    setEvidenceUrl(null);
  }

  async function openEvidence(submissionId: string, evidenceId: string) {
    setEvidenceError("");
    try {
      const res = await api.file(`/agents/results/${submissionId}/evidence/${evidenceId}`);
      if (!res.ok) throw new Error("Form-45 evidence could not be opened.");
      const blob = await res.blob();
      if (evidenceUrl) URL.revokeObjectURL(evidenceUrl);
      setEvidenceUrl(URL.createObjectURL(blob));
    } catch (err) {
      setEvidenceError(err instanceof Error ? err.message : "Form-45 evidence could not be opened.");
    }
  }

  const title = mode === "party" && !activeContestId
    ? "Constituency results"
    : stationId
      ? "Polling station result"
      : "Polling station results";

  return (
    <section className="role-results">
      <header className="candidate-results-head">
        <div className="import-actions">
          <h1>{title}</h1>
          {mode === "party" && !activeContestId ? <BulkImportButton module="results" onImported={() => setReloadKey((current) => current + 1)} /> : null}
        </div>
        <p className="party-reported-label">{context?.label || "Party-Reported Station Result"}</p>
        <p>Accepted final station counts for your authorized party. These are not officially certified results.</p>
        {mode === "party" && !activeContestId ? <p>Reporting coverage counts polling stations registered for each halqa. It is not verified full constituency coverage.</p> : null}
        {context?.coverageNote ? <p>{context.coverageNote}</p> : null}
        {context?.election ? <p>{context.election} · {context.constituency}</p> : null}
      </header>
      {mode === "party" && !activeContestId && form49.length ? (
        <div className="bulk-preview-wrap">
          <table className="bulk-preview">
            <thead>
              <tr>
                <th>Election</th>
                <th>Constituency</th>
                <th>Candidate</th>
                <th>Party</th>
                <th>Valid votes</th>
                <th>Position</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {form49.map((row) => (
                <tr key={row.id}>
                  <td>{row.election.title}</td>
                  <td>{row.constituency.code} · {row.constituency.name}</td>
                  <td>{row.candidateName}</td>
                  <td>{row.organization.code}</td>
                  <td>{row.validVotes}</td>
                  <td>{row.position ?? "—"}</td>
                  <td>{row.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {mode === "party" && activeContestId ? <Link className="button secondary" to={stationId ? `/party-admin/results/contests/${activeContestId}` : "/party-admin/results"}>Back</Link> : null}
      {mode === "candidate" && stationId ? <Link className="button secondary" to="/candidate/results">Back</Link> : null}
      {loading ? <p className="role-results-status" role="status">Loading authorized results…</p> : null}
      {error ? (
        <div className="role-results-status is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="button secondary" onClick={() => setReloadKey((current) => current + 1)}>Try again</button>
        </div>
      ) : null}
      {!loading && !error && !stationId ? (
        <>
          <div className="candidate-results-filters">
            <label>
              <span>Search</span>
              <input aria-label="Search results" placeholder={mode === "party" && !activeContestId ? "Election, halqa, or candidate" : "Station number, name, or agent"} value={search} onChange={(event) => setSearch(event.target.value)} />
            </label>
            <label>
              <span>Standing</span>
              <select aria-label="Reporting status" value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="all">All standings</option>
                <option value="Leading">Leading in Reported Votes</option>
                <option value="Trailing">Trailing in Reported Votes</option>
                <option value="Tied">Tied in Reported Votes</option>
                <option value="Pending">Pending</option>
                <option value="Incomplete">Incomplete</option>
              </select>
            </label>
            {mode === "party" && !activeContestId ? (
              <label>
                <span>Election</span>
                <select aria-label="Election filter" value={election} onChange={(event) => setElection(event.target.value)}>
                  <option value="all">All elections</option>
                  {elections.map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
            ) : null}
          </div>
          {!visible.length ? <EmptyState title="No matching results" body="Accepted final station results for your party will appear here." /> : (
            <div className="sa-table-wrap role-results-table">
              <table className="sa-table">
                <thead>
                  {mode === "party" && !activeContestId ? (
                    <tr>
                      {[["election", "Election"], ["constituency", "Constituency / Halqa"], ["ownCandidate", "Own Party Candidate"], ["ownVotes", "Own Candidate Reported Votes"], ["highestOpponentVotes", "Highest Opponent Reported Votes"], ["ownVoteShare", "Own Candidate Vote Share (%)"], ["voteDifference", "Vote Difference (+/-)"], ["status", "Standing"], ["stationsReported", "Polling Stations Reported / Total"], ["reportingProgress", "Reporting Progress (%)"], ["lastUpdated", "Last Updated"]].map(([key, label]) => (
                        <th key={key}><button type="button" onClick={() => toggleSort(key)} aria-sort={sort.key === key ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}>{label}{sort.key === key ? (sort.direction === "asc" ? " ↑" : " ↓") : ""}</button></th>
                      ))}
                      <th>View Details</th>
                    </tr>
                  ) : (
                    <tr>
                      {[["stationNumber", "Polling Station Number"], ["stationName", "Polling Station Name"], ["assignedAgent", "Assigned Polling Agent"], ["ownVotes", "Own Candidate Votes"], ["highestOpponentVotes", "Highest Opponent Votes"], ["ownVoteShare", "Own Vote Share (%)"], ["voteDifference", "Vote Difference (+/-)"], ["status", "Standing"], ["finalResultStatus", "Final Result Status"], ["evidenceStatus", "Form-45 Evidence Status"], ["submittedAt", "Last Updated"]].map(([key, label]) => (
                        <th key={key}><button type="button" onClick={() => toggleSort(key)} aria-sort={sort.key === key ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}>{label}{sort.key === key ? (sort.direction === "asc" ? " ↑" : " ↓") : ""}</button></th>
                      ))}
                      <th>View Details</th>
                    </tr>
                  )}
                </thead>
                <tbody>
                  {visible.map((row) => "constituency" in row ? (
                    <tr key={row.contestId}>
                      <td>{row.election}</td>
                      <td>{row.constituency}</td>
                      <td>{row.ownCandidate || "—"}</td>
                      <td>{row.ownVotes ?? "—"}</td>
                      <td>{row.highestOpponentVotes ?? "—"}</td>
                      <td>{row.ownVoteShare ?? "—"}</td>
                      <td>{signed(row.voteDifference)}</td>
                      <td><span className={`ops-badge ${statusClass(row.status)}`}>{row.status}</span></td>
                      <td>{row.stationsReported} / {row.totalStations}</td>
                      <td>
                        {row.reportingProgress ?? "—"}
                        <small className="role-results-coverage">{row.coverageLabel || "Registered Stations Reporting"}</small>
                      </td>
                      <td>{formatTime(row.lastUpdated)}</td>
                      <td><Link className="button secondary small" to={`/party-admin/results/contests/${row.contestId}`}>View Details</Link></td>
                    </tr>
                  ) : (
                    <tr key={row.pollingStationId}>
                      <td>{row.stationNumber}</td>
                      <td>{row.stationName}</td>
                      <td>{row.assignedAgent || "—"}</td>
                      <td>{row.ownVotes ?? "—"}</td>
                      <td>{row.highestOpponentVotes ?? "—"}</td>
                      <td>{row.ownVoteShare ?? "—"}</td>
                      <td>{signed(row.voteDifference)}</td>
                      <td><span className={`ops-badge ${statusClass(row.status)}`}>{row.status}</span></td>
                      <td>{row.finalResultStatus || "—"}</td>
                      <td>{row.evidenceStatus}</td>
                      <td>{formatTime(row.submittedAt)}</td>
                      <td>
                        <Link className="button secondary small" to={mode === "party" ? `/party-admin/results/contests/${activeContestId}/stations/${row.pollingStationId}` : `/candidate/results/${row.pollingStationId}`}>
                          View Details
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="role-results-pager">
            <button type="button" className="button secondary" disabled={page === 0} onClick={() => setPage((current) => current - 1)}>Previous</button>
            <span>Page {page + 1} of {pages}</span>
            <button type="button" className="button secondary" disabled={page + 1 >= pages} onClick={() => setPage((current) => current + 1)}>Next</button>
          </div>
        </>
      ) : null}
      {detail && stationId ? (
        <section className="role-results-detail" aria-labelledby="station-comparison-title">
          <h2 id="station-comparison-title">{detail.stationNumber} · {detail.stationName}</h2>
          <p className="party-reported-label">Party-Reported Station Result</p>
          <dl className="candidate-results-facts">
            <div><dt>Election</dt><dd>{context?.election}</dd></div>
            <div><dt>Constituency / Halqa</dt><dd>{context?.constituency}</dd></div>
            <div><dt>Own candidate</dt><dd>{detail.ownCandidate || "—"}</dd></div>
            <div><dt>Assigned polling agent</dt><dd>{detail.assignedAgent || "—"}</dd></div>
            <div><dt>Submitting agent</dt><dd>{detail.submittingAgent || "—"}</dd></div>
            <div><dt>Submitted</dt><dd>{formatTime(detail.submittedAt)}</dd></div>
            <div><dt>Result status</dt><dd>{detail.reportingStatuses.join(" · ")}</dd></div>
            <div><dt>Form-45 evidence</dt><dd>{detail.evidenceStatus}</dd></div>
            <div><dt>Evidence uploaded</dt><dd>{formatTime(detail.evidenceUploadedAt)}</dd></div>
            <div><dt>Verification</dt><dd>{detail.verificationStatus || "—"}</dd></div>
            <div><dt>Form-45 match</dt><dd>{detail.mismatch ? "Mismatch" : "No mismatch flagged"}</dd></div>
            <div><dt>Own candidate votes</dt><dd>{detail.ownVotes ?? "—"}</dd></div>
            <div><dt>Highest opponent votes</dt><dd>{detail.highestOpponentVotes ?? "—"}</dd></div>
            <div><dt>Vote difference</dt><dd>{signed(detail.voteDifference)}</dd></div>
            <div><dt>Vote-share difference</dt><dd>{detail.voteShareDifference ? `${detail.voteShareDifference} percentage points` : "Unavailable"}</dd></div>
          </dl>
          <p>This station comparison is not an official won or lost declaration.</p>
          {detail.contestants.length ? (
            <div className="sa-table-wrap">
              <table className="sa-table">
                <thead>
                  <tr>
                    <th>Contestant</th>
                    <th>Affiliation</th>
                    <th>Votes</th>
                    <th>Vote share</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.contestants.map((row) => (
                    <tr key={row.contestantId} className={row.isOwn ? "is-own" : undefined}>
                      <td>{row.displayName}{row.isOwn ? " · Your candidate" : ""}</td>
                      <td>{affiliation(row)}</td>
                      <td>{row.votes}</td>
                      <td>
                        <span className="role-results-share">{row.voteShare ?? "Unavailable"}</span>
                        {row.voteShare ? <span className="role-results-bar" style={{ width: `${Math.min(100, Number(row.voteShare))}%` }} /> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState title={detail.status} body="A complete accepted station result is not available for comparison." />}
          {evidenceError ? <p className="candidate-results-error" role="alert">{evidenceError}</p> : null}
          {detail.evidenceFiles.length ? (
            <div className="role-results-evidence-actions">
              {detail.evidenceFiles.map((file, index) => (
                <button key={file.id} type="button" className="button secondary" onClick={() => openEvidence(file.submissionId || detail.submissionId || "", file.id)}>
                  View Form-45 {detail.evidenceFiles.length > 1 ? index + 1 : ""} · {formatTime(file.createdAt)}
                </button>
              ))}
            </div>
          ) : <p>No Form-45 file is attached to this station result.</p>}
          {evidenceUrl ? (
            <div className="role-results-viewer" role="dialog" aria-label="Form-45 evidence">
              <div className="role-results-viewer-bar">
                <strong>Form-45 evidence</strong>
                <button type="button" className="button secondary" onClick={closeEvidence}>Close</button>
              </div>
              <img src={evidenceUrl} alt="Form-45 evidence" />
            </div>
          ) : null}
        </section>
      ) : null}
    </section>
  );
}
