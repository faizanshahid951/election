import { catalogType, openElection, openSeat } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AccountStatus, PrismaClient, UserRole } from '@prisma/client';
import { forceActivateUser } from './helpers/force-activate';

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
const contestId = '4da5e004-e292-4572-8f21-ded9d21468d2';
const preservedIds = ['3fee15a8-a86b-4346-bdb6-3521682d7b68', '6896cb4f-c90d-4f50-81fd-b8d697b10cfa'];
const results: { name: string; ok: boolean }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}
async function login(baseURL: string, email: string, password: string) {
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password });
  return res.data.accessToken as string;
}
async function waitForHealth(baseURL: string) {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    try {
      if ((await axios.get(`${baseURL}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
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
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }, 2000);
  });
}

async function main() {
  const beforeRoster = JSON.stringify(await prisma.contestantRosterVersion.findMany({
    where: { roster: { contestId } },
    select: { id: true, version: true, contestantCount: true, snapshot: true },
    orderBy: { id: 'asc' },
  }));
  const beforeContestants = JSON.stringify(await prisma.contestCandidate.findMany({
    where: { contestId },
    select: { id: true, candidateName: true, ballotNumber: true, managedByOrganizationId: true },
    orderBy: { id: 'asc' },
  }));
  const beforeStations = JSON.stringify(await prisma.resultSubmission.findMany({
    where: { pollingStationId: { in: preservedIds } },
    select: { id: true, validBallots: true, isLatestAccepted: true, reportKind: true },
    orderBy: { id: 'asc' },
  }));
  const port = '3038';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const adminToken = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', process.env.SUPER_ADMIN_PASSWORD || '');
    const contest = await axios.get(`${baseURL}/contests/${contestId}`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const rosters = contest.data.participantRosters as {
      organizationName: string;
      publicationStatus: string;
      version: number | null;
      contestantCount: number;
      ballotConflict: boolean;
      contestants: { candidateName: string; ballotNumber: number }[];
    }[];
    const pmln = rosters.find((row) => row.organizationName === 'pmln');
    const evidence = rosters.find((row) => row.organizationName === 'Evidence Party 90055253');
    record('Super Admin sees separate party rosters', rosters.length === 2 && pmln?.contestantCount === 4 && evidence?.contestantCount === 1);
    record(
      'PMLN published roster stays the original four contestants',
      pmln?.publicationStatus === 'LOCKED' && pmln.version === 2 && pmln.contestants.map((row) => row.candidateName).join('|') === 'Test Candidate A|test party b|test party 3|test party 4' && !pmln.ballotConflict,
    );
    record(
      'Evidence Candidate stays on its own unverified roster with its own ballot 1',
      evidence?.publicationStatus === 'NOT_PUBLISHED' && evidence.contestants[0]?.candidateName === 'Evidence Candidate' && evidence.contestants[0]?.ballotNumber === 1 && !evidence.ballotConflict,
    );
    const suffix = Date.now().toString().slice(-8);
    const outsider = await prisma.organization.create({ data: { code: `OUT${suffix}`, name: `Outsider ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true } });
    const outsiderAdmin = await prisma.user.create({ data: { email: `outsider_${suffix}@party.pk`, fullName: 'Outsider Admin', role: UserRole.PARTY_ADMIN, organizationId: outsider.id, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    await forceActivateUser(prisma, outsiderAdmin.id, 'Password123!Secure');
    const outsiderToken = await login(baseURL, outsiderAdmin.email, 'Password123!Secure');
    const hidden = await axios.get(`${baseURL}/contests/${contestId}`, { headers: { Authorization: `Bearer ${outsiderToken}` } });
    const hiddenText = JSON.stringify(hidden.data);
    record(
      'Another party cannot read private roster rows',
      hidden.data.participantRosters.length === 0 && !hiddenText.includes('Evidence Candidate') && !hiddenText.includes('Test Candidate A') && !hiddenText.includes('test party b'),
    );
    const election = await openElection(prisma, { data: { title: `Ballot scope ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true } });
    const constituency = await openSeat(prisma, { data: { electionId: election.id, code: `NA-B${suffix}`, name: 'Ballot Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true } });
    const fresh = await prisma.electionContest.create({ data: { constituencyId: constituency.id, contestTitle: `Ballot ${suffix}` } });
    const headers = { Authorization: `Bearer ${outsiderToken}` };
    await axios.post(`${baseURL}/party/contestants`, { contestId: fresh.id, displayName: 'Independent One', affiliation: 'INDEPENDENT', ballotNumber: 1 }, { headers });
    const duplicate = await axios.post(`${baseURL}/party/contestants`, { contestId: fresh.id, displayName: 'Independent Two', affiliation: 'INDEPENDENT', ballotNumber: 1 }, { headers, validateStatus: () => true });
    const kept = await prisma.contestCandidate.findMany({ where: { contestId: fresh.id }, select: { ballotNumber: true, candidateName: true } });
    record('A repeated ballot number is rejected inside one roster and the first number stays', duplicate.status === 409 && kept.length === 1 && kept[0]?.ballotNumber === 1);
    const otherBallot = await axios.post(`${baseURL}/party/contestants`, { contestId: fresh.id, displayName: 'Independent Two', affiliation: 'INDEPENDENT', ballotNumber: 2 }, { headers });
    record('A different ballot number is accepted on the same roster', otherBallot.status === 201);
  } finally {
    await stopServer(child);
    const afterRoster = JSON.stringify(await prisma.contestantRosterVersion.findMany({
      where: { roster: { contestId } },
      select: { id: true, version: true, contestantCount: true, snapshot: true },
      orderBy: { id: 'asc' },
    }));
    const afterContestants = JSON.stringify(await prisma.contestCandidate.findMany({
      where: { contestId },
      select: { id: true, candidateName: true, ballotNumber: true, managedByOrganizationId: true },
      orderBy: { id: 'asc' },
    }));
    const afterStations = JSON.stringify(await prisma.resultSubmission.findMany({
      where: { pollingStationId: { in: preservedIds } },
      select: { id: true, validBallots: true, isLatestAccepted: true, reportKind: true },
      orderBy: { id: 'asc' },
    }));
    record('NA-99 contestants and the published roster are unchanged', beforeRoster === afterRoster && beforeContestants === afterContestants);
    record('PS-001 and PS-002 submissions are unchanged', beforeStations === afterStations);
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.ok)) process.exit(1);
  console.log(`${results.length} passed`);
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
