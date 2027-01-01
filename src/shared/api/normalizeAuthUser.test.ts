import assert from "node:assert/strict";
import { normalizeAuthUser } from "./normalizeAuthUser.ts";

const fromApi = normalizeAuthUser({
  id: "user-1",
  email: "admin@example.test",
  fullName: "Party Admin",
  role: "PARTY_ADMIN",
  status: "ACTIVE",
  organization: { id: "org-1", name: "Example Party", code: "EXP" },
});

assert.equal(fromApi.fullName, "Party Admin");
assert.equal(fromApi.organizationName, "Example Party");
assert.equal(fromApi.organizationCode, "EXP");

const fromPreview = normalizeAuthUser({
  id: "user-2",
  email: "party@example.test",
  name: "Mock Party Admin",
  role: "PARTY_ADMIN",
  organizationName: "Preview Party",
});

assert.equal(fromPreview.fullName, "Mock Party Admin");
assert.equal(fromPreview.organizationName, "Preview Party");
assert.equal(fromPreview.status, "ACTIVE");

const missingName = normalizeAuthUser({
  id: "user-3",
  email: "unknown@example.test",
  role: "PARTY_ADMIN",
});

assert.equal(missingName.fullName, "");
assert.equal(missingName.organizationName, null);

console.log("auth user normalization checks passed");
