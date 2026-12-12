export type HalqaStanding = "ahead" | "behind" | "tied" | "waiting" | "disputed";

export type HalqaRow = {
  contestId: string;
  constituencyCode: string;
  electionTypeId: string | null;
  electionTypeName: string | null;
  stationsReported: number;
  totalStations: number;
  tileStanding: HalqaStanding;
};

export function codePrefix(code: string) {
  return (code.match(/^[A-Za-z]+/) || [""])[0].toUpperCase();
}

export function groupHeading(typeName: string, codes: string[]) {
  const prefixes = [...new Set(codes.map(codePrefix).filter(Boolean))];
  if (prefixes.length === 1) return `${prefixes[0]} — ${typeName}`;
  return typeName;
}

export function stationSort(left: string, right: string) {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
}

export function groupHalqas<T extends HalqaRow>(rows: T[]) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.electionTypeId || row.electionTypeName || "type";
    const list = map.get(key) || [];
    list.push(row);
    map.set(key, list);
  }
  return [...map.entries()]
    .map(([id, group]) => {
      const ordered = [...group].sort((left, right) => stationSort(left.constituencyCode, right.constituencyCode));
      return {
        id,
        heading: groupHeading(ordered[0]?.electionTypeName || "Assembly", ordered.map((row) => row.constituencyCode)),
        rows: ordered,
      };
    })
    .filter((group) => group.rows.length > 0)
    .sort((left, right) => left.heading.localeCompare(right.heading));
}

export function performanceStanding(standing: HalqaStanding, _rank?: string | null): HalqaStanding {
  return standing;
}

export function formatTileMargin(margin: number | null | undefined, standing: string) {
  if (standing === "waiting" || standing === "unreported") return "—";
  if (margin === null || margin === undefined || !Number.isFinite(margin)) return "—";
  const amount = Math.abs(margin).toLocaleString("en-US");
  if (margin > 0) return `+${amount}`;
  if (margin < 0) return `−${amount}`;
  return "0";
}

export function precisePercent(part: number, total: number) {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return "—";
  const value = (part * 100) / total;
  if (value === 0) return "0%";
  const abs = Math.abs(value);
  const digits = abs >= 1 ? 1 : abs >= 0.1 ? 1 : abs >= 0.01 ? 2 : 3;
  const rounded = Math.round(value * 10 ** digits) / 10 ** digits;
  return `${String(rounded)}%`;
}

export function shareOfRegisteredVoters(ownVotes: number | null | undefined, registeredVoters: number | null | undefined) {
  if (ownVotes === null || ownVotes === undefined || !Number.isFinite(ownVotes)) return "—";
  if (registeredVoters === null || registeredVoters === undefined || !Number.isFinite(registeredVoters) || registeredVoters <= 0) return "—";
  return precisePercent(ownVotes, registeredVoters);
}

export function formatVoteShare(ownVotes: number, totalVotes: number) {
  const tenths = Math.round((ownVotes * 1000) / totalVotes);
  const whole = Math.trunc(tenths / 10);
  const fraction = Math.abs(tenths % 10);
  return fraction === 0 ? `${whole}%` : `${whole}.${fraction}%`;
}

export function liveVoteTotals(rows: {
  electionId?: string | null;
  constituencyId?: string | null;
  contestId?: string | null;
  registeredVoters?: number | null;
  ownVotes?: number | null;
  totalReportedVotes?: number | null;
}[]) {
  const empty = { registeredVoters: null as number | null, ownVotes: null as number | null, totalVotes: null as number | null, share: null as string | null };
  const elections = new Set(rows.map((row) => row.electionId).filter((id): id is string => Boolean(id)));
  if (elections.size !== 1) return empty;
  const seen = new Set<string>();
  const unique = rows.filter((row) => {
    const key = row.constituencyId || row.contestId || "";
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const voterKnown = unique.map((row) => row.registeredVoters).filter((value): value is number => value !== null && value !== undefined);
  const ownKnown = unique.map((row) => row.ownVotes).filter((value): value is number => value !== null && value !== undefined);
  const totalKnown = unique.map((row) => row.totalReportedVotes).filter((value): value is number => value !== null && value !== undefined);
  const registeredVoters = voterKnown.length ? voterKnown.reduce((total, value) => total + value, 0) : null;
  const ownVotes = ownKnown.length ? ownKnown.reduce((total, value) => total + value, 0) : null;
  const totalVotes = totalKnown.length ? totalKnown.reduce((total, value) => total + value, 0) : null;
  const share = ownVotes !== null && totalVotes !== null && totalVotes > 0 ? formatVoteShare(ownVotes, totalVotes) : null;
  return { registeredVoters, ownVotes, totalVotes, share };
}

export function overviewTotals(rows: HalqaRow[]) {
  const stations = rows.reduce((total, row) => total + row.totalStations, 0);
  const reported = rows.reduce((total, row) => total + row.stationsReported, 0);
  return {
    halqas: rows.length,
    stations,
    reported,
    pending: Math.max(0, stations - reported),
    ahead: rows.filter((row) => row.tileStanding === "ahead").length,
    behind: rows.filter((row) => row.tileStanding === "behind").length,
    tied: rows.filter((row) => row.tileStanding === "tied").length,
    waiting: rows.filter((row) => row.tileStanding === "waiting").length,
    disputed: rows.filter((row) => row.tileStanding === "disputed").length,
  };
}
