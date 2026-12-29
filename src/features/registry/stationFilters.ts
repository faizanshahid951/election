export type StationAssignment = { id: string; userId: string; user: { id: string; fullName: string; email: string } };

export type StationListRow = {
  id: string;
  stationNumber: string;
  name: string;
  assignments: StationAssignment[];
  reportingStatus?: "reported" | "pending";
  votes?: number | null;
};

export function compareStationNumbers(left: string, right: string) {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
}

export function filterStations<T extends StationListRow>(
  stations: T[],
  query: string,
  reporting: "all" | "reported" | "pending",
  assignment: "all" | "assigned" | "unassigned",
): T[] {
  const q = query.trim().toLowerCase();
  return stations.filter((station) => {
    const assigned = station.assignments.length > 0;
    const reported = station.reportingStatus === "reported";
    if (assignment === "assigned" && !assigned) return false;
    if (assignment === "unassigned" && assigned) return false;
    if (reporting === "reported" && !reported) return false;
    if (reporting === "pending" && reported) return false;
    if (!q) return true;
    return `${station.stationNumber} ${station.name}`.toLowerCase().includes(q);
  });
}

export function stationReportingProgress(stations: StationListRow[]) {
  const total = stations.length;
  const reported = stations.filter((station) => station.reportingStatus === "reported").length;
  return {
    total,
    reported,
    pending: Math.max(0, total - reported),
    percent: total ? Math.round((reported / total) * 100) : 0,
  };
}
