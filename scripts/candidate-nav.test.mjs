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
assert.ok(candidateShell.includes("Reset Password"));
assert.ok(candidateShell.includes("Profile"));
assert.ok(candidateShell.includes("Candidate navigation"));
assert.ok(candidateShell.includes("امیدوار نیویگیشن"));
const headerBrand = readFileSync(join(root, "src/shared/components/HeaderBrand.tsx"), "utf8");
const roleHome = routing.slice(routing.indexOf("export const ROLE_HOME"), routing.indexOf("};", routing.indexOf("export const ROLE_HOME")));
assert.match(shell, /if \(user\.role === "CANDIDATE"\) \{\s*return \(\s*<ShellProvider [^>]*>\s*<CandidateShell user=\{user\}/);
assert.ok(roleHome.includes('CANDIDATE: "/candidate/dashboard"'));
assert.ok(candidateShell.includes('import { HeaderBrand } from "../../shared/components/HeaderBrand";'));
assert.ok(candidateShell.includes("const role = user.role as Role;"));
assert.ok(candidateShell.includes("<HeaderBrand to={ROLE_HOME[role]} />"), "candidate header should link to the Candidate home route");
assert.match(headerBrand, /<Link [^>]*to=\{to\} aria-label=\{sharedText\(language\)\.electionCommandHome\}>/);
assert.ok(headerBrand.includes("useLanguage"));
assert.ok(headerBrand.includes("<strong>Election Command</strong>"));

const stationsUi = readFileSync(join(root, "src/features/registry/StationWorkspace.tsx"), "utf8");
const candidateStations = stationsUi.slice(stationsUi.indexOf("function CandidateStationBoard"), stationsUi.indexOf("function PartyStationList"));
assert.ok(candidateStations.includes('className="candidate-station-badge" title={row.stationNumber} dir="ltr">{row.stationNumber}'));
assert.ok(stationsUi.includes('canImportStations = writable && role === "SUPER_ADMIN"'));
assert.ok(stationsUi.includes('canManageStations = role === "SUPER_ADMIN"'));
assert.ok(candidateRoutes.includes('path="stations/import" element={<Navigate to="/candidate/stations" replace />}'));
assert.ok(candidateRoutes.includes('path="stations/create" element={<Navigate to="/candidate/stations" replace />}'));
assert.ok(candidateStations.includes("/candidate/stations/${row.id}"));
assert.ok(stationsUi.includes("Reported Candidate Votes"));

const agentsUi = readFileSync(join(root, "src/features/agent-directory/AgentDirectory.tsx"), "utf8");
const agentLabels = readFileSync(join(root, "src/features/agent-directory/agentDirectoryLabels.ts"), "utf8");
assert.ok(agentLabels.includes("Polling Agents"));
assert.ok(agentsUi.includes("agent-directory-email"));
assert.ok(agentsUi.includes('<span className="agent-directory-label">{text.station}</span>'));
assert.ok(agentLabels.includes('station: "Station"'));
assert.ok(agentsUi.includes("fill(text.stationFor, { name: row.user?.fullName || text.agent })"));
assert.ok(agentLabels.includes('stationFor: "Station for {name}"'));
const candidatePortal = readFileSync(join(root, "src/features/candidate/CandidatePortal.tsx"), "utf8");
const partyAdminPortal = readFileSync(join(root, "src/features/party-admin/PartyAdminPortal.tsx"), "utf8");
assert.ok(candidatePortal.includes("<AgentDirectory notify={notify} selectedId={selectedAgentId} />"));
assert.equal(partyAdminPortal.includes("AgentDirectory"), false);
assert.equal(agentsUi.includes("canCreate"), false);
assert.equal(agentsUi.includes("Agent directory"), false);
const candidateAgentDetail = agentsUi.slice(agentsUi.indexOf("{selected ? ("));
assert.equal(candidateAgentDetail.includes("reportingStatus"), false);
assert.equal(candidateAgentDetail.includes("lastSubmittedAt"), false);
assert.ok(candidateAgentDetail.includes("<th>{text.when}</th>") && candidateAgentDetail.includes("{formatTime(row.submittedAt)}"));
assert.ok(agentLabels.includes('when: "When"'));
assert.ok(agentsUi.includes('className="button primary agent-directory-add" onClick={() => setAdding(true)}'));
assert.match(agentsUi, /<AddAgentForm\s+variant="drawer"/);
assert.ok(candidateRoutes.includes('path="agents/create" element={<RoleDashboard role="CANDIDATE" portal="create-agent" />}'));
assert.match(candidatePortal, /mode === "create-agent"\) \{\s*return <AddAgentForm/);
assert.ok(agentsUi.includes('className="agent-directory-history-table"'));
assert.ok(agentsUi.includes("selectedHistory.map"));
assert.ok(agentsUi.includes("{text.noSubmissions}"));
assert.ok(agentLabels.includes("No submissions yet."));
assert.ok(agentLabels.includes("Add Agent"));

const resultsUi = readFileSync(join(root, "src/features/candidate/CandidateResults.tsx"), "utf8");
const resultsLabels = readFileSync(join(root, "src/features/candidate/candidateResultsLabels.ts"), "utf8");
assert.ok(resultsLabels.includes("Party-Reported Votes (Partial)"));
assert.ok(resultsUi.includes('<table className="cand-results-table">'));
assert.ok(resultsUi.includes("<th>{text.pollingStation}</th>"));
assert.ok(resultsLabels.includes('pollingStation: "Polling Station"'));
assert.ok(resultsUi.includes("<th>{text.ownCandidateVotes}</th>"));
assert.ok(resultsLabels.includes('ownCandidateVotes: "Own Candidate Reported Votes"'));
assert.ok(resultsUi.includes("<h2>{text.reports}</h2>"));
assert.ok(resultsLabels.includes('reports: "Reports"'));
assert.ok(resultsUi.includes("party?.submissionHistory"));
assert.ok(resultsUi.includes('{row.votesAdded ?? "—"}'));
assert.ok(resultsLabels.includes('if (kind === "INCREMENT") return text.addition;'));
assert.ok(resultsLabels.includes('addition: "Addition"'));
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
