import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../shared/api/api";
import { BulkImportButton } from "../imports/BulkImportDialog";
import { alignLiveSubscriptions, watchContests } from "../../shared/live/liveResults";
import { EmptyState } from "../../shared/components/ui";
import { reportingCoverageLabel } from "../results/reportingCoverage";
import { standingDisplayLabel } from "../results/standingLabels";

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

function statusClass(status: string) {
  if (status.startsWith("Leading")) return "green";
  if (status.startsWith("Trailing")) return "amber";
  if (status.startsWith("Tied")) return "green";
  return "";
}

export function RoleResults() {
  const [rows, setRows] = useState<ContestRow[]>([]);
  const [context, setContext] = useState<{ label?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [election, setElection] = useState("all");
  const [sort, setSort] = useState<{ key: string; direction: "asc" | "desc" }>({ key: "constituency", direction: "asc" });
  const [page, setPage] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [form49, setForm49] = useState<{ id: string; candidateName: string; validVotes: number; position: number | null; status: string; election: { title: string }; constituency: { code: string; name: string }; organization: { code: string } }[]>([]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const epoch = useRef(0);
  const contestKey = rows.map((row) => row.contestId).join(",");

  useEffect(() => {
    let live = true;
    const token = ++epoch.current;
    const load = async () => {
      setLoading(true);
      try {
        const [data, imported] = await Promise.all([
          api.get("/results/comparison/constituencies"),
          api.get("/imports/results"),
        ]);
        if (!live || token !== epoch.current) return;
        setRows(data.rows || []);
        setForm49(imported || []);
        setContext({ label: data.label });
        setError("");
      } catch (err) {
        if (!live || token !== epoch.current) return;
        setError(err instanceof Error ? err.message : "Results could not be loaded.");
      } finally {
        if (live && token === epoch.current) setLoading(false);
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    return watchContests(() => rowsRef.current.map((row) => row.contestId), () => {
      const token = ++epoch.current;
      return api.get("/results/comparison/constituencies").then((data) => {
        if (token !== epoch.current) return;
        setRows(data.rows || []);
        setContext({ label: data.label });
      }).catch(() => undefined);
    });
  }, []);

  useEffect(() => {
    alignLiveSubscriptions();
  }, [contestKey]);

  useEffect(() => {
    setPage(0);
  }, [search, status, election, sort.key, sort.direction]);

  const elections = useMemo(() => [...new Set(rows.map((row) => row.election))], [rows]);
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    const list = rows.filter((row) => {
      if (status !== "all" && !row.status.startsWith(status)) return false;
      if (election !== "all" && row.election !== election) return false;
      if (!query) return true;
      return `${row.election} ${row.constituency} ${row.ownCandidate || ""}`.toLowerCase().includes(query);
    });
    const direction = sort.direction === "asc" ? 1 : -1;
    return [...list].sort((left, right) => {
      const a = (left as Record<string, unknown>)[sort.key];
      const b = (right as Record<string, unknown>)[sort.key];
      if (typeof a === "number" && typeof b === "number") return (a - b) * direction;
      return String(a ?? "").localeCompare(String(b ?? "")) * direction;
    });
  }, [rows, search, status, election, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  function toggleSort(key: string) {
    setSort((current) => current.key === key ? { key, direction: current.direction === "asc" ? "desc" : "asc" } : { key, direction: "asc" });
  }

  return (
    <section className="role-results">
      <header className="candidate-results-head">
        <div className="import-actions">
          <h1>Constituency results</h1>
          <BulkImportButton module="results" onImported={() => setReloadKey((current) => current + 1)} />
        </div>
        <p className="party-reported-label">{context?.label || "Party-Reported Station Result"}</p>
        <p>Accepted final station counts for your authorized party. These are not officially certified results.</p>
        <p>Reporting coverage counts polling stations registered for each halqa. It is not verified full constituency coverage.</p>
      </header>
      {form49.length ? (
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
      {loading ? <p className="role-results-status" role="status">Loading authorized results…</p> : null}
      {error ? (
        <div className="role-results-status is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="button secondary" onClick={() => setReloadKey((current) => current + 1)}>Try again</button>
        </div>
      ) : null}
      {!loading && !error ? (
        <>
          <div className="candidate-results-filters">
            <label>
              <span>Search</span>
              <input aria-label="Search results" placeholder="Election, halqa, or candidate" value={search} onChange={(event) => setSearch(event.target.value)} />
            </label>
            <label>
              <span>Standing</span>
              <select aria-label="Reporting status" value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="all">All standings</option>
                <option value="Leading">Ahead</option>
                <option value="Trailing">Behind</option>
                <option value="Tied">Equal</option>
                <option value="Pending">Pending</option>
                <option value="Incomplete">Incomplete</option>
              </select>
            </label>
            <label>
              <span>Election</span>
              <select aria-label="Election filter" value={election} onChange={(event) => setElection(event.target.value)}>
                <option value="all">All elections</option>
                {elections.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
          </div>
          {!visible.length ? <EmptyState title="No matching results" body="Accepted final station results for your party will appear here." /> : (
            <div className="sa-table-wrap role-results-table">
              <table className="sa-table">
                <thead>
                  <tr>
                    {[["election", "Election"], ["constituency", "Constituency / Halqa"], ["ownCandidate", "Own Party Candidate"], ["ownVotes", "Own Candidate Reported Votes"], ["highestOpponentVotes", "Highest Opponent Reported Votes"], ["ownVoteShare", "Own Candidate Vote Share (%)"], ["voteDifference", "Vote Difference (+/-)"], ["status", "Standing"], ["stationsReported", "Polling Stations Reported / Total"], ["reportingProgress", "Reporting Progress (%)"], ["lastUpdated", "Last Updated"]].map(([key, label]) => (
                      <th key={key}><button type="button" onClick={() => toggleSort(key)} aria-sort={sort.key === key ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}>{label}{sort.key === key ? (sort.direction === "asc" ? " ↑" : " ↓") : ""}</button></th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.contestId}>
                      <td>{row.election}</td>
                      <td>{row.constituency}</td>
                      <td>{row.ownCandidate || "—"}</td>
                      <td>{row.ownVotes ?? "—"}</td>
                      <td>{row.highestOpponentVotes ?? "—"}</td>
                      <td>{row.ownVoteShare ?? "—"}</td>
                      <td>{signed(row.voteDifference)}</td>
                      <td><span className={`ops-badge ${statusClass(row.status)}`}>{standingDisplayLabel(row.status)}</span></td>
                      <td>{row.stationsReported} / {row.totalStations}</td>
                      <td>
                        {reportingCoverageLabel(row.stationsReported, row.totalStations)}
                        <small className="role-results-coverage">{row.coverageLabel || "Registered Stations Reporting"}</small>
                      </td>
                      <td>{formatTime(row.lastUpdated)}</td>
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
    </section>
  );
}
