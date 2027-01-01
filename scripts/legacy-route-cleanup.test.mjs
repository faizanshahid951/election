import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = readFileSync(join(root, "src/App.tsx"), "utf8");
const pages = readFileSync(join(root, "src/pages.tsx"), "utf8");
const operations = readFileSync(join(root, "src/Operations.tsx"), "utf8");
const partyAdminPortal = readFileSync(join(root, "src/features/party-admin/PartyAdminPortal.tsx"), "utf8");
const candidateDirectory = readFileSync(join(root, "src/features/party-admin/PartyCandidateDirectory.tsx"), "utf8");
const halqaDetail = readFileSync(join(root, "src/features/results/HalqaDetailPage.tsx"), "utf8");
const stations = readFileSync(join(root, "src/features/registry/StationWorkspace.tsx"), "utf8");
const partyRoutes = app.slice(app.indexOf('path="party-admin"'), app.indexOf('path="candidate"'));

for (const removed of [
  'path="reports"',
  'path="agents"',
  'path="agent-requests"',
  'path="teams"',
  'path="verification"',
]) {
  assert.equal(partyRoutes.includes(removed), false, `party admin still registers ${removed}`);
}
assert.ok(
  partyRoutes.includes('path="candidates/create" element={<Navigate to="/party-admin/candidates" replace />}'),
  "legacy candidates/create should redirect to the directory drawer workflow",
);
assert.equal(partyRoutes.includes('portal="create-candidate"'), false);

assert.ok(partyRoutes.includes('path="dashboard/reporting"'));
assert.ok(partyRoutes.includes('path="candidates"'));
assert.ok(partyRoutes.includes('path="stations"'));
assert.ok(partyRoutes.includes('path="results"'));
assert.ok(partyRoutes.includes('path="candidate-requests"'));
assert.ok(app.includes('path="/registration/status"'));
assert.ok(app.includes('path="dashboard/contests/:contestId/stations/:stationId"'));
assert.ok(app.includes('path="agents"') && app.includes("/candidate/agents"));

assert.equal(existsSync(join(root, "src/Part4.tsx")), false);
assert.equal(existsSync(join(root, "src/features/party-admin/VerificationWorkspace.tsx")), false);
assert.equal(operations.includes("Reports"), false);
assert.equal(operations.includes("Verification"), false);
assert.equal(operations.includes("Teams & Appointments"), false);
assert.ok(operations.includes("AuditActivityLog"));
assert.ok(operations.includes("CandidateResults"));
assert.ok(operations.includes("RoleResults"));
assert.ok(pages.includes('portal === "candidate-requests"'));
assert.equal(pages.includes("create-candidate"), false);
assert.equal(partyAdminPortal.includes("AgentDirectory"), false);
assert.ok(candidateDirectory.includes("AddCandidateForm"));
assert.equal(candidateDirectory.includes('variant="drawer"'), false);
const addCandidateForm = readFileSync(join(root, "src/features/party-admin/AddCandidateForm.tsx"), "utf8");
assert.equal(addCandidateForm.includes('variant?: "page" | "drawer"'), false);
assert.ok(addCandidateForm.includes('className="agent-drawer-form"'));
assert.ok(halqaDetail.includes('review("VERIFIED")') && halqaDetail.includes('review("DISPUTED")'));
assert.ok(stations.includes("Assigned Stations"));
assert.ok(stations.includes("party-station-agent"));

console.log("legacy-route-cleanup.test.mjs: all assertions passed");
