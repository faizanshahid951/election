import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useShell } from "./AppShell";
import { Icon } from "./Icon";
import { formatTileMargin, liveVoteTotals, performanceStanding, shareOfRegisteredVoters } from "./candidateOverviewMath";
import { GeographicReporting } from "./GeographicReporting";
// Temporary preview: overview section is commented out below.
// import { StationOverview } from "./StationOverview";
import { resolvePartyOverviewElection } from "./partyElectionDefault";
import { readOverviewMemory, writeOverviewMemory } from "./overviewMemory";
import { CountUpStrong } from "./overviewCountUp";
import { stationSort } from "./stationTiles";
import { PERFORMANCE_TILE } from "./performanceColors";
import { constituencyCountingIsFinal } from "./countingFinal";
import { ConstituencyTile } from "./ConstituencyTile";
import { constituencySections } from "./constituencyGroups";
import { AssemblyResultCards } from "./AssemblyResultCards";
import { FinalMark } from "./FinalMark";

export type ComparisonRow = {
  contestId: string;
  election?: string;
  electionId?: string;
  electionStatus?: string | null;
  electionDate?: string | null;
  electionTypeId?: string | null;
  electionTypeName?: string | null;
  constituency?: string;
  ownCandidate?: string | null;
  ownVoteShare?: string | null;
  voteShareDifference?: string | null;
  voteDifference?: number | null;
  status?: string;
  stationsReported?: number;
  totalStations?: number;
  highestOpponentContestantId?: string | null;
  officialCertification?: boolean;
};

export type PartyRow = {
  contestId: string;
  constituencyId?: string;
  registeredVoters?: number | null;
  halqa?: string;
  constituencyCode?: string;
  constituencyName?: string;
  candidateName?: string;
  candidateProfileId?: string | null;
  election?: string;
  electionId?: string;
  electionStatus?: string | null;
  electionDate?: string | null;
  electionTypeId?: string | null;
  electionTypeName?: string | null;
  reportedVotes?: number | null;
  ownVotes?: number | null;
  totalReportedVotes?: number | null;
  stationsReported?: number;
  totalStations?: number;
  tileStanding?: "ahead" | "behind" | "tied" | "waiting" | "disputed" | null;
  margin?: number | null;
  tilePercentage?: string | null;
  tileRank?: string | null;
  tileProvisional?: boolean;
  province?: string | null;
  assignedStations?: number;
  unassignedStations?: number;
  countingInProgressStations?: number;
  countingCompletedStations?: number;
  countingFinalizedStations?: number;
  form45Stations?: number;
  verifiedStations?: number;
};

type StandingState = "ahead" | "behind" | "tied" | "waiting" | "disputed";

type HalqaTile = {
  contestId: string;
  constituencyId: string;
  registeredVoters: number | null;
  electionId: string;
  election: string;
  electionTypeId: string;
  electionTypeName: string;
  province: string;
  code: string;
  halqaName: string;
  halqa: string;
  candidateName: string;
  candidateProfileId: string;
  state: StandingState;
  position: string;
  percentage: string;
  provisional: boolean;
  partyVotes: number | null;
  ownVotes: number | null;
  margin: number | null;
  totalReportedVotes: number | null;
  reportedStations: number | null;
  completedStations: number | null;
  totalStations: number | null;
  assignedStations: number;
  unassignedStations: number;
  countingInProgressStations: number;
  countingCompletedStations: number;
  countingFinalizedStations: number;
  form45Stations: number;
  verifiedStations: number;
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
  countingStatus?: string;
  submittedAt?: string | null;
  submissionId?: string | null;
  reviewSubmissionId?: string | null;
  evidenceFiles?: { id: string; submissionId: string; createdAt?: string | null }[];
  reportingStatus?: string;
  registeredVoters?: number | null;
  assignedAgent?: string | null;
  contestants?: ReportedContestant[];
};

type ReportedContestant = {
  contestantId: string;
  name: string;
  party: string;
  votes: number | null;
  isOwn?: boolean;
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

function asNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

function sumKnown(values: Array<number | null>) {
  const known = values.filter((value): value is number => value !== null);
  if (known.length === 0) return null;
  return known.reduce((total, value) => total + value, 0);
}

function constituencyCode(party?: PartyRow, comparison?: ComparisonRow) {
  if (party?.constituencyCode) return party.constituencyCode;
  const raw = comparison?.constituency || party?.halqa || "";
  return raw.split("·")[0]?.trim() || "Halqa";
}

function constituencyName(party?: PartyRow, comparison?: ComparisonRow) {
  if (party?.constituencyName) return party.constituencyName;
  const raw = comparison?.constituency || party?.halqa || "";
  const parts = raw.split("·").map((part) => part.trim()).filter(Boolean);
  return parts[1] || "";
}

function electionTypeName(party?: PartyRow, comparison?: ComparisonRow) {
  if (party?.electionTypeName) return party.electionTypeName;
  if (comparison?.electionTypeName) return comparison.electionTypeName;
  const raw = comparison?.constituency || party?.halqa || "";
  const parts = raw.split("·").map((part) => part.trim()).filter(Boolean);
  return parts.length > 2 ? parts.slice(2).join(" · ") : "";
}

function buildTile(party?: PartyRow, comparison?: ComparisonRow): HalqaTile | null {
  const contestId = party?.contestId || comparison?.contestId;
  if (!contestId) return null;
  const state = party?.tileStanding || "waiting";
  const code = constituencyCode(party, comparison);
  const typeName = electionTypeName(party, comparison);
  return {
    contestId,
    constituencyId: party?.constituencyId || "",
    registeredVoters: party ? asNumber(party.registeredVoters) : null,
    electionId: party?.electionId || comparison?.electionId || "",
    election: party?.election || comparison?.election || "Election",
    electionTypeId: party?.electionTypeId || comparison?.electionTypeId || typeName || "unknown",
    electionTypeName: typeName || "Assembly",
    province: party?.province || "",
    code,
    halqaName: constituencyName(party, comparison),
    halqa: party?.halqa || comparison?.constituency || [code, constituencyName(party, comparison)].filter(Boolean).join(" · "),
    candidateName: party?.candidateName || comparison?.ownCandidate || "",
    candidateProfileId: party?.candidateProfileId || "",
    state,
    position: party?.tileRank || "—",
    percentage: party?.tilePercentage ? `${party.tilePercentage}%` : "—",
    provisional: party?.tileProvisional !== false,
    partyVotes: (asNumber(party?.stationsReported) ?? 0) > 0 ? asNumber(party?.reportedVotes) : null,
    ownVotes: party ? asNumber(party.ownVotes) : null,
    margin: party ? asNumber(party.margin) : null,
    totalReportedVotes: party ? asNumber(party.totalReportedVotes) : null,
    reportedStations: asNumber(party?.stationsReported) ?? asNumber(comparison?.stationsReported),
    completedStations: comparison ? asNumber(comparison.stationsReported) : null,
    totalStations: asNumber(comparison?.totalStations) ?? asNumber(party?.totalStations),
    assignedStations: party?.assignedStations ?? 0,
    unassignedStations: party?.unassignedStations ?? 0,
    countingInProgressStations: party?.countingInProgressStations ?? 0,
    countingCompletedStations: party?.countingCompletedStations ?? 0,
    countingFinalizedStations: party?.countingFinalizedStations ?? 0,
    form45Stations: party?.form45Stations ?? 0,
    verifiedStations: party?.verifiedStations ?? 0,
    comparison: comparison || null,
    party: party || null,
  };
}

function showCount(value: number | null) {
  return value === null ? "—" : value.toLocaleString("en-US");
}

/** One decimal only when the tenth is not zero, so 60.5 stays 60.5 and 61 stays 61. */
function reportingProgressLabel(reported: number, total: number) {
  const tenths = Math.round(((reported * 100) / total) * 10) / 10;
  return Number.isInteger(tenths) ? String(tenths) : tenths.toFixed(1);
}

export type PartyReportingTile = {
  contestId: string;
  electionId: string;
  election: string;
  electionStatus: string;
  electionDate: string;
  electionTypeId: string;
  electionTypeName: string;
  province: string;
  code: string;
  halqaName: string;
  candidateName: string;
  reportedStations: number | null;
  totalStations: number | null;
};

export function partyReportingTiles(partyRows: PartyRow[], comparisonRows: ComparisonRow[]): PartyReportingTile[] {
  const comparisonById = new Map(comparisonRows.map((row) => [row.contestId, row]));
  return partyRows
    .map((row) => buildTile(row, comparisonById.get(row.contestId)))
    .filter((row): row is HalqaTile => Boolean(row))
    .sort((left, right) => stationSort(left.code, right.code))
    .map((row) => ({
      contestId: row.contestId,
      electionId: row.electionId,
      election: row.election,
      electionStatus: row.party?.electionStatus || row.comparison?.electionStatus || "",
      electionDate: row.party?.electionDate || row.comparison?.electionDate || "",
      electionTypeId: row.electionTypeId,
      electionTypeName: row.electionTypeName,
      province: row.province,
      code: row.code,
      halqaName: row.halqaName,
      candidateName: row.candidateName,
      reportedStations: row.reportedStations,
      totalStations: row.totalStations,
    }));
}

export function partyReportingCoverage(rows: Array<{ reportedStations: number | null; totalStations: number | null }>) {
  const reportedStations = sumKnown(rows.map((row) => row.reportedStations));
  const totalStations = sumKnown(rows.map((row) => row.totalStations));
  const awaitingStations = reportedStations !== null && totalStations !== null ? Math.max(0, totalStations - reportedStations) : null;
  const percent = reportedStations !== null && totalStations ? Math.round((reportedStations / totalStations) * 100) : 0;
  return { reportedStations, totalStations, awaitingStations, percent };
}

export function scopePartyReportingTiles<T extends { electionId: string; electionTypeId: string; province: string }>(
  tiles: T[],
  scope: { electionId: string; typeId: string; province: string },
) {
  const electionId = scope.electionId || "all";
  const electionTiles = tiles.filter((row) => electionId === "all" || row.electionId === electionId);
  const typeIds = new Set(electionTiles.map((row) => row.electionTypeId));
  const typeId = scope.typeId !== "all" && typeIds.has(scope.typeId) ? scope.typeId : "all";
  const typedTiles = electionTiles.filter((row) => typeId === "all" || row.electionTypeId === typeId);
  const provinces = new Set(typedTiles.map((row) => row.province).filter(Boolean));
  const province = scope.province !== "all" && provinces.has(scope.province) ? scope.province : "all";
  const rows = typedTiles.filter((row) => province === "all" || row.province === province);
  return { rows, electionId, typeId, province };
}

function countLabel(value: number | null | undefined) {
  return value === null || value === undefined ? "—" : String(value);
}

const TEXT = {
  EN: {
    overview: "Election Overview",
    election: "Election",
    electionType: "Assembly",
    province: "Province",
    allElections: "All elections",
    allTypes: "All assemblies",
    allProvinces: "All provinces",
    loading: "Loading results…",
    stale: "Showing the last successful update.",
    empty: "This party has no candidates yet.",
    addCandidate: "Add Candidate",
    summary: "Summary",
    candidates: "Candidates",
    halqas: "Total Halqas",
    stations: "Total Polling Stations",
    assignedStations: "Assigned Stations",
    reported: "Reports Received",
    pending: "Reports Pending",
    voterRoll: "Registered Voters",
    reportedVotes: "Reported Votes",
    partyVotesLabel: "Party Votes",
    voteSharePct: "Share of Registered Voters (%)",
    votes: "Party Votes",
    standings: "Live standing",
    ahead: "Ahead",
    behind: "Behind",
    tied: "Equal",
    waiting: "Waiting",
    disputed: "Disputed",
    countingFinal: "Counting completed",
    resultSummary: "Result summary",
    finalAhead: "Final Ahead",
    finalBehind: "Final Behind",
    finalEqual: "Final Equal",
    incomplete: "Incomplete",
    finalDisputed: "Final Disputed",
    constituencies: "Constituencies",
    provincialAssemblies: "Provincial Assemblies",
    search: "Search halqa",
    candidate: "Candidate",
    allCandidates: "All candidates",
    legend: "Standing legend",
    noMatch: "No halqas match this search.",
    provisional: "provisional",
    final: "final",
    reporting: "Reporting progress",
    of: "of",
    openReporting: "Open reporting overview",
    reportedStations: "Stations reported",
    awaiting: "Awaiting reports",
    totalStations: "Total stations",
    geoTitle: "Geographic Reporting Overview",
    map: "Map",
    table: "Table",
    view: "Reporting view",
    selectProvince: "Select a province",
    reportedOf: "reported of",
    stationsWord: "stations",
    noStations: "No stations in this scope",
    region: "Province / Region",
    totalCol: "Total Stations",
    reportedCol: "Reported Stations",
    awaitingCol: "Awaiting Reports",
    percent: "Reporting Percentage",
    noProvince: "No province is recorded for these halqas.",
    counting: "Counting and verification",
    countingDone: "Counting completed",
    form45: "Form-45 received",
    verified: "Verified results",
    disputedHalqas: "Disputed halqas",
    closeHalqa: "Close halqa details",
    yourCandidate: "Your Candidate",
    strongestOpponent: "Strongest Opponent",
    leadingBy: "Leading By",
    behindBy: "Behind By",
    tiedBy: "Tied",
    difference: "Vote Difference",
    totalReported: "Total Reported Votes",
    resultsReceived: "Results Received",
    pendingResults: "Pending Results",
    searchStations: "Search polling stations",
    noStationMatch: "No polling stations match this search.",
    loadingStations: "Loading stations…",
    noStationsAuthorized: "No polling stations are authorized for this contest.",
    voteShare: "Vote Share",
    votesCount: "votes",
    bannerReporting: "Reporting Progress",
    provisionalResult: "Provisional result",
    finalResult: "Final result",
    back: "Back",
    assignedAgent: "Assigned polling agent",
    unassigned: "Unassigned",
    registeredVoters: "Registered voters",
    contestants: "Contestants",
    stationTotal: "Total reported votes",
    countingStatus: "Counting status",
    form45Evidence: "Form-45 evidence",
    verificationStatus: "Verification status",
    form45Photos: "Form-45 attachments",
    noForm45: "No Form-45 photo is attached.",
    viewPhoto: "View photo",
    verify: "Mark as Verified",
    dispute: "Mark as Disputed",
    disputeReason: "Reason for dispute",
    verifyWaiting: "Verification is available after counting is completed and a Form-45 photo is attached.",
    noContestants: "No contestant votes yet.",
    fullDetails: "View Full Details",
    reportedOfStations: "reported",
    showMore: "Show more",
    showLess: "Show less",
  },
  UR: {
    overview: "الیکشن کا جائزہ",
    election: "الیکشن",
    electionType: "اسمبلی",
    province: "صوبہ",
    allElections: "تمام الیکشن",
    allTypes: "تمام اسمبلیاں",
    allProvinces: "تمام صوبے",
    loading: "نتائج لوڈ ہو رہے ہیں…",
    stale: "آخری کامیاب اعداد دکھائے جا رہے ہیں۔",
    empty: "اس پارٹی کا ابھی کوئی امیدوار نہیں۔",
    addCandidate: "امیدوار شامل کریں",
    summary: "خلاصہ",
    candidates: "امیدوار",
    halqas: "کل حلقے",
    stations: "کل پولنگ اسٹیشن",
    assignedStations: "مقرر اسٹیشن",
    reported: "موصول رپورٹس",
    pending: "باقی رپورٹس",
    voterRoll: "رجسٹرڈ ووٹر",
    reportedVotes: "رپورٹ شدہ ووٹ",
    partyVotesLabel: "پارٹی ووٹ",
    voteSharePct: "رجسٹرڈ ووٹرز کا حصہ (%)",
    votes: "پارٹی ووٹ",
    standings: "لائیو صورتِ حال",
    ahead: "آگے",
    behind: "پیچھے",
    tied: "برابر",
    waiting: "انتظار",
    disputed: "متنازع",
    countingFinal: "گنتی مکمل",
    resultSummary: "نتائج کا خلاصہ",
    finalAhead: "حتمی آگے",
    finalBehind: "حتمی پیچھے",
    finalEqual: "حتمی برابر",
    incomplete: "نامکمل",
    finalDisputed: "حتمی متنازع",
    constituencies: "حلقے",
    provincialAssemblies: "صوبائی اسمبلیاں",
    search: "حلقہ تلاش کریں",
    candidate: "امیدوار",
    allCandidates: "تمام امیدوار",
    legend: "رنگوں کی وضاحت",
    noMatch: "اس تلاش سے کوئی حلقہ نہیں ملا۔",
    provisional: "عارضی",
    final: "حتمی",
    reporting: "رپورٹنگ",
    of: "از",
    openReporting: "رپورٹنگ کا جائزہ کھولیں",
    reportedStations: "رپورٹ شدہ اسٹیشن",
    awaiting: "باقی اسٹیشن",
    totalStations: "کل اسٹیشن",
    geoTitle: "جغرافیائی رپورٹنگ",
    map: "نقشہ",
    table: "جدول",
    view: "رپورٹنگ کا منظر",
    selectProvince: "صوبہ منتخب کریں",
    reportedOf: "رپورٹ شدہ از",
    stationsWord: "اسٹیشن",
    noStations: "اس دائرے میں کوئی اسٹیشن نہیں",
    region: "صوبہ / علاقہ",
    totalCol: "کل اسٹیشن",
    reportedCol: "رپورٹ شدہ اسٹیشن",
    awaitingCol: "باقی رپورٹس",
    percent: "رپورٹنگ فیصد",
    noProvince: "ان حلقوں کا صوبہ درج نہیں۔",
    counting: "گنتی اور تصدیق",
    countingDone: "گنتی مکمل",
    form45: "فارم 45 موصول",
    verified: "تصدیق شدہ نتائج",
    disputedHalqas: "متنازع حلقے",
    closeHalqa: "حلقے کی تفصیل بند کریں",
    yourCandidate: "آپ کا امیدوار",
    strongestOpponent: "مضبوط ترین مخالف",
    leadingBy: "آگے",
    behindBy: "پیچھے",
    tiedBy: "برابر",
    difference: "ووٹوں کا فرق",
    totalReported: "کل رپورٹ شدہ ووٹ",
    resultsReceived: "نتائج موصول",
    pendingResults: "باقی نتائج",
    searchStations: "پولنگ اسٹیشن تلاش کریں",
    noStationMatch: "اس تلاش سے کوئی پولنگ اسٹیشن نہیں ملا۔",
    loadingStations: "اسٹیشن لوڈ ہو رہے ہیں…",
    noStationsAuthorized: "اس مقابلے کے لیے کوئی پولنگ اسٹیشن مجاز نہیں۔",
    voteShare: "ووٹ شیئر",
    votesCount: "ووٹ",
    bannerReporting: "رپورٹنگ",
    provisionalResult: "عارضی نتیجہ",
    finalResult: "حتمی نتیجہ",
    back: "واپس",
    assignedAgent: "مقرر پولنگ ایجنٹ",
    unassigned: "مقرر نہیں",
    registeredVoters: "رجسٹرڈ ووٹر",
    contestants: "امیدوار",
    stationTotal: "کل رپورٹ شدہ ووٹ",
    countingStatus: "گنتی کی صورتحال",
    form45Evidence: "فارم 45",
    verificationStatus: "تصدیق",
    form45Photos: "فارم 45 منسلکات",
    noForm45: "فارم 45 کی تصویر منسلک نہیں۔",
    viewPhoto: "تصویر دیکھیں",
    verify: "تصدیق شدہ قرار دیں",
    dispute: "متنازع قرار دیں",
    disputeReason: "تنازع کی وجہ",
    verifyWaiting: "تصدیق گنتی مکمل ہونے اور فارم 45 کی تصویر کے بعد دستیاب ہے۔",
    noContestants: "ابھی کسی امیدوار کے ووٹ نہیں۔",
    fullDetails: "مکمل تفصیل",
    reportedOfStations: "رپورٹ شدہ",
    showMore: "مزید دکھائیں",
    showLess: "کم دکھائیں",
  },
} as const;

const MOBILE_TILE_PREVIEW = 4;

function useMobileOverview() {
  const [mobile, setMobile] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 720px)");
    const sync = () => setMobile(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return mobile;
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
  const { language } = useShell();
  const text = TEXT[language];
  const navigate = useNavigate();
  const memory = readOverviewMemory("party");
  const [query, setQuery] = useState(memory.query || "");
  const [candidateId, setCandidateId] = useState(memory.candidateId || "all");
  const [standingFilter, setStandingFilter] = useState<StandingState | "">((memory.standing as StandingState | "") || "");
  const [electionId, setElectionId] = useState(memory.electionId || "");
  const [typeId, setTypeId] = useState(memory.typeId || "all");
  const [province, setProvince] = useState(memory.province || "all");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const mobileLayout = useMobileOverview();

  useEffect(() => {
    writeOverviewMemory("party", {
      ...(electionId ? { electionId } : {}),
      typeId,
      province,
      candidateId,
      query,
      standing: standingFilter,
    });
  }, [electionId, typeId, province, candidateId, query, standingFilter]);

  useEffect(() => {
    const saved = readOverviewMemory("party");
    const frame = window.requestAnimationFrame(() => {
      if (saved.scroll) window.scrollTo(0, saved.scroll);
      const scroller = document.querySelector(".party-command-scroll");
      if (scroller instanceof HTMLElement && saved.tileScroll) scroller.scrollTop = saved.tileScroll;
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function openHalqa(path: string) {
    const scroller = document.querySelector(".party-command-scroll");
    writeOverviewMemory("party", {
      scroll: window.scrollY,
      tileScroll: scroller instanceof HTMLElement ? scroller.scrollTop : 0,
    });
    navigate(path);
  }

  const tiles = useMemo(() => {
    const comparisonById = new Map(comparisonRows.map((row) => [row.contestId, row]));
    return partyRows
      .map((row) => buildTile(row, comparisonById.get(row.contestId)))
      .filter((row): row is HalqaTile => Boolean(row))
      .sort((left, right) => stationSort(left.code, right.code));
  }, [partyRows, comparisonRows]);

  const electionOptions = useMemo(() => {
    const map = new Map<string, { id: string; title: string; status: string; date: string }>();
    for (const row of tiles) {
      if (!row.electionId) continue;
      const status = row.party?.electionStatus || row.comparison?.electionStatus || "";
      const date = row.party?.electionDate || row.comparison?.electionDate || "";
      const current = map.get(row.electionId);
      if (!current) {
        map.set(row.electionId, { id: row.electionId, title: row.election, status, date });
        continue;
      }
      if (!current.status && status) current.status = status;
      if (!current.date && date) current.date = date;
    }
    return [...map.values()].sort((left, right) => left.title.localeCompare(right.title));
  }, [tiles]);
  const electionActive = loading
    ? (electionId || "all")
    : resolvePartyOverviewElection(electionId, electionOptions);
  useEffect(() => {
    if (loading) return;
    const saved = electionId || readOverviewMemory("party").electionId || "";
    const chosen = resolvePartyOverviewElection(saved, electionOptions);
    if (chosen !== electionId) setElectionId(chosen);
  }, [electionId, loading, electionOptions]);
  const electionChoices = electionOptions;
  const electionTiles = tiles.filter((row) => electionActive === "all" || row.electionId === electionActive);
  const types = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of electionTiles) {
      if (!map.has(row.electionTypeId)) map.set(row.electionTypeId, row.electionTypeName);
    }
    return [...map.entries()].sort((left, right) => left[1].localeCompare(right[1]));
  }, [electionTiles]);
  const typeActive = types.some(([id]) => id === typeId) ? typeId : "all";
  const typedTiles = electionTiles.filter((row) => typeActive === "all" || row.electionTypeId === typeActive);
  const provinces = useMemo(() => {
    const names = new Set<string>();
    for (const row of typedTiles) if (row.province) names.add(row.province);
    return [...names].sort((left, right) => left.localeCompare(right));
  }, [typedTiles]);
  const provinceActive = provinces.includes(province) ? province : "all";
  const scoped = scopePartyReportingTiles(tiles, {
    electionId: electionActive,
    typeId: typeActive,
    province: provinceActive,
  }).rows;
  const candidates = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of electionTiles) {
      const id = row.candidateProfileId || row.candidateName;
      if (!id || !row.candidateName) continue;
      if (!map.has(id)) map.set(id, row.candidateName);
    }
    return [...map.entries()].sort((left, right) => left[1].localeCompare(right[1]));
  }, [electionTiles]);
  const candidateActive = candidates.some(([id]) => id === candidateId) ? candidateId : "all";
  const needle = query.trim().toLowerCase();
  const visible = scoped.filter((row) => {
    if (candidateActive !== "all" && (row.candidateProfileId || row.candidateName) !== candidateActive) return false;
    if (!needle) return true;
    return [row.code, row.halqaName, row.candidateName, row.electionTypeName, row.election]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  });
  const groups = useMemo(
    () => constituencySections(visible, text.provincialAssemblies),
    [visible, text.provincialAssemblies],
  );

  const { reportedStations, totalStations, awaitingStations: pendingStations } = partyReportingCoverage(scoped);
  const assignedStations = scoped.reduce((total, row) => total + row.assignedStations, 0);
  const countingCompleted = scoped.reduce((total, row) => total + row.countingCompletedStations, 0);
  const form45Stations = scoped.reduce((total, row) => total + row.form45Stations, 0);
  const verifiedStations = scoped.reduce((total, row) => total + row.verifiedStations, 0);
  const provinceReports = useMemo(() => {
    const map = new Map<string, { reported: number; total: number }>();
    for (const row of scoped) {
      const name = row.province || "";
      if (!name) continue;
      const current = map.get(name) || { reported: 0, total: 0 };
      if (row.reportedStations !== null) current.reported += row.reportedStations;
      if (row.totalStations !== null) current.total += row.totalStations;
      map.set(name, current);
    }
    return [...map.entries()]
      .map(([name, counts]) => ({
        name,
        percent: counts.total > 0 ? Math.round((counts.reported / counts.total) * 100) : null,
        reported: counts.reported,
        total: counts.total,
        awaiting: Math.max(0, counts.total - counts.reported),
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [scoped]);
  const voteTotals = liveVoteTotals(scoped);
  const standing = {
    ahead: scoped.filter((row) => row.state === "ahead").length,
    behind: scoped.filter((row) => row.state === "behind").length,
    tied: scoped.filter((row) => row.state === "tied").length,
    waiting: scoped.filter((row) => row.state === "waiting").length,
    disputed: scoped.filter((row) => row.state === "disputed").length,
  };
  const ringRadius = 46;
  const ringLength = 2 * Math.PI * ringRadius;
  const progressRatio = reportedStations !== null && totalStations ? reportedStations / totalStations : 0;
  const progressLabel = reportedStations !== null && totalStations ? reportingProgressLabel(reportedStations, totalStations) : null;
  const ringOffset = ringLength - progressRatio * ringLength;
  const reportingFraction = totalStations
    ? `${showCount(reportedStations)} ${text.of} ${showCount(totalStations)} ${text.stationsWord}`
    : "—";
  const reportingTo = `/party-admin/dashboard/reporting?${new URLSearchParams({
    election: electionActive,
    assembly: typeActive,
    province: provinceActive,
  }).toString()}`;

  const resultRows = (rows: HalqaTile[]) => rows.map((row) => ({
    state: performanceStanding(row.state, row.position),
  }));

  const revealAllTiles = Boolean(needle) || candidateActive !== "all" || Boolean(standingFilter);
  const previewRows = (groupId: string, rows: HalqaTile[]) => {
    if (!mobileLayout || revealAllTiles || expandedGroups[groupId] || rows.length <= MOBILE_TILE_PREVIEW) return rows;
    return rows.slice(0, MOBILE_TILE_PREVIEW);
  };

  const renderConstituencyTiles = (rows: HalqaTile[]) => (
    <div className="party-command-tiles">
      {rows.map((row) => {
        const totalStations = row.party?.totalStations ?? row.totalStations ?? 0;
        const countingFinal = constituencyCountingIsFinal(row.countingFinalizedStations, totalStations);
        const reportedStations = row.party?.stationsReported ?? row.reportedStations;
        const appearance = TILE[performanceStanding(row.state, row.position)];
        return (
          <ConstituencyTile
            key={row.contestId}
            code={row.code}
            rank={row.position}
            margin={formatTileMargin(row.margin, row.state)}
            reportedStations={reportedStations}
            totalStations={row.party?.totalStations ?? row.totalStations}
            countingFinal={countingFinal}
            candidateName={row.candidateName}
            dimmed={Boolean(standingFilter && row.state !== standingFilter)}
            background={appearance.color}
            color={appearance.ink}
            ariaLabel={`${row.code}, ${row.candidateName || text.candidate}, ${row.position}, ${formatTileMargin(row.margin, row.state)}, ${countLabel(row.ownVotes)} ${text.votesCount}${countingFinal ? `, ${text.countingFinal}` : ""}`}
            onClick={() => openHalqa(`/party-admin/dashboard/contests/${row.contestId}`)}
          />
        );
      })}
    </div>
  );

  const renderGroupTiles = (groupId: string, rows: HalqaTile[]) => {
    const shown = previewRows(groupId, rows);
    const canToggle = mobileLayout && !revealAllTiles && rows.length > MOBILE_TILE_PREVIEW;
    return (
      <>
        {renderConstituencyTiles(shown)}
        {canToggle ? (
          <button
            type="button"
            className="party-command-show-more"
            aria-expanded={Boolean(expandedGroups[groupId])}
            onClick={() => setExpandedGroups((current) => ({ ...current, [groupId]: !current[groupId] }))}
          >
            {expandedGroups[groupId] ? text.showLess : text.showMore}
          </button>
        ) : null}
      </>
    );
  };

  return (
    <div className="party-command" dir={language === "UR" ? "rtl" : "ltr"}>
      <header className="party-command-bar">
        <h1>{text.overview}</h1>
        <div className="party-command-filters">
          <label>
            {text.election}
            <select value={electionActive} onChange={(event) => setElectionId(event.target.value)} aria-label={text.election}>
              <option value="all">{text.allElections}</option>
              {electionChoices.map((row) => (
                <option key={row.id} value={row.id}>{row.title}</option>
              ))}
            </select>
          </label>
          <label>
            {text.electionType}
            <select value={typeActive} onChange={(event) => setTypeId(event.target.value)} aria-label={text.electionType}>
              <option value="all">{text.allTypes}</option>
              {types.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            {text.province}
            <select value={provinceActive} onChange={(event) => setProvince(event.target.value)} aria-label={text.province}>
              <option value="all">{text.allProvinces}</option>
              {provinces.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {loading ? <p className="party-command-note">{text.loading}</p> : null}
      {error && tiles.length === 0 && !loading ? <p className="party-command-note" role="alert">{error}</p> : null}
      {error && tiles.length > 0 ? <p className="party-command-note" role="status">{text.stale} {error}</p> : null}
      {!loading && !error && tiles.length === 0 ? (
        <section className="party-command-empty">
          <p>{text.empty}</p>
          <Link className="button primary" to="/party-admin/candidates">{text.addCandidate}</Link>
        </section>
      ) : null}

      {tiles.length > 0 ? (
        <>
          <section className="party-command-stats" aria-label={text.summary}>
            <article><Icon name="map" size={18} /><span>{text.halqas}</span><CountUpStrong text={showCount(scoped.length)} /></article>
            <article><Icon name="stations" size={18} /><span>{text.stations}</span><CountUpStrong text={showCount(totalStations)} /></article>
            <article><Icon name="people" size={18} /><span>{text.assignedStations}</span><CountUpStrong text={showCount(assignedStations)} /></article>
            <article><Icon name="clipboard" size={18} /><span>{text.reported}</span><CountUpStrong text={showCount(reportedStations)} /></article>
            <article><Icon name="alert" size={18} /><span>{text.pending}</span><CountUpStrong text={showCount(pendingStations)} /></article>
          </section>

          <section className="party-command-stats is-four" aria-label={text.reportedVotes}>
            <article><Icon name="people" size={18} /><span>{text.voterRoll}</span><CountUpStrong text={showCount(voteTotals.registeredVoters)} /></article>
            <article><Icon name="clipboard" size={18} /><span>{text.reportedVotes}</span><CountUpStrong text={showCount(voteTotals.totalVotes)} /></article>
            <article><Icon name="trend" size={18} /><span>{text.partyVotesLabel}</span><CountUpStrong text={showCount(voteTotals.ownVotes)} /></article>
            <article><Icon name="verification" size={18} /><span>{text.voteSharePct}</span><CountUpStrong text={shareOfRegisteredVoters(voteTotals.ownVotes, voteTotals.registeredVoters)} /></article>
          </section>

          <section className="party-command-standings" aria-label={text.standings}>
            {(["ahead", "behind", "tied", "waiting", "disputed"] as StandingState[]).map((state) => (
              <button
                key={state}
                type="button"
                className={`is-${state}`}
                aria-pressed={standingFilter === state}
                onClick={() => setStandingFilter((current) => current === state ? "" : state)}
              >
                <span>{TILE[state].mark} {text[state]}</span>
                <CountUpStrong text={showCount(standing[state])} />
              </button>
            ))}
          </section>

          <section className="party-command-map is-inline-legend" aria-label={text.constituencies}>
            <header>
              <div className="party-command-map-heading">
                <h2>{text.constituencies}</h2>
                <div className="party-command-legend" aria-label={text.legend}>
                  {(["ahead", "behind", "tied", "waiting", "disputed"] as StandingState[]).map((state) => (
                    <p key={state}><i style={{ background: TILE[state].color }} />{TILE[state].mark} {text[state]}</p>
                  ))}
                  <p><FinalMark /> — {text.countingFinal}</p>
                </div>
              </div>
              <div className="party-command-map-tools">
                <select
                  aria-label={text.candidate}
                  value={candidateActive}
                  onChange={(event) => setCandidateId(event.target.value)}
                >
                  <option value="all">{text.allCandidates}</option>
                  {candidates.map(([id, name]) => (
                    <option key={id} value={id}>{name}</option>
                  ))}
                </select>
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={text.search}
                  aria-label={text.search}
                />
              </div>
            </header>
            <div className="party-command-map-body">
              <div className="party-command-scroll">
                {groups.length === 0 ? <p className="party-command-note">{text.noMatch}</p> : null}
                <div className="party-command-groups">
                  {groups.map((group) => group.kind === "provincial" ? (
                    <section key={group.id} className="party-command-provinces">
                      <h3>{group.heading}</h3>
                      {group.provinces.map((provinceGroup) => (
                        <section key={provinceGroup.id} className="party-command-province">
                          <div className="party-command-assembly">
                            <div className="party-command-assembly-main">
                              <h4>{provinceGroup.heading} <span>{showCount(provinceGroup.rows.length)}</span></h4>
                              {renderGroupTiles(provinceGroup.id, provinceGroup.rows)}
                            </div>
                            <AssemblyResultCards rows={resultRows(provinceGroup.rows)} text={text} />
                          </div>
                        </section>
                      ))}
                    </section>
                  ) : (
                    <section key={group.id} className="party-command-assembly">
                      <div className="party-command-assembly-main">
                        <h3>{group.heading} <span>{showCount(group.rows.length)}</span></h3>
                        {renderGroupTiles(group.id, group.rows)}
                      </div>
                      <AssemblyResultCards rows={resultRows(group.rows)} text={text} />
                    </section>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Temporary preview: Polling Stations section hidden on the Party Admin overview.
          <StationOverview
            contests={scoped
              .filter((row) => candidateActive === "all" || (row.candidateProfileId || row.candidateName) === candidateActive)
              .map((row) => ({ contestId: row.contestId, code: row.code, name: row.halqaName }))}
            onOpen={(contestId, stationId) => openHalqa(`/party-admin/dashboard/contests/${contestId}/stations/${stationId}`)}
          />
          */}

          <section className="party-command-panels">
            <Link
              className="party-command-panel party-reporting-card"
              to={reportingTo}
              aria-label={`${text.openReporting}. ${text.reporting}. ${reportingFraction}. ${text.reportedStations} ${showCount(reportedStations)}. ${text.awaiting} ${showCount(pendingStations)}. ${text.totalStations} ${showCount(totalStations)}.`}
            >
              <div className="party-reporting-copy">
                <h2>{text.reporting}</h2>
                <p className="party-reporting-fraction">{reportingFraction}</p>
              </div>
              <div className="party-reporting-body">
                <div className="party-reporting-ring-wrap">
                  <svg className="party-reporting-ring" viewBox="0 0 120 120" aria-hidden="true">
                    <circle className="party-reporting-track" cx="60" cy="60" r={ringRadius} />
                    <circle
                      className="party-reporting-arc"
                      cx="60"
                      cy="60"
                      r={ringRadius}
                      strokeDasharray={ringLength}
                      strokeDashoffset={ringOffset}
                      strokeLinecap={progressRatio > 0 && progressRatio < 1 ? "round" : "butt"}
                    />
                  </svg>
                  <strong className="party-reporting-percent">
                    {progressLabel !== null ? <>{progressLabel}<span>%</span></> : "—"}
                  </strong>
                </div>
                <dl className="party-reporting-stats">
                  <div className="is-reported"><dt>{text.reportedStations}</dt><dd>{showCount(reportedStations)}</dd></div>
                  <div><dt>{text.awaiting}</dt><dd>{showCount(pendingStations)}</dd></div>
                  <div><dt>{text.totalStations}</dt><dd>{showCount(totalStations)}</dd></div>
                </dl>
              </div>
              <span className="party-reporting-open">
                {text.openReporting}
                <Icon name="arrow" size={16} />
              </span>
            </Link>
            <GeographicReporting
              reports={provinceReports}
              language={language}
              text={{
                geoTitle: text.geoTitle,
                map: text.map,
                table: text.table,
                view: text.view,
                selectProvince: text.selectProvince,
                reportedOf: text.reportedOf,
                stationsWord: text.stationsWord,
                noStations: text.noStations,
                region: text.region,
                totalCol: text.totalCol,
                reportedCol: text.reportedCol,
                awaitingCol: text.awaitingCol,
                percent: text.percent,
                noProvince: text.noProvince,
              }}
            />
            <article className="party-command-panel party-counting-panel" aria-label={text.counting}>
              <h2>{text.counting}</h2>
              <dl className="party-command-checks">
                <div className="is-done"><dt><Icon name="check" size={16} /><span>{text.countingDone}</span></dt><dd>{showCount(countingCompleted)}</dd></div>
                <div className="is-form"><dt><Icon name="clipboard" size={16} /><span>{text.form45}</span></dt><dd>{showCount(form45Stations)}</dd></div>
                <div className="is-verified"><dt><Icon name="verification" size={16} /><span>{text.verified}</span></dt><dd>{showCount(verifiedStations)}</dd></div>
                <div className="is-disputed"><dt><Icon name="alert" size={16} /><span>{text.disputedHalqas}</span></dt><dd>{showCount(standing.disputed)}</dd></div>
              </dl>
            </article>
          </section>
        </>
      ) : null}

    </div>
  );
}
