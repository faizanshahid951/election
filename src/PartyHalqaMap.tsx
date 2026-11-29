import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "./api";
import { Icon } from "./Icon";
import { watchContests } from "./liveResults";
import { StationDetailDrawer, type StationContestant } from "./StationDetailDrawer";
import {
  KIND_LABEL,
  classify,
  shareLabel,
  stationSort,
  tileVotes,
  type Standing,
  type StationRow,
  type TileKind,
} from "./stationTiles";

export type ComparisonRow = {
  contestId: string;
  election?: string;
  electionId?: string;
  constituency?: string;
  ownCandidate?: string | null;
  ownVoteShare?: string | null;
  voteShareDifference?: string | null;
  voteDifference?: number | null;
  status?: string;
  stationsReported?: number;
  totalStations?: number;
  highestOpponentContestantId?: string | null;
};

export type PartyRow = {
  contestId: string;
  halqa?: string;
  constituencyCode?: string;
  constituencyName?: string;
  candidateName?: string;
  election?: string;
  electionId?: string;
  reportedVotes?: number | null;
  stationsReported?: number;
  totalStations?: number;
};

type SquareState = "ahead" | "behind" | "tied" | "reported" | "unreported";

type HalqaSquare = {
  contestId: string;
  electionId: string;
  election: string;
  code: string;
  halqaName: string;
  halqa: string;
  candidateName: string;
  state: SquareState;
  figure: string;
  caption: string;
  progress: string | null;
  tileKind: TileKind;
  comparison: ComparisonRow | null;
  party: PartyRow | null;
};

type PartyStation = {
  pollingStationId: string;
  stationNumber?: string;
  name?: string;
  halqa?: string;
  votes?: number | null;
  agentName?: string;
  countingStatusLabel?: string;
  form45EvidenceStatus?: string;
  verificationStatus?: string | null;
  verificationStatusLabel?: string | null;
  submittedAt?: string | null;
  submissionId?: string | null;
  reportingStatus?: string;
};

type ComparisonStation = {
  pollingStationId: string;
  stationNumber?: string;
  stationName?: string;
  name?: string;
  status?: string;
  ownVotes?: number | null;
  ownVoteShare?: string | null;
  mismatch?: boolean;
  reportingStatuses?: string[];
  assignedAgent?: string | null;
  submittingAgent?: string | null;
  submittedAt?: string | null;
  submissionId?: string | null;
  verificationStatus?: string | null;
  contestants?: { contestantId?: string; displayName?: string | null }[];
};

function asNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

function constituencyCode(party?: PartyRow, comparison?: ComparisonRow) {
  if (party?.constituencyCode) return party.constituencyCode;
  const raw = comparison?.constituency || party?.halqa || "";
  return raw.split("·")[0]?.trim() || "Halqa";
}

function constituencyName(party?: PartyRow, comparison?: ComparisonRow) {
  if (party?.constituencyName) return party.constituencyName;
  const raw = comparison?.constituency || party?.halqa || "";
  return raw.split("·")[1]?.trim() || "";
}

function fullCount(row?: ComparisonRow | null) {
  if (!row) return null;
  const reported = asNumber(row.stationsReported);
  const ownShare = asNumber(row.ownVoteShare);
  const margin = asNumber(row.voteShareDifference);
  const difference = asNumber(row.voteDifference);
  if (reported == null || reported <= 0 || ownShare == null || margin == null || difference == null) return null;
  const status = row.status || "";
  const state: "ahead" | "behind" | "tied" = status.startsWith("Leading")
    ? "ahead"
    : status.startsWith("Trailing")
      ? "behind"
      : status.startsWith("Tied")
        ? "tied"
        : difference > 0
          ? "ahead"
          : difference < 0
            ? "behind"
            : "tied";
  const own = Math.round(ownShare);
  const opponent = Math.round(ownShare - margin);
  const caption = state === "ahead" ? `Ahead by ${Math.abs(difference)}` : state === "behind" ? `Behind by ${Math.abs(difference)}` : "Tied";
  return {
    state,
    figure: `${own}%`,
    caption,
    own,
    opponent,
    others: Math.max(0, 100 - own - opponent),
    tone: state === "ahead" ? "up" : state === "tied" ? "even" : "down",
  };
}

function buildSquare(party?: PartyRow, comparison?: ComparisonRow): HalqaSquare | null {
  const contestId = party?.contestId || comparison?.contestId;
  if (!contestId) return null;
  const code = constituencyCode(party, comparison);
  const halqaName = constituencyName(party, comparison);
  const halqa = party?.halqa || comparison?.constituency || [code, halqaName].filter(Boolean).join(" · ");
  const counted = fullCount(comparison);
  const total = asNumber(comparison?.totalStations) ?? asNumber(party?.totalStations) ?? 0;
  const unknown = Math.max(0, total - (asNumber(comparison?.stationsReported) ?? 0));
  const base = {
    contestId,
    electionId: party?.electionId || comparison?.electionId || "",
    election: party?.election || comparison?.election || "Election",
    code,
    halqaName,
    halqa,
    candidateName: party?.candidateName || comparison?.ownCandidate || "Candidate",
    comparison: comparison || null,
    party: party || null,
  };
  if (counted) {
    return {
      ...base,
      state: counted.state,
      figure: counted.figure,
      caption: counted.caption,
      progress: unknown > 0 ? `${unknown} of ${total} unknown` : null,
      tileKind: counted.state === "ahead" ? "leading" : counted.state === "behind" ? "trailing" : "tied",
    };
  }
  const partyVotes = asNumber(party?.reportedVotes);
  const partyReported = asNumber(party?.stationsReported) ?? 0;
  if (party && ((partyVotes ?? 0) > 0 || partyReported > 0)) {
    const partyTotal = asNumber(party.totalStations) ?? total;
    return {
      ...base,
      state: "reported",
      figure: String(partyVotes ?? 0),
      caption: "Reported",
      progress: `${partyReported} of ${partyTotal} reported`,
      tileKind: "reported",
    };
  }
  return {
    ...base,
    state: "unreported",
    figure: "—",
    caption: "Not reported",
    progress: null,
    tileKind: "unreported",
  };
}

function drawerHeading(row: HalqaSquare) {
  const candidate = row.candidateName.trim();
  const place = row.halqaName.trim();
  const hasCandidate = candidate !== "" && candidate !== "Candidate";
  const title = hasCandidate ? candidate : place || row.code;
  const subtitle = hasCandidate ? place || row.code : place ? "" : "";
  return { title, subtitle: subtitle === title ? "" : subtitle };
}

function opponentName(opponentId: string | null | undefined, standings: Standing[]) {
  if (!opponentId) return "Opponent";
  for (const station of standings) {
    const match = station.contestants?.find((row) => row.contestantId === opponentId && row.displayName);
    if (match?.displayName) return match.displayName;
  }
  return "Opponent";
}

function toStanding(row: ComparisonStation): Standing {
  return {
    pollingStationId: row.pollingStationId,
    status: row.status || "",
    ownVotes: row.ownVotes ?? null,
    ownVoteShare: row.ownVoteShare ?? null,
    mismatch: Boolean(row.mismatch),
    reportingStatuses: row.reportingStatuses,
    assignedAgent: row.assignedAgent ?? null,
    contestants: row.contestants,
  };
}

function stationFromParty(row: PartyStation, halqa: string): StationRow {
  return {
    pollingStationId: row.pollingStationId,
    stationNumber: row.stationNumber || "",
    name: row.name || "Station",
    halqa: row.halqa || halqa,
    votes: row.votes ?? null,
    agentName: row.agentName || "—",
    countingStatusLabel: row.countingStatusLabel || "",
    form45EvidenceStatus: row.form45EvidenceStatus || "",
    verificationStatus: row.verificationStatus ?? null,
    verificationStatusLabel: row.verificationStatusLabel ?? null,
    submittedAt: row.submittedAt ?? null,
    submissionId: row.submissionId ?? null,
    reportingStatus: row.reportingStatus === "reported" ? "reported" : "pending",
  };
}

function stationFromComparison(row: ComparisonStation, halqa: string): StationRow {
  return {
    pollingStationId: row.pollingStationId,
    stationNumber: row.stationNumber || "",
    name: row.stationName || row.name || "Station",
    halqa,
    votes: null,
    agentName: row.submittingAgent || row.assignedAgent || "—",
    countingStatusLabel: "",
    form45EvidenceStatus: "",
    verificationStatus: row.verificationStatus ?? null,
    submittedAt: row.submittedAt ?? null,
    submissionId: row.submissionId ?? null,
    reportingStatus: "pending",
  };
}

export function PartyHalqaMap({
  partyRows,
  comparisonRows,
  error,
  loading,
}: {
  partyRows: PartyRow[];
  comparisonRows: ComparisonRow[];
  error: string;
  loading: boolean;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | SquareState>("all");
  const [electionId, setElectionId] = useState("all");
  const [openId, setOpenId] = useState("");
  const [openStationId, setOpenStationId] = useState("");
  const [partyStations, setPartyStations] = useState<PartyStation[] | null>(null);
  const [comparisonStations, setComparisonStations] = useState<ComparisonStation[] | null>(null);
  const [stationsError, setStationsError] = useState("");
  const [detail, setDetail] = useState<{ contestants: StationContestant[]; assignedAgent: string | null } | null>(null);
  const [detailError, setDetailError] = useState("");

  const squares = useMemo(() => {
    const partyById = new Map(partyRows.map((row) => [row.contestId, row]));
    const comparisonById = new Map(comparisonRows.map((row) => [row.contestId, row]));
    const ids = new Set([...partyById.keys(), ...comparisonById.keys()]);
    return [...ids]
      .map((id) => buildSquare(partyById.get(id), comparisonById.get(id)))
      .filter((row): row is HalqaSquare => Boolean(row))
      .sort((left, right) => stationSort(left.code, right.code));
  }, [partyRows, comparisonRows]);

  const elections = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of squares) {
      if (row.electionId && !map.has(row.electionId)) map.set(row.electionId, row.election);
    }
    return [...map.entries()].sort((left, right) => left[1].localeCompare(right[1]));
  }, [squares]);
  const electionActive = elections.some(([id]) => id === electionId) ? electionId : "all";
  const scoped = squares.filter((row) => electionActive === "all" || row.electionId === electionActive);
  const needle = query.trim().toLowerCase();
  const visible = scoped.filter((row) => {
    const matchesQuery =
      !needle ||
      row.candidateName.toLowerCase().includes(needle) ||
      row.code.toLowerCase().includes(needle) ||
      row.halqaName.toLowerCase().includes(needle) ||
      row.halqa.toLowerCase().includes(needle);
    return matchesQuery && (status === "all" || row.state === status);
  });
  const summary = {
    ahead: scoped.filter((row) => row.state === "ahead").length,
    behind: scoped.filter((row) => row.state === "behind").length,
    tied: scoped.filter((row) => row.state === "tied").length,
    unknown: scoped.filter((row) => row.state === "reported" || row.state === "unreported").length,
  };
  const openRow = squares.find((row) => row.contestId === openId) || null;

  useEffect(() => {
    if (!openId) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (openStationId) setOpenStationId("");
      else setOpenId("");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, openStationId]);

  useEffect(() => {
    if (openId && squares.length > 0 && !squares.some((row) => row.contestId === openId)) {
      setOpenId("");
      setOpenStationId("");
    }
  }, [openId, squares]);

  useEffect(() => {
    if (!openId) {
      setPartyStations(null);
      setComparisonStations(null);
      setStationsError("");
      return;
    }
    let cancelled = false;
    setPartyStations(null);
    setComparisonStations(null);
    setStationsError("");
    const load = () => {
      Promise.allSettled([
        api.get(`/results/comparison/contests/${openId}/stations`),
        api.get(`/results/party-reported/contests/${openId}/stations`),
      ]).then(([comparisonResult, partyResult]) => {
        if (cancelled) return;
        const problems: string[] = [];
        if (comparisonResult.status === "fulfilled") {
          const stations = comparisonResult.value?.stations;
          setComparisonStations(Array.isArray(stations) ? stations : []);
        } else {
          setComparisonStations((current) => current ?? []);
          const reason = comparisonResult.reason;
          problems.push(reason instanceof Error ? reason.message : "Full counts could not be loaded.");
        }
        if (partyResult.status === "fulfilled") {
          const stations = partyResult.value?.stations;
          setPartyStations(Array.isArray(stations) ? stations : []);
        } else {
          setPartyStations((current) => current ?? []);
          const reason = partyResult.reason;
          problems.push(reason instanceof Error ? reason.message : "Party reports could not be loaded.");
        }
        setStationsError(problems.join(" "));
      });
    };
    load();
    const stopWatch = watchContests([openId], load);
    return () => {
      cancelled = true;
      stopWatch();
    };
  }, [openId]);

  const standings = useMemo(() => (comparisonStations || []).map(toStanding), [comparisonStations]);
  const classified = useMemo(() => {
    if (!openRow || partyStations === null || comparisonStations === null) return [];
    const partyById = new Map(partyStations.map((row) => [row.pollingStationId, row]));
    const comparisonById = new Map(comparisonStations.map((row) => [row.pollingStationId, row]));
    const ids = new Set([...partyById.keys(), ...comparisonById.keys()]);
    return [...ids]
      .map((id) => {
        const partyStation = partyById.get(id);
        const comparisonStation = comparisonById.get(id);
        const station = partyStation
          ? stationFromParty(partyStation, openRow.halqa)
          : stationFromComparison(comparisonStation as ComparisonStation, openRow.halqa);
        const standing = comparisonStation ? toStanding(comparisonStation) : undefined;
        const kind = classify(station, standing);
        const share = kind === "leading" || kind === "trailing" || kind === "tied" ? shareLabel(standing?.ownVoteShare) : null;
        return { station, standing, kind, votes: tileVotes(station, standing, kind), share };
      })
      .sort((left, right) => stationSort(left.station.stationNumber, right.station.stationNumber));
  }, [openRow, partyStations, comparisonStations]);
  const selected = classified.find((row) => row.station.pollingStationId === openStationId) || null;
  const stationsReady = partyStations !== null && comparisonStations !== null;

  useEffect(() => {
    if (!selected || !openRow) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailError("");
    api
      .get(`/results/comparison/contests/${openRow.contestId}/stations/${selected.station.pollingStationId}`)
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
        if (!cancelled) setDetail({ contestants, assignedAgent: data?.assignedAgent || null });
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
  }, [openStationId, openRow?.contestId, selected?.station.submissionId, selected?.station.pollingStationId]);

  const maxVotes = Math.max(1, ...(detail?.contestants.map((row) => row.votes || 0) || [1]));
  const counted = fullCount(openRow?.comparison);
  const heading = openRow ? drawerHeading(openRow) : null;
  const openTotal = asNumber(openRow?.comparison?.totalStations) ?? asNumber(openRow?.party?.totalStations) ?? 0;
  const openUnknown = Math.max(0, openTotal - (asNumber(openRow?.comparison?.stationsReported) ?? 0));

  function closeDrawer() {
    setOpenId("");
    setOpenStationId("");
  }

  return (
    <div className="party-halqa">
      {loading ? <p>Loading results…</p> : null}
      {error && squares.length === 0 && !loading ? <p role="alert">{error}</p> : null}
      {error && squares.length > 0 ? <p role="status">Showing the last successful update. {error}</p> : null}
      {!loading && !error && squares.length === 0 ? (
        <section className="party-halqa-empty">
          <p>This party has no candidates yet.</p>
          <Link className="button primary" to="/party-admin/candidates">
            Add Candidate
          </Link>
        </section>
      ) : null}
      {squares.length > 0 ? (
        <>
          <div className="halqa-summary" aria-label="Halqa summary">
            <article className="is-ahead"><span>Ahead</span><strong>{summary.ahead}</strong></article>
            <article className="is-behind"><span>Behind</span><strong>{summary.behind}</strong></article>
            <article className="is-tied"><span>Tied</span><strong>{summary.tied}</strong></article>
            <article className="is-unknown"><span>Unknown</span><strong>{summary.unknown}</strong></article>
          </div>
          <section className="cand-map" aria-label="Halqas">
            <header className="cand-board">
              <div className="cand-tools">
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search candidate or halqa"
                  aria-label="Search candidate or halqa"
                />
                <select value={status} onChange={(event) => setStatus(event.target.value as "all" | SquareState)} aria-label="Filter halqa status">
                  <option value="all">All</option>
                  <option value="ahead">Ahead</option>
                  <option value="behind">Behind</option>
                  <option value="tied">Tied</option>
                  <option value="reported">Reported</option>
                  <option value="unreported">Not reported</option>
                </select>
                {elections.length > 1 ? (
                  <select value={electionActive} onChange={(event) => setElectionId(event.target.value)} aria-label="Filter election">
                    <option value="all">All elections</option>
                    {elections.map(([id, title]) => (
                      <option key={id} value={id}>{title}</option>
                    ))}
                  </select>
                ) : null}
              </div>
            </header>
            <div className="cand-map-body">
              {visible.length === 0 ? (
                <p className="cand-map-empty">No halqas match this search.</p>
              ) : (
                <div className="cand-tiles is-halqa" role="list">
                  {visible.map((row) => (
                    <button
                      key={row.contestId}
                      type="button"
                      role="listitem"
                      className={`cand-tile is-${row.tileKind} ${openId === row.contestId ? "is-selected" : ""}`}
                      aria-pressed={openId === row.contestId}
                      aria-label={`${row.code} ${row.candidateName}, ${row.caption}, ${row.figure}${row.progress ? `, ${row.progress}` : ""}`}
                      onClick={() => {
                        setOpenStationId("");
                        setOpenId(row.contestId);
                      }}
                    >
                      <span className="cand-tile-no">{row.code}</span>
                      <span className="cand-tile-name">{row.candidateName}</span>
                      <strong>{row.figure}</strong>
                      <small>{row.caption}</small>
                      {row.progress ? <em>{row.progress}</em> : null}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      ) : null}
      {openRow ? (
        <div className="cand-drawer-layer party-halqa-layer">
          <button type="button" className="cand-drawer-scrim" aria-label="Close halqa details" onClick={closeDrawer} />
          {selected ? (
            <StationDetailDrawer
              station={selected.station}
              kind={selected.kind}
              assignedAgent={detail?.assignedAgent || null}
              contestants={detail?.contestants || null}
              detailError={detailError}
              maxVotes={maxVotes}
              onClose={() => setOpenStationId("")}
              detailsTo={`/party-admin/results/contests/${openRow.contestId}/stations/${selected.station.pollingStationId}`}
            />
          ) : (
            <aside className="cand-drawer party-halqa-drawer" role="dialog" aria-modal="true" aria-label={`${heading?.title || openRow.code} details`}>
              <header className="cand-drawer-head">
                <div>
                  <h2>{heading?.title}</h2>
                  {heading?.subtitle ? <p>{heading.subtitle}</p> : null}
                </div>
                <button type="button" onClick={closeDrawer} aria-label="Close halqa details">
                  <Icon name="close" size={18} />
                </button>
              </header>
              <div className="cand-drawer-body">
                {counted ? (
                  <div className="cand-race" role="region" aria-label="Halqa result">
                    <div className="cand-race-sides">
                      <p>
                        <span>{openRow.candidateName}</span>
                        <strong>{counted.own}%</strong>
                      </p>
                      <p className={`cand-race-gap is-${counted.tone}`}>
                        <strong>{counted.caption}</strong>
                        {openUnknown > 0 ? <span>{openUnknown} of {openTotal} unknown</span> : null}
                      </p>
                      <p className="is-opponent">
                        <span>{opponentName(openRow.comparison?.highestOpponentContestantId, standings)}</span>
                        <strong>{counted.opponent}%</strong>
                      </p>
                    </div>
                    <div className="cand-race-bar" aria-hidden="true">
                      <i className="is-you" style={{ width: `${counted.own}%` }} />
                      {counted.others > 0 ? <i className="is-others" style={{ width: `${counted.others}%` }} /> : null}
                      <i className="is-opponent" style={{ width: `${Math.max(0, counted.opponent)}%` }} />
                    </div>
                    {counted.others > 0 ? <p className="cand-race-note">Others {counted.others}%</p> : null}
                  </div>
                ) : null}
                {stationsError ? <p className="cand-drawer-note">{stationsError}</p> : null}
                {!stationsReady ? <p className="cand-drawer-note">Loading stations…</p> : null}
                {stationsReady && classified.length === 0 ? (
                  <p className="cand-drawer-note">No polling stations are authorized for this contest.</p>
                ) : null}
                {classified.length > 0 ? (
                  <div className="cand-tiles halqa-station-grid" role="list">
                    {classified.map((row) => (
                      <button
                        key={row.station.pollingStationId}
                        type="button"
                        role="listitem"
                        className={`cand-tile is-${row.kind} ${openStationId === row.station.pollingStationId ? "is-selected" : ""}`}
                        aria-pressed={openStationId === row.station.pollingStationId}
                        aria-label={`${row.station.stationNumber} ${row.station.name}, ${KIND_LABEL[row.kind]}, ${row.votes === null ? "no votes" : `${row.votes} votes`}${row.share ? `, ${row.share}` : ""}`}
                        onClick={() => setOpenStationId(row.station.pollingStationId)}
                      >
                        <span className="cand-tile-no">{row.station.stationNumber}</span>
                        <span className="cand-tile-name">{row.station.name}</span>
                        <strong>{row.votes === null ? "—" : row.votes}</strong>
                        <small>{row.share ? `${KIND_LABEL[row.kind]} · ${row.share}` : KIND_LABEL[row.kind]}</small>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </aside>
          )}
        </div>
      ) : null}
    </div>
  );
}
