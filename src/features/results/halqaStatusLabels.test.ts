import assert from "node:assert/strict";
import { test } from "node:test";
import { displayHalqaStatusLabel, presentHalqaLoadError } from "./halqaStatusLabels.ts";

test("known Halqa Detail status labels stay English by default", () => {
  assert.equal(displayHalqaStatusLabel("Counting Completed"), "Counting Completed");
  assert.equal(displayHalqaStatusLabel("Form-45 Attached"), "Form-45 Attached");
  assert.equal(displayHalqaStatusLabel("Pending"), "Pending");
});

test("known Halqa Detail status labels localize in Urdu", () => {
  assert.equal(displayHalqaStatusLabel("Counting Completed", "UR"), "گنتی مکمل");
  assert.equal(displayHalqaStatusLabel("Form-45 Attached", "UR"), "فارم 45 منسلک");
  assert.equal(displayHalqaStatusLabel("Pending", "UR"), "باقی");
});

test("unknown status values stay unchanged", () => {
  assert.equal(displayHalqaStatusLabel("Custom station note", "UR"), "Custom station note");
});

test("Halqa Detail load errors keep 401, 403 and 404 distinct", () => {
  assert.equal(presentHalqaLoadError("Unauthorized", "EN", "missing"), "Your session could not be confirmed. Sign in again.");
  assert.equal(presentHalqaLoadError("Forbidden", "EN", "missing"), "You are not authorized to open this record.");
  assert.equal(presentHalqaLoadError("Not Found", "EN", "missing"), "This record could not be found.");
  assert.equal(presentHalqaLoadError("Contest not found.", "UR", "missing"), "یہ ریکارڈ نہیں ملا۔");
  assert.equal(presentHalqaLoadError("Unauthorized", "UR", "missing"), "سیشن کی تصدیق نہیں ہو سکی۔ دوبارہ سائن اِن کریں۔");
  assert.equal(presentHalqaLoadError("Forbidden", "UR", "missing"), "آپ کو یہ ریکارڈ کھولنے کی اجازت نہیں۔");
});
