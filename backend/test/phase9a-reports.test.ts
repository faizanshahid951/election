import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { startMockSmtp } from './helpers/mock-smtp';

const WORKING_DATABASE = 'election_command_dev';
const ISOLATED_DATABASE = 'election_command_phase9a';
const API_PORT = '3021';

function databaseName(connection = process.env.DATABASE_URL || '') {
  try {
    return decodeURIComponent(new URL(connection).pathname.replace(/^\//, '').split('/')[0] || '');
  } catch {
    return '';
  }
}

function assertIsolated() {
  const name = databaseName();
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required and must point at the isolated Phase 9A database.');
  }
  if (name !== ISOLATED_DATABASE || name === WORKING_DATABASE || name.includes(WORKING_DATABASE)) {
    throw new Error(`Refusing to run. Database is "${name || 'unset'}". These tests require ${ISOLATED_DATABASE}.`);
  }
  const apiBase = process.env.API_BASE || '';
  if (apiBase) {
    let port = '';
    try {
      port = new URL(apiBase).port;
    } catch {
      port = '';
    }
    if (!apiBase || port === '3000' || port === '') {
      throw new Error('Refusing to run. API_BASE must be an isolated local API and cannot use port 3000.');
    }
  }
}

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
    if (key === 'DATABASE_URL') continue;
    if (!process.env[key]) process.env[key] = value;
  }
}

assertIsolated();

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
      try {
        child.kill('SIGKILL');
      } catch {
        /* gone */
      }
    }, 2000);
  });
}

async function workingFingerprint() {
  const working = new PrismaClient({
    datasources: { db: { url: 'postgresql://faizanshahid@localhost:5432/election_command_dev?schema=public' } },
  });
  try {
    const [users, elections, submissions, orgs] = await Promise.all([
      working.user.count(),
      working.election.count(),
      working.resultSubmission.count(),
      working.organization.count(),
    ]);
    return { users, elections, submissions, orgs };
  } finally {
    await working.$disconnect();
  }
}

async function main() {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const before = await workingFingerprint();
  const suffix = Date.now().toString().slice(-6);
  const mockPort = 2531;
  process.env.MOCK_SMTP_PORT = String(mockPort);
  process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-phase9a-mail.jsonl';
  const smtp = await startMockSmtp(mockPort);
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: API_PORT,
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_CREATE_AGENT: 'true',
      CANDIDATE_MULTI_CONTEST: 'true',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(mockPort),
      SMTP_SECURE: 'false',
      SMTP_USER: '',
      SMTP_PASS: '',
      RESEND_API_KEY: '',
      RESEND_TEST_TO: '',
    },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${API_PORT}`;
  try {
    await waitForHealth(baseURL);
    const superToken = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const superHeaders = { Authorization: `Bearer ${superToken}` };
    const national = await catalogType(prisma, 'National Assembly');
    const provincial = await catalogType(prisma, 'Provincial Assembly');

    const electionA = (
      await axios.post(
        `${baseURL}/elections`,
        { title: `Phase 9A A ${suffix}`, code: `E9A${suffix}`, typeIds: [national.id, provincial.id], date: '2026-12-01', isSynthetic: true },
        { headers: superHeaders },
      )
    ).data;
    const electionB = (
      await axios.post(
        `${baseURL}/elections`,
        { title: `Phase 9A B ${suffix}`, code: `E9B${suffix}`, typeIds: [national.id], date: '2026-11-01', isSynthetic: true },
        { headers: superHeaders },
      )
    ).data;
    await axios.patch(`${baseURL}/elections/${electionA.id}/status`, { status: 'SCHEDULED' }, { headers: superHeaders });
    await axios.patch(`${baseURL}/elections/${electionB.id}/status`, { status: 'SCHEDULED' }, { headers: superHeaders });
    await axios.patch(`${baseURL}/elections/${electionA.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: superHeaders });
    await axios.patch(`${baseURL}/elections/${electionB.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: superHeaders });

    const seat = async (electionId: string, code: string, name: string, typeId: string) =>
      (
        await axios.post(
          `${baseURL}/constituencies`,
          { electionId, code, name, electionTypeId: typeId, province: 'Punjab', district: 'Lahore', registeredVoters: 1000 },
          { headers: superHeaders },
        )
      ).data;
    const seatA1 = await seat(electionA.id, `NA-9A${suffix}`, 'Party A National', national.id);
    const seatA2 = await seat(electionA.id, `PP-9A${suffix}`, 'Party A Provincial', provincial.id);
    const seatX = await seat(electionA.id, `NA-9X${suffix}`, 'Unregistered Halqa', national.id);
    const seatB1 = await seat(electionB.id, `NA-9B${suffix}`, 'Party B National', national.id);

    const contests = await prisma.electionContest.findMany({
      where: { constituencyId: { in: [seatA1.id, seatA2.id, seatX.id, seatB1.id] } },
      select: { id: true, constituencyId: true },
    });
    const contestFor = (constituencyId: string) => contests.find((row) => row.constituencyId === constituencyId)!.id;
    const contestA1 = contestFor(seatA1.id);
    const contestA2 = contestFor(seatA2.id);
    const contestX = contestFor(seatX.id);
    const contestB1 = contestFor(seatB1.id);

    const station = async (contestId: string, number: string, electionId: string, constituencyId: string, typeId: string) =>
      (
        await axios.post(
          `${baseURL}/polling/contests/${contestId}/stations`,
          {
            stationNumber: number,
            name: `Station ${number}`,
            province: 'Punjab',
            district: 'Lahore',
            area: 'Model Town',
            fullAddress: `${number} Test Road`,
            registeredVoters: 200,
            electionId,
            electionTypeId: typeId,
            constituencyId,
          },
          { headers: superHeaders },
        )
      ).data;
    const a1s1 = await station(contestA1, '1', electionA.id, seatA1.id, national.id);
    const a1s2 = await station(contestA1, '2', electionA.id, seatA1.id, national.id);
    const a1s3 = await station(contestA1, '3', electionA.id, seatA1.id, national.id);
    const a2s1 = await station(contestA2, '1', electionA.id, seatA2.id, provincial.id);
    const xs1 = await station(contestX, '1', electionA.id, seatX.id, national.id);
    const b1s1 = await station(contestB1, '1', electionB.id, seatB1.id, national.id);

    const party = async (code: string, name: string, email: string) => {
      const created = await axios.post(
        `${baseURL}/admin/parties`,
        { code, name, adminFullName: name, adminEmail: email },
        { headers: superHeaders },
      );
      await forceActivateUser(prisma, created.data.partyAdmin.id, 'Password123!Secure');
      return created.data;
    };
    const partyA = await party(`PA${suffix}`, `Phase9A Party A ${suffix}`, `p9a_a_${suffix}@party.pk`);
    const partyB = await party(`PB${suffix}`, `Phase9A Party B ${suffix}`, `p9a_b_${suffix}@party.pk`);
    const adminA = { Authorization: `Bearer ${await login(baseURL, `p9a_a_${suffix}@party.pk`, 'Password123!Secure')}` };
    const adminB = { Authorization: `Bearer ${await login(baseURL, `p9a_b_${suffix}@party.pk`, 'Password123!Secure')}` };

    const createdA = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: `Candidate A ${suffix}`,
        email: `cand_a_${suffix}@party.pk`,
        electionId: electionA.id,
        electionTypeId: national.id,
        constituencyId: seatA1.id,
      },
      { headers: adminA, validateStatus: () => true },
    );
    if (createdA.status >= 300) throw new Error(`Candidate A create failed ${createdA.status} ${JSON.stringify(createdA.data)}`);
    await axios.post(
      `${baseURL}/party/candidates/assign`,
      {
        userId: createdA.data.candidate.userId,
        electionId: electionA.id,
        electionTypeId: provincial.id,
        constituencyId: seatA2.id,
      },
      { headers: adminA },
    );
    await forceActivateUser(prisma, createdA.data.candidate.userId, 'Password123!Secure');
    const candA = { Authorization: `Bearer ${await login(baseURL, `cand_a_${suffix}@party.pk`, 'Password123!Secure')}` };

    const createdB = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: `Candidate B ${suffix}`,
        email: `cand_b_${suffix}@party.pk`,
        electionId: electionB.id,
        electionTypeId: national.id,
        constituencyId: seatB1.id,
      },
      { headers: adminB, validateStatus: () => true },
    );
    if (createdB.status >= 300) throw new Error(`Candidate B create failed ${createdB.status}`);
    await forceActivateUser(prisma, createdB.data.candidate.userId, 'Password123!Secure');
    const candB = { Authorization: `Bearer ${await login(baseURL, `cand_b_${suffix}@party.pk`, 'Password123!Secure')}` };

    const agentA = await axios.post(
      `${baseURL}/agents`,
      {
        fullName: `Agent A ${suffix}`,
        email: `agent_a_${suffix}@party.pk`,
        phone: '03001234567',
        pollingStationId: a1s1.id,
        contestId: contestA1,
      },
      { headers: candA, validateStatus: () => true },
    );
    if (agentA.status >= 300) throw new Error(`Agent A create failed ${agentA.status} ${JSON.stringify(agentA.data)}`);
    await forceActivateUser(prisma, agentA.data.agent.id, 'Password123!Secure');
    const agentAHeaders = { Authorization: `Bearer ${await login(baseURL, `agent_a_${suffix}@party.pk`, 'Password123!Secure')}` };

    const ballotA = await prisma.contestCandidate.findMany({ where: { contestId: contestA1 }, orderBy: { ballotNumber: 'asc' } });
    if (ballotA.length < 1) throw new Error('Party A ballot row missing');
    const submit = await axios.post(
      `${baseURL}/agents/results/submit`,
      {
        pollingStationId: a1s1.id,
        contestId: contestA1,
        idempotencyKey: randomUUID(),
        totalBallotsCast: 10,
        validBallots: 9,
        rejectedBallots: 1,
        votes: ballotA.map((row, index) => ({ contestCandidateId: row.id, votesReceived: index === 0 ? 9 : 0 })),
      },
      { headers: agentAHeaders, validateStatus: () => true },
    );
    record('Authorized FULL_FORM45 submit still succeeds', submit.status === 201, `${submit.status} ${JSON.stringify(submit.data?.message || '')}`);

    const dashBefore = await axios.get(`${baseURL}/results/party/dashboard`, { headers: adminA, validateStatus: () => true });
    record('Party dashboard remains available', dashBefore.status === 200, `${dashBefore.status}`);

    const candTypes = await axios.get(`${baseURL}/reports/types`, { headers: candA, validateStatus: () => true });
    const adminTypes = await axios.get(`${baseURL}/reports/types`, { headers: adminA, validateStatus: () => true });
    const candTypeIds = new Set((candTypes.data || []).map((row: { id: string }) => row.id));
    const adminTypeIds = new Set((adminTypes.data || []).map((row: { id: string }) => row.id));
    record(
      'Report types match the authenticated role',
      candTypes.status === 200 &&
        adminTypes.status === 200 &&
        candTypeIds.has('candidate-results') &&
        candTypeIds.has('polling-stations') &&
        !candTypeIds.has('party-overview') &&
        !candTypeIds.has('agent-coverage') &&
        adminTypeIds.has('party-overview') &&
        adminTypeIds.has('agent-coverage') &&
        adminTypeIds.size === 8,
      `cand=${[...candTypeIds].join(',')} admin=${adminTypeIds.size}`,
    );

    const candPartyExport = await axios.get(`${baseURL}/reports/export?type=party-overview&format=csv`, {
      headers: candA,
      validateStatus: () => true,
    });
    const candCoverageExport = await axios.get(`${baseURL}/reports/export?type=agent-coverage&format=csv`, {
      headers: candA,
      validateStatus: () => true,
    });
    const candPartyGet = await axios.get(`${baseURL}/reports/party-overview`, { headers: candA, validateStatus: () => true });
    record(
      'Candidate cannot export Party Admin report types',
      candPartyExport.status === 403 && candCoverageExport.status === 403 && candPartyGet.status === 403,
      `${candPartyExport.status},${candCoverageExport.status},${candPartyGet.status}`,
    );

    const candOwn = await axios.get(`${baseURL}/reports/candidate-results?contestId=${contestA1}`, { headers: candA, validateStatus: () => true });
    const candSecond = await axios.get(`${baseURL}/reports/candidate-results?contestId=${contestA2}`, { headers: candA, validateStatus: () => true });
    const candForeign = await axios.get(`${baseURL}/reports/candidate-results?contestId=${contestX}`, { headers: candA, validateStatus: () => true });
    const candForeignStations = await axios.get(`${baseURL}/reports/polling-stations?contestId=${contestX}`, {
      headers: candA,
      validateStatus: () => true,
    });
    const candExportOwn = await axios.get(`${baseURL}/reports/export?type=candidate-results&contestId=${contestA2}&format=csv`, {
      headers: candA,
      validateStatus: () => true,
    });
    record(
      'Candidate reports stay on registered contests',
      candOwn.status === 200 && candSecond.status === 200 && candForeign.status === 404 && candForeignStations.status === 404 && candExportOwn.status === 200,
      `${candOwn.status},${candSecond.status},${candForeign.status},${candForeignStations.status},${candExportOwn.status}`,
    );

    const stationsA = await axios.get(`${baseURL}/reports/polling-stations?electionId=${electionA.id}&take=50`, {
      headers: adminA,
      validateStatus: () => true,
    });
    const stationContestIds = new Set((stationsA.data.rows || []).map((row: { contestId: string }) => row.contestId));
    const stationIds = new Set((stationsA.data.rows || []).map((row: { pollingStationId: string }) => row.pollingStationId));
    record(
      'Party Admin station report stays inside authorized contests',
      stationsA.status === 200 &&
        stationContestIds.has(contestA1) &&
        stationContestIds.has(contestA2) &&
        !stationContestIds.has(contestX) &&
        !stationContestIds.has(contestB1) &&
        !stationIds.has(xs1.id) &&
        !stationIds.has(b1s1.id) &&
        stationsA.data.total === stationsA.data.rows.length,
      `${stationsA.status} total=${stationsA.data.total} contests=${[...stationContestIds].length}`,
    );

    const combinedForeignElection = await axios.get(
      `${baseURL}/reports/polling-stations?electionId=${electionB.id}&contestId=${contestA1}`,
      { headers: adminA, validateStatus: () => true },
    );
    const combinedForeignContest = await axios.get(
      `${baseURL}/reports/polling-stations?electionId=${electionA.id}&contestId=${contestB1}`,
      { headers: adminA, validateStatus: () => true },
    );
    const combinedUnregistered = await axios.get(
      `${baseURL}/reports/polling-stations?electionId=${electionA.id}&contestId=${contestX}`,
      { headers: adminA, validateStatus: () => true },
    );
    const combinedCandidate = await axios.get(
      `${baseURL}/reports/polling-stations?electionId=${electionA.id}&contestId=${contestX}`,
      { headers: candA, validateStatus: () => true },
    );
    const combinedOwn = await axios.get(
      `${baseURL}/reports/polling-stations?electionId=${electionA.id}&contestId=${contestA1}&take=50`,
      { headers: adminA, validateStatus: () => true },
    );
    record(
      'Combined election and contest filters cannot bypass authorization',
      combinedForeignElection.status === 404 &&
        combinedForeignContest.status === 404 &&
        combinedUnregistered.status === 404 &&
        combinedCandidate.status === 404 &&
        combinedOwn.status === 200 &&
        (combinedOwn.data.rows || []).every((row: { contestId: string }) => row.contestId === contestA1),
      `${combinedForeignElection.status},${combinedForeignContest.status},${combinedUnregistered.status},${combinedCandidate.status},${combinedOwn.status}`,
    );

    const stationsB = await axios.get(`${baseURL}/reports/polling-stations?take=50`, { headers: adminB, validateStatus: () => true });
    const bContestIds = new Set((stationsB.data.rows || []).map((row: { contestId: string }) => row.contestId));
    const cross = await axios.get(`${baseURL}/reports/polling-stations?contestId=${contestA1}`, { headers: adminB, validateStatus: () => true });
    const coverageA = await axios.get(`${baseURL}/reports/agent-coverage`, { headers: adminA, validateStatus: () => true });
    const coverageB = await axios.get(`${baseURL}/reports/agent-coverage?contestId=${contestA1}`, { headers: adminB, validateStatus: () => true });
    record(
      'Party Admin cannot read another party operational station or coverage data',
      stationsB.status === 200 &&
        bContestIds.has(contestB1) &&
        !bContestIds.has(contestA1) &&
        cross.status === 404 &&
        coverageA.status === 200 &&
        coverageB.status === 404,
      `${stationsB.status},${cross.status},${coverageA.status},${coverageB.status}`,
    );

    const pendingPage1 = await axios.get(`${baseURL}/reports/pending-results?contestId=${contestA1}&page=1&take=1`, {
      headers: adminA,
      validateStatus: () => true,
    });
    const pendingPage2 = await axios.get(`${baseURL}/reports/pending-results?contestId=${contestA1}&page=2&take=1`, {
      headers: adminA,
      validateStatus: () => true,
    });
    const pendingAll = await axios.get(`${baseURL}/reports/pending-results?contestId=${contestA1}&take=50`, {
      headers: adminA,
      validateStatus: () => true,
    });
    const pageIds = [...(pendingPage1.data.rows || []), ...(pendingPage2.data.rows || [])].map(
      (row: { pollingStationId: string }) => row.pollingStationId,
    );
    record(
      'Pending pagination filters first and returns the matching total',
      pendingPage1.status === 200 &&
        pendingAll.data.total === 2 &&
        pendingPage1.data.total === 2 &&
        pendingPage2.data.total === 2 &&
        pendingPage1.data.rows.length === 1 &&
        pendingPage2.data.rows.length === 1 &&
        pendingPage1.data.rows[0].reportingStatus === 'pending' &&
        pendingPage2.data.rows[0].reportingStatus === 'pending' &&
        new Set(pageIds).size === 2 &&
        !pageIds.includes(a1s1.id),
      `total=${pendingAll.data.total} pages=${pageIds.join(',')}`,
    );

    const reported = (stationsA.data.rows || []).find((row: { pollingStationId: string }) => row.pollingStationId === a1s1.id);
    record(
      'Authorized station report includes the accepted result',
      reported?.reportingStatus === 'reported' && reported?.votes === 9,
      `${reported?.reportingStatus} votes=${reported?.votes}`,
    );

    const csv = await axios.get(`${baseURL}/reports/export?type=polling-stations&electionId=${electionA.id}&format=csv`, {
      headers: adminA,
      validateStatus: () => true,
      responseType: 'text',
    });
    const xlsx = await axios.get(`${baseURL}/reports/export?type=election-overview&format=xlsx`, {
      headers: adminA,
      validateStatus: () => true,
      responseType: 'arraybuffer',
    });
    const pdf = await axios.get(`${baseURL}/reports/export?type=pending-results&contestId=${contestA1}&format=pdf`, {
      headers: adminA,
      validateStatus: () => true,
      responseType: 'arraybuffer',
    });
    const partyCsv = await axios.get(`${baseURL}/reports/export?type=party-overview&format=csv`, {
      headers: adminA,
      validateStatus: () => true,
      responseType: 'text',
    });
    record(
      'Existing CSV, XLSX and PDF exports still work for Party Admin',
      csv.status === 200 &&
        String(csv.data).includes('Internal provisional') &&
        xlsx.status === 200 &&
        pdf.status === 200 &&
        partyCsv.status === 200 &&
        String(partyCsv.data).includes('Internal provisional'),
      `${csv.status},${xlsx.status},${pdf.status},${partyCsv.status}`,
    );

    const dashAfter = await axios.get(`${baseURL}/results/party/dashboard`, { headers: adminA, validateStatus: () => true });
    const summary = await axios.get(`${baseURL}/results/contests/${contestA1}/summary`, { headers: adminA, validateStatus: () => true });
    record(
      'Dashboard and contest summary calculations stay available',
      dashAfter.status === 200 && summary.status === 200 && typeof dashAfter.data.reportedStations === 'number',
      `${dashAfter.status},${summary.status} reported=${dashAfter.data.reportedStations}`,
    );

    const superStations = await axios.get(`${baseURL}/polling/contests/${contestX}`, { headers: superHeaders, validateStatus: () => true });
    record('Super Admin master station access is unchanged', superStations.status === 200, `${superStations.status}`);

    const otherPartyCandidate = await axios.get(`${baseURL}/reports/candidate-results?contestId=${contestB1}`, {
      headers: candB,
      validateStatus: () => true,
    });
    record('Second party candidate can open the registered contest report', otherPartyCandidate.status === 200, `${otherPartyCandidate.status}`);

    void a1s2;
    void a1s3;
    void a2s1;
    void partyA;
    void partyB;
  } finally {
    await stopServer(child);
    smtp.close();
    await prisma.$disconnect();
    const after = await workingFingerprint();
    const unchanged =
      before.users === after.users &&
      before.elections === after.elections &&
      before.submissions === after.submissions &&
      before.orgs === after.orgs;
    record(
      'Working database fingerprint is unchanged',
      unchanged,
      `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`,
    );
    const failed = results.filter((row) => !row.ok);
    console.log(`Phase 9A reports: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
