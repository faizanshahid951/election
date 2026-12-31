import assert from "node:assert/strict";
import test from "node:test";
import { marginChartStandingBreakdown, marginChartStandingTotal } from "./marginChartStandings.ts";

const labels = { behind: "Behind", tied: "Equal", waiting: "Waiting", disputed: "Disputed" };

test("chart standing counts add up to the constituency total", () => {
  const standing = { ahead: 16, behind: 14, tied: 4, waiting: 7, disputed: 0 };
  assert.equal(marginChartStandingTotal(standing), 41);
  assert.equal(marginChartStandingBreakdown(standing, labels), "14 Behind · 4 Equal · 7 Waiting");
});

test("zero leading still reports the other standings", () => {
  const standing = { ahead: 0, behind: 3, tied: 1, waiting: 2, disputed: 0 };
  assert.equal(standing.ahead, 0);
  assert.equal(marginChartStandingTotal(standing), 6);
});

test("all waiting counts as the full total", () => {
  const standing = { ahead: 0, behind: 0, tied: 0, waiting: 8, disputed: 0 };
  assert.equal(marginChartStandingTotal(standing), 8);
  assert.equal(marginChartStandingBreakdown(standing, labels), "0 Behind · 0 Equal · 8 Waiting");
});

test("equal and disputed counts stay in the total", () => {
  const standing = { ahead: 1, behind: 1, tied: 5, waiting: 0, disputed: 2 };
  assert.equal(marginChartStandingTotal(standing), 9);
  assert.equal(marginChartStandingBreakdown(standing, labels), "1 Behind · 5 Equal · 0 Waiting · 2 Disputed");
});

test("empty standings stay at zero", () => {
  const standing = { ahead: 0, behind: 0, tied: 0, waiting: 0, disputed: 0 };
  assert.equal(marginChartStandingTotal(standing), 0);
  assert.equal(marginChartStandingBreakdown(standing, labels), "0 Behind · 0 Equal · 0 Waiting");
});
