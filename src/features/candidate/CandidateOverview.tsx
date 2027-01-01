import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, authStorage } from "../../shared/api/api";
import { useShell } from "../../app/layout/shellContext";
import { formatTileMargin, groupHalqas, liveVoteTotals, overviewTotals, shareOfRegisteredVoters, type HalqaStanding } from "../results/candidateOverviewMath";
import { reportingCoverageLabel } from "../results/reportingCoverage";
import { constituencyCountingIsFinal } from "../results/countingFinal";
import { ConstituencyTile } from "../results/ConstituencyTile";
import { FinalMark } from "../results/FinalMark";
import { Icon } from "../../shared/components/Icon";
import { alignLiveSubscriptions, watchContests } from "../../shared/live/liveResults";
import { StationOverview } from "../results/StationOverview";
import { readOverviewMemory, writeOverviewMemory } from "../results/overviewMemory";
import { CountUpStrong } from "../../shared/components/overviewCountUp";
import { PERFORMANCE_TILE } from "../results/performanceColors";
import { stationSort } from "../results/stationTiles";

type StandingState = HalqaStanding;

type OverviewRow = {
  contestId: string;
  constituencyId?: string;
  constituencyCode: string;
  registeredVoters?: number | null;
  constituencyName: string;
  election: string;
  electionId?: string;
  electionTypeId: string | null;
  electionTypeName: string | null;
  province: string | null;
  candidateName: string;
  stationsReported: number;
  totalStations: number;
  countingFinalizedStations?: number;
  assignedStations?: number;
  ownVotes?: number | null;
  totalReportedVotes?: number | null;
  tileStanding: StandingState;
  margin?: number | null;
  tilePercentage: string | null;
  tileRank: string | null;
  tileProvisional: boolean;
};

type Overview = {
  candidateName: string;
  politicalParty: string;
  uniqueAgents: number;
  rows: OverviewRow[];
};

type ReportedContestant = {
  contestantId: string;
  name: string;
  party: string;
  votes: number | null;
  isOwn?: boolean;
};

type PartyStation = {
  pollingStationId: string;
  stationNumber?: string;
  name?: string;
  halqa?: string;
  votes?: number | null;
  reportingStatus?: string;
  registeredVoters?: number | null;
  assignedAgent?: string | null;
  contestants?: ReportedContestant[];
  countingStatusLabel?: string;
  form45EvidenceStatus?: string;
  verificationStatus?: string | null;
  verificationStatusLabel?: string | null;
  submittedAt?: string | null;
  submissionId?: string | null;
  agentName?: string;
};

type VoteSummary = {
  ownVotes: number | null;
  strongestOpponentVotes: number | null;
  strongestOpponentName: string | null;
  margin: number | null;
  totalVotes: number | null;
};

type ReportedPayload = {
  provisional?: boolean;
  tile?: { standing?: StandingState | null; percentage?: string | null; rank?: string | null };
  summary?: VoteSummary;
  stationsReported?: number;
  totalStations?: number;
  stations?: PartyStation[];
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
  contestants?: { contestantId?: string; displayName?: string | null; votes?: number | null; isOwn?: boolean }[];
};

const TILE: Record<StandingState, { mark: string; color: string; ink: string }> = {
  ahead: { mark: "↑", ...PERFORMANCE_TILE.ahead },
  behind: { mark: "↓", ...PERFORMANCE_TILE.behind },
  tied: { mark: "=", ...PERFORMANCE_TILE.tied },
  waiting: { mark: "○", ...PERFORMANCE_TILE.waiting },
  disputed: { mark: "!", ...PERFORMANCE_TILE.disputed },
};

const TEXT = {
  EN: {
    overview: "My Election Overview",
    loading: "Loading your halqas…",
    stale: "Showing the last successful update.",
    empty: "No constituencies are registered for this account.",
    loadFailed: "Authorized results could not be loaded.",
    election: "Election",
    allElections: "All elections",
    halqas: "Total Halqas",
    stations: "Total Polling Stations",
    assignedStations: "Assigned Stations",
    received: "Reports Received",
    pending: "Reports Pending",
    voterRoll: "Registered Voters",
    reportedVotes: "Reported Votes",
    myVotes: "My Votes",
    voteSharePct: "Share of Registered Voters (%)",
    ahead: "Ahead",
    behind: "Behind",
    tied: "Equal",
    waiting: "Waiting",
    disputed: "Disputed",
    countingFinal: "Counting Completed",
    search: "Search halqa",
    legend: "Standing legend",
    noMatch: "No halqas match this search.",
    provisional: "Provisional",
    final: "Final",
    mixed: "Provisional and final",
    reporting: "Overall Reporting Progress",
    reportedOf: "Reported stations",
    pendingStations: "Pending stations",
    closeHalqa: "Close constituency details",
    back: "Back",
    yourCandidate: "Your Candidate",
    strongestOpponent: "Strongest Opponent",
    leadingBy: "Leading By",
    behindBy: "Behind By",
    tiedBy: "Equal",
    difference: "Vote Difference",
    totalReported: "Total Reported Votes",
    voteShare: "Vote Share",
    votesCount: "votes",
    bannerReporting: "Reporting Progress",
    resultsReceived: "Results Received",
    pendingResults: "Pending Results",
    searchStations: "Search polling station",
    loadingStations: "Loading polling stations…",
    noStations: "No polling stations are authorized for this halqa.",
    noStationMatch: "No stations match this search.",
    assignedAgent: "Assigned agent",
    unassigned: "Unassigned",
    registeredVoters: "Registered voters",
    countingStatus: "Counting status",
    form45Evidence: "Form-45",
    verificationStatus: "Verification",
    contestants: "Contestants",
    noContestants: "No contestant votes yet.",
    stationTotal: "Total reported votes",
    fullDetails: "View Full Details",
  },
  UR: {
    overview: "میرا الیکشن جائزہ",
    loading: "آپ کے حلقے لوڈ ہو رہے ہیں…",
    stale: "آخری کامیاب اعداد دکھائے جا رہے ہیں۔",
    empty: "اس اکاؤنٹ پر کوئی حلقہ رجسٹرڈ نہیں۔",
    loadFailed: "مجاز نتائج لوڈ نہیں ہو سکے۔",
    election: "الیکشن",
    allElections: "تمام الیکشن",
    halqas: "کل حلقے",
    stations: "کل پولنگ اسٹیشن",
    assignedStations: "مقرر اسٹیشن",
    received: "موصول رپورٹس",
    pending: "باقی رپورٹس",
    voterRoll: "رجسٹرڈ ووٹر",
    reportedVotes: "رپورٹ شدہ ووٹ",
    myVotes: "میرے ووٹ",
    voteSharePct: "رجسٹرڈ ووٹرز کا حصہ (%)",
    ahead: "آگے",
    behind: "پیچھے",
    tied: "برابر",
    waiting: "انتظار",
    disputed: "متنازع",
    countingFinal: "گنتی مکمل",
    search: "حلقہ تلاش کریں",
    legend: "رنگوں کی وضاحت",
    noMatch: "اس تلاش سے کوئی حلقہ نہیں ملا۔",
    provisional: "عارضی",
    final: "حتمی",
    mixed: "عارضی اور حتمی",
    reporting: "مجموعی رپورٹنگ",
    reportedOf: "رپورٹ شدہ اسٹیشن",
    pendingStations: "باقی اسٹیشن",
    closeHalqa: "حلقے کی تفصیل بند کریں",
    back: "واپس",
    yourCandidate: "آپ کا امیدوار",
    strongestOpponent: "مضبوط ترین مخالف",
    leadingBy: "آگے",
    behindBy: "پیچھے",
    tiedBy: "برابر",
    difference: "ووٹوں کا فرق",
    totalReported: "کل رپورٹ شدہ ووٹ",
    voteShare: "ووٹ شیئر",
    votesCount: "ووٹ",
    bannerReporting: "رپورٹنگ",
    resultsReceived: "نتائج موصول",
    pendingResults: "نتائج باقی",
    searchStations: "پولنگ اسٹیشن تلاش کریں",
    loadingStations: "پولنگ اسٹیشن لوڈ ہو رہے ہیں…",
    noStations: "اس حلقے کے لیے کوئی پولنگ اسٹیشن مجاز نہیں۔",
    noStationMatch: "اس تلاش سے کوئی اسٹیشن نہیں ملا۔",
    assignedAgent: "مقرر ایجنٹ",
    unassigned: "غیر مقرر",
    registeredVoters: "رجسٹرڈ ووٹر",
    countingStatus: "گنتی کی صورتحال",
    form45Evidence: "فارم 45",
    verificationStatus: "تصدیق",
    contestants: "امیدوار",
    noContestants: "ابھی کسی امیدوار کے ووٹ نہیں۔",
    stationTotal: "کل رپورٹ شدہ ووٹ",
    fullDetails: "مکمل تفصیل",
  },
} as const;

const overviewInflight = new Map<string, Promise<Overview>>();
const overviewCache = new Map<string, Overview>();

function candidateScopeKey() {
  return authStorage.getUser()?.id || "anonymous";
}

function loadCandidateOverview(scope: string, fresh: boolean) {
  if (!fresh) {
    const cached = overviewCache.get(scope);
    if (cached) return Promise.resolve(cached);
  }
  const existing = overviewInflight.get(scope);
  if (existing) return existing;
  const request = api.get("/results/party-reported/candidate/overview").then((data: Overview) => {
    const payload = {
      candidateName: data?.candidateName || "",
      politicalParty: data?.politicalParty || "",
      uniqueAgents: data?.uniqueAgents || 0,
      rows: Array.isArray(data?.rows) ? data.rows : [],
    };
    overviewCache.set(scope, payload);
    return payload;
  }).finally(() => {
    if (overviewInflight.get(scope) === request) overviewInflight.delete(scope);
  });
  overviewInflight.set(scope, request);
  return request;
}

if (typeof window !== "undefined") {
  window.addEventListener("ec-session-ended", () => {
    overviewInflight.clear();
    overviewCache.clear();
  });
}

export function CandidateOverview() {
  const { language } = useShell();
  const text = TEXT[language];
  const languageRef = useRef(language);
  languageRef.current = language;
  const navigate = useNavigate();
  const memory = readOverviewMemory("candidate");
  const cachedOverview = overviewCache.get(candidateScopeKey()) || null;
  const [overview, setOverview] = useState<Overview | null>(cachedOverview);
  const [error, setError] = useState("");
  const [stale, setStale] = useState("");
  const [query, setQuery] = useState(memory.query || "");
  const [standingFilter, setStandingFilter] = useState<StandingState | "">((memory.standing as StandingState | "") || "");
  const [electionId, setElectionId] = useState(memory.electionId || "");
  const hasData = useRef(Boolean(cachedOverview));

  useEffect(() => {
    writeOverviewMemory("candidate", { electionId, query, standing: standingFilter });
  }, [electionId, query, standingFilter]);

  useEffect(() => {
    const saved = readOverviewMemory("candidate");
    const frame = window.requestAnimationFrame(() => {
      if (saved.scroll) window.scrollTo(0, saved.scroll);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function openHalqa(path: string) {
    writeOverviewMemory("candidate", { scroll: window.scrollY });
    navigate(path);
  }

  const rows = overview?.rows || [];
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const contestKey = rows.map((row) => row.contestId).sort().join(",");

  useEffect(() => {
    let active = true;
    let epoch = 0;
    const scope = candidateScopeKey();
    const load = (fresh = false) => {
      const token = ++epoch;
      return loadCandidateOverview(scope, fresh)
        .then((data: Overview) => {
          if (!active || token !== epoch || candidateScopeKey() !== scope) return;
          hasData.current = true;
          setOverview(data);
          setError("");
          setStale("");
        })
        .catch((err: unknown) => {
          if (!active || token !== epoch || candidateScopeKey() !== scope) return;
          const message = err instanceof Error ? err.message : TEXT[languageRef.current].loadFailed;
          if (hasData.current) setStale(message);
          else setError(message);
        });
    };
    void load(false);
    const stop = watchContests(() => rowsRef.current.map((row) => row.contestId), () => load(true));
    return () => {
      active = false;
      stop();
    };
  }, []);

  useEffect(() => {
    alignLiveSubscriptions();
  }, [contestKey]);

  const elections = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      if (row.electionId && !map.has(row.electionId)) map.set(row.electionId, row.election);
    }
    return [...map.entries()].sort((left, right) => left[1].localeCompare(right[1]));
  }, [rows]);
  const electionActive = electionId === "all" || elections.some(([id]) => id === electionId) ? electionId || elections[0]?.[0] || "all" : elections[0]?.[0] || "all";
  const scoped = rows.filter((row) => electionActive === "all" || row.electionId === electionActive);
  const needle = query.trim().toLowerCase();
  const visible = scoped.filter((row) => {
    if (!needle) return true;
    return `${row.constituencyCode} ${row.constituencyName}`.toLowerCase().includes(needle);
  });
  const groups = useMemo(() => groupHalqas(visible), [visible]);
  const totals = overviewTotals(scoped);
  const progressLabel = reportingCoverageLabel(totals.reported, totals.stations);
  const assignedStations = scoped.reduce((total, row) => total + (row.assignedStations || 0), 0);
  const voteTotals = liveVoteTotals(scoped);
  const provisionalRows = scoped.filter((row) => row.tileProvisional !== false).length;
  const resultLabel = scoped.length === 0 ? "" : provisionalRows === 0 ? text.final : provisionalRows === scoped.length ? text.provisional : text.mixed;
  if (!overview && !error) return <p className="cand-results-status" role="status">{text.loading}</p>;

  return (
    <section className="cand-center" dir={language === "UR" ? "rtl" : "ltr"} aria-label={text.overview}>
      <header className="cand-center-heading">
        <div>
          <h1>{text.overview}</h1>
          <p>{overview?.candidateName || "—"}</p>
          {resultLabel ? <small className="cand-center-status">{resultLabel}</small> : null}
        </div>
        {elections.length > 0 ? (
          <div className="party-command-filters">
            <label>
              {text.election}
              <select value={electionActive} onChange={(event) => setElectionId(event.target.value)} aria-label={text.election}>
                <option value="all">{text.allElections}</option>
                {elections.map(([id, title]) => (
                  <option key={id} value={id}>{title}</option>
                ))}
              </select>
            </label>
          </div>
        ) : null}
      </header>
      {error ? <p className="cand-command-status" role="alert">{error}</p> : null}
      {stale ? <p className="cand-command-status" role="status">{text.stale} {stale}</p> : null}

      <section className="party-command-stats" aria-label={text.overview}>
        <article><Icon name="map" size={18} /><span>{text.halqas}</span><CountUpStrong text={String(totals.halqas)} /></article>
        <article><Icon name="stations" size={18} /><span>{text.stations}</span><CountUpStrong text={String(totals.stations)} /></article>
        <article><Icon name="people" size={18} /><span>{text.assignedStations}</span><CountUpStrong text={String(assignedStations)} /></article>
        <article><Icon name="clipboard" size={18} /><span>{text.received}</span><CountUpStrong text={String(totals.reported)} /></article>
        <article><Icon name="alert" size={18} /><span>{text.pending}</span><CountUpStrong text={String(totals.pending)} /></article>
      </section>

      <section className="party-command-stats is-four" aria-label={text.reportedVotes}>
        <article><Icon name="people" size={18} /><span>{text.voterRoll}</span><CountUpStrong text={voteTotals.registeredVoters === null ? "—" : String(voteTotals.registeredVoters)} /></article>
        <article><Icon name="clipboard" size={18} /><span>{text.reportedVotes}</span><CountUpStrong text={voteTotals.totalVotes === null ? "—" : String(voteTotals.totalVotes)} /></article>
        <article><Icon name="trend" size={18} /><span>{text.myVotes}</span><CountUpStrong text={voteTotals.ownVotes === null ? "—" : String(voteTotals.ownVotes)} /></article>
        <article><Icon name="verification" size={18} /><span>{text.voteSharePct}</span><CountUpStrong text={shareOfRegisteredVoters(voteTotals.ownVotes, voteTotals.registeredVoters)} /></article>
      </section>

      <section className="party-command-standings" aria-label={text.legend}>
        {(["ahead", "behind", "tied", "waiting", "disputed"] as StandingState[]).map((state) => (
          <button
            key={state}
            type="button"
            className={`is-${state}`}
            aria-pressed={standingFilter === state}
            onClick={() => setStandingFilter((current) => current === state ? "" : state)}
          >
            <span>{TILE[state].mark} {text[state]}</span>
            <CountUpStrong text={String(totals[state])} />
          </button>
        ))}
      </section>

      <section className="party-command-map" aria-label={text.halqas}>
        <header>
          <h2>{text.halqas}</h2>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={text.search} aria-label={text.search} />
        </header>
        <div className="party-command-map-body">
          <div className="party-command-scroll">
            {scoped.length === 0 ? <p className="cand-center-empty">{text.empty}</p> : null}
            {scoped.length > 0 && visible.length === 0 ? <p className="cand-center-empty">{text.noMatch}</p> : null}
            <div className="party-command-groups">
              {groups.map((group) => (
                <section key={group.id} aria-label={group.heading}>
                  <h3>{group.heading} <span>{group.rows.length}</span></h3>
                  <div className="party-command-tiles">
                    {group.rows.map((row) => {
                      const state = row.tileStanding || "waiting";
                      const rank = row.tileRank || "—";
                      const margin = formatTileMargin(row.margin, state);
                      const votes = row.ownVotes === null || row.ownVotes === undefined ? "—" : row.ownVotes.toLocaleString("en-US");
                      const countingFinal = constituencyCountingIsFinal(row.countingFinalizedStations ?? 0, row.totalStations);
                      return (
                        <ConstituencyTile
                          key={row.contestId}
                          code={row.constituencyCode}
                          rank={rank}
                          margin={margin}
                          reportedStations={row.stationsReported}
                          totalStations={row.totalStations}
                          countingFinal={countingFinal}
                          candidateName={row.candidateName}
                          dimmed={Boolean(standingFilter && state !== standingFilter)}
                          background={TILE[state].color}
                          color={TILE[state].ink}
                          ariaLabel={`${row.constituencyCode}, ${rank}, ${margin}, ${votes} ${text.votesCount}${countingFinal ? `, ${text.countingFinal}` : ""}`}
                          onClick={() => openHalqa(`/candidate/dashboard/contests/${row.contestId}`)}
                        />
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </div>
          <div className="party-command-legend" aria-label={text.legend}>
            {(["ahead", "behind", "tied", "waiting", "disputed"] as StandingState[]).map((state) => (
              <p key={state}><i style={{ background: TILE[state].color }} />{TILE[state].mark} {text[state]}</p>
            ))}
            <p><FinalMark /> — {text.countingFinal}</p>
          </div>
        </div>
      </section>

      <StationOverview
        contests={scoped.map((row) => ({ contestId: row.contestId, code: row.constituencyCode, name: row.constituencyName }))}
        onOpen={(contestId, stationId) => openHalqa(`/candidate/dashboard/contests/${contestId}/stations/${stationId}`)}
      />

      <section className="cand-center-report" aria-label={text.reporting}>
        <h2>{text.reporting}</h2>
        <p>
          <strong>{totals.reported}/{totals.stations}</strong>
          <span>{progressLabel}</span>
        </p>
        <i><em style={{ width: `${totals.stations > 0 ? (totals.reported / totals.stations) * 100 : 0}%` }} /></i>
        <small>{text.pendingStations}: {totals.pending}</small>
      </section>

    </section>
  );
}
