import type { HalqaStanding } from "../../results/candidateOverviewMath";

export type MarginChartStandingCounts = Record<HalqaStanding, number>;

export function marginChartStandingTotal(standing: MarginChartStandingCounts) {
  return standing.ahead + standing.behind + standing.tied + standing.waiting + standing.disputed;
}

export function marginChartStandingBreakdown(
  standing: MarginChartStandingCounts,
  text: { behind: string; tied: string; waiting: string; disputed: string },
) {
  const parts = [
    `${standing.behind} ${text.behind}`,
    `${standing.tied} ${text.tied}`,
    `${standing.waiting} ${text.waiting}`,
  ];
  if (standing.disputed > 0) parts.push(`${standing.disputed} ${text.disputed}`);
  return parts.join(" · ");
}
