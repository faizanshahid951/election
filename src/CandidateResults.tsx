import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, authStorage } from "./api";
import { watchContests } from "./liveResults";
import { EmptyState } from "./ui";

type ContestOption = {
  id: string;
  contestTitle?: string;
  constituency: { code: string; name: string; election: { title: string } };
};

type EvidenceFile = { id: string; submissionId?: string; createdAt?: string | null };

type PartyStation = {
  pollingStationId: string;
  stationNumber: string;
  name: string;
  halqa?: string;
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
  if (reviewStatus === "Reconciliation Required") return "Reconciliation Required";
  if (reviewStatus === "Verification Pending") return "Verification Pending";
  if (partyStatus === "Form-45 Attached" || reviewStatus === "Attached") return "Form-45 Uploaded";
  return "Form-45 Pending";
}

function form45Tone(label: string) {
  if (label === "Verified") return "green";
  if (label === "Reconciliation Required") return "red";
  if (label === "Form-45 Uploaded" || label === "Verification Pending") return "amber";
  return "gray";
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

export function CandidateResults({ stationId }: { stationId?: string }) {
  const user = authStorage.getUser();
  const assignedContestId = user?.candidateProfile?.assignedContestId || "";
  const [contestId, setContestId] = useState(assignedContestId);
  const [contests, setContests] = useState<ContestOption[]>([]);
  const [party, setParty] = useState<PartyPayload | null>(null);
  const [comparison, setComparison] = useState<ComparisonStation | null>(null);
  const [lines, setLines] = useState<VoteLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [evidenceUrl, setEvidenceUrl] = useState<string | null>(null);
  const [evidenceError, setEvidenceError] = useState("");

  useEffect(() => {
    let live = true;
    api
      .get("/polling/contests")
      .then((rows: ContestOption[]) => {
        if (!live) return;
        setContests(rows);
        const assigned = assignedContestId && rows.some((row) => row.id === assignedContestId) ? assignedContestId : rows[0]?.id || "";
        setContestId((current) => current || assigned);
      })
      .catch(() => {
        if (live) setContests([]);
      });
    return () => {
      live = false;
    };
  }, [assignedContestId]);

  useEffect(() => {
    if (!contestId) return undefined;
    let live = true;
    const load = async () => {
      setLoading(true);
      try {
        const reported = (await api.get(`/results/party-reported/contests/${contestId}/stations`)) as PartyPayload;
        if (!live) return;
        setParty(reported);
        if (stationId) {
          const detail = (await api.get(`/results/comparison/contests/${contestId}/stations/${stationId}`)) as ComparisonStation;
          if (!live) return;
          setComparison(detail);
          const submissionId = detail.submissionId || reported.stations?.find((row) => row.pollingStationId === stationId)?.submissionId;
          if (submissionId) {
            const receipt = await api.get(`/agents/results/${submissionId}`);
            if (!live) return;
            setLines(Array.isArray(receipt.voteEntries) ? receipt.voteEntries : []);
          } else {
            setLines([]);
          }
        } else {
          setComparison(null);
          setLines([]);
        }
        if (live) setError("");
      } catch (err) {
        if (!live) return;
        setParty(null);
        setComparison(null);
        setLines([]);
        setError(err instanceof Error ? err.message : "Results could not be loaded.");
      } finally {
        if (live) setLoading(false);
      }
    };
    void load();
    const stop = watchContests([contestId], () => {
      void load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [contestId, stationId, reloadKey]);

  useEffect(() => setPage(0), [search, contestId]);
  useEffect(() => () => {
    if (evidenceUrl) URL.revokeObjectURL(evidenceUrl);
  }, [evidenceUrl]);

  const stations = party?.stations || [];
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return stations;
    return stations.filter((row) => `${row.stationNumber} ${row.name} ${row.agentName || ""} ${row.halqa || ""}`.toLowerCase().includes(query));
  }, [stations, search]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  const station = stations.find((row) => row.pollingStationId === stationId) || null;
  const history = (party?.submissionHistory || []).filter((row) => row.pollingStationId === stationId);
  const countingCompleted = stations.filter((row) => row.countingStatusLabel === "Counting Completed").length;
  const form45Uploaded = stations.filter((row) => row.form45EvidenceStatus === "Form-45 Attached").length;
  const selectedContest = contests.find((row) => row.id === contestId);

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

  return (
    <section className="cand-results">
      <header className="cand-results-head">
        <div>
          <h1>{stationId ? "Polling station result" : "Election Results"}</h1>
          <p>{party?.label || "Party-Reported Votes (Partial)"}</p>
        </div>
        {stationId ? (
          <Link className="button secondary" to="/candidate/results">
            Back
          </Link>
        ) : null}
      </header>

      {contests.length > 1 ? (
        <label className="cand-results-select">
          Election / Halqa
          <select value={contestId} onChange={(event) => setContestId(event.target.value)}>
            {contests.map((row) => (
              <option key={row.id} value={row.id}>
                {row.constituency.election.title} · {row.constituency.code} · {row.constituency.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="cand-results-context">
          {party?.election || selectedContest?.constituency.election.title || "Election"} · {party?.halqa || (selectedContest ? `${selectedContest.constituency.code} · ${selectedContest.constituency.name}` : "Halqa")}
        </p>
      )}

      {loading ? <p className="cand-results-status" role="status">Loading authorized results…</p> : null}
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
              <strong>{party?.totalPartyReportedVotes ?? "—"}</strong>
            </article>
            <article>
              <span>Stations reported</span>
              <strong>
                {party?.stationsReported ?? 0} / {party?.totalStations ?? stations.length}
              </strong>
            </article>
            <article>
              <span>Counting completed</span>
              <strong>{countingCompleted}</strong>
            </article>
            <article>
              <span>Form-45 uploaded</span>
              <strong>{form45Uploaded}</strong>
            </article>
          </div>
          <p className="cand-results-note">
            Stations reported means a latest accepted party report exists. Counting completed is a separate station status. An uploaded Form-45 is not official certification.
          </p>
          <div className="cand-results-toolbar">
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
                      <td>{row.halqa || party?.halqa || "—"}</td>
                      <td className="cand-results-num">{row.votes ?? "—"}</td>
                      <td>{row.submittedAt ? row.agentName || "—" : "—"}</td>
                      <td>
                        <span className={`ops-badge ${countingTone(row.countingStatusLabel)}`}>{row.countingStatusLabel || "Not Started"}</span>
                      </td>
                      <td>{formatTime(row.submittedAt)}</td>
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
        </>
      ) : null}

      {!loading && !error && stationId ? (
        station ? (
          <section className="cand-results-detail" aria-labelledby="station-result-title">
            <h2 id="station-result-title">
              {station.stationNumber} · {station.name}
            </h2>
            <dl className="cand-results-facts">
              <div>
                <dt>Election</dt>
                <dd>{party?.election || "—"}</dd>
              </div>
              <div>
                <dt>Constituency / Halqa</dt>
                <dd>{station.halqa || party?.halqa || "—"}</dd>
              </div>
              <div>
                <dt>Polling station</dt>
                <dd>
                  {station.stationNumber} · {station.name}
                </dd>
              </div>
              <div>
                <dt>Latest reporting agent</dt>
                <dd>{lastAgent || "Not identified"}</dd>
              </div>
              <div>
                <dt>Counting status</dt>
                <dd>
                  <span className={`ops-badge ${countingTone(station.countingStatusLabel)}`}>{station.countingStatusLabel || "Not Started"}</span>
                </dd>
              </div>
              <div>
                <dt>Form-45 evidence</dt>
                <dd>
                  <span className={`ops-badge ${form45Tone(form45)}`}>{form45}</span>
                </dd>
              </div>
              <div>
                <dt>Last accepted submission</dt>
                <dd>{formatTime(station.submittedAt)}</dd>
              </div>
              {comparison?.assignedAgent ? (
                <div>
                  <dt>Assigned agent</dt>
                  <dd>{comparison.assignedAgent}</dd>
                </div>
              ) : null}
            </dl>
            <p className="cand-results-note">
              The latest reporting agent is the person on the newest accepted submission. Earlier votes stay with the agents who submitted them.
            </p>
            {comparison && comparison.ownVotes !== null && comparison.ownVotes !== undefined ? (
              <p className="cand-results-note">
                Station comparison: your candidate {comparison.ownVotes}, highest opponent {comparison.highestOpponentVotes ?? "—"}, difference {comparison.voteDifference ?? "—"}. This is not an official result.
              </p>
            ) : null}

            <h3>Contestant votes</h3>
            <p className="cand-results-note">Latest accepted cumulative lines for this station. Earlier additions are not added on top of these figures.</p>
            {orderedLines.length ? (
              <div className="cand-results-table-wrap">
                <table className="cand-results-table">
                  <thead>
                    <tr>
                      <th>Ballot Order</th>
                      <th>Contestant Name</th>
                      <th>Party / Independent</th>
                      <th>Cumulative Votes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderedLines.map((row) => (
                      <tr key={row.id}>
                        <td>{row.ballot ?? "—"}</td>
                        <td>{row.name}{row.own ? " · Your candidate" : ""}</td>
                        <td>{row.party}</td>
                        <td className="cand-results-num">{row.votes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No contestant lines" body="An accepted station submission with contestant vote lines is not available yet." />
            )}
            {!contestants.length && lines.length ? (
              <p className="cand-results-note">These lines are the vote entries stored on the latest accepted submission. A full published-roster comparison was not returned for this station.</p>
            ) : null}

            <h3>Submission history</h3>
            <p className="cand-results-note">Each row is one accepted report. Newly added votes are that report’s own-candidate addition, not a second copy of the station total.</p>
            {history.length ? (
              <div className="cand-results-table-wrap">
                <table className="cand-results-table">
                  <thead>
                    <tr>
                      <th>Reporting Agent</th>
                      <th>Submission time</th>
                      <th>Newly added votes</th>
                      <th>Result version</th>
                      <th>Type</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((row) => (
                      <tr key={row.submissionId || `${row.submittedAt}-${row.agentName}`}>
                        <td>{row.agentName || "—"}</td>
                        <td>{formatTime(row.submittedAt)}</td>
                        <td className="cand-results-num">{row.votesAdded ?? "—"}</td>
                        <td>{row.version ?? "—"}</td>
                        <td>{eventLabel(row.voteEventKind)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No submissions" body="Accepted party reports for this station will appear here." />
            )}

            {evidenceError ? <p className="cand-results-status is-error" role="alert">{evidenceError}</p> : null}
            {evidence.length ? (
              <div className="cand-results-evidence">
                {evidence.map((file, index) => (
                  <button key={file.id} type="button" className="button secondary" onClick={() => openEvidence(file.submissionId || station.submissionId || "", file.id)}>
                    View Form-45 {evidence.length > 1 ? index + 1 : ""} · {formatTime(file.createdAt)}
                  </button>
                ))}
              </div>
            ) : (
              <p className="cand-results-note">No Form-45 file is attached. Upload status is not verification.</p>
            )}
            {evidenceUrl ? (
              <div className="role-results-viewer" role="dialog" aria-label="Form-45 evidence">
                <div className="role-results-viewer-bar">
                  <strong>Form-45 evidence</strong>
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
                <img src={evidenceUrl} alt="Form-45 evidence" />
              </div>
            ) : null}
          </section>
        ) : (
          <EmptyState title="Station not available" body="This polling station is not in the authorized results for your contest." />
        )
      ) : null}
    </section>
  );
}
