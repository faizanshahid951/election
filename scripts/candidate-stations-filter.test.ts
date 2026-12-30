import assert from "node:assert/strict";
import { filterStations, stationReportingProgress } from "../src/features/registry/stationFilters.ts";

const stations = [
  {
    id: "1",
    stationNumber: "042",
    name: "Central School",
    assignments: [{ id: "a1", userId: "u1", user: { id: "u1", fullName: "Agent One", email: "a1@x.pk" } }],
    reportingStatus: "reported" as const,
    votes: 18,
  },
  {
    id: "2",
    stationNumber: "043",
    name: "North Hall",
    assignments: [],
    reportingStatus: "pending" as const,
    votes: null,
  },
  {
    id: "3",
    stationNumber: "044",
    name: "South Park",
    assignments: [{ id: "a2", userId: "u2", user: { id: "u2", fullName: "Agent Two", email: "a2@x.pk" } }],
    reportingStatus: "pending" as const,
    votes: null,
  },
];

assert.equal(filterStations(stations, "042", "all", "all").length, 1);
assert.equal(filterStations(stations, "north", "all", "all")[0].id, "2");
assert.deepEqual(
  filterStations(stations, "", "reported", "all").map((row) => row.id),
  ["1"],
);
assert.deepEqual(
  filterStations(stations, "", "pending", "all").map((row) => row.id),
  ["2", "3"],
);
assert.deepEqual(
  filterStations(stations, "", "all", "unassigned").map((row) => row.id),
  ["2"],
);
assert.deepEqual(
  filterStations(stations, "", "pending", "assigned").map((row) => row.id),
  ["3"],
);
assert.equal(filterStations(stations, "", "reported", "unassigned").length, 0);
const progress = stationReportingProgress(stations);
assert.equal(progress.total, 3);
assert.equal(progress.reported, 1);
assert.equal(progress.pending, 2);
assert.equal(progress.percent, 33);
assert.equal(stations.find((row) => row.id === "2")?.votes, null);

console.log("candidate-stations-filter.test.ts: all assertions passed");
