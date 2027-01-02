import type { HalqaStanding } from "../../results/candidateOverviewMath";

export type AssemblyResultCounts = {
  ahead: number;
  behind: number;
  equal: number;
  incomplete: number;
  disputed: number;
};

export type AssemblyResultFilter = "ahead" | "behind" | "equal" | "incomplete";

/** Same standing the constituency tiles already show. Dispute replaces the other results. */
export function assemblyResultKind(state: HalqaStanding): AssemblyResultFilter | "disputed" {
  if (state === "disputed") return "disputed";
  if (state === "ahead") return "ahead";
  if (state === "behind") return "behind";
  if (state === "tied") return "equal";
  return "incomplete";
}

export function assemblyResultSummary(rows: { state: HalqaStanding }[]): AssemblyResultCounts {
  const counts: AssemblyResultCounts = { ahead: 0, behind: 0, equal: 0, incomplete: 0, disputed: 0 };
  for (const row of rows) counts[assemblyResultKind(row.state)] += 1;
  return counts;
}
