import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { Workbook } from 'exceljs';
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
  const port = '3022';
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
    const party = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `ST${suffix.slice(-4)}`,
        name: `Station Party ${suffix}`,
        adminFullName: 'Station Admin',
        adminEmail: `sta_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    const paTok = (await login(baseURL, `sta_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;

    const elections = await axios.get(`${baseURL}/auth/registration-elections`);
    const contests = await prisma.electionContest.findMany({
      where: { constituency: { electionId: elections.data[0].id } },
      include: { constituency: { include: { election: true } } },
      take: 2,
    });
    if (contests.length < 2) throw new Error('Need two contests');
    const [contestA, contestB] = contests;
    if (contestA.constituency.election.status !== 'POLLING_ACTIVE') {
      throw new Error('Expected POLLING_ACTIVE election; refusing to change election status.');
    }

    const stationA = await makeStation(contestA, `ST${suffix.slice(-3)}A`, 'Authorized School');
    await makeStation(contestA, `ST${suffix.slice(-3)}P`, 'Pending Hall');
    await makeStation(contestB, `ST${suffix.slice(-3)}X`, 'Foreign Contest Station');

    const cand = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Station Candidate',
        email: `stc_${suffix}@party.pk`,
        electionId: contestA.constituency.electionId,
        contestId: contestA.id,
      },
      { headers: { Authorization: `Bearer ${paTok}` } },
    );
    await forceActivateUser(prisma, cand.data.candidate.userId, 'CandidatePass123!Secure');
    const candTok = (await login(baseURL, `stc_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const candAuth = { Authorization: `Bearer ${candTok}` };

    const contestsList = await axios.get(`${baseURL}/polling/contests`, { headers: candAuth });
    record(
      'Candidate contest list is limited to the assigned contest',
      Array.isArray(contestsList.data) &&
        contestsList.data.every((row: { id: string }) => row.id === contestA.id) &&
        !contestsList.data.some((row: { id: string }) => row.id === contestB.id),
      `count=${contestsList.data.length}`,
    );

    const workspace = await axios.get(`${baseURL}/polling/contests/${contestA.id}`, { headers: candAuth });
    const names = (workspace.data.stations || []).map((row: { name: string }) => row.name);
    record(
      'Authorized workspace includes created stations and assignments',
      names.includes('Authorized School') && names.includes('Pending Hall'),
    );

    const foreign = await axios.get(`${baseURL}/polling/contests/${contestB.id}`, {
      headers: candAuth,
      validateStatus: () => true,
    });
    record('Unauthorized contest workspace is rejected', foreign.status === 404, `status=${foreign.status}`);

    const patch = await axios.patch(
      `${baseURL}/polling/contests/${contestA.id}/stations/${stationA.id}`,
      { name: 'Mutated name' },
      { headers: candAuth, validateStatus: () => true },
    );
    record('Candidate cannot edit station master records', patch.status === 403, `status=${patch.status}`);

    const voteEdit = await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: 'not-an-assignment', votesReceived: 99, idempotencyKey: `st-vote-${suffix}` },
      { headers: candAuth, validateStatus: () => true },
    );
    record('Candidate cannot submit or edit vote counts', voteEdit.status === 403, `status=${voteEdit.status}`);

    const agent = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Station Agent', email: `stg_${suffix}@party.pk`, phone: '03001234567', pollingStationId: stationA.id },
      { headers: candAuth },
    );
    await forceActivateUser(prisma, agent.data.agent.userId, 'AgentPass123!Secure');
    const afterAssign = await axios.get(`${baseURL}/polling/contests/${contestA.id}`, { headers: candAuth });
    const assignedRow = (afterAssign.data.stations || []).find((row: { id: string }) => row.id === stationA.id);
    record(
      'Assigned agent is visible on the authorized station',
      assignedRow?.assignments?.some((row: { user?: { fullName?: string } }) => row.user?.fullName === 'Station Agent'),
    );

    const agentTok = (await login(baseURL, `stg_${suffix}@party.pk`, 'AgentPass123!Secure')).accessToken as string;
    const assignments = await axios.get(`${baseURL}/agents/results/assignments`, {
      headers: { Authorization: `Bearer ${agentTok}` },
    });
    const assignment = assignments.data.find((row: { pollingStationId: string }) => row.pollingStationId === stationA.id);
    await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: assignment.id, votesReceived: 21, idempotencyKey: `st-rep-${suffix}` },
      { headers: { Authorization: `Bearer ${agentTok}` } },
    );
    const dash = await axios.get(`${baseURL}/results/party-reported/candidate`, { headers: candAuth });
    const reported = (dash.data.stations || []).find((row: { pollingStationId: string }) => row.pollingStationId === stationA.id);
    const pending = (dash.data.stations || []).find((row: { name?: string }) => row.name === 'Pending Hall');
    record(
      'Accepted reports show votes; missing stations stay pending',
      reported?.votes === 21 && reported?.reportingStatus === 'reported' && pending?.votes === null && pending?.reportingStatus === 'pending',
      `reported=${reported?.votes} pending=${pending?.reportingStatus}`,
    );

    const book = new Workbook();
    const sheet = book.addWorksheet('Stations');
    const importColumns = [
      'stationNumber',
      'name',
      'province',
      'district',
      'tehsil',
      'area',
      'fullAddress',
      'latitude',
      'longitude',
      'registeredVoters',
      'agentEmail',
    ];
    sheet.addRow(importColumns);
    sheet.addRow([
      `ST${suffix.slice(-3)}I`,
      'Imported Station',
      'Punjab',
      'Lahore',
      '',
      'Test',
      'Test address',
      '',
      '',
      '',
      '',
    ]);
    const buffer = Buffer.from(await book.xlsx.writeBuffer());
    async function uploadImport(contestId: string) {
      const form = new FormData();
      form.set('file', new Blob([buffer]), 'stations.xlsx');
      return axios.post(`${baseURL}/polling/contests/${contestId}/imports`, form, {
        headers: candAuth,
        validateStatus: () => true,
      });
    }
    const preview = await uploadImport(contestA.id);
    record('Candidate station import is forbidden', preview.status === 403, `status=${preview.status}`);
    const confirm = await axios.post(
      `${baseURL}/polling/contests/${contestA.id}/imports/not-a-batch/confirm`,
      {},
      { headers: candAuth, validateStatus: () => true },
    );
    record('Candidate import confirmation is forbidden', confirm.status === 403, `status=${confirm.status}`);

    const foreignImport = await uploadImport(contestB.id);
    record('Candidate import on another contest is forbidden', foreignImport.status === 403, `status=${foreignImport.status}`);

    const history = await axios.get(`${baseURL}/polling/contests/${contestA.id}/imports`, { headers: candAuth, validateStatus: () => true });
    record('Candidate import history is forbidden', history.status === 403, `status=${history.status}`);

    const created = await axios.post(
      `${baseURL}/polling/contests/${contestA.id}/stations`,
      {
        stationNumber: `ST${suffix.slice(-3)}N`,
        name: 'Manually added station',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
      },
      { headers: candAuth, validateStatus: () => true },
    );
    record('Candidate cannot create a master station', created.status === 403, `status=${created.status}`);

    const otherCreate = await axios.post(
      `${baseURL}/polling/contests/${contestB.id}/stations`,
      {
        stationNumber: `ST${suffix.slice(-3)}Z`,
        name: 'Should fail',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
      },
      { headers: candAuth, validateStatus: () => true },
    );
    record('Candidate cannot create a station on another contest', otherCreate.status === 403, `status=${otherCreate.status}`);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }

  console.log('\n=== Candidate polling stations ===');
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
