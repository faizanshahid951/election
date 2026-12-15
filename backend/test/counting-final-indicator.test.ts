import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CountingStatus, NumericalStatus } from "@prisma/client";
import { constituencyCountingIsFinal, stationCountingIsFinal } from "../src/results/counting-final";

describe("FINAL counting indicator", () => {
  it("requires an accepted final result, not only a completed counting flag", () => {
    assert.equal(stationCountingIsFinal({
      countingStatus: CountingStatus.COMPLETED,
      hasAcceptedFinalResult: true,
      finalNumericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
    }), true);
    assert.equal(stationCountingIsFinal({
      countingStatus: CountingStatus.IN_PROGRESS,
      hasAcceptedFinalResult: false,
    }), false);
    assert.equal(stationCountingIsFinal({
      countingStatus: CountingStatus.COMPLETED,
      hasAcceptedFinalResult: false,
    }), false);
    assert.equal(stationCountingIsFinal({
      countingStatus: CountingStatus.COMPLETED,
      hasAcceptedFinalResult: true,
      finalNumericalStatus: NumericalStatus.REJECTED_VALIDATION_FAILED,
    }), false);
  });

  it("keeps FINAL for disputed or unverified counts and removes it when the final result is gone", () => {
    assert.equal(stationCountingIsFinal({
      countingStatus: CountingStatus.COMPLETED,
      hasAcceptedFinalResult: true,
      finalNumericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
    }), true);
    assert.equal(stationCountingIsFinal({
      countingStatus: CountingStatus.NOT_STARTED,
      hasAcceptedFinalResult: true,
    }), false);
  });

  it("shows a constituency FINAL label only when every station is finalized", () => {
    assert.equal(constituencyCountingIsFinal(10, 10), true);
    assert.equal(constituencyCountingIsFinal(9, 10), false);
    assert.equal(constituencyCountingIsFinal(0, 0), false);
    assert.equal(constituencyCountingIsFinal(0, 10), false);
  });
});
