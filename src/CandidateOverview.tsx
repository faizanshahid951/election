import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "./api";
import { useShell } from "./AppShell";
import { groupHalqas, liveVoteTotals, overviewTotals, performanceStanding, type HalqaStanding } from "./candidateOverviewMath";
import { useCandidateContest } from "./candidateContest";
import { Icon } from "./Icon";
import { watchContests } from "./liveResults";
import { StationOverview } from "./StationOverview";
import { stationCandidatePlace, stationSort, type StationRow } from "./stationTiles";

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
  assignedStations?: number;
  ownVotes?: number | null;
  totalReportedVotes?: number | null;
  tileStanding: StandingState;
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
  ahead: { mark: "↑", color: "#16816D", ink: "#fff" },
  behind: { mark: "↓", color: "#C75158", ink: "#fff" },
  tied: { mark: "=", color: "#D5A13B", ink: "#17313b" },
  waiting: { mark: "○", color: "#DDE3E6", ink: "#17313b" },
  disputed: { mark: "!", color: "#79618E", ink: "#fff" },
};

const TEXT = {
  EN: {
    overview: "My Election Overview",
    loading: "Loading your halqas…",
    stale: "Showing the last successful update.",
    empty: "No constituencies are registered for this account.",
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
    voteSharePct: "Vote Share (%)",
    ahead: "Ahead",
    behind: "Behind",
    tied: "Equal",
    waiting: "Waiting",
    disputed: "Disputed",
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
    tiedBy: "Tied",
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
    voteSharePct: "ووٹ شیئر (%)",
    ahead: "آگے",
    behind: "پیچھے",
    tied: "برابر",
    waiting: "انتظار",
    disputed: "متنازع",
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

function countLabel(value: number | null | undefined) {
  return value === null || value === undefined ? "—" : String(value);
}

function percentLabel(part: number, total: number) {
  if (total <= 0) return "—";
  const tenths = Math.round((part * 1000) / total);
  const whole = Math.trunc(tenths / 10);
  const fraction = Math.abs(tenths % 10);
  return fraction === 0 ? `${whole}%` : `${whole}.${fraction}%`;
}

function rankLabel(votes: number | null, rows: { votes: number | null }[]) {
  if (votes === null) return "—";
  const higher = rows.filter((row) => row.votes !== null && row.votes > votes).length;
  const tied = rows.filter((row) => row.votes === votes).length > 1;
  const place = higher + 1;
  const hundred = place % 100;
  const ten = place % 10;
  const suffix = hundred >= 11 && hundred <= 13 ? "th" : ten === 1 ? "st" : ten === 2 ? "nd" : ten === 3 ? "rd" : "th";
  return `${tied ? "=" : ""}${place}${suffix}`;
}

function aggregateContestants(stations: PartyStation[] | null) {
  if (!stations) return null;
  const totals = new Map<string, ReportedContestant>();
  for (const station of stations) {
    if (station.reportingStatus !== "reported") continue;
    const seen = new Set<string>();
    for (const entry of station.contestants || []) {
      if (!entry.contestantId || seen.has(entry.contestantId) || entry.votes === null) continue;
      seen.add(entry.contestantId);
      const current = totals.get(entry.contestantId);
      if (!current) totals.set(entry.contestantId, { ...entry, votes: entry.votes });
      else current.votes = (current.votes || 0) + entry.votes;
    }
  }
  return [...totals.values()].sort((left, right) => {
    if (left.votes === null && right.votes === null) return left.name.localeCompare(right.name);
    if (left.votes === null) return 1;
    if (right.votes === null) return -1;
    return right.votes - left.votes || left.name.localeCompare(right.name);
  });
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

export function CandidateOverview() {
  const { language } = useShell();
  const selection = useCandidateContest();
  const text = TEXT[language];
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [stale, setStale] = useState("");
  const [query, setQuery] = useState("");
  const [standingFilter, setStandingFilter] = useState<StandingState | "">("");
  const [electionId, setElectionId] = useState("");
  const [openId, setOpenId] = useState("");
  const [openStationId, setOpenStationId] = useState("");
  const [stationQuery, setStationQuery] = useState("");
  const [partyReport, setPartyReport] = useState<ReportedPayload | null>(null);
  const [partyStations, setPartyStations] = useState<PartyStation[] | null>(null);
  const [comparisonStations, setComparisonStations] = useState<ComparisonStation[] | null>(null);
  const [stationsError, setStationsError] = useState("");
  const hasData = useRef(false);

  useEffect(() => {
    let active = true;
    const load = () => {
      api
        .get("/results/party-reported/candidate/overview")
        .then((data: Overview) => {
          if (!active) return;
          hasData.current = true;
          setOverview({
            candidateName: data?.candidateName || "",
            politicalParty: data?.politicalParty || "",
            uniqueAgents: data?.uniqueAgents || 0,
            rows: Array.isArray(data?.rows) ? data.rows : [],
          });
          setError("");
          setStale("");
        })
        .catch((err: unknown) => {
          if (!active) return;
          const message = err instanceof Error ? err.message : "Authorized results could not be loaded.";
          if (hasData.current) setStale(message);
          else setError(message);
        });
    };
    load();
    const interval = window.setInterval(load, 20000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  const rows = overview?.rows || [];
  const contestKey = rows.map((row) => row.contestId).sort().join(",");

  useEffect(() => {
    if (!contestKey) return undefined;
    const load = () => {
      void api.get("/results/party-reported/candidate/overview").then((data: Overview) => {
        hasData.current = true;
        setOverview({
          candidateName: data.candidateName || "",
          politicalParty: data.politicalParty || "",
          uniqueAgents: data.uniqueAgents || 0,
          rows: Array.isArray(data.rows) ? data.rows : [],
        });
      }).catch(() => undefined);
    };
    return watchContests(contestKey.split(","), load);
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
  const progress = totals.stations ? Math.round((totals.reported / totals.stations) * 100) : 0;
  const assignedStations = scoped.reduce((total, row) => total + (row.assignedStations || 0), 0);
  const voteTotals = liveVoteTotals(scoped);
  const provisionalRows = scoped.filter((row) => row.tileProvisional !== false).length;
  const resultLabel = scoped.length === 0 ? "" : provisionalRows === 0 ? text.final : provisionalRows === scoped.length ? text.provisional : text.mixed;
  const openRow = scoped.find((row) => row.contestId === openId) || null;

  useEffect(() => {
    if (!openId) return undefined;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (openStationId) setOpenStationId("");
      else setOpenId("");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, openStationId]);

  useEffect(() => {
    if (openId && !scoped.some((row) => row.contestId === openId)) {
      setOpenId("");
      setOpenStationId("");
    }
  }, [openId, rows, electionActive]);

  useEffect(() => {
    if (!openId) {
      setPartyReport(null);
      setPartyStations(null);
      setComparisonStations(null);
      setStationsError("");
      setStationQuery("");
      return undefined;
    }
    let cancelled = false;
    setPartyReport(null);
    setPartyStations(null);
    setComparisonStations(null);
    setStationsError("");
    setStationQuery("");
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
          problems.push(reason instanceof Error ? reason.message : "Station details could not be loaded.");
        }
        if (partyResult.status === "fulfilled") {
          const payload = partyResult.value || {};
          setPartyReport(payload);
          setPartyStations(Array.isArray(payload.stations) ? payload.stations : []);
        } else {
          setPartyStations((current) => current ?? []);
          const reason = partyResult.reason;
          problems.push(reason instanceof Error ? reason.message : "Reported stations could not be loaded.");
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

  const classified = useMemo(() => {
    if (!openRow || partyStations === null || comparisonStations === null) return [];
    const halqa = `${openRow.constituencyCode} · ${openRow.constituencyName}`;
    const partyById = new Map(partyStations.map((row) => [row.pollingStationId, row]));
    const comparisonById = new Map(comparisonStations.map((row) => [row.pollingStationId, row]));
    const ids = new Set([...partyById.keys(), ...comparisonById.keys()]);
    return [...ids]
      .map((id) => {
        const partyStation = partyById.get(id);
        const comparisonStation = comparisonById.get(id);
        const station = partyStation
          ? stationFromParty(partyStation, halqa)
          : stationFromComparison(comparisonStation as ComparisonStation, halqa);
        const lines = (partyStation?.contestants?.length ? partyStation.contestants : comparisonStation?.contestants || []).map((row) => ({
          votes: "votes" in row ? row.votes ?? null : null,
          isOwn: Boolean(row.isOwn),
        }));
        const place = stationCandidatePlace(lines, station.verificationStatus === "DISPUTED");
        return { station, partyStation: partyStation || null, kind: place.kind, votes: place.votes, share: place.share, rank: place.rank };
      })
      .sort((left, right) => stationSort(left.station.stationNumber, right.station.stationNumber));
  }, [openRow, partyStations, comparisonStations]);
  const stationNeedle = stationQuery.trim().toLowerCase();
  const visibleStations = classified.filter((row) => {
    if (!stationNeedle) return true;
    return `${row.station.stationNumber} ${row.station.name}`.toLowerCase().includes(stationNeedle);
  });
  const selected = classified.find((row) => row.station.pollingStationId === openStationId) || null;
  const stationsReady = partyStations !== null && comparisonStations !== null;
  const bannerState = (partyReport?.tile?.standing || openRow?.tileStanding || "waiting") as StandingState;
  const bannerRank = partyReport?.tile?.rank || openRow?.tileRank || "—";
  const bannerShare = partyReport?.tile?.percentage ? `${partyReport.tile.percentage}%` : openRow?.tilePercentage ? `${openRow.tilePercentage}%` : "—";
  const bannerProvisional = partyReport ? partyReport.provisional !== false : openRow?.tileProvisional !== false;
  const reportedCount = partyReport?.stationsReported ?? openRow?.stationsReported ?? 0;
  const stationTotal = partyReport?.totalStations ?? openRow?.totalStations ?? 0;
  const pendingCount = Math.max(0, stationTotal - reportedCount);
  const summary = partyReport?.summary;
  const margin = summary?.margin ?? null;
  const marginLabel = margin === null ? text.difference : margin > 0 ? text.leadingBy : margin < 0 ? text.behindBy : text.tiedBy;
  const marginValue = margin === null ? "—" : String(Math.abs(margin));
  const selectedContestants = [...(selected?.partyStation?.contestants || [])].sort((left, right) => {
    if (left.votes === null && right.votes === null) return left.name.localeCompare(right.name);
    if (left.votes === null) return 1;
    if (right.votes === null) return -1;
    return right.votes - left.votes || left.name.localeCompare(right.name);
  });
  const selectedTotal = selectedContestants.some((row) => row.votes !== null)
    ? selectedContestants.reduce((total, row) => total + (row.votes || 0), 0)
    : null;
  const constituencyContestants = aggregateContestants(partyStations);
  const constituencyTotal = constituencyContestants?.some((row) => row.votes !== null)
    ? constituencyContestants.reduce((total, row) => total + (row.votes || 0), 0)
    : null;

  function closeDrawer() {
    setOpenId("");
    setOpenStationId("");
  }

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
        <article><Icon name="map" size={18} /><span>{text.halqas}</span><strong>{totals.halqas}</strong></article>
        <article><Icon name="stations" size={18} /><span>{text.stations}</span><strong>{totals.stations}</strong></article>
        <article><Icon name="people" size={18} /><span>{text.assignedStations}</span><strong>{assignedStations}</strong></article>
        <article><Icon name="clipboard" size={18} /><span>{text.received}</span><strong>{totals.reported}</strong></article>
        <article><Icon name="alert" size={18} /><span>{text.pending}</span><strong>{totals.pending}</strong></article>
      </section>

      <section className="party-command-stats is-four" aria-label={text.reportedVotes}>
        <article><Icon name="people" size={18} /><span>{text.voterRoll}</span><strong>{voteTotals.registeredVoters === null ? "—" : voteTotals.registeredVoters}</strong></article>
        <article><Icon name="clipboard" size={18} /><span>{text.reportedVotes}</span><strong>{voteTotals.totalVotes === null ? "—" : voteTotals.totalVotes}</strong></article>
        <article><Icon name="trend" size={18} /><span>{text.myVotes}</span><strong>{voteTotals.ownVotes === null ? "—" : voteTotals.ownVotes}</strong></article>
        <article><Icon name="verification" size={18} /><span>{text.voteSharePct}</span><strong>{voteTotals.share || "—"}</strong></article>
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
            <strong>{totals[state]}</strong>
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
                      const state = performanceStanding(row.tileStanding || "waiting", row.tileRank);
                      const rank = row.tileRank || "—";
                      const votes = row.ownVotes === null || row.ownVotes === undefined ? "—" : String(row.ownVotes);
                      return (
                        <button
                          key={row.contestId}
                          type="button"
                          className={`cand-halqa-tile ${openId === row.contestId ? "is-selected" : ""} ${rank.length > 4 ? "is-compact" : ""} ${standingFilter && (row.tileStanding || "waiting") !== standingFilter ? "is-dimmed" : ""}`}
                          style={{ background: TILE[state].color, color: TILE[state].ink }}
                          aria-pressed={openId === row.contestId}
                          aria-label={`${row.constituencyCode}, ${rank}, ${votes} ${text.votesCount}`}
                          onClick={() => {
                            setOpenStationId("");
                            setOpenId(row.contestId);
                          }}
                        >
                          <span>{row.constituencyCode}</span>
                          <strong>{rank}</strong>
                          <small>{votes}</small>
                        </button>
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
          </div>
        </div>
      </section>

      <StationOverview
        contests={scoped.map((row) => ({ contestId: row.contestId, code: row.constituencyCode, name: row.constituencyName }))}
        onOpen={(contestId, stationId) => {
          setOpenId(contestId);
          setOpenStationId(stationId);
        }}
      />

      <section className="cand-center-report" aria-label={text.reporting}>
        <h2>{text.reporting}</h2>
        <p>
          <strong>{totals.reported}/{totals.stations}</strong>
          <span>{totals.stations ? `${progress}%` : "—"}</span>
        </p>
        <i><em style={{ width: `${totals.stations > 0 ? (totals.reported / totals.stations) * 100 : 0}%` }} /></i>
        <small>{text.pendingStations}: {totals.pending}</small>
      </section>

      {openRow ? (
        <div className="cand-drawer-layer party-halqa-layer">
          <button type="button" className="cand-drawer-scrim" aria-label={text.closeHalqa} onClick={closeDrawer} />
          <aside className="cand-drawer party-halqa-drawer" role="dialog" aria-modal="true" aria-label={`${openRow.constituencyCode} details`}>
            <header className="cand-drawer-head">
              <div>
                <h2>{openRow.constituencyCode}</h2>
                <p>{openRow.constituencyName}</p>
                <small>{[openRow.province, openRow.electionTypeName, openRow.election].filter(Boolean).join(" · ")}</small>
              </div>
              <button type="button" onClick={closeDrawer} aria-label={text.closeHalqa}>
                <Icon name="close" size={18} />
              </button>
            </header>
            <div className="cand-drawer-body">
              {selected ? (
                <section className="halqa-station-detail" aria-label={selected.station.stationNumber}>
                  <button type="button" className="halqa-back" onClick={() => setOpenStationId("")}>{text.back}</button>
                  <h3>{selected.station.stationNumber}</h3>
                  <p>{selected.station.name}</p>
                  <dl className="halqa-facts">
                    <div><dt>{text.assignedAgent}</dt><dd>{selected.partyStation?.assignedAgent || text.unassigned}</dd></div>
                    <div><dt>{text.registeredVoters}</dt><dd>{countLabel(selected.partyStation?.registeredVoters)}</dd></div>
                    <div><dt>{text.countingStatus}</dt><dd>{selected.station.countingStatusLabel || "—"}</dd></div>
                    <div><dt>{text.form45Evidence}</dt><dd>{selected.station.form45EvidenceStatus || "—"}</dd></div>
                    <div><dt>{text.verificationStatus}</dt><dd>{selected.station.verificationStatusLabel || selected.station.verificationStatus || "—"}</dd></div>
                  </dl>
                  <h4>{text.contestants}</h4>
                  {selectedContestants.length === 0 ? <p className="cand-drawer-note">{text.noContestants}</p> : null}
                  {selectedContestants.map((row) => (
                    <div className={`halqa-contestant ${row.isOwn ? "is-own" : ""}`} key={row.contestantId}>
                      <strong>{rankLabel(row.votes, selectedContestants)}</strong>
                      <span>
                        <b>{row.name}</b>
                        {row.party ? <small>{row.party}</small> : null}
                      </span>
                      <em>{countLabel(row.votes)} · {percentLabel(row.votes || 0, row.votes === null || selectedTotal === null ? 0 : selectedTotal)}</em>
                    </div>
                  ))}
                  <p className="halqa-station-total"><span>{text.stationTotal}</span><strong>{countLabel(selectedTotal)}</strong></p>
                  <Link
                    className="button primary"
                    to={`/candidate/results/${selected.station.pollingStationId}`}
                    onClick={() => selection?.select(openRow.contestId)}
                  >
                    {text.fullDetails}
                  </Link>
                </section>
              ) : (
                <>
                  <section
                    className={`halqa-banner is-${bannerState}`}
                    style={{ background: TILE[bannerState].color, color: bannerState === "ahead" || bannerState === "behind" ? "#fff" : TILE[bannerState].ink }}
                  >
                    <div className="halqa-banner-standing">
                      <strong>{bannerRank}</strong>
                      <h3>{openRow.candidateName || overview?.candidateName || "—"}</h3>
                      <span>{text[bannerState]} · {bannerProvisional ? text.provisional : text.final}</span>
                    </div>
                    <div className="halqa-banner-metric">
                      <span>{text.voteShare}</span>
                      <strong>{bannerShare}</strong>
                      <small>{summary?.ownVotes == null ? "—" : `${summary.ownVotes} ${text.votesCount}`}</small>
                    </div>
                    <div className="halqa-banner-metric">
                      <span>{text.bannerReporting}</span>
                      <strong>{percentLabel(reportedCount, stationTotal)}</strong>
                      <small>{reportedCount}/{stationTotal}</small>
                    </div>
                  </section>
                  <section className="halqa-summary" aria-label={text.totalReported}>
                    <article><span>{text.yourCandidate}</span><strong>{countLabel(summary?.ownVotes)}</strong></article>
                    <article>
                      <span>{text.strongestOpponent}</span>
                      <strong>{countLabel(summary?.strongestOpponentVotes)}{summary?.strongestOpponentName ? <small>{summary.strongestOpponentName}</small> : null}</strong>
                    </article>
                    <article><span>{marginLabel}</span><strong>{marginValue}</strong></article>
                    <article><span>{text.totalReported}</span><strong>{countLabel(summary?.totalVotes)}</strong></article>
                  </section>
                  <section className="halqa-station-detail" aria-label={text.contestants}>
                    <h4>{text.contestants}</h4>
                    {constituencyContestants !== null && constituencyContestants.length === 0 ? <p className="cand-drawer-note">{text.noContestants}</p> : null}
                    {constituencyContestants?.map((row) => (
                      <div className={`halqa-contestant ${row.isOwn ? "is-own" : ""}`} key={row.contestantId}>
                        <strong>{rankLabel(row.votes, constituencyContestants)}</strong>
                        <span>
                          <b>{row.name}</b>
                          {row.party ? <small>{row.party}</small> : null}
                        </span>
                        <em>{countLabel(row.votes)} · {percentLabel(row.votes || 0, row.votes === null || constituencyTotal === null ? 0 : constituencyTotal)}</em>
                      </div>
                    ))}
                    {constituencyContestants !== null ? <p className="halqa-station-total"><span>{text.stationTotal}</span><strong>{countLabel(constituencyTotal)}</strong></p> : null}
                  </section>
                  <section className="halqa-progress" aria-label={text.reporting}>
                    <div>
                      <p><span>{text.resultsReceived}</span><strong>{reportedCount}/{stationTotal} · {percentLabel(reportedCount, stationTotal)}</strong></p>
                      <i><em style={{ width: `${stationTotal > 0 ? (reportedCount / stationTotal) * 100 : 0}%` }} /></i>
                    </div>
                    <div>
                      <p><span>{text.pendingResults}</span><strong>{pendingCount}/{stationTotal} · {percentLabel(pendingCount, stationTotal)}</strong></p>
                      <i className="is-pending"><em style={{ width: `${stationTotal > 0 ? (pendingCount / stationTotal) * 100 : 0}%` }} /></i>
                    </div>
                  </section>
                  {stationsError ? <p className="cand-drawer-note">{stationsError}</p> : null}
                  <input
                    className="halqa-station-search"
                    value={stationQuery}
                    onChange={(event) => setStationQuery(event.target.value)}
                    placeholder={text.searchStations}
                    aria-label={text.searchStations}
                  />
                  {!stationsReady ? <p className="cand-drawer-note">{text.loadingStations}</p> : null}
                  {stationsReady && classified.length === 0 ? <p className="cand-drawer-note">{text.noStations}</p> : null}
                  {stationsReady && classified.length > 0 && visibleStations.length === 0 ? <p className="cand-drawer-note">{text.noStationMatch}</p> : null}
                  {visibleStations.length > 0 ? (
                    <div className="cand-tiles halqa-station-grid" role="list">
                      {visibleStations.map((row) => (
                        <button
                          key={row.station.pollingStationId}
                          type="button"
                          role="listitem"
                          className={`cand-tile is-${row.kind}${row.rank && row.rank.length > 4 ? " is-compact" : ""}`}
                          aria-label={`${row.station.stationNumber} ${row.station.name}, ${row.rank || "waiting"}, ${row.votes === null ? "no votes" : `${row.votes} votes`}${row.share ? `, ${row.share}` : ""}`}
                          onClick={() => setOpenStationId(row.station.pollingStationId)}
                        >
                          <span className="cand-tile-no">{row.station.stationNumber}</span>
                          <span className="cand-tile-name">{row.station.name}</span>
                          <strong>{row.rank || "—"}</strong>
                          <small>{row.votes === null ? "—" : row.votes}{row.share ? ` · ${row.share}` : ""}</small>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </aside>
        </div>
      ) : null}
    </section>
  );
}
