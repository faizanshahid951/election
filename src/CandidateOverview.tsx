import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, authStorage } from "./api";
import { watchContests } from "./liveResults";

type StationRow = {
  pollingStationId: string;
  stationNumber: string;
  name: string;
  halqa: string;
  votes: number | null;
  agentName: string;
  countingStatusLabel: string;
  form45EvidenceStatus: string;
  verificationStatus?: string | null;
  verificationStatusLabel?: string | null;
  submittedAt: string | null;
  submissionId: string | null;
  reportingStatus: "reported" | "pending";
};

type Dashboard = {
  label: string;
  election: string;
  constituency: { code: string; name: string };
  contestId: string;
  totalPartyReportedVotes: number;
  totalPollingStations: number;
  stationsReported: number;
  stationsPending: number;
  reportingProgressPercent: number;
  lastReportedAt: string | null;
  stations: StationRow[];
};

type Standing = {
  pollingStationId: string;
  status: string;
  ownVotes: number | null;
  mismatch: boolean;
  reportingStatuses?: string[];
  assignedAgent?: string | null;
};

type ContestantLine = {
  contestCandidateId: string;
  name: string;
  party: string;
  votes: number | null;
  ballotNumber?: number | null;
  symbol?: string | null;
  isOwn?: boolean;
};

type TileKind = "leading" | "trailing" | "tied" | "unreported" | "disputed" | "reported";

const KIND_LABEL: Record<TileKind, string> = {
  leading: "Leading",
  trailing: "Trailing",
  tied: "Tied",
  unreported: "Not reported",
  disputed: "Disputed",
  reported: "Reported",
};

function formatTime(value?: string | null) {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function stationSort(left: string, right: string) {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
}

function classify(station: StationRow, standing?: Standing): TileKind {
  const disputed =
    station.verificationStatus === "DISPUTED" ||
    Boolean(standing?.mismatch) ||
    Boolean(standing?.reportingStatuses?.includes("Discrepancy Flagged"));
  if (disputed && (station.reportingStatus === "reported" || standing?.ownVotes !== null)) return "disputed";
  const status = standing?.status || "";
  if (status.startsWith("Leading")) return "leading";
  if (status.startsWith("Trailing")) return "trailing";
  if (status.startsWith("Tied")) return "tied";
  if (station.reportingStatus === "reported" || station.votes !== null) return "reported";
  return "unreported";
}

function tileVotes(station: StationRow, standing: Standing | undefined, kind: TileKind) {
  if (kind === "unreported") return null;
  if (station.votes !== null && station.votes !== undefined) return station.votes;
  if (kind === "leading" || kind === "trailing" || kind === "tied") return standing?.ownVotes ?? null;
  return null;
}

export function CandidateOverview() {
  const user = authStorage.getUser();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [standings, setStandings] = useState<Standing[]>([]);
  const [error, setError] = useState("");
  const [stale, setStale] = useState("");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | TileKind>("all");
  const [selectedId, setSelectedId] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState<{ contestants: ContestantLine[]; assignedAgent: string | null; reportingState: string } | null>(null);
  const [detailError, setDetailError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const inflight = useRef(false);
  const queued = useRef(false);
  const hasData = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (inflight.current) {
        queued.current = true;
        return;
      }
      inflight.current = true;
      try {
        const data = (await api.get("/results/party-reported/candidate")) as Dashboard & { contestCandidateId?: string };
        if (cancelled) return;
        let nextStandings: Standing[] = [];
        try {
          const comparison = await api.get(`/results/comparison/contests/${data.contestId}/stations`);
          nextStandings = Array.isArray(comparison?.stations) ? comparison.stations : [];
        } catch {
          nextStandings = [];
        }
        if (cancelled) return;
        hasData.current = true;
        setDashboard(data);
        setStandings(nextStandings);
        setUpdatedAt(new Date().toISOString());
        setError("");
        setStale("");
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Authorized results could not be loaded.";
        if (hasData.current) setStale(message);
        else setError(message);
      } finally {
        inflight.current = false;
        if (queued.current && !cancelled) {
          queued.current = false;
          void load();
        }
      }
    };
    void load();
    const contest = user?.candidateProfile?.assignedContestId;
    const stopWatch = contest ? watchContests([contest], () => void load()) : undefined;
    const interval = window.setInterval(() => void load(), 20000);
    return () => {
      cancelled = true;
      stopWatch?.();
      window.clearInterval(interval);
    };
  }, [user?.candidateProfile?.assignedContestId, refreshKey]);

  const standingById = useMemo(() => new Map(standings.map((row) => [row.pollingStationId, row])), [standings]);
  const stations = useMemo(
    () => [...(dashboard?.stations || [])].sort((left, right) => stationSort(left.stationNumber, right.stationNumber)),
    [dashboard],
  );
  const classified = useMemo(
    () =>
      stations.map((station) => {
        const standing = standingById.get(station.pollingStationId);
        const kind = classify(station, standing);
        return { station, standing, kind, votes: tileVotes(station, standing, kind) };
      }),
    [stations, standingById],
  );
  const counts = useMemo(() => {
    const tally: Record<TileKind, number> = { leading: 0, trailing: 0, tied: 0, unreported: 0, disputed: 0, reported: 0 };
    classified.forEach((row) => {
      tally[row.kind] += 1;
    });
    return tally;
  }, [classified]);
  const visible = classified.filter((row) => {
    const needle = query.trim().toLowerCase();
    const matchesQuery =
      !needle || row.station.stationNumber.toLowerCase().includes(needle) || row.station.name.toLowerCase().includes(needle);
    return matchesQuery && (filter === "all" || row.kind === filter);
  });
  const selected = classified.find((row) => row.station.pollingStationId === selectedId) || null;
  const countingCompleted = stations.filter((station) => station.countingStatusLabel === "Counting Completed").length;
  const totalStations = dashboard?.totalPollingStations ?? 0;
  const coverage = totalStations > 0 ? dashboard?.reportingProgressPercent ?? 0 : 0;

  useEffect(() => {
    if (!selected || !dashboard) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailError("");
    api
      .get(`/results/comparison/contests/${dashboard.contestId}/stations/${selected.station.pollingStationId}`)
      .then(async (data) => {
        if (cancelled) return;
        let contestants: ContestantLine[] = Array.isArray(data?.contestants)
          ? data.contestants.map((row: ContestantLine & { contestantId?: string; displayName?: string | null; partyName?: string | null; affiliation?: string | null }) => ({
              contestCandidateId: row.contestCandidateId || row.contestantId || row.name,
              name: row.name || row.displayName || "Contestant",
              party: row.party || row.partyName || row.affiliation || "Independent",
              votes: row.votes,
              isOwn: Boolean(row.isOwn),
            }))
          : [];
        if (selected.station.submissionId) {
          try {
            const receipt = await api.get(`/agents/results/${selected.station.submissionId}`);
            const entries = Array.isArray(receipt?.voteEntries) ? receipt.voteEntries : [];
            const byId = new Map(
              entries.map((entry: { contestCandidate?: { id?: string; ballotNumber?: number; electoralSymbol?: string | null }; contestCandidateId?: string }) => [
                entry.contestCandidate?.id || entry.contestCandidateId,
                entry,
              ]),
            );
            if (contestants.length === 0 && entries.length) {
              contestants = entries.map((entry: { contestCandidateId: string; votesReceived: number; contestCandidate?: { candidateName?: string; partyName?: string; affiliation?: string; ballotNumber?: number; electoralSymbol?: string | null } }) => ({
                contestCandidateId: entry.contestCandidateId,
                name: entry.contestCandidate?.candidateName || "Contestant",
                party: entry.contestCandidate?.partyName || entry.contestCandidate?.affiliation || "Independent",
                votes: entry.votesReceived,
                ballotNumber: entry.contestCandidate?.ballotNumber ?? null,
                symbol: entry.contestCandidate?.electoralSymbol || null,
              }));
            } else {
              contestants = contestants.map((row) => {
                const entry = byId.get(row.contestCandidateId) as { contestCandidate?: { ballotNumber?: number; electoralSymbol?: string | null } } | undefined;
                return {
                  ...row,
                  ballotNumber: entry?.contestCandidate?.ballotNumber ?? row.ballotNumber ?? null,
                  symbol: entry?.contestCandidate?.electoralSymbol || row.symbol || null,
                };
              });
            }
          } catch {
            /* comparison lines remain usable without the receipt */
          }
        }
        contestants.sort((left, right) => (left.ballotNumber ?? 999) - (right.ballotNumber ?? 999));
        if (!cancelled) {
          setDetail({
            contestants,
            assignedAgent: data?.assignedAgent || null,
            reportingState: data?.status || "",
          });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setDetail(null);
          setDetailError(err instanceof Error ? err.message : "Station details could not be loaded.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, dashboard?.contestId, selected?.station.submissionId, selected?.station.pollingStationId]);

  const maxVotes = Math.max(1, ...(detail?.contestants.map((row) => row.votes || 0) || [1]));

  return (
    <section className={`cand-command ${expanded ? "is-map-expanded" : ""}`}>
      <header className="cand-command-head">
        <h1>Overview</h1>
        <p>
          <span>{dashboard?.election || "Authorized election"}</span>
          <span>{dashboard ? `${dashboard.constituency.code} · ${dashboard.constituency.name}` : "Authorized constituency"}</span>
          <span>Updated {updatedAt ? formatTime(updatedAt) : "—"}</span>
          <span>{dashboard?.label || "Party-reported, unofficial"}</span>
        </p>
      </header>
      {error ? (
        <p className="candidate-overview-status" role="alert">{error}</p>
      ) : null}
      {stale ? (
        <p className="candidate-overview-status" role="status">Showing the last successful update. {stale}</p>
      ) : null}
      <div className="cand-kpis">
        <article><span>Total Stations</span><strong>{dashboard ? totalStations : "—"}</strong></article>
        <article><span>Stations Reported</span><strong>{dashboard ? dashboard.stationsReported : "—"}</strong></article>
        <article><span>Counting Completed</span><strong>{dashboard ? countingCompleted : "—"}</strong></article>
        <article><span>Stations Pending</span><strong>{dashboard ? dashboard.stationsPending : "—"}</strong></article>
        <article><span>Candidate Votes</span><strong>{dashboard ? dashboard.totalPartyReportedVotes : "—"}</strong></article>
        <article><span>Reporting Coverage</span><strong>{dashboard ? `${coverage}%` : "—"}</strong></article>
      </div>
      <div className="cand-stage">
      <section className="cand-map" aria-label="Polling Station Command Map">
        <header>
          <h2>Polling Station Command Map</h2>
          <div>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search station" aria-label="Search stations" />
            <select value={filter} onChange={(event) => setFilter(event.target.value as "all" | TileKind)} aria-label="Filter station status">
              <option value="all">All statuses</option>
              <option value="leading">Leading</option>
              <option value="trailing">Trailing</option>
              <option value="tied">Tied</option>
              <option value="reported">Reported</option>
              <option value="unreported">Not reported</option>
              <option value="disputed">Disputed</option>
            </select>
            <button type="button" onClick={() => setRefreshKey((value) => value + 1)}>Refresh</button>
            <button type="button" onClick={() => setExpanded((value) => !value)}>{expanded ? "Close map" : "Expand"}</button>
            <strong>{query.trim() || filter !== "all" ? `${visible.length} of ${stations.length}` : `${stations.length} stations`}</strong>
          </div>
        </header>
        <div className="cand-map-body">
          {visible.length === 0 ? (
            <p className="cand-map-empty">{stations.length === 0 ? "No polling stations are authorized for this contest." : "No stations match this search."}</p>
          ) : (
            <div className="cand-tiles" role="list">
              {visible.map((row) => (
                <button
                  key={row.station.pollingStationId}
                  type="button"
                  role="listitem"
                  className={`cand-tile is-${row.kind} ${selectedId === row.station.pollingStationId ? "is-selected" : ""}`}
                  aria-pressed={selectedId === row.station.pollingStationId}
                  aria-label={`${row.station.stationNumber} ${row.station.name}, ${KIND_LABEL[row.kind]}, ${row.votes === null ? "no votes" : `${row.votes} votes`}`}
                  onClick={() => setSelectedId(row.station.pollingStationId)}
                >
                  <span>{row.station.stationNumber}</span>
                  <small>{KIND_LABEL[row.kind]}</small>
                  <strong>{row.votes === null ? "—" : row.votes}</strong>
                </button>
              ))}
            </div>
          )}
          <aside className="cand-legend" aria-label="Station legend">
            {(["leading", "trailing", "tied", "unreported", "disputed"] as TileKind[]).map((kind) => (
              <p key={kind}><i className={`is-${kind}`} />{KIND_LABEL[kind]}<strong>{counts[kind]}</strong></p>
            ))}
            {counts.reported > 0 ? <p><i className="is-reported" />Reported<strong>{counts.reported}</strong></p> : null}
          </aside>
        </div>
      </section>
      {selected ? (
        <aside className="cand-drawer" aria-label="Polling station details">
          <header>
            <div>
              <strong>{selected.station.stationNumber}</strong>
              <span>{selected.station.name}</span>
            </div>
            <button type="button" onClick={() => setSelectedId("")} aria-label="Close station details">Close</button>
          </header>
          <section>
            <h3>Station</h3>
            <p>{dashboard?.constituency.code} · {selected.station.halqa}</p>
            <p>{KIND_LABEL[selected.kind]}</p>
            <p>{detail?.reportingState?.startsWith("Leading") || detail?.reportingState?.startsWith("Trailing") || detail?.reportingState?.startsWith("Tied") ? "Comparable reported standing" : "Provisional party-reported result"}</p>
          </section>
          <section>
            <h3>Polling agents</h3>
            <p>Assigned: {selected.station.submittedAt ? detail?.assignedAgent || "Assigned agent not returned" : selected.station.agentName === "—" ? "Unassigned" : selected.station.agentName}</p>
            <p>Last reported by: {selected.station.submittedAt ? selected.station.agentName : "—"}</p>
            <p>Latest accepted report: {formatTime(selected.station.submittedAt)}</p>
          </section>
          <section>
            <h3>Contestants</h3>
            {detailError ? <p>{detailError}</p> : null}
            {!detail ? <p>Loading contestants…</p> : null}
            {detail && detail.contestants.length === 0 ? <p>A complete contestant comparison is not available for this station.</p> : null}
            {detail?.contestants.map((row) => (
              <div className={`cand-contestant ${row.isOwn ? "is-own" : ""}`} key={row.contestCandidateId}>
                <div>
                  <strong>{row.name}</strong>
                  <span>{row.party}{row.symbol ? ` · ${row.symbol}` : ""}</span>
                </div>
                <b>{row.votes === null ? "—" : row.votes}</b>
                <i style={{ width: `${Math.round(((row.votes || 0) / maxVotes) * 100)}%` }} />
              </div>
            ))}
          </section>
          <section>
            <h3>Reporting status</h3>
            <p>Numerical report: {selected.station.reportingStatus === "reported" ? "Accepted" : "Pending"}</p>
            <p>Counting: {selected.station.countingStatusLabel}</p>
            <p>Form-45: {selected.station.form45EvidenceStatus}</p>
            <p>Verification: {selected.station.verificationStatusLabel || "Not reviewed"}</p>
            {selected.kind === "disputed" ? <p>Dispute: this station report is disputed. Vote records are unchanged.</p> : null}
          </section>
          <section>
            <h3>Form-45 evidence</h3>
            {selected.station.submissionId && selected.station.form45EvidenceStatus !== "Form-45 Pending" ? (
              <Link to={`/candidate/results/${selected.station.pollingStationId}`}>Open authorized evidence</Link>
            ) : (
              <p>Pending upload</p>
            )}
          </section>
          <Link className="button primary" to={`/candidate/results/${selected.station.pollingStationId}`}>View Full Details</Link>
        </aside>
      ) : null}
      </div>
    </section>
  );
}
