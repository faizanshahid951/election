import assert from "node:assert/strict";
import { test } from "node:test";
import { RESULT_DEBOUNCE_MS, RESULT_FALLBACK_MS, createRefreshCoordinator, shouldFallbackPoll } from "./liveRefresh";

test("result timing stays at the existing debounce and fallback interval", () => {
  assert.equal(RESULT_DEBOUNCE_MS, 250);
  assert.equal(RESULT_FALLBACK_MS, 20000);
});

test("fallback polling runs only when the socket or a subscription is unavailable", () => {
  const ready = new Set(["contest-a"]);
  const denied = new Set<string>();
  assert.equal(shouldFallbackPoll({ connected: true, contestIds: ["contest-a"], ready, denied }), false);
  assert.equal(shouldFallbackPoll({ connected: false, contestIds: ["contest-a"], ready, denied }), true);
  assert.equal(shouldFallbackPoll({ connected: true, contestIds: [], ready, denied }), false);
  denied.add("contest-b");
  assert.equal(shouldFallbackPoll({ connected: true, contestIds: ["contest-a", "contest-b"], ready, denied }), true);
});

test("overlapping refreshes keep one follow-up and ignore the stale run", async () => {
  const coordinator = createRefreshCoordinator();
  let releaseFirst = () => {};
  const gate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const applied: string[] = [];
  coordinator.request(async (isCurrent) => {
    applied.push("started-first");
    await gate;
    if (isCurrent()) applied.push("applied-first");
  });
  coordinator.request(async (isCurrent) => {
    if (isCurrent()) applied.push("applied-second");
  });
  coordinator.request(async (isCurrent) => {
    if (isCurrent()) applied.push("applied-latest");
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(applied, ["started-first"]);
  releaseFirst();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(applied, ["started-first", "applied-first", "applied-latest"]);
  assert.equal(coordinator.epoch(), 2);
  assert.equal(coordinator.isCurrent(1), false);
});

test("an older in-flight response cannot overwrite a newer result load", async () => {
  let epoch = 0;
  const applied: string[] = [];
  const load = (label: string, delay: number) => {
    const token = ++epoch;
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        if (token === epoch) applied.push(label);
        resolve();
      }, delay);
    });
  };
  await Promise.all([load("older", 20), load("newer", 0)]);
  assert.deepEqual(applied, ["newer"]);
});
