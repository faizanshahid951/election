export type StationRow = {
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

export type StandingContestant = {
  contestantId?: string;
  displayName?: string | null;
};

export type Standing = {
  pollingStationId: string;
  status: string;
  ownVotes: number | null;
  ownVoteShare?: string | null;
  mismatch: boolean;
  reportingStatuses?: string[];
  assignedAgent?: string | null;
  contestants?: StandingContestant[];
};

export type TileKind = "leading" | "trailing" | "tied" | "unreported" | "disputed" | "reported";

export const KIND_LABEL: Record<TileKind, string> = {
  leading: "Leading",
  trailing: "Trailing",
  tied: "Tied",
  unreported: "Not reported",
  disputed: "Disputed",
  reported: "Reported",
};

export function stationSort(left: string, right: string) {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
}

export function classify(station: StationRow, standing?: Standing): TileKind {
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

export function shareLabel(value?: string | null) {
  if (!value) return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return `${Math.round(number)}%`;
}

export function tileVotes(station: StationRow, standing: Standing | undefined, kind: TileKind) {
  if (kind === "unreported") return null;
  if (station.votes !== null && station.votes !== undefined) return station.votes;
  if (kind === "leading" || kind === "trailing" || kind === "tied") return standing?.ownVotes ?? null;
  return null;
}
