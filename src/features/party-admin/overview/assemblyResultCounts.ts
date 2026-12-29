import type { HalqaStanding } from "../../results/candidateOverviewMath";

export type AssemblyResultCounts = {
  ahead: number;
  behind: number;
  equal: number;
  incomplete: number;
  disputed: number;
};

/** Same standing the constituency tiles already show. Dispute replaces the other results. */
export function assemblyResultSummary(rows: { state: HalqaStanding }[]): AssemblyResultCounts {
  const counts: AssemblyResultCounts = { ahead: 0, behind: 0, equal: 0, incomplete: 0, disputed: 0 };
  for (const row of rows) {
    if (row.state === "disputed") counts.disputed += 1;
    else if (row.state === "ahead") counts.ahead += 1;
    else if (row.state === "behind") counts.behind += 1;
    else if (row.state === "tied") counts.equal += 1;
    else counts.incomplete += 1;
  }
  return counts;
}
