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
  const disputed = station.verificationStatus === "DISPUTED";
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

export type StationVoteLine = {
  votes: number | null;
  isOwn?: boolean;
};

export type StationPlace = {
  kind: TileKind;
  rank: string | null;
  votes: number | null;
  share: string | null;
  margin: number | null;
};

export function stationCandidatePlace(lines: StationVoteLine[], disputed: boolean): StationPlace {
  const reported = lines.filter((row) => row.votes !== null && Number.isFinite(row.votes));
  const own = lines.find((row) => row.isOwn);
  const ownVotes = own?.votes ?? null;
  if (ownVotes === null || !Number.isFinite(ownVotes) || reported.length === 0) {
    return { kind: disputed ? "disputed" : "unreported", rank: null, votes: ownVotes !== null && Number.isFinite(ownVotes) ? ownVotes : null, share: null, margin: null };
  }
  const total = reported.reduce((sum, row) => sum + (row.votes as number), 0);
  if (total <= 0) {
    return { kind: disputed ? "disputed" : "unreported", rank: null, votes: ownVotes, share: null, margin: null };
  }
  let higher = 0;
  let tied = false;
  let highestOther: number | null = null;
  for (const row of reported) {
    if (row.isOwn) continue;
    const votes = row.votes as number;
    highestOther = highestOther === null ? votes : Math.max(highestOther, votes);
    if (votes > ownVotes) higher += 1;
    else if (votes === ownVotes) tied = true;
  }
  const standing: TileKind = highestOther === null || ownVotes > highestOther ? "leading" : ownVotes < highestOther ? "trailing" : "tied";
  return {
    kind: disputed ? "disputed" : standing,
    rank: `${tied ? "=" : ""}${ordinal(higher + 1)}`,
    votes: ownVotes,
    share: shareTenths(ownVotes, total),
    margin: highestOther === null ? null : ownVotes - highestOther,
  };
}

function ordinal(rank: number) {
  const hundred = rank % 100;
  const ten = rank % 10;
  const suffix = hundred >= 11 && hundred <= 13 ? "th" : ten === 1 ? "st" : ten === 2 ? "nd" : ten === 3 ? "rd" : "th";
  return `${rank}${suffix}`;
}

function shareTenths(votes: number, total: number) {
  const tenths = Math.round((votes * 1000) / total);
  const whole = Math.trunc(tenths / 10);
  const fraction = Math.abs(tenths % 10);
  return fraction === 0 ? `${whole}%` : `${whole}.${fraction}%`;
}
