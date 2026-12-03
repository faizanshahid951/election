export type StationAssignment = {
  electionId?: string;
  electionTypeId?: string;
  constituencyId?: string;
};

export function assignmentError(
  contest: { electionId: string; electionTypeId: string | null; constituencyId: string },
  input: StationAssignment,
) {
  const ids = [input.electionId, input.electionTypeId, input.constituencyId];
  if (ids.every((id) => !id)) return null;
  if (ids.some((id) => !id)) return "Election, election type, and constituency are required.";
  if (
    input.electionId !== contest.electionId ||
    input.electionTypeId !== contest.electionTypeId ||
    input.constituencyId !== contest.constituencyId
  )
    return "The election, election type, and constituency do not match.";
  return null;
}

export function districtAllowed(districtsInProvince: string[], district: string) {
  return districtsInProvince.some((known) => known.trim() === district.trim());
}

export function capacityExceeded(allocated: number, next: number, total: number) {
  return allocated + next > total;
}
