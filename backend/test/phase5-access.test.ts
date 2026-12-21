import { catalogType } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { forceActivateUser } from './helpers/force-activate';
import { assertIsolatedDatabase } from './helpers/isolated-env';

const envFile = path.join(__dirname, '../.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq);
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!process.env[key]) process.env[key] = value;
  }
}

const prisma = new PrismaClient();
const results: { name: string; ok: boolean }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}
async function login(baseURL: string, email: string, password: string) {
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password }, { validateStatus: () => true });
  if (res.status !== 200) throw new Error(`Login failed ${res.status}`);
  return res.data.accessToken as string;
}
async function waitForHealth(baseURL: string) {
  const start = Date.now();
  while (Date.now() - start < 25000) {
    try {
      if ((await axios.get(`${baseURL}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error(`API not ready at ${baseURL}`);
}
function stopServer(child: ChildProcess) {
  return new Promise<void>((resolve) => {
    if (!child.pid) return resolve();
    child.on('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }, 2000);
  });
}

async function main() {
  assertIsolatedDatabase();
  const before = JSON.stringify(await prisma.resultSubmission.findUnique({
    where: { id: 'd5b8ba4e-d92d-46d6-bee5-7a9f6d480de5' },
    select: { validBallots: true },
  }));
  const app = fs.readFileSync(path.join(__dirname, '../../src/App.tsx'), 'utf8');
  const superRoutes = app.split('path="super-admin"')[1].split('path="party-admin"')[0];
  record(
    'Removed Super Admin routes go to the access page',
    ['candidates', 'results', 'reports'].every((page) => superRoutes.includes(`path="${page}" element={<Navigate to="/403"`)) &&
      superRoutes.includes('path="parties" element={<RoleDashboard') &&
      superRoutes.includes('path="activity-log" element={<OpsPage view="Activity Log"'),
  );
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const port = '3048';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, SUPER_ADMIN_CREATE_PARTY: 'true' },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const suffix = Date.now().toString().slice(-6);
  const known = 'Password123!Secure';
  try {
    await waitForHealth(baseURL);
    const sa = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const saHeaders = { Authorization: `Bearer ${sa}` };
    const operational = await axios.get(`${baseURL}/results/party/dashboard`, { headers: saHeaders, validateStatus: () => true });
    const report = await axios.get(`${baseURL}/reports/election-overview`, { headers: saHeaders, validateStatus: () => true });
    const overview = await axios.get(`${baseURL}/results/command-overview`, { headers: saHeaders, validateStatus: () => true });
    const audit = await axios.get(`${baseURL}/audit-logs`, { headers: saHeaders, validateStatus: () => true });
    record('Super Admin cannot open operational results or reports', operational.status === 403 && report.status === 403, `${operational.status}/${report.status}`);
    record(
      'Super Admin keeps setup overview without party vote rows',
      overview.status === 200 && Array.isArray(overview.data.contests) && overview.data.contests.length === 0 && (overview.data.kpis || []).some((row: { label: string }) => row.label === 'Elections'),
    );
    record('Super Admin keeps the audit log', audit.status === 200 && Array.isArray(audit.data.rows));
    const election = await axios.post(`${baseURL}/elections`, { title: `Access Election ${suffix}`, code: `ELA${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: '2026-11-28', isSynthetic: true }, { headers: saHeaders });
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers: saHeaders });
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: saHeaders });
    const seat = await axios.post(`${baseURL}/constituencies`, { electionId: election.data.id, code: `NA-P${suffix}`, name: 'Access Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 1000 }, { headers: saHeaders });
    const contest = await prisma.electionContest.findFirstOrThrow({ where: { constituencyId: seat.data.id } });
    const station = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, { stationNumber: `A5${suffix}`, name: 'Access Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'Access Road', registeredVoters: 500 }, { headers: saHeaders });
    async function party(letter: string) {
      const created = await axios.post(`${baseURL}/admin/parties`, { code: `${letter}${suffix}`, name: `Access ${letter} ${suffix}`, adminFullName: `Admin ${letter}`, adminEmail: `a5${letter}_${suffix}@party.pk` }, { headers: saHeaders });
      await forceActivateUser(prisma, created.data.partyAdmin.id, known);
      const token = await login(baseURL, `a5${letter}_${suffix}@party.pk`, known);
      return { token, orgId: created.data.organization.id as string, headers: { Authorization: `Bearer ${token}` } };
    }
    const partyA = await party('a');
    const partyB = await party('b');
    const deniedContest = await axios.post(`${baseURL}/contests`, { constituencyId: seat.data.id, contestTitle: `Manual ${suffix}` }, { headers: partyA.headers, validateStatus: () => true });
    const deniedStation = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, { stationNumber: `Z5${suffix}`, name: 'Denied', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'No', registeredVoters: 10000 }, { headers: partyA.headers, validateStatus: () => true });
    record('Unauthorized contest and station creation are rejected', deniedContest.status === 403 && deniedStation.status === 403, `${deniedContest.status}/${deniedStation.status}`);
    const candidate = await axios.post(`${baseURL}/party/candidates`, { fullName: `Access Candidate ${suffix}`, email: `a5c_${suffix}@party.pk`, electionId: election.data.id, constituencyId: seat.data.id }, { headers: partyA.headers, validateStatus: () => true });
    record('Party Admin can create a candidate on the automatic contest', candidate.status < 300 && candidate.data.candidate?.assignedContestId === contest.id, `${candidate.status}`);
    await axios.post(`${baseURL}/party/contestants`, { contestId: contest.id, displayName: `Opponent ${suffix}`, affiliation: 'OPPOSING_PARTY', partyName: `Other ${suffix}` }, { headers: partyA.headers });
    await axios.post(`${baseURL}/party/contestants`, { contestId: contest.id, displayName: `Independent ${suffix}`, affiliation: 'INDEPENDENT' }, { headers: partyA.headers });
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: partyA.headers });
    await forceActivateUser(prisma, candidate.data.candidate.userId, known);
    const candidateToken = await login(baseURL, `a5c_${suffix}@party.pk`, known);
    const invited = await axios.post(`${baseURL}/agents`, { fullName: `Access Agent ${suffix}`, email: `a5g_${suffix}@party.pk`, phone: '03001234567', pollingStationId: station.data.id }, { headers: { Authorization: `Bearer ${candidateToken}` }, validateStatus: () => true });
    record('Candidate can assign an agent to the master station', invited.status < 300 && invited.data.agent?.pollingStationId === station.data.id, `${invited.status}`);
    await forceActivateUser(prisma, invited.data.agent.userId, known);
    const agentToken = await login(baseURL, `a5g_${suffix}@party.pk`, known);
    const agentHeaders = { Authorization: `Bearer ${agentToken}` };
    const lines = await prisma.contestCandidate.findMany({ where: { contestId: contest.id, managedByOrganizationId: partyA.orgId }, orderBy: { ballotNumber: 'asc' } });
    const status = await axios.get(`${baseURL}/agents/results/counting-status`, { headers: agentHeaders, params: { assignmentId: invited.data.agent.assignmentId } });
    const added = await axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
      assignmentId: invited.data.agent.assignmentId,
      idempotencyKey: `p5-${suffix}`,
      expectedVersion: status.data.currentVersion ?? undefined,
      additions: lines.map((row) => ({ contestantId: row.id, votesAdded: 3 })),
    }, { headers: agentHeaders, validateStatus: () => true });
    record('Polling Agent can report votes', added.status < 300, `${added.status}`);
    const otherAgent = await prisma.user.create({ data: { email: `a5x_${suffix}@party.pk`, fullName: 'Other agent', role: 'POLLING_AGENT', organizationId: partyB.orgId, passwordHash: 'pending', status: 'ACTIVE' } });
    await forceActivateUser(prisma, otherAgent.id, known);
    const otherToken = await login(baseURL, otherAgent.email, known);
    const submissionId = added.data.id || added.data.submissionId;
    const stolen = await axios.get(`${baseURL}/agents/results/${submissionId}`, { headers: { Authorization: `Bearer ${otherToken}` }, validateStatus: () => true });
    const ownStatus = await axios.get(`${baseURL}/agents/results/counting-status`, { headers: agentHeaders, params: { assignmentId: invited.data.agent.assignmentId } });
    const otherStatus = await axios.get(`${baseURL}/agents/results/counting-status`, { headers: { Authorization: `Bearer ${otherToken}` }, params: { assignmentId: invited.data.agent.assignmentId }, validateStatus: () => true });
    record('Another party cannot read the reporting party result', (stolen.status === 403 || stolen.status === 404) && ownStatus.data.totalReportedVotes === 9 && (otherStatus.status === 403 || otherStatus.status === 404), `stolen=${stolen.status} total=${ownStatus.data.totalReportedVotes} other=${otherStatus.status}`);
    const foreignAudit = await axios.get(`${baseURL}/audit-logs`, { headers: partyA.headers, params: { organizationId: partyB.orgId }, validateStatus: () => true });
    const ownAudit = await axios.get(`${baseURL}/audit-logs`, { headers: partyA.headers, validateStatus: () => true });
    record(
      'A party cannot read another party audit by supplying its id',
      foreignAudit.status === 403 && ownAudit.status === 200 && (ownAudit.data.rows || []).length > 0,
      `foreign=${foreignAudit.status} own=${ownAudit.status}`,
    );
    const after = JSON.stringify(await prisma.resultSubmission.findUnique({
      where: { id: 'd5b8ba4e-d92d-46d6-bee5-7a9f6d480de5' },
      select: { validBallots: true },
    }));
    record('PS-001 is unchanged', before === after);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.ok)) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
