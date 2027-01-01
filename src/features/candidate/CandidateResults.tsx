import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../shared/api/api";
import { useCandidateContest } from "./candidateContest";
import { watchContests } from "../../shared/live/liveResults";
import { EmptyState } from "../../shared/components/ui";
import { standingDisplayLabel } from "../results/standingLabels";

type EvidenceFile = { id: string; submissionId?: string; createdAt?: string | null };

type PartyStation = {
  pollingStationId: string;
  stationNumber: string;
  name: string;
  halqa?: string;
  contestId?: string;
  electionId?: string;
  electionTitle?: string;
  votes: number | null;
  agentName?: string;
  countingStatusLabel?: string;
  form45EvidenceStatus?: string;
  submittedAt?: string | null;
  submissionId?: string | null;
  evidenceFiles?: EvidenceFile[];
  reportingStatus?: string;
};

type PartyPayload = {
  label?: string;
  election?: string;
  halqa?: string;
  candidateName?: string;
  totalPartyReportedVotes?: number;
  totalStations?: number;
  stationsReported?: number;
  stationsPending?: number;
  lastReportedAt?: string | null;
  stations?: PartyStation[];
  submissionHistory?: HistoryRow[];
};

type HistoryRow = {
  submissionId?: string;
  agentName?: string;
  pollingStationId?: string;
  votesAdded?: number | null;
  submittedAt?: string;
  voteEventKind?: string;
  version?: number | null;
  status?: string;
};

type ComparisonContestant = {
  contestantId: string;
  displayName: string | null;
  affiliation: string | null;
  partyName: string | null;
  votes: number;
  isOwn?: boolean;
};

type ComparisonStation = {
  stationNumber?: string;
  stationName?: string;
  assignedAgent?: string | null;
  submittingAgent?: string | null;
  submittedAt?: string | null;
  submissionId?: string | null;
  evidenceStatus?: string;
  evidenceFiles?: EvidenceFile[];
  ownVotes?: number | null;
  highestOpponentVotes?: number | null;
  voteDifference?: number | null;
  contestants?: ComparisonContestant[];
  finalResultStatus?: string;
  status?: string | null;
};

type VoteLine = {
  contestCandidateId: string;
  votesReceived: number;
  contestCandidate?: {
    ballotNumber?: number | null;
    candidateName?: string;
    displayName?: string;
    partyName?: string | null;
    affiliation?: string | null;
  };
};

const PAGE_SIZE = 12;

function formatTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function countingTone(label?: string) {
  if (label === "Counting Completed") return "green";
  if (label === "Counting In Progress") return "amber";
  return "gray";
}

function form45Label(partyStatus?: string, reviewStatus?: string) {
  if (reviewStatus === "Verified") return "Verified";
  if (reviewStatus === "Verification Pending") return "Verification Pending";
  if (partyStatus === "Form-45 Attached" || reviewStatus === "Attached") return "Form-45 Uploaded";
  return "Form-45 Pending";
}

function eventLabel(kind?: string) {
  if (kind === "INCREMENT") return "Addition";
  if (kind === "CORRECTION") return "Correction";
  if (kind === "INITIAL") return "Initial report";
  if (!kind) return "—";
  return kind.replace(/_/g, " ");
}

function affiliation(value?: string | null, partyName?: string | null) {
  if (value === "INDEPENDENT") return "Independent";
  return partyName || "Party";
}

function countingText(label?: string) {
  if (label === "Counting Completed") return "Counting Completed";
  if (label === "Counting In Progress") return "In progress";
  return "Not started";
}

function form45Text(label: string) {
  if (label === "Form-45 Pending") return "Not attached";
  if (label === "Form-45 Uploaded") return "Attached";
  return label;
}

function standingKind(status?: string | null) {
  if (!status) return "";
  if (status.startsWith("Leading")) return "leading";
  if (status.startsWith("Trailing")) return "trailing";
  if (status.startsWith("Tied")) return "tied";
  if (/discrep|disput/i.test(status)) return "disputed";
  if (status.startsWith("Not")) return "unreported";
  return "reported";
}

export function CandidateResults({ stationId }: { stationId?: string }) {
  const selection = useCandidateContest();
  const contests = selection?.contests || [];
  const contestKey = contests.map((row) => row.id).join(",");
  const [party, setParty] = useState<PartyPayload | null>(null);
  const [stations, setStations] = useState<PartyStation[]>([]);
  const [electionId, setElectionId] = useState("all");
  const [halqaId, setHalqaId] = useState("all");
  const [comparison, setComparison] = useState<ComparisonStation | null>(null);
  const [lines, setLines] = useState<VoteLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [evidenceUrl, setEvidenceUrl] = useState<string | null>(null);
  const [evidenceError, setEvidenceError] = useState("");

  const epoch = useRef(0);
  useEffect(() => {
    if (!selection?.ready) return undefined;
    let live = true;
    setParty(null);
    setComparison(null);
    setLines([]);
    const load = async (silent = false) => {
      const token = ++epoch.current;
      if (!silent) setLoading(true);
      try {
        if (!contests.length) {
          if (!live || token !== epoch.current) return;
          setStations([]);
          setParty(null);
          setError("");
          return;
        }
        const payloads = await Promise.all(
          contests.map(async (contest) => ({
            contest,
            reported: (await api.get(`/results/party-reported/contests/${contest.id}/stations`)) as PartyPayload,
          })),
        );
        if (!live || token !== epoch.current) return;
        const merged = payloads.flatMap(({ contest, reported }) =>
          (reported.stations || []).map((row) => ({
            ...row,
            contestId: contest.id,
            electionId: contest.constituency.election.id || contest.constituency.election.title,
            electionTitle: contest.constituency.election.title,
            halqa: [contest.constituency.code, contest.constituency.name, contest.constituency.electionType?.name].filter(Boolean).join(" · "),
          })),
        );
        setStations(merged);
        if (stationId) {
          const match = merged.find((row) => row.pollingStationId === stationId);
          const contest = contests.find((row) => row.id === match?.contestId);
          if (!match || !contest) throw new Error("This station is not in an assigned halqa.");
          const reported = payloads.find((row) => row.contest.id === contest.id)?.reported || null;
          setParty(reported);
          const detail = (await api.get(`/results/comparison/contests/${contest.id}/stations/${stationId}`)) as ComparisonStation;
          if (!live || token !== epoch.current) return;
          setComparison(detail);
          const submissionId = detail.submissionId || match.submissionId;
          if (submissionId) {
            const receipt = await api.get(`/agents/results/${submissionId}`);
            if (!live || token !== epoch.current) return;
            setLines(Array.isArray(receipt.voteEntries) ? receipt.voteEntries : []);
          } else {
            setLines([]);
          }
        } else {
          setParty(payloads[0]?.reported || null);
          setComparison(null);
          setLines([]);
        }
        if (live && token === epoch.current) setError("");
      } catch (err) {
        if (!live || token !== epoch.current || silent) return;
        setStations([]);
        setParty(null);
        setComparison(null);
        setLines([]);
        setError(err instanceof Error ? err.message : "Results could not be loaded.");
      } finally {
        if (live && token === epoch.current) setLoading(false);
      }
    };
    void load();
    const stop = watchContests(() => contests.map((row) => row.id), () => load(true));
    return () => {
      live = false;
      stop();
    };
  }, [selection?.ready, contestKey, stationId, reloadKey]);

  useEffect(() => setPage(0), [search, electionId, halqaId, contestKey]);
  useEffect(() => () => {
    if (evidenceUrl) URL.revokeObjectURL(evidenceUrl);
  }, [evidenceUrl]);

  const elections = useMemo(
    () => [...new Map(contests.map((row) => [row.constituency.election.id || row.constituency.election.title, row.constituency.election.title])).entries()],
    [contests],
  );
  const halqas = contests.filter((row) => electionId === "all" || (row.constituency.election.id || row.constituency.election.title) === electionId);
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return stations.filter((row) => {
      if (electionId !== "all" && row.electionId !== electionId) return false;
      if (halqaId !== "all" && row.contestId !== halqaId) return false;
      if (!query) return true;
      return `${row.stationNumber} ${row.name} ${row.agentName || ""} ${row.halqa || ""}`.toLowerCase().includes(query);
    });
  }, [stations, search, electionId, halqaId]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  const station = stations.find((row) => row.pollingStationId === stationId) || null;
  const history = (party?.submissionHistory || []).filter((row) => row.pollingStationId === stationId);
  const countingCompleted = filtered.filter((row) => row.countingStatusLabel === "Counting Completed").length;
  const form45Uploaded = filtered.filter((row) => row.form45EvidenceStatus === "Form-45 Attached").length;
  const reportedVotes = filtered.reduce((total, row) => total + (typeof row.votes === "number" ? row.votes : 0), 0);
  const stationsReported = filtered.filter((row) => row.reportingStatus === "reported" || Boolean(row.submittedAt)).length;
  const selectedHalqa = contests.find((row) => row.id === halqaId);

  const ballotById = new Map(lines.map((line) => [line.contestCandidateId, line.contestCandidate?.ballotNumber ?? null]));
  const contestants = (comparison?.contestants || []).map((row) => ({
    id: row.contestantId,
    ballot: ballotById.get(row.contestantId) ?? null,
    name: row.displayName || "Contestant",
    party: affiliation(row.affiliation, row.partyName),
    votes: row.votes,
    own: Boolean(row.isOwn),
  }));
  const storedLines = contestants.length
    ? contestants
    : lines.map((line) => ({
        id: line.contestCandidateId,
        ballot: line.contestCandidate?.ballotNumber ?? null,
        name: line.contestCandidate?.candidateName || line.contestCandidate?.displayName || "Contestant",
        party: affiliation(line.contestCandidate?.affiliation, line.contestCandidate?.partyName),
        votes: line.votesReceived,
        own: false,
      }));
  const orderedLines = [...storedLines].sort((left, right) => (left.ballot ?? 9999) - (right.ballot ?? 9999) || left.name.localeCompare(right.name));

  const evidence = station?.evidenceFiles?.length ? station.evidenceFiles : comparison?.evidenceFiles || [];
  const form45 = form45Label(station?.form45EvidenceStatus, comparison?.evidenceStatus);
  const lastAgent = station?.submittedAt ? station.agentName || comparison?.submittingAgent || null : null;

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

  const ownVotes = station?.votes ?? comparison?.ownVotes ?? null;
  const reported = Boolean(station?.submittedAt || comparison?.submittedAt);
  const assignedName = comparison?.assignedAgent || (!reported && station?.agentName && station.agentName !== "—" ? station.agentName : "");
  const sameAgent = Boolean(assignedName && lastAgent && assignedName === lastAgent);
  const standing = standingKind(comparison?.status);
  const standingLabel = standingDisplayLabel(comparison?.status?.split("·")[0]?.trim() || "");
  const maxContestantVotes = Math.max(1, ...orderedLines.map((row) => row.votes || 0));

  return (
    <section className="cand-results">
      {!stationId ? (
        <>
          <header className="cand-results-head">
            <div>
              <h1>Election Results</h1>
              <p>{party?.label || "Party-Reported Votes (Partial)"}</p>
            </div>
          </header>
          {selectedHalqa ? (
            <p className="cand-results-context">
              {selectedHalqa.constituency.election.title} · {selectedHalqa.constituency.code} · {selectedHalqa.constituency.name}
              {selectedHalqa.constituency.electionType?.name ? ` · ${selectedHalqa.constituency.electionType.name}` : ""}
            </p>
          ) : null}
        </>
      ) : null}

      {loading ? <p className="cand-results-status" role="status">Loading…</p> : null}
      {error ? (
        <div className="cand-results-status is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="button secondary" onClick={() => setReloadKey((value) => value + 1)}>
            Try again
          </button>
        </div>
      ) : null}

      {!loading && !error && !stationId ? (
        <>
          <div className="cand-results-stats">
            <article>
              <span>Own candidate reported votes</span>
              <strong>{reportedVotes}</strong>
            </article>
            <article>
              <span>Stations reported</span>
              <strong>
                {stationsReported} / {filtered.length}
              </strong>
            </article>
            <article>
              <span>Counting Completed</span>
              <strong>{countingCompleted}</strong>
            </article>
            <article>
              <span>Form-45 uploaded</span>
              <strong>{form45Uploaded}</strong>
            </article>
          </div>
          <div className="station-setup-toolbar">
            <select
              aria-label="Election"
              value={electionId}
              onChange={(event) => {
                setElectionId(event.target.value);
                setHalqaId("all");
              }}
            >
              <option value="all">All elections</option>
              {elections.map(([id, title]) => (
                <option key={id} value={id}>{title}</option>
              ))}
            </select>
            <select
              aria-label="Constituency"
              value={halqas.some((row) => row.id === halqaId) ? halqaId : "all"}
              onChange={(event) => setHalqaId(event.target.value)}
            >
              <option value="all">All Halqas</option>
              {halqas.map((row) => (
                <option key={row.id} value={row.id}>
                  {[row.constituency.code, row.constituency.name, row.constituency.electionType?.name].filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
            <input
              aria-label="Search polling stations"
              placeholder="Search station or agent"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {!visible.length ? (
            <EmptyState title="No polling stations" body="Authorized polling stations for this contest will appear here." />
          ) : (
            <div className="cand-results-table-wrap">
              <table className="cand-results-table">
                <thead>
                  <tr>
                    <th>Polling Station</th>
                    <th>Constituency / Halqa</th>
                    <th>Own Candidate Reported Votes</th>
                    <th>Last Reported By</th>
                    <th>Counting Status</th>
                    <th>Last Updated</th>
                    <th>View Details</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.pollingStationId}>
                      <td>
                        <strong>{row.stationNumber}</strong>
                        <span>{row.name}</span>
                      </td>
                      <td data-label="Constituency / Halqa">{row.halqa || "—"}</td>
                      <td className="cand-results-num" data-label="Own votes">{row.votes ?? "—"}</td>
                      <td data-label="Last reported by">{row.submittedAt ? row.agentName || "—" : "—"}</td>
                      <td data-label="Counting status">
                        <span className={`ops-badge ${countingTone(row.countingStatusLabel)}`}>{row.countingStatusLabel || "Not Started"}</span>
                      </td>
                      <td data-label="Last updated">{formatTime(row.submittedAt)}</td>
                      <td>
                        <Link className="button secondary small" to={`/candidate/results/${row.pollingStationId}`}>
                          View Details
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pages > 1 ? (
            <div className="cand-results-pager">
              <button type="button" className="button secondary" disabled={page === 0} onClick={() => setPage((current) => current - 1)}>
                Previous
              </button>
              <span>
                Page {page + 1} of {pages}
              </span>
              <button type="button" className="button secondary" disabled={page + 1 >= pages} onClick={() => setPage((current) => current + 1)}>
                Next
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      {!loading && !error && stationId ? (
        station ? (
          <article className="station-sheet" aria-labelledby="station-result-title">
            <header className="station-sheet-head">
              <div>
                <h1 id="station-result-title">{station.stationNumber}</h1>
                <p>{station.name}</p>
                {standing && standing !== "unreported" ? <span className={`cand-standing is-${standing}`}>{standingLabel}</span> : null}
              </div>
              <Link className="button secondary" to="/candidate/results">Back</Link>
            </header>
            <div className="station-sheet-status">
              {reported && ownVotes !== null ? (
                <div className="station-sheet-votes">
                  <strong>{ownVotes}</strong>
                  <span>Your votes</span>
                </div>
              ) : (
                <p className="station-sheet-empty">No report yet</p>
              )}
              <ul className="station-sheet-meta">
                <li>
                  <span>Counting</span>
                  <b>{countingText(station.countingStatusLabel)}</b>
                </li>
                <li>
                  <span>Agent</span>
                  <b>{assignedName || lastAgent || "Unassigned"}</b>
                </li>
                {lastAgent && assignedName && !sameAgent ? (
                  <li>
                    <span>Reported by</span>
                    <b>{lastAgent}</b>
                  </li>
                ) : null}
                <li>
                  <span>Form-45</span>
                  <b>{form45Text(form45)}</b>
                </li>
                {reported ? (
                  <li>
                    <span>Reported</span>
                    <b>{formatTime(station.submittedAt || comparison?.submittedAt)}</b>
                  </li>
                ) : null}
              </ul>
            </div>
            {orderedLines.length ? (
              <section className="station-sheet-block">
                <h2>Contestants</h2>
                {orderedLines.map((row) => (
                  <div className={`cand-contestant ${row.own ? "is-own" : ""}`} key={row.id}>
                    <strong>{row.name}{row.own ? <em>You</em> : null}</strong>
                    <span>{row.party}</span>
                    <b>{row.votes}</b>
                    <i style={{ width: `${Math.round((row.votes / maxContestantVotes) * 100)}%` }} />
                  </div>
                ))}
              </section>
            ) : null}
            {history.length ? (
              <section className="station-sheet-block">
                <h2>Reports</h2>
                <ul className="station-history">
                  {history.map((row) => (
                    <li key={row.submissionId || `${row.submittedAt}-${row.agentName}`}>
                      <strong>{row.agentName || "—"}</strong>
                      <span>{formatTime(row.submittedAt)}</span>
                      <b>{row.votesAdded ?? "—"}</b>
                      <em>{eventLabel(row.voteEventKind)}</em>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {evidenceError ? <p className="cand-results-status is-error" role="alert">{evidenceError}</p> : null}
            {evidence.length ? (
              <div className="cand-results-evidence">
                {evidence.map((file, index) => (
                  <button key={file.id} type="button" className="button secondary" onClick={() => openEvidence(file.submissionId || station.submissionId || "", file.id)}>
                    View Form-45{evidence.length > 1 ? ` ${index + 1}` : ""}
                  </button>
                ))}
              </div>
            ) : null}
            {evidenceUrl ? (
              <div className="role-results-viewer" role="dialog" aria-label="Form-45 evidence">
                <div className="role-results-viewer-bar">
                  <strong>Form-45</strong>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => {
                      URL.revokeObjectURL(evidenceUrl);
                      setEvidenceUrl(null);
                    }}
                  >
                    Close
                  </button>
                </div>
                <img src={evidenceUrl} alt="Form-45" />
              </div>
            ) : null}
          </article>
        ) : (
          <EmptyState title="Station not available" body="This polling station is not in your contest." />
        )
      ) : null}
    </section>
  );
}
