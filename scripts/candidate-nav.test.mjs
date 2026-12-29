import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const routing = readFileSync(join(root, "src/routing.ts"), "utf8");
const app = readFileSync(join(root, "src/App.tsx"), "utf8");
const shell = readFileSync(join(root, "src/AppShell.tsx"), "utf8");
const candidateShell = readFileSync(join(root, "src/CandidateShell.tsx"), "utf8");

const navStart = routing.indexOf("export const NAV_BY_ROLE");
const candidateNavStart = routing.indexOf("CANDIDATE: [", navStart);
const candidateNavEnd = routing.indexOf("POLLING_AGENT:", candidateNavStart);
const candidateNavBlock = routing.slice(candidateNavStart, candidateNavEnd);
const navLabels = [...candidateNavBlock.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
const navTos = [...candidateNavBlock.matchAll(/to: "([^"]+)"/g)].map((m) => m[1]);

assert.deepEqual(navLabels, [
  "Overview",
  "Polling Stations",
  "Polling Agents",
  "Election Results",
]);
assert.deepEqual(navTos, [
  "/candidate/dashboard",
  "/candidate/stations",
  "/candidate/agents",
  "/candidate/results",
]);
assert.equal(navLabels.length, 4);
assert.equal(navLabels.includes("Activity History"), false);
assert.equal(navTos.includes("/candidate/activity-log"), false);
for (const removed of ["Teams", "Assignments", "Reports", "Settings", "Profile"]) {
  assert.equal(navLabels.includes(removed), false, `sidebar still has ${removed}`);
}

const requiredRoutes = [
  'path="dashboard"',
  'path="stations"',
  'path="stations/create"',
  'path="stations/import"',
  'path="stations/:stationId"',
  'path="agents"',
  'path="agents/create"',
  'path="agents/:agentId"',
  'path="results"',
  'path="results/:stationId"',
  'path="activity-log"',
  'path="profile"',
];
const candidateRoutes = app.slice(app.indexOf('path="candidate"'), app.indexOf('path="agent"'));
for (const route of requiredRoutes) {
  assert.ok(candidateRoutes.includes(route), `missing nested route ${route}`);
}

assert.ok(candidateRoutes.includes('path="teams"') && candidateRoutes.includes('to="/candidate/stations"'));
assert.ok(candidateRoutes.includes('path="assignments"') && candidateRoutes.includes('to="/candidate/agents"'));
assert.ok(candidateRoutes.includes('path="reports"') && candidateRoutes.includes('to="/candidate/results"'));
assert.ok(candidateRoutes.includes('path="settings"') && candidateRoutes.includes('to="/candidate/profile"'));
assert.ok(
  candidateRoutes.includes('path="activity-log" element={<Navigate to="/candidate/dashboard" replace />}'),
  "candidate activity-log should redirect to the dashboard",
);
assert.equal(candidateRoutes.includes('OpsPage view="Activity Log"'), false);

assert.ok(shell.includes("CandidateShell"));
assert.ok(candidateShell.includes("Logout"));
assert.ok(candidateShell.includes("Change Password"));
assert.ok(candidateShell.includes("Profile"));
assert.ok(candidateShell.includes('aria-label="Candidate navigation"'));
assert.ok(candidateShell.includes("Election Command"));

const stationsUi = readFileSync(join(root, "src/StationWorkspace.tsx"), "utf8");
assert.ok(stationsUi.includes("Polling Station Number"));
assert.ok(stationsUi.includes("/candidate/stations/import"));
assert.ok(stationsUi.includes("/candidate/stations/create"));
assert.ok(stationsUi.includes("/candidate/stations/${s.id}"));
assert.ok(stationsUi.includes("Reported Candidate Votes"));

const agentsUi = readFileSync(join(root, "src/AgentDirectory.tsx"), "utf8");
assert.ok(agentsUi.includes("Polling Agents"));
assert.ok(agentsUi.includes("Email / Contact"));
assert.ok(agentsUi.includes("Assigned Polling Station"));
assert.ok(agentsUi.includes("Reporting Status"));
assert.ok(agentsUi.includes("Last Submission"));
assert.ok(agentsUi.includes("/candidate/agents/create"));
assert.ok(agentsUi.includes("Accepted vote submission history"));

const resultsUi = readFileSync(join(root, "src/features/candidate/CandidateResults.tsx"), "utf8");
assert.ok(resultsUi.includes("Party-Reported Votes (Partial)"));
assert.ok(resultsUi.includes("Station-wise results"));
assert.ok(resultsUi.includes("Submission history"));
assert.ok(resultsUi.includes("Accepted additions"));
assert.ok(resultsUi.includes("Previous Station Total"));
assert.ok(resultsUi.includes("Updated Station Total"));
assert.ok(resultsUi.includes("not official results"));
assert.ok(!resultsUi.toLowerCase().includes("declared winner"));

const authUi = readFileSync(join(root, "src/AuthModal.tsx"), "utf8");
assert.equal(authUi.includes("register-agent"), false);
assert.equal(authUi.includes("/auth/register-agent"), false);

console.log("candidate-nav.test.mjs: all assertions passed");
