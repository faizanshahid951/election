import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const routing = readFileSync(join(root, "src/app/routing/routing.ts"), "utf8");
const app = readFileSync(join(root, "src/App.tsx"), "utf8");
const shell = readFileSync(join(root, "src/app/layout/AppShell.tsx"), "utf8");
const candidateShell = readFileSync(join(root, "src/app/layout/CandidateShell.tsx"), "utf8");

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
const headerBrand = readFileSync(join(root, "src/shared/components/HeaderBrand.tsx"), "utf8");
const roleHome = routing.slice(routing.indexOf("export const ROLE_HOME"), routing.indexOf("};", routing.indexOf("export const ROLE_HOME")));
assert.match(shell, /if \(user\.role === "CANDIDATE"\) \{\s*return \(\s*<ShellProvider [^>]*>\s*<CandidateShell user=\{user\}/);
assert.ok(roleHome.includes('CANDIDATE: "/candidate/dashboard"'));
assert.ok(candidateShell.includes('import { HeaderBrand } from "../../shared/components/HeaderBrand";'));
assert.ok(candidateShell.includes("const role = user.role as Role;"));
assert.ok(candidateShell.includes("<HeaderBrand to={ROLE_HOME[role]} />"), "candidate header should link to the Candidate home route");
assert.match(headerBrand, /<Link [^>]*to=\{to\} aria-label="Election Command home">/);
assert.ok(headerBrand.includes("<strong>Election Command</strong>"));

const stationsUi = readFileSync(join(root, "src/features/registry/StationWorkspace.tsx"), "utf8");
const candidateStations = stationsUi.slice(stationsUi.indexOf("function CandidateStationBoard"), stationsUi.indexOf("function PartyStationList"));
assert.ok(candidateStations.includes('className="candidate-station-badge" title={row.stationNumber}>{row.stationNumber}'));
assert.ok(stationsUi.includes('canImportStations = writable && role === "SUPER_ADMIN"'));
assert.ok(stationsUi.includes('canManageStations = role === "SUPER_ADMIN"'));
assert.ok(candidateRoutes.includes('path="stations/import" element={<Navigate to="/candidate/stations" replace />}'));
assert.ok(candidateRoutes.includes('path="stations/create" element={<Navigate to="/candidate/stations" replace />}'));
assert.ok(candidateStations.includes("/candidate/stations/${row.id}"));
assert.ok(stationsUi.includes("Reported Candidate Votes"));

const agentsUi = readFileSync(join(root, "src/features/agent-directory/AgentDirectory.tsx"), "utf8");
assert.ok(agentsUi.includes("Polling Agents"));
assert.ok(agentsUi.includes("Email / Contact"));
assert.ok(agentsUi.includes('<span className="agent-directory-label">Station</span>'));
assert.ok(agentsUi.includes("aria-label={`Station for ${row.user?.fullName || \"agent\"}`}"));
const candidatePortal = readFileSync(join(root, "src/features/candidate/CandidatePortal.tsx"), "utf8");
const partyAdminPortal = readFileSync(join(root, "src/features/party-admin/PartyAdminPortal.tsx"), "utf8");
assert.ok(candidatePortal.includes("<AgentDirectory notify={notify} selectedId={selectedAgentId} canCreate />"));
assert.ok(partyAdminPortal.includes("<AgentDirectory notify={notify} canCreate={false} />"));
const candidateAgentDetail = agentsUi.slice(agentsUi.indexOf("{canCreate && selected ? ("), agentsUi.indexOf("{!canCreate && selected ? ("));
const partyAgentDetail = agentsUi.slice(agentsUi.indexOf("{!canCreate && selected ? ("), agentsUi.indexOf("{canCreate ? null : pager}"));
assert.match(agentsUi, /\{canCreate \? null : \(\s*<span className=\{`agent-directory-pill [^`]*`\}>\s*\{reported \? "Reported" : "Pending"\}/);
assert.ok(partyAgentDetail.includes("<dt>Reporting status</dt>"));
assert.equal(candidateAgentDetail.includes("reportingStatus"), false);
assert.match(agentsUi, /\{canCreate \? null : \(\s*<div className="agent-directory-submitted">\s*<span className="agent-directory-kicker">Last submission<\/span>\s*<span>\{formatTime\(row\.lastSubmittedAt\)\}<\/span>/);
assert.ok(partyAgentDetail.includes("<dt>Last submission</dt>"));
assert.equal(candidateAgentDetail.includes("lastSubmittedAt"), false);
assert.ok(candidateAgentDetail.includes("<th>When</th>") && candidateAgentDetail.includes("{formatTime(row.submittedAt)}"));
assert.ok(agentsUi.includes('className="button primary agent-directory-add" onClick={() => setAdding(true)}'));
assert.match(agentsUi, /<AddAgentForm\s+variant="drawer"/);
assert.ok(candidateRoutes.includes('path="agents/create" element={<RoleDashboard role="CANDIDATE" portal="create-agent" />}'));
assert.match(candidatePortal, /mode === "create-agent"\) \{\s*return <AddAgentForm/);
assert.ok(agentsUi.includes('className="agent-directory-history-table"'));
assert.ok(agentsUi.includes("selectedHistory.map"));
assert.ok(agentsUi.includes("No submissions yet."));

const resultsUi = readFileSync(join(root, "src/features/candidate/CandidateResults.tsx"), "utf8");
assert.ok(resultsUi.includes("Party-Reported Votes (Partial)"));
assert.ok(resultsUi.includes('<table className="cand-results-table">'));
assert.ok(resultsUi.includes("<th>Polling Station</th>"));
assert.ok(resultsUi.includes("<th>Own Candidate Reported Votes</th>"));
assert.ok(resultsUi.includes("<h2>Reports</h2>"));
assert.ok(resultsUi.includes("party?.submissionHistory"));
assert.ok(resultsUi.includes('{row.votesAdded ?? "—"}'));
assert.ok(resultsUi.includes('if (kind === "INCREMENT") return "Addition";'));
// Pre-existing product decisions: Candidate Results does not show previous or updated
// station totals, or a "not official results" disclaimer. These assertions are kept as written.
assert.ok(resultsUi.includes("Previous Station Total"));
assert.ok(resultsUi.includes("Updated Station Total"));
assert.ok(resultsUi.includes("not official results"));
assert.ok(!resultsUi.toLowerCase().includes("declared winner"));

const authUi = readFileSync(join(root, "src/features/auth/AuthModal.tsx"), "utf8");
assert.equal(authUi.includes("register-agent"), false);
assert.equal(authUi.includes("/auth/register-agent"), false);

console.log("candidate-nav.test.mjs: all assertions passed");
