import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

const prisma = new PrismaClient();
const results: { name: string; pass: boolean; detail?: string }[] = [];

function record(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function waitForHealth(baseURL: string, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await axios.get(`${baseURL}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error(`API not ready at ${baseURL}`);
}

async function login(baseURL: string, emailOrPhone: string, password: string) {
  return (await axios.post(`${baseURL}/auth/login`, { emailOrPhone, password })).data;
}

async function startServer() {
  const port = '3023';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: port,
      CANDIDATE_CREATE_AGENT: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      SUPER_ADMIN_CREATE_PARTY: 'true',
    },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  await waitForHealth(baseURL);
  return { child, baseURL };
}

function stopServer(child: ChildProcess) {
  return new Promise<void>((resolve) => {
    if (!child.pid) return resolve();
    child.on('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* gone */
      }
    }, 2000);
  });
}

async function makeStation(contest: { id: string; constituencyId: string }, number: string, name: string) {
  const station = await prisma.pollingStation.create({
    data: {
      constituencyId: contest.constituencyId,
      stationNumber: number,
      name,
      province: 'Punjab',
      district: 'Lahore',
      area: 'Test',
      fullAddress: 'Test', registeredVoters: 10000,
      isSynthetic: true,
    },
  });
  await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
  return station;
}

async function main() {
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-8);
  const { child, baseURL } = await startServer();
  try {
    const sa = await login(baseURL, saEmail, saPassword);
    const partyA = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `AG${suffix.slice(-4)}`,
        name: `Agent Party A ${suffix}`,
        adminFullName: 'Agent Admin A',
        adminEmail: `aga_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    const partyB = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `AH${suffix.slice(-4)}`,
        name: `Agent Party B ${suffix}`,
        adminFullName: 'Agent Admin B',
        adminEmail: `agb_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, partyA.data.partyAdmin.id, 'Password123!Secure');
    await forceActivateUser(prisma, partyB.data.partyAdmin.id, 'Password123!Secure');
    const paA = (await login(baseURL, `aga_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
    const paB = (await login(baseURL, `agb_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;

    const elections = await axios.get(`${baseURL}/auth/registration-elections`);
    const contests = await prisma.electionContest.findMany({
      where: { constituency: { electionId: elections.data[0].id } },
      include: { constituency: { include: { election: true } } },
      take: 2,
    });
    const [contestA, contestB] = contests;
    if (contestA.constituency.election.status !== 'POLLING_ACTIVE') {
      throw new Error('Expected POLLING_ACTIVE election; refusing to change election status.');
    }
    const stationA1 = await makeStation(contestA, `AG${suffix.slice(-3)}1`, 'Agent School');
    const stationA2 = await makeStation(contestA, `AG${suffix.slice(-3)}2`, 'Agent Hall');
    const stationB = await makeStation(contestB, `AG${suffix.slice(-3)}X`, 'Other Contest Station');

    const candA = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Agent Candidate A',
        email: `agc_${suffix}@party.pk`,
        electionId: contestA.constituency.electionId,
        contestId: contestA.id,
      },
      { headers: { Authorization: `Bearer ${paA}` } },
    );
    const candB = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Agent Candidate B',
        email: `agd_${suffix}@party.pk`,
        electionId: contestA.constituency.electionId,
        contestId: contestA.id,
      },
      { headers: { Authorization: `Bearer ${paB}` } },
    );
    await forceActivateUser(prisma, candA.data.candidate.userId, 'CandidatePass123!Secure');
    await forceActivateUser(prisma, candB.data.candidate.userId, 'CandidatePass123!Secure');
    const candATok = (await login(baseURL, `agc_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const candBTok = (await login(baseURL, `agd_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const authA = { Authorization: `Bearer ${candATok}` };

    const created = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Directory Agent', email: `age_${suffix}@party.pk`, phone: '03001234567', pollingStationId: stationA1.id },
      { headers: authA, validateStatus: () => true },
    );
    record('Candidate can create a polling agent', created.status < 300 && created.data?.agent?.status === 'INVITED', `status=${created.status}`);

    const duplicate = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Directory Agent', email: `age_${suffix}@party.pk`, phone: '03001234567', pollingStationId: stationA2.id },
      { headers: authA, validateStatus: () => true },
    );
    record('Duplicate agent email is rejected', duplicate.status === 409, `status=${duplicate.status}`);

    const extraStation = await axios.post(
      `${baseURL}/polling/contests/${contestA.id}/assignments`,
      { stationId: stationA2.id, userId: created.data.agent.userId },
      { headers: authA, validateStatus: () => true },
    );
    record('Multiple-station assignment is supported', extraStation.status < 300, `status=${extraStation.status}`);

    const list = await axios.get(`${baseURL}/agents/assignments`, { headers: authA });
    const agentRows = (list.data || []).filter((row: { user?: { email?: string } }) => row.user?.email === `age_${suffix}@party.pk`);
    record(
      'Directory lists both authorized station assignments',
      agentRows.length === 2 &&
        agentRows.every((row: { reportingStatus?: string; halqa?: string }) => row.reportingStatus === 'pending' && row.halqa),
      `rows=${agentRows.length}`,
    );

    const move = await axios.patch(
      `${baseURL}/polling/contests/${contestA.id}/assignments/${extraStation.data.id}`,
      { stationId: stationA1.id, userId: created.data.agent.userId },
      { headers: authA, validateStatus: () => true },
    );
    record(
      'Moving onto an already assigned station is a no-op upsert or conflict, not a vote edit',
      move.status < 300 || move.status === 409,
      `status=${move.status}`,
    );

    const otherContest = await axios.post(
      `${baseURL}/polling/contests/${contestB.id}/assignments`,
      { stationId: stationB.id, userId: created.data.agent.userId },
      { headers: authA, validateStatus: () => true },
    );
    record('Assignment outside the authorized contest is rejected', otherContest.status === 404, `status=${otherContest.status}`);

    const foreignAssign = await axios.post(
      `${baseURL}/polling/contests/${contestA.id}/assignments`,
      { stationId: stationA1.id, userId: created.data.agent.userId },
      { headers: { Authorization: `Bearer ${candBTok}` }, validateStatus: () => true },
    );
    record('Cross-party assignment is rejected', foreignAssign.status >= 400, `status=${foreignAssign.status}`);

    const otherList = await axios.get(`${baseURL}/agents/assignments`, {
      headers: { Authorization: `Bearer ${candBTok}` },
    });
    record(
      'Cross-party isolation of agent directory',
      !(otherList.data || []).some((row: { user?: { email?: string } }) => row.user?.email === `age_${suffix}@party.pk`),
    );

    const voteEdit = await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: extraStation.data.id, votesReceived: 40, idempotencyKey: `ag-vote-${suffix}` },
      { headers: authA, validateStatus: () => true },
    );
    record('Candidate cannot modify vote counts', voteEdit.status === 403, `status=${voteEdit.status}`);

    const unassign = await axios.delete(`${baseURL}/polling/contests/${contestA.id}/assignments/${created.data.agent.assignmentId}`, {
      headers: authA,
      validateStatus: () => true,
    });
    record('Candidate can unassign an agent', unassign.status < 300, `status=${unassign.status}`);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'AGENT_UNASSIGNED', organizationId: partyA.data.organization.id },
      orderBy: { createdAt: 'desc' },
    });
    record('Assignment changes are audited', Boolean(audit), `action=${audit?.action}`);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }

  console.log('\n=== Candidate polling agents ===');
  for (const row of results) {
    console.log(`${row.pass ? 'PASS' : 'FAIL'}  ${row.name}${row.detail ? ` (${row.detail})` : ''}`);
  }
  if (results.some((row) => !row.pass)) {
    process.exitCode = 1;
    throw new Error(`${results.filter((row) => !row.pass).length} test(s) failed`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
