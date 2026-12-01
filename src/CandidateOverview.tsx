import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { useCandidateContest } from "./candidateContest";
import { watchContests } from "./liveResults";
import { StationDetailDrawer, type StationContestant } from "./StationDetailDrawer";
import { KIND_LABEL, classify, shareLabel, stationSort, tileVotes, type Standing, type StationRow, type TileKind } from "./stationTiles";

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

type Coverage = {
  ownVotes: number | null;
  voteDifference: number | null;
  ownVoteShare?: string | null;
  voteShareDifference?: string | null;
  status?: string;
  stationsReported?: number;
  totalStations?: number;
  highestOpponentContestantId?: string | null;
};

function percentNumber(value?: string | null) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function overallResult(coverage: Coverage | null, standings: Standing[]) {
  const ownShare = percentNumber(coverage?.ownVoteShare);
  const margin = percentNumber(coverage?.voteShareDifference);
  if (!coverage?.stationsReported || ownShare == null || margin == null || coverage.voteDifference == null) return null;
  const own = Math.round(ownShare);
  const opponent = Math.round(ownShare - margin);
  const others = Math.max(0, 100 - own - opponent);
  const total = coverage.totalStations ?? 0;
  const unknown = Math.max(0, total - coverage.stationsReported);
  const opponentId = coverage.highestOpponentContestantId;
  let opponentName = "Opponent";
  if (opponentId) {
    for (const station of standings) {
      const match = station.contestants?.find((row) => row.contestantId === opponentId && row.displayName);
      if (match?.displayName) {
        opponentName = match.displayName;
        break;
      }
    }
  }
  const status = coverage.status || "";
  const tone = status.startsWith("Leading") ? "up" : status.startsWith("Tied") ? "even" : "down";
  const gapLabel = tone === "up" ? `Ahead by ${Math.abs(coverage.voteDifference)}` : tone === "even" ? "Tied" : `Behind by ${Math.abs(coverage.voteDifference)}`;
  return { own, opponent, others, opponentName, gapLabel, tone, unknown, total };
}

export function CandidateOverview() {
  const selection = useCandidateContest();
  const contestId = selection?.contestId || "";
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [standings, setStandings] = useState<Standing[]>([]);
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [error, setError] = useState("");
  const [stale, setStale] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | TileKind>("all");
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<{ contestants: StationContestant[]; assignedAgent: string | null; reportingState: string } | null>(null);
  const [detailError, setDetailError] = useState("");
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
        const data = (await api.get(`/results/party-reported/candidate?contestId=${encodeURIComponent(contestId)}`)) as Dashboard & { contestCandidateId?: string };
        if (data.contestId !== contestId) return;
        if (cancelled) return;
        let nextStandings: Standing[] = [];
        let nextCoverage: Coverage | null = null;
        try {
          const comparison = await api.get(`/results/comparison/contests/${data.contestId}/stations`);
          nextStandings = Array.isArray(comparison?.stations) ? comparison.stations : [];
          nextCoverage = comparison?.coverage || null;
        } catch {
          nextStandings = [];
          nextCoverage = null;
        }
        if (cancelled) return;
        hasData.current = true;
        setDashboard(data);
        setStandings(nextStandings);
        setCoverage(nextCoverage);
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
    if (!contestId) return undefined;
    void load();
    const stopWatch = watchContests([contestId], () => void load());
    const interval = window.setInterval(() => void load(), 20000);
    return () => {
      cancelled = true;
      stopWatch();
      window.clearInterval(interval);
    };
  }, [contestId]);

  useEffect(() => {
    if (!selectedId) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setSelectedId("");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);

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
        const share = kind === "leading" || kind === "trailing" || kind === "tied" ? shareLabel(standing?.ownVoteShare) : null;
        return { station, standing, kind, votes: tileVotes(station, standing, kind), share };
      }),
    [stations, standingById],
  );
  const visible = classified.filter((row) => {
    const needle = query.trim().toLowerCase();
    const matchesQuery =
      !needle || row.station.stationNumber.toLowerCase().includes(needle) || row.station.name.toLowerCase().includes(needle);
    return matchesQuery && (filter === "all" || row.kind === filter);
  });
  const selected = classified.find((row) => row.station.pollingStationId === selectedId) || null;
  const totalStations = coverage?.totalStations ?? dashboard?.totalPollingStations ?? 0;
  const result = overallResult(coverage, standings);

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
        let contestants: StationContestant[] = Array.isArray(data?.contestants)
          ? data.contestants.map((row: StationContestant & { contestantId?: string; displayName?: string | null; partyName?: string | null; affiliation?: string | null }) => ({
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

  if (!selection?.ready) return <p className="cand-results-status" role="status">Loading constituency…</p>;

  return (
    <section className="cand-command" aria-label="Overview">
      {error ? (
        <p className="cand-command-status" role="alert">{error}</p>
      ) : null}
      {stale ? (
        <p className="cand-command-status" role="status">Showing the last successful update. {stale}</p>
      ) : null}
      {result ? (
        <section className="cand-race" aria-label="Overall result">
          <div className="cand-race-sides">
            <p>
              <span>You</span>
              <strong>{result.own}%</strong>
            </p>
            <p className={`cand-race-gap is-${result.tone}`}>
              <strong>{result.gapLabel}</strong>
              {result.unknown > 0 ? <span>{result.unknown} of {result.total} unknown</span> : null}
            </p>
            <p className="is-opponent">
              <span>{result.opponentName}</span>
              <strong>{result.opponent}%</strong>
            </p>
          </div>
          <div className="cand-race-bar" aria-hidden="true">
            <i className="is-you" style={{ width: `${result.own}%` }} />
            {result.others > 0 ? <i className="is-others" style={{ width: `${result.others}%` }} /> : null}
            <i className="is-opponent" style={{ width: `${result.opponent}%` }} />
          </div>
          {result.others > 0 ? <p className="cand-race-note">Others {result.others}%</p> : null}
        </section>
      ) : totalStations > 0 ? (
        <section className="cand-race" aria-label="Overall result">
          <p className="cand-race-note">{totalStations} of {totalStations} stations unknown</p>
        </section>
      ) : null}
      <div className="cand-stage">
      <section className="cand-map" aria-label="Polling stations">
        <header className="cand-board">
          <div className="cand-tools">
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
                  aria-label={`${row.station.stationNumber} ${row.station.name}, ${KIND_LABEL[row.kind]}, ${row.votes === null ? "no votes" : `${row.votes} votes`}${row.share ? `, ${row.share}` : ""}`}
                  onClick={() => setSelectedId(row.station.pollingStationId)}
                >
                  <span className="cand-tile-no">{row.station.stationNumber}</span>
                  <span className="cand-tile-name">{row.station.name}</span>
                  <strong>{row.votes === null ? "—" : row.votes}</strong>
                  <small>{row.share ? `${KIND_LABEL[row.kind]} · ${row.share}` : KIND_LABEL[row.kind]}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
      </div>
      {selected ? (
        <div className="cand-drawer-layer">
          <button type="button" className="cand-drawer-scrim" aria-label="Close station details" onClick={() => setSelectedId("")} />
          <StationDetailDrawer
            station={selected.station}
            kind={selected.kind}
            assignedAgent={detail?.assignedAgent || null}
            contestants={detail?.contestants || null}
            detailError={detailError}
            maxVotes={maxVotes}
            onClose={() => setSelectedId("")}
            detailsTo={`/candidate/results/${selected.station.pollingStationId}`}
          />
        </div>
      ) : null}
    </section>
  );
}
