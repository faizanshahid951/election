import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { useShell } from "./AppShell";
import { constituencyBoard, stationBoard, type BoardState } from "./candidateBoard";
import { useCandidateContest } from "./candidateContest";
import { Icon } from "./Icon";
import { watchContests } from "./liveResults";
import { StationDetailDrawer, type StationContestant } from "./StationDetailDrawer";
import { classify, shareLabel, stationSort, tileVotes, type Standing, type StationRow, type TileKind } from "./stationTiles";

type BoardContestantRow = {
  contestantId: string;
  name: string;
  votes: number | null;
  isOwn?: boolean;
};

type OverviewStation = StationRow & {
  assignedAgent?: string | null;
  contestants?: BoardContestantRow[];
  countingStatus?: string;
  verificationStatus?: string | null;
};

type Dashboard = {
  election: string;
  constituency: { code: string; name: string };
  contestId: string;
  totalPartyReportedVotes: number;
  totalPollingStations: number;
  stationsReported: number;
  stationsPending: number;
  provisional?: boolean;
  stations: OverviewStation[];
};

const TILE: Record<BoardState, { mark: string; color: string; ink: string }> = {
  ahead: { mark: "↑", color: "#16816D", ink: "#fff" },
  behind: { mark: "↓", color: "#C75158", ink: "#fff" },
  tied: { mark: "=", color: "#D5A13B", ink: "#17313b" },
  waiting: { mark: "○", color: "#657D89", ink: "#fff" },
  disputed: { mark: "!", color: "#79618E", ink: "#fff" },
};

const TEXT = {
  EN: {
    overview: "Election Overview",
    loading: "Loading constituency…",
    stale: "Showing the last successful update.",
    position: "Your Position",
    voteShare: "Your Vote Share",
    resultsReceived: "Results Received",
    ofVotes: "of",
    votes: "votes",
    stations: "Polling Stations",
    agents: "Polling Agents",
    yourVotes: "Your Votes",
    strongest: "Strongest Opponent",
    leadingBy: "Leading By",
    behindBy: "Behind By",
    tiedBy: "Tied",
    difference: "Vote Difference",
    ahead: "Ahead",
    behind: "Behind",
    tied: "Equal",
    waiting: "Waiting",
    disputed: "Disputed",
    map: "Polling Stations",
    search: "Search station",
    filter: "Station status",
    all: "All statuses",
    legend: "Standing legend",
    empty: "No polling stations are authorized for this contest.",
    noMatch: "No stations match this search.",
    provisional: "Provisional",
    final: "Final",
    received: "Received reports",
    pending: "Pending reports",
    total: "Total polling stations",
    coverage: "Polling Agent Coverage",
    assigned: "Stations with agents",
    needAgents: "Stations still needing an agent",
    counting: "Counting and verification",
    countingDone: "Counting completed",
    form45: "Form-45 received",
    verified: "Verified results",
  },
  UR: {
    overview: "الیکشن کا جائزہ",
    loading: "حلقہ لوڈ ہو رہا ہے…",
    stale: "آخری کامیاب اعداد دکھائے جا رہے ہیں۔",
    position: "آپ کی پوزیشن",
    voteShare: "آپ کا ووٹ شیئر",
    resultsReceived: "نتائج موصول",
    ofVotes: "از",
    votes: "ووٹ",
    stations: "پولنگ اسٹیشن",
    agents: "پولنگ ایجنٹ",
    yourVotes: "آپ کے ووٹ",
    strongest: "مضبوط ترین مخالف",
    leadingBy: "آگے",
    behindBy: "پیچھے",
    tiedBy: "برابر",
    difference: "ووٹوں کا فرق",
    ahead: "آگے",
    behind: "پیچھے",
    tied: "برابر",
    waiting: "انتظار",
    disputed: "متنازع",
    map: "پولنگ اسٹیشن",
    search: "اسٹیشن تلاش کریں",
    filter: "اسٹیشن کی صورتحال",
    all: "تمام صورتحال",
    legend: "رنگوں کی وضاحت",
    empty: "اس حلقے کے لیے کوئی پولنگ اسٹیشن مجاز نہیں۔",
    noMatch: "اس تلاش سے کوئی اسٹیشن نہیں ملا۔",
    provisional: "عارضی",
    final: "حتمی",
    received: "موصول رپورٹس",
    pending: "باقی رپورٹس",
    total: "کل پولنگ اسٹیشن",
    coverage: "پولنگ ایجنٹ کوریج",
    assigned: "ایجنٹ والے اسٹیشن",
    needAgents: "ایجنٹ کے بغیر اسٹیشن",
    counting: "گنتی اور تصدیق",
    countingDone: "گنتی مکمل",
    form45: "فارم 45 موصول",
    verified: "تصدیق شدہ نتائج",
  },
} as const;

function percentLabel(part: number, total: number) {
  if (total <= 0) return "—";
  const tenths = Math.round((part * 1000) / total);
  const whole = Math.trunc(tenths / 10);
  const fraction = Math.abs(tenths % 10);
  return `${fraction === 0 ? whole : `${whole}.${fraction}`}%`;
}

export function CandidateOverview() {
  const selection = useCandidateContest();
  const { language } = useShell();
  const text = TEXT[language];
  const contestId = selection?.contestId || "";
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [standings, setStandings] = useState<Standing[]>([]);
  const [error, setError] = useState("");
  const [stale, setStale] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | BoardState>("all");
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<{ contestants: StationContestant[]; assignedAgent: string | null } | null>(null);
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
        const data = (await api.get(`/results/party-reported/candidate?contestId=${encodeURIComponent(contestId)}`)) as Dashboard;
        if (data.contestId !== contestId) return;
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
    setQuery("");
    setFilter("all");
    setSelectedId("");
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
  const tiles = useMemo(
    () => stations.map((station) => ({ station, board: stationBoard(station) })),
    [stations],
  );
  const board = useMemo(() => constituencyBoard(stations), [stations]);
  const visible = tiles.filter((row) => {
    const needle = query.trim().toLowerCase();
    const matchesQuery = !needle || row.station.stationNumber.toLowerCase().includes(needle) || row.station.name.toLowerCase().includes(needle);
    return matchesQuery && (filter === "all" || row.board.state === filter);
  });
  const counts = {
    ahead: tiles.filter((row) => row.board.state === "ahead").length,
    behind: tiles.filter((row) => row.board.state === "behind").length,
    tied: tiles.filter((row) => row.board.state === "tied").length,
    waiting: tiles.filter((row) => row.board.state === "waiting").length,
    disputed: tiles.filter((row) => row.board.state === "disputed").length,
  };
  const totalStations = dashboard?.totalPollingStations ?? stations.length;
  const reportedStations = dashboard?.stationsReported ?? stations.filter((row) => row.reportingStatus === "reported" || row.votes !== null).length;
  const pendingStations = Math.max(0, totalStations - reportedStations);
  const assignedAgents = stations.filter((row) => Boolean(row.assignedAgent)).length;
  const agentCount = new Set(stations.flatMap((row) => (row.assignedAgent || "").split(",").map((name) => name.trim()).filter(Boolean))).size;
  const needAgents = Math.max(0, totalStations - assignedAgents);
  const countingCompleted = stations.filter((row) => row.countingStatus === "COMPLETED").length;
  const form45Stations = stations.filter((row) => row.form45EvidenceStatus === "Form-45 Attached").length;
  const verifiedStations = stations.filter((row) => row.verificationStatus === "VERIFIED").length;
  const classified = useMemo(
    () => tiles.map((row) => {
      const standing = standingById.get(row.station.pollingStationId);
      const kind = classify(row.station, standing);
      return { ...row, kind, drawerVotes: tileVotes(row.station, standing, kind), share: kind === "leading" || kind === "trailing" || kind === "tied" ? shareLabel(standing?.ownVoteShare) : null };
    }),
    [tiles, standingById],
  );
  const selected = classified.find((row) => row.station.pollingStationId === selectedId) || null;
  const place = selection?.contest;
  const code = place?.constituency.code || dashboard?.constituency.code || "";
  const name = place?.constituency.name || dashboard?.constituency.name || "";
  const provisional = dashboard?.provisional !== false;
  const marginLabel = board.margin === null ? text.difference : board.margin > 0 ? text.leadingBy : board.margin < 0 ? text.behindBy : text.tiedBy;
  const marginValue = board.margin === null ? "—" : String(Math.abs(board.margin));
  const bannerInk = board.state === "ahead" || board.state === "behind" ? "#fff" : TILE[board.state].ink;
  const ringRadius = 28;
  const ringLength = 2 * Math.PI * ringRadius;
  const progress = totalStations ? Math.round((reportedStations / totalStations) * 100) : 0;
  const ringOffset = ringLength - (progress / 100) * ringLength;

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
            if (contestants.length === 0 && entries.length) {
              contestants = entries.map((entry: { contestCandidateId: string; votesReceived: number; contestCandidate?: { candidateName?: string; partyName?: string; affiliation?: string; ballotNumber?: number; electoralSymbol?: string | null } }) => ({
                contestCandidateId: entry.contestCandidateId,
                name: entry.contestCandidate?.candidateName || "Contestant",
                party: entry.contestCandidate?.partyName || entry.contestCandidate?.affiliation || "Independent",
                votes: entry.votesReceived,
                ballotNumber: entry.contestCandidate?.ballotNumber ?? null,
                symbol: entry.contestCandidate?.electoralSymbol || null,
              }));
            }
          } catch {
            /* comparison lines remain usable without the receipt */
          }
        }
        if (!cancelled) setDetail({ contestants, assignedAgent: data?.assignedAgent || selected.station.assignedAgent || null });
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
  }, [selectedId, dashboard, selected?.station.submissionId, selected?.station.pollingStationId, selected?.station.assignedAgent]);

  const maxVotes = Math.max(1, ...(detail?.contestants.map((row) => row.votes || 0) || [1]));

  if (!selection?.ready) return <p className="cand-results-status" role="status">{text.loading}</p>;

  return (
    <section className="cand-center" dir={language === "UR" ? "rtl" : "ltr"} aria-label={text.overview}>
      <header className="cand-center-heading">
        <h1>{text.overview}</h1>
        <p>{[code, name].filter(Boolean).join(" · ") || "—"}</p>
      </header>
      {error ? <p className="cand-command-status" role="alert">{error}</p> : null}
      {stale ? <p className="cand-command-status" role="status">{text.stale} {stale}</p> : null}

      <section className="cand-center-banner" style={{ background: TILE[board.state].color, color: bannerInk }}>
        <div>
          <span>{text.position}</span>
          <strong>{board.rank}</strong>
          <small>{text[board.state]} · {provisional ? text.provisional : text.final}</small>
        </div>
        <div>
          <span>{text.voteShare}</span>
          <strong>{board.share}</strong>
          <small>{board.ownVotes === null || board.totalVotes === null ? "—" : `${board.ownVotes} ${text.ofVotes} ${board.totalVotes}`}</small>
        </div>
        <div>
          <span>{text.resultsReceived}</span>
          <strong>{percentLabel(reportedStations, totalStations)}</strong>
          <small>{reportedStations}/{totalStations}</small>
        </div>
      </section>

      <section className="party-command-stats" aria-label={text.overview}>
        <article><Icon name="stations" size={18} /><span>{text.stations}</span><strong>{totalStations}</strong></article>
        <article><Icon name="people" size={18} /><span>{text.agents}</span><strong>{agentCount}</strong></article>
        <article><Icon name="trend" size={18} /><span>{text.yourVotes}</span><strong>{board.ownVotes === null ? "—" : board.ownVotes}</strong></article>
        <article><Icon name="candidates" size={18} /><span>{text.strongest}</span><strong>{board.strongestVotes === null ? "—" : board.strongestVotes}{board.strongestName ? <small>{board.strongestName}</small> : null}</strong></article>
        <article><Icon name="check" size={18} /><span>{marginLabel}</span><strong>{marginValue}</strong></article>
      </section>

      <section className="party-command-standings" aria-label={text.legend}>
        {(["ahead", "behind", "tied", "waiting", "disputed"] as BoardState[]).map((state) => (
          <article key={state} className={`is-${state}`}>
            <span>{TILE[state].mark} {text[state]}</span>
            <strong>{counts[state]}</strong>
          </article>
        ))}
      </section>

      <section className="party-command-map" aria-label={text.map}>
        <header>
          <h2>{text.map}</h2>
          <div className="cand-center-tools">
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={text.search} aria-label={text.search} />
            <select value={filter} onChange={(event) => setFilter(event.target.value as "all" | BoardState)} aria-label={text.filter}>
              <option value="all">{text.all}</option>
              {(["ahead", "behind", "tied", "waiting", "disputed"] as BoardState[]).map((state) => (
                <option key={state} value={state}>{text[state]}</option>
              ))}
            </select>
          </div>
        </header>
        <div className="party-command-map-body">
          <div className="party-command-scroll">
            {visible.length === 0 ? <p className="cand-map-empty">{stations.length === 0 ? text.empty : text.noMatch}</p> : null}
            <div className="cand-center-tiles">
              {visible.map((row) => (
                <button
                  key={row.station.pollingStationId}
                  type="button"
                  className={selectedId === row.station.pollingStationId ? "is-selected" : ""}
                  style={{ background: TILE[row.board.state].color, color: TILE[row.board.state].ink }}
                  aria-pressed={selectedId === row.station.pollingStationId}
                  aria-label={`${row.station.stationNumber}, ${row.board.rank}, ${row.board.share}, ${row.board.votes === null ? "—" : row.board.votes}`}
                  onClick={() => setSelectedId(row.station.pollingStationId)}
                >
                  <span>{row.station.stationNumber}</span>
                  <strong>{row.board.rank}</strong>
                  <small>{row.board.share}</small>
                  <em>{row.board.votes === null ? "—" : row.board.votes}</em>
                </button>
              ))}
            </div>
          </div>
          <div className="party-command-legend" aria-label={text.legend}>
            {(["ahead", "behind", "tied", "waiting", "disputed"] as BoardState[]).map((state) => (
              <p key={state}><i style={{ background: TILE[state].color }} />{TILE[state].mark} {text[state]}</p>
            ))}
          </div>
        </div>
      </section>

      <section className="cand-center-panels">
        <article className="party-command-panel" aria-label={text.resultsReceived}>
          <h2>{text.resultsReceived}</h2>
          <div className="party-command-ring-row">
            <svg className="party-command-ring" viewBox="0 0 72 72" role="img" aria-label={percentLabel(reportedStations, totalStations)}>
              <circle cx="36" cy="36" r={ringRadius} />
              <circle cx="36" cy="36" r={ringRadius} strokeDasharray={ringLength} strokeDashoffset={ringOffset} />
              <text x="36" y="40">{totalStations ? `${progress}%` : "—"}</text>
            </svg>
            <dl>
              <div><dt>{text.received}</dt><dd>{reportedStations}</dd></div>
              <div><dt>{text.pending}</dt><dd>{pendingStations}</dd></div>
              <div><dt>{text.total}</dt><dd>{totalStations}</dd></div>
            </dl>
          </div>
        </article>
        <article className="party-command-panel" aria-label={text.coverage}>
          <h2>{text.coverage}</h2>
          <p className="cand-center-coverage"><strong>{assignedAgents}/{totalStations}</strong><span>{percentLabel(assignedAgents, totalStations)}</span></p>
          <i className="cand-center-bar"><em style={{ width: `${totalStations > 0 ? (assignedAgents / totalStations) * 100 : 0}%` }} /></i>
          <p className="cand-center-note">{text.needAgents}: {needAgents}</p>
        </article>
        <article className="party-command-panel" aria-label={text.counting}>
          <h2>{text.counting}</h2>
          <dl className="party-command-checks">
            <div><dt><Icon name="check" size={16} />{text.countingDone}</dt><dd>{countingCompleted}</dd></div>
            <div><dt><Icon name="clipboard" size={16} />{text.form45}</dt><dd>{form45Stations}</dd></div>
            <div><dt><Icon name="verification" size={16} />{text.verified}</dt><dd>{verifiedStations}</dd></div>
          </dl>
        </article>
      </section>

      {selected ? (
        <div className="cand-drawer-layer">
          <button type="button" className="cand-drawer-scrim" aria-label="Close station details" onClick={() => setSelectedId("")} />
          <StationDetailDrawer
            station={selected.station}
            kind={selected.kind as TileKind}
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
