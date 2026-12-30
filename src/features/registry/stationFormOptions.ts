export type StationContestOption = {
  id: string;
  constituency: {
    id: string;
    code: string;
    name: string;
    province: string;
    district: string;
    registeredVoters: number;
    electionType?: { id: string; name: string } | null;
    election: {
      id: string;
      title: string;
      status: string;
      typeSelections?: { electionType: { id: string; name: string } }[];
    };
  };
};

export function electionOptions(contests: StationContestOption[]) {
  return [...new Map(contests.map((row) => [row.constituency.election.id, row.constituency.election.title])).entries()]
    .map(([id, title]) => ({ id, title }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

const CATEGORY_NAMES = new Set(["general election", "by-election", "by-election (zimni intikhab)", "local government election"]);

export function isElectionCategoryName(name: string) {
  return CATEGORY_NAMES.has(name.trim().toLowerCase());
}

export function typeOptions(contests: StationContestOption[], electionId: string) {
  const types = new Map<string, string>();
  for (const row of contests) {
    if (row.constituency.election.id !== electionId) continue;
    for (const selection of row.constituency.election.typeSelections || []) {
      if (selection.electionType.id && !isElectionCategoryName(selection.electionType.name)) {
        types.set(selection.electionType.id, selection.electionType.name);
      }
    }
    if (row.constituency.electionType?.id) types.set(row.constituency.electionType.id, row.constituency.electionType.name);
  }
  return [...types.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export function constituencyOptions(contests: StationContestOption[], electionId: string, typeId: string) {
  const seats = new Map<string, StationContestOption>();
  for (const row of contests) {
    if (row.constituency.election.id !== electionId || row.constituency.electionType?.id !== typeId) continue;
    if (!seats.has(row.constituency.id)) seats.set(row.constituency.id, row);
  }
  return [...seats.values()].sort((a, b) => a.constituency.code.localeCompare(b.constituency.code));
}

export function contestForSelection(
  contests: StationContestOption[],
  electionId: string,
  typeId: string,
  constituencyId: string,
  preferredId = "",
) {
  const matches = contests.filter(
    (row) =>
      row.constituency.election.id === electionId &&
      row.constituency.electionType?.id === typeId &&
      row.constituency.id === constituencyId,
  );
  return matches.find((row) => row.id === preferredId) || matches[0] || null;
}

export function districtsForProvince(contests: StationContestOption[], province: string, current = "") {
  const districts = new Set(
    contests.filter((row) => row.constituency.province === province).map((row) => row.constituency.district.trim()).filter(Boolean),
  );
  if (current.trim()) districts.add(current.trim());
  return [...districts].sort((a, b) => a.localeCompare(b));
}

export function closedElection(status: string) {
  return status === "ARCHIVED" || status === "POLLING_CONCLUDED";
}
