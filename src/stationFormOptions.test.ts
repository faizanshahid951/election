import assert from "node:assert/strict";
import {
  constituencyOptions,
  contestForSelection,
  districtsForProvince,
  electionOptions,
  typeOptions,
  type StationContestOption,
} from "./stationFormOptions.ts";

function contest(
  id: string,
  electionId: string,
  title: string,
  typeId: string,
  typeName: string,
  constituencyId: string,
  code: string,
  province: string,
  district: string,
): StationContestOption {
  return {
    id,
    constituency: {
      id: constituencyId,
      code,
      name: code,
      province,
      district,
      registeredVoters: 1000,
      electionType: { id: typeId, name: typeName },
      election: {
        id: electionId,
        title,
        status: "SCHEDULED",
        typeSelections: [
          { electionType: { id: typeId, name: typeName } },
          { electionType: { id: "local", name: "Local Government" } },
        ],
      },
    },
  };
}

const rows = [
  contest("a", "e1", "Election A", "national", "National Assembly", "c1", "NA-1", "Punjab", "Lahore"),
  contest("b", "e1", "Election A", "provincial", "Provincial Assembly", "c2", "PP-1", "Punjab", "Kasur"),
  contest("c", "e2", "Election B", "national", "National Assembly", "c3", "NA-2", "Sindh", "Karachi"),
];

assert.deepStrictEqual(electionOptions(rows).map((row) => row.title), ["Election A", "Election B"]);
assert.deepStrictEqual(typeOptions(rows, "e1").map((row) => row.name), ["Local Government", "National Assembly", "Provincial Assembly"]);
assert.deepStrictEqual(typeOptions(rows, "e2").map((row) => row.id), ["local", "national"]);
assert.deepStrictEqual(constituencyOptions(rows, "e1", "provincial").map((row) => row.constituency.code), ["PP-1"]);
assert.deepStrictEqual(constituencyOptions(rows, "e1", "national").map((row) => row.constituency.code), ["NA-1"]);
assert.strictEqual(constituencyOptions(rows, "e2", "provincial").length, 0);
assert.strictEqual(contestForSelection(rows, "e1", "provincial", "c2")?.id, "b");
assert.strictEqual(contestForSelection(rows, "e1", "national", "c2"), null);
assert.deepStrictEqual(districtsForProvince(rows, "Punjab"), ["Kasur", "Lahore"]);
assert.deepStrictEqual(districtsForProvince(rows, "Sindh"), ["Karachi"]);
assert.strictEqual(districtsForProvince(rows, "Punjab").includes("Karachi"), false);
console.log("station form options passed");
