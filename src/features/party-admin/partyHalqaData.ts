import type { HalqaStanding } from "../results/candidateOverviewMath";
import { constituencyCountingIsFinal } from "../results/countingFinal";
import { stationSort } from "../results/stationTiles";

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
  tileStanding?: HalqaStanding | null;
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

export type HalqaTile = {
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
  state: HalqaStanding;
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

export function mergePartyHalqaTiles(partyRows: PartyRow[], comparisonRows: ComparisonRow[]): HalqaTile[] {
  const comparisonById = new Map(comparisonRows.map((row) => [row.contestId, row]));
  return partyRows
    .map((row) => buildTile(row, comparisonById.get(row.contestId)))
    .filter((row): row is HalqaTile => Boolean(row))
    .sort((left, right) => stationSort(left.code, right.code));
}

export function halqaTileStatus(row: HalqaTile) {
  const totalStations = row.party?.totalStations ?? row.totalStations ?? 0;
  const countingFinal = constituencyCountingIsFinal(row.countingFinalizedStations, totalStations);
  const reportedStations = row.party?.stationsReported ?? row.reportedStations;
  return { countingFinal, reportedStations };
}

export function provinceReporting(rows: HalqaTile[]) {
  const map = new Map<string, { reported: number; total: number }>();
  for (const row of rows) {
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
  return mergePartyHalqaTiles(partyRows, comparisonRows)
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
