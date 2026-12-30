import assert from "node:assert/strict";
import test from "node:test";
import { constituencySections } from "./constituencyGroups.ts";

function row(code: string, type: string, province: string, id = code) {
  return { contestId: id, code, electionTypeId: type, electionTypeName: type, province };
}

test("national seats stay together and provincial seats follow the province order", () => {
  const sections = constituencySections([
    row("PP-10", "Provincial Assembly", "Punjab"),
    row("PP-2", "Provincial Assembly", "Punjab"),
    row("PS-1", "Provincial Assembly", "Sindh"),
    row("PK-3", "Provincial Assembly", "Khyber Pakhtunkhwa"),
    row("PB-1", "Provincial Assembly", "Balochistan"),
    row("NA-18", "National Assembly", "Sindh"),
    row("NA-2", "National Assembly", "Punjab"),
  ]);
  assert.equal(sections[0].kind, "assembly");
  if (sections[0].kind !== "assembly" || sections[1].kind !== "provincial") return;
  assert.equal(sections[0].heading, "NA — National Assembly");
  assert.deepEqual(sections[0].rows.map((item) => item.code), ["NA-2", "NA-18"]);
  assert.equal(sections[1].heading, "Provincial Assemblies");
  assert.deepEqual(sections[1].provinces.map((item) => item.heading), [
    "PP — Punjab Assembly",
    "PS — Sindh Assembly",
    "PK — Khyber Pakhtunkhwa Assembly",
    "PB — Balochistan Assembly",
  ]);
  assert.deepEqual(sections[1].provinces[0].rows.map((item) => item.code), ["PP-2", "PP-10"]);
});

test("empty provinces stay hidden and unmatched provincial seats stay visible", () => {
  const sections = constituencySections([
    row("PS-4", "Provincial Assembly", "Sindh"),
    row("GB-1", "Provincial Assembly", ""),
    row("LG-1", "Local Government", "Punjab"),
  ]);
  const provincial = sections.find((section) => section.kind === "provincial");
  assert.ok(provincial && provincial.kind === "provincial");
  if (!provincial || provincial.kind !== "provincial") return;
  assert.deepEqual(provincial.provinces.map((item) => [item.heading, item.rows.length]), [
    ["PS — Sindh Assembly", 1],
    ["Province not recorded", 1],
  ]);
  assert.equal(sections.filter((section) => section.kind === "assembly").length, 1);
  const shown = sections.flatMap((section) => section.kind === "assembly" ? section.rows : section.provinces.flatMap((item) => item.rows));
  assert.equal(shown.length, 3);
  assert.equal(new Set(shown.map((item) => item.contestId)).size, 3);
});
