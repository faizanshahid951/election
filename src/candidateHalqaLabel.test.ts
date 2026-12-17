import assert from "node:assert/strict";
import test from "node:test";
import { assemblyLabel } from "./constituencyGroups.ts";

test("assembly labels use the stored assembly and province", () => {
  assert.equal(assemblyLabel("National Assembly", "Punjab"), "National Assembly");
  assert.equal(assemblyLabel("National Assembly", "Sindh"), "National Assembly");
  assert.equal(assemblyLabel("Provincial Assembly", "Punjab"), "Punjab Assembly");
  assert.equal(assemblyLabel("Provincial Assembly", "Sindh"), "Sindh Assembly");
  assert.equal(assemblyLabel("Provincial Assembly", "Khyber Pakhtunkhwa"), "Khyber Pakhtunkhwa Assembly");
  assert.equal(assemblyLabel("Provincial Assembly", "KP"), "Khyber Pakhtunkhwa Assembly");
  assert.equal(assemblyLabel("Provincial Assembly", "Balochistan"), "Balochistan Assembly");
  assert.equal(assemblyLabel("Provincial Assembly", ""), "Provincial Assembly");
  assert.equal(assemblyLabel("Local Government", "Punjab"), "Local Government");
});
