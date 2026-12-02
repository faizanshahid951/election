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
        heading: groupHeading(ordered[0]?.electionTypeName || "Election type", ordered.map((row) => row.constituencyCode)),
        rows: ordered,
      };
    })
    .filter((group) => group.rows.length > 0)
    .sort((left, right) => left.heading.localeCompare(right.heading));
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
