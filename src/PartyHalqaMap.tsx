import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "./api";
import { useShell } from "./AppShell";
import { Icon } from "./Icon";
import { watchContests } from "./liveResults";
import { liveVoteTotals, performanceStanding } from "./candidateOverviewMath";
import { GeographicReporting } from "./GeographicReporting";
import { StationOverview } from "./StationOverview";
import { stationCandidatePlace, stationSort, type StationRow } from "./stationTiles";

export type ComparisonRow = {
  contestId: string;
  election?: string;
  electionId?: string;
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
  electionTypeId?: string | null;
  electionTypeName?: string | null;
  reportedVotes?: number | null;
  ownVotes?: number | null;
  totalReportedVotes?: number | null;
  stationsReported?: number;
  totalStations?: number;
  tileStanding?: "ahead" | "behind" | "tied" | "waiting" | "disputed" | null;
  tilePercentage?: string | null;
  tileRank?: string | null;
  tileProvisional?: boolean;
  province?: string | null;
  assignedStations?: number;
  unassignedStations?: number;
  countingInProgressStations?: number;
  countingCompletedStations?: number;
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
  totalReportedVotes: number | null;
  reportedStations: number | null;
  completedStations: number | null;
  totalStations: number | null;
  assignedStations: number;
  unassignedStations: number;
  countingInProgressStations: number;
  countingCompletedStations: number;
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
  ahead: { mark: "↑", color: "#16816D", ink: "#fff" },
  behind: { mark: "↓", color: "#C75158", ink: "#fff" },
  tied: { mark: "=", color: "#D5A13B", ink: "#17313b" },
  waiting: { mark: "○", color: "#DDE3E6", ink: "#17313b" },
  disputed: { mark: "!", color: "#79618E", ink: "#fff" },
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
    totalReportedVotes: party ? asNumber(party.totalReportedVotes) : null,
    reportedStations: asNumber(party?.stationsReported) ?? asNumber(comparison?.stationsReported),
    completedStations: comparison ? asNumber(comparison.stationsReported) : null,
    totalStations: asNumber(comparison?.totalStations) ?? asNumber(party?.totalStations),
    assignedStations: party?.assignedStations ?? 0,
    unassignedStations: party?.unassignedStations ?? 0,
    countingInProgressStations: party?.countingInProgressStations ?? 0,
    countingCompletedStations: party?.countingCompletedStations ?? 0,
    form45Stations: party?.form45Stations ?? 0,
    verifiedStations: party?.verifiedStations ?? 0,
    comparison: comparison || null,
    party: party || null,
  };
}

function codePrefix(code: string) {
  return (code.match(/^[A-Za-z]+/) || [""])[0].toUpperCase();
}

function groupHeading(typeName: string, codes: string[]) {
  const prefixes = [...new Set(codes.map(codePrefix).filter(Boolean))];
  if (prefixes.length === 1) return `${prefixes[0]} — ${typeName}`;
  return typeName;
}

function showCount(value: number | null) {
  return value === null ? "—" : String(value);
}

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
    voteSharePct: "Vote Share (%)",
    votes: "Party Votes",
    standings: "Live standing",
    ahead: "Ahead",
    behind: "Behind",
    tied: "Equal",
    waiting: "Waiting",
    disputed: "Disputed",
    constituencies: "Constituencies",
    search: "Search halqa",
    candidate: "Candidate",
    allCandidates: "All candidates",
    legend: "Standing legend",
    noMatch: "No halqas match this search.",
    provisional: "provisional",
    final: "final",
    reporting: "Reporting progress",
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
    voteSharePct: "ووٹ شیئر (%)",
    votes: "پارٹی ووٹ",
    standings: "لائیو صورتِ حال",
    ahead: "آگے",
    behind: "پیچھے",
    tied: "برابر",
    waiting: "انتظار",
    disputed: "متنازع",
    constituencies: "حلقے",
    search: "حلقہ تلاش کریں",
    candidate: "امیدوار",
    allCandidates: "تمام امیدوار",
    legend: "رنگوں کی وضاحت",
    noMatch: "اس تلاش سے کوئی حلقہ نہیں ملا۔",
    provisional: "عارضی",
    final: "حتمی",
    reporting: "رپورٹنگ",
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
  },
} as const;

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
  const [query, setQuery] = useState("");
  const [candidateId, setCandidateId] = useState("all");
  const [standingFilter, setStandingFilter] = useState<StandingState | "">("");
  const [electionId, setElectionId] = useState("");
  const [typeId, setTypeId] = useState("all");
  const [province, setProvince] = useState("all");
  const [openId, setOpenId] = useState("");
  const [openStationId, setOpenStationId] = useState("");
  const [stationQuery, setStationQuery] = useState("");
  const [partyReport, setPartyReport] = useState<ReportedPayload | null>(null);
  const [partyStations, setPartyStations] = useState<PartyStation[] | null>(null);
  const [comparisonStations, setComparisonStations] = useState<ComparisonStation[] | null>(null);
  const [stationsError, setStationsError] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [photoId, setPhotoId] = useState("");
  const [disputeReason, setDisputeReason] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [reviewing, setReviewing] = useState(false);

  const tiles = useMemo(() => {
    const comparisonById = new Map(comparisonRows.map((row) => [row.contestId, row]));
    return partyRows
      .map((row) => buildTile(row, comparisonById.get(row.contestId)))
      .filter((row): row is HalqaTile => Boolean(row))
      .sort((left, right) => stationSort(left.code, right.code));
  }, [partyRows, comparisonRows]);

  const elections = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of tiles) {
      if (row.electionId && !map.has(row.electionId)) map.set(row.electionId, row.election);
    }
    return [...map.entries()].sort((left, right) => left[1].localeCompare(right[1]));
  }, [tiles]);
  const electionActive = electionId === "all" || elections.some(([id]) => id === electionId) ? electionId || elections[0]?.[0] || "all" : elections[0]?.[0] || "all";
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
  const scoped = typedTiles.filter((row) => provinceActive === "all" || row.province === provinceActive);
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
  const groups = useMemo(() => {
    const map = new Map<string, HalqaTile[]>();
    for (const row of visible) {
      const list = map.get(row.electionTypeId) || [];
      list.push(row);
      map.set(row.electionTypeId, list);
    }
    return [...map.entries()]
      .map(([id, rows]) => {
        const ordered = [...rows].sort((left, right) => stationSort(left.code, right.code));
        return {
          id,
          heading: groupHeading(ordered[0]?.electionTypeName || "Assembly", ordered.map((row) => row.code)),
          rows: ordered,
        };
      })
      .filter((group) => group.rows.length > 0)
      .sort((left, right) => left.heading.localeCompare(right.heading));
  }, [visible]);

  const reportedStations = sumKnown(scoped.map((row) => row.reportedStations));
  const totalStations = sumKnown(scoped.map((row) => row.totalStations));
  const assignedStations = scoped.reduce((total, row) => total + row.assignedStations, 0);
  const pendingStations = reportedStations !== null && totalStations !== null ? Math.max(0, totalStations - reportedStations) : null;
  const progress = reportedStations !== null && totalStations ? Math.round((reportedStations / totalStations) * 100) : 0;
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
  const openRow = tiles.find((row) => row.contestId === openId) || null;

  useEffect(() => {
    setPhotoUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return "";
    });
    setPhotoId("");
    setDisputeReason("");
    setReviewError("");
  }, [openStationId, openId]);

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
    if (openId && tiles.length > 0 && !tiles.some((row) => row.contestId === openId)) {
      setOpenId("");
      setOpenStationId("");
      setStationQuery("");
    }
  }, [openId, tiles]);

  useEffect(() => {
    if (!openId) {
      setPartyReport(null);
      setPartyStations(null);
      setComparisonStations(null);
      setStationsError("");
      setStationQuery("");
      return;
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
          problems.push(reason instanceof Error ? reason.message : "Full counts could not be loaded.");
        }
        if (partyResult.status === "fulfilled") {
          const payload = partyResult.value || {};
          setPartyReport(payload);
          setPartyStations(Array.isArray(payload.stations) ? payload.stations : []);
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
  const bannerState = partyReport?.tile?.standing || openRow?.state || "waiting";
  const bannerRank = partyReport?.tile?.rank || openRow?.position || "—";
  const bannerShare = partyReport?.tile?.percentage ? `${partyReport.tile.percentage}%` : openRow?.percentage || "—";
  const bannerProvisional = partyReport ? partyReport.provisional !== false : openRow?.provisional !== false;
  const reportedCount = partyReport?.stationsReported ?? openRow?.reportedStations ?? 0;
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

  const stationFiles = selected?.partyStation?.evidenceFiles || [];
  const canVerify = selected?.partyStation?.countingStatus === "COMPLETED" && stationFiles.length > 0 && Boolean(selected.partyStation.reviewSubmissionId);

  async function viewPhoto(file: { id: string; submissionId: string }) {
    setReviewError("");
    try {
      const response = await api.file(`/agents/results/${file.submissionId}/evidence/${file.id}`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      setPhotoUrl((current) => {
        if (current) URL.revokeObjectURL(current);
        return url;
      });
      setPhotoId(file.id);
    } catch (err: unknown) {
      setReviewError(err instanceof Error ? err.message : "The Form-45 photo could not be opened.");
    }
  }

  async function reviewStation(status: "VERIFIED" | "DISPUTED") {
    const submissionId = selected?.partyStation?.reviewSubmissionId;
    if (!openId || !submissionId || !canVerify) return;
    setReviewing(true);
    setReviewError("");
    try {
      await api.post(`/agents/results/${submissionId}/review`, {
        status,
        reason: status === "DISPUTED" ? disputeReason.trim() : undefined,
      });
      const payload = await api.get(`/results/party-reported/contests/${openId}/stations`);
      setPartyReport(payload);
      setPartyStations(Array.isArray(payload.stations) ? payload.stations : []);
      if (status === "DISPUTED") setDisputeReason("");
    } catch (err: unknown) {
      setReviewError(err instanceof Error ? err.message : "Verification could not be saved.");
    } finally {
      setReviewing(false);
    }
  }

  function closeDrawer() {
    setOpenId("");
    setOpenStationId("");
  }

  const ringRadius = 28;
  const ringLength = 2 * Math.PI * ringRadius;
  const ringOffset = ringLength - ((totalStations ? progress : 0) / 100) * ringLength;

  return (
    <div className="party-command" dir={language === "UR" ? "rtl" : "ltr"}>
      <header className="party-command-bar">
        <h1>{text.overview}</h1>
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
            <article><Icon name="map" size={18} /><span>{text.halqas}</span><strong>{scoped.length}</strong></article>
            <article><Icon name="stations" size={18} /><span>{text.stations}</span><strong>{showCount(totalStations)}</strong></article>
            <article><Icon name="people" size={18} /><span>{text.assignedStations}</span><strong>{assignedStations}</strong></article>
            <article><Icon name="clipboard" size={18} /><span>{text.reported}</span><strong>{showCount(reportedStations)}</strong></article>
            <article><Icon name="alert" size={18} /><span>{text.pending}</span><strong>{showCount(pendingStations)}</strong></article>
          </section>

          <section className="party-command-stats is-four" aria-label={text.reportedVotes}>
            <article><Icon name="people" size={18} /><span>{text.voterRoll}</span><strong>{showCount(voteTotals.registeredVoters)}</strong></article>
            <article><Icon name="clipboard" size={18} /><span>{text.reportedVotes}</span><strong>{showCount(voteTotals.totalVotes)}</strong></article>
            <article><Icon name="trend" size={18} /><span>{text.partyVotesLabel}</span><strong>{showCount(voteTotals.ownVotes)}</strong></article>
            <article><Icon name="verification" size={18} /><span>{text.voteSharePct}</span><strong>{voteTotals.share || "—"}</strong></article>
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
                <strong>{standing[state]}</strong>
              </button>
            ))}
          </section>

          <section className="party-command-map" aria-label={text.constituencies}>
            <header>
              <h2>{text.constituencies}</h2>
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
                  {groups.map((group) => (
                    <section key={group.id}>
                      <h3>{group.heading} <span>{group.rows.length}</span></h3>
                      <div className="party-command-tiles">
                        {group.rows.map((row) => (
                          <div key={row.contestId} className="party-command-seat">
                            <button
                              type="button"
                              className={`party-command-tile ${openId === row.contestId ? "is-selected" : ""} ${standingFilter && row.state !== standingFilter ? "is-dimmed" : ""}`}
                              style={{ background: TILE[performanceStanding(row.state, row.position)].color, color: TILE[performanceStanding(row.state, row.position)].ink }}
                              aria-pressed={openId === row.contestId}
                              aria-label={`${row.code}, ${row.candidateName || text.candidate}, ${row.position}, ${countLabel(row.ownVotes)} ${text.votesCount}`}
                              onClick={() => {
                                setOpenStationId("");
                                setOpenId(row.contestId);
                              }}
                            >
                              <span>{row.code}</span>
                              <strong>{row.position}</strong>
                              <small>{countLabel(row.ownVotes)}</small>
                            </button>
                            <p className="party-command-candidate" title={row.candidateName || undefined}>{row.candidateName || "—"}</p>
                          </div>
                        ))}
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
            contests={scoped
              .filter((row) => candidateActive === "all" || (row.candidateProfileId || row.candidateName) === candidateActive)
              .map((row) => ({ contestId: row.contestId, code: row.code, name: row.halqaName }))}
            onOpen={(contestId, stationId) => {
              setOpenId(contestId);
              setOpenStationId(stationId);
            }}
          />

          <section className="party-command-panels">
            <article className="party-command-panel" aria-label={text.reporting}>
              <h2>{text.reporting}</h2>
              <div className="party-command-ring-row">
                <svg className="party-command-ring" viewBox="0 0 72 72" role="img" aria-label={`${totalStations ? progress : 0}%`}>
                  <circle cx="36" cy="36" r={ringRadius} />
                  <circle cx="36" cy="36" r={ringRadius} strokeDasharray={ringLength} strokeDashoffset={ringOffset} />
                  <text x="36" y="40">{totalStations ? `${progress}%` : "—"}</text>
                </svg>
                <dl>
                  <div><dt>{text.reportedStations}</dt><dd>{showCount(reportedStations)}</dd></div>
                  <div><dt>{text.awaiting}</dt><dd>{showCount(pendingStations)}</dd></div>
                  <div><dt>{text.totalStations}</dt><dd>{showCount(totalStations)}</dd></div>
                </dl>
              </div>
            </article>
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
            <article className="party-command-panel" aria-label={text.counting}>
              <h2>{text.counting}</h2>
              <dl className="party-command-checks">
                <div><dt><Icon name="check" size={16} />{text.countingDone}</dt><dd>{countingCompleted}</dd></div>
                <div><dt><Icon name="clipboard" size={16} />{text.form45}</dt><dd>{form45Stations}</dd></div>
                <div><dt><Icon name="verification" size={16} />{text.verified}</dt><dd>{verifiedStations}</dd></div>
                <div><dt><Icon name="alert" size={16} />{text.disputedHalqas}</dt><dd>{standing.disputed}</dd></div>
              </dl>
            </article>
          </section>
        </>
      ) : null}

      {openRow ? (
        <div className="cand-drawer-layer party-halqa-layer">
          <button type="button" className="cand-drawer-scrim" aria-label={text.closeHalqa} onClick={closeDrawer} />
          <aside className="cand-drawer party-halqa-drawer" role="dialog" aria-modal="true" aria-label={`${openRow.code} details`}>
            <header className="cand-drawer-head">
              <div>
                <h2>{openRow.code}</h2>
                {openRow.halqaName ? <p>{openRow.halqaName}</p> : null}
                <small>{[openRow.province, openRow.electionTypeName, openRow.election].filter(Boolean).join(" · ")}</small>
              </div>
              <button type="button" onClick={closeDrawer} aria-label={text.closeHalqa}>
                <Icon name="close" size={18} />
              </button>
            </header>
            <div className="cand-drawer-body">
              {selected ? (
                <section className="halqa-station-detail" aria-label={selected.station.stationNumber}>
                  <button type="button" className="halqa-back is-right" onClick={() => setOpenStationId("")}>{text.back}</button>
                  <h3>{selected.station.stationNumber}</h3>
                  <p>{selected.station.name}</p>
                  <dl className="halqa-facts">
                    <div><dt>{text.assignedAgent}</dt><dd>{selected.partyStation?.assignedAgent || text.unassigned}</dd></div>
                    <div><dt>{text.registeredVoters}</dt><dd>{countLabel(selected.partyStation?.registeredVoters)}</dd></div>
                  </dl>
                  <dl className="halqa-facts">
                    <div><dt>{text.countingStatus}</dt><dd>{selected.station.countingStatusLabel || "—"}</dd></div>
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
                  <Link className="button primary" to={`/party-admin/results/contests/${openRow.contestId}/stations/${selected.station.pollingStationId}`}>{text.fullDetails}</Link>
                  <h4>{text.form45Photos}</h4>
                  <dl className="halqa-facts">
                    <div><dt>{text.form45Evidence}</dt><dd>{selected.station.form45EvidenceStatus || "—"}</dd></div>
                  </dl>
                  {stationFiles.length === 0 ? <p className="cand-drawer-note">{text.noForm45}</p> : null}
                  {stationFiles.length > 0 ? (
                    <div className="halqa-evidence-list">
                      {stationFiles.map((file, index) => (
                        <button key={file.id} type="button" className={photoId === file.id ? "is-open" : ""} onClick={() => void viewPhoto(file)}>
                          {text.viewPhoto} {stationFiles.length > 1 ? index + 1 : ""}
                          {file.createdAt ? <small>{new Date(file.createdAt).toLocaleString()}</small> : null}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {photoUrl ? <img className="halqa-evidence-preview" src={photoUrl} alt="" /> : null}
                  <h4>{text.verificationStatus}</h4>
                  <p>{selected.station.verificationStatusLabel || selected.station.verificationStatus || "—"}</p>
                  {reviewError ? <p className="cand-drawer-note" role="alert">{reviewError}</p> : null}
                  {canVerify ? (
                    <div className="halqa-verify">
                      <label>
                        {text.disputeReason}
                        <textarea value={disputeReason} onChange={(event) => setDisputeReason(event.target.value)} maxLength={1000} />
                      </label>
                      <div className="halqa-verify-actions">
                        <button type="button" className="button secondary" disabled={reviewing || selected.partyStation?.verificationStatus === "DISPUTED" || disputeReason.trim().length < 3} onClick={() => void reviewStation("DISPUTED")}>{text.dispute}</button>
                        <button type="button" className="button primary" disabled={reviewing || selected.partyStation?.verificationStatus === "VERIFIED"} onClick={() => void reviewStation("VERIFIED")}>{text.verify}</button>
                      </div>
                    </div>
                  ) : (
                    <p className="cand-drawer-note">{text.verifyWaiting}</p>
                  )}
                </section>
              ) : (
                <>
                  <section
                    className={`halqa-banner is-${bannerState}`}
                    style={{ background: TILE[bannerState].color, color: bannerState === "ahead" || bannerState === "behind" ? "#fff" : TILE[bannerState].ink }}
                  >
                    <div className="halqa-banner-standing">
                      <strong>{bannerRank}</strong>
                      <h3>{openRow.candidateName || "—"}</h3>
                      <span>{text[bannerState]} · {bannerProvisional ? text.provisionalResult : text.finalResult}</span>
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
                  {stationsReady && classified.length === 0 ? <p className="cand-drawer-note">{text.noStationsAuthorized}</p> : null}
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
    </div>
  );
}
