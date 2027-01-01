import assert from "node:assert/strict";
import { test } from "node:test";
import { reportingCoverageLabel } from "./reportingCoverage";

test("reporting coverage uses reported stations over every station", () => {
  assert.equal(reportingCoverageLabel(0, 10), "0%");
  assert.equal(reportingCoverageLabel(6, 10), "60%");
  assert.equal(reportingCoverageLabel(10, 10), "100%");
  assert.equal(reportingCoverageLabel(1, 3), "33.3%");
  assert.equal(reportingCoverageLabel(2, 3), "66.7%");
  assert.equal(reportingCoverageLabel(1, 8), "12.5%");
  assert.equal(reportingCoverageLabel(242, 400), "60.5%");
});

test("incomplete reporting never rounds to 100% or down to 0%", () => {
  assert.equal(reportingCoverageLabel(999, 1000), "99.9%");
  assert.equal(reportingCoverageLabel(9999, 10000), "99.9%");
  assert.equal(reportingCoverageLabel(1, 10000), "0.1%");
});

test("a constituency with no stations shows N/A", () => {
  assert.equal(reportingCoverageLabel(0, 0), "N/A");
  assert.equal(reportingCoverageLabel(null, 4), "N/A");
  assert.equal(reportingCoverageLabel(2, null), "N/A");
  assert.equal(reportingCoverageLabel(Number.NaN, 4), "N/A");
});
