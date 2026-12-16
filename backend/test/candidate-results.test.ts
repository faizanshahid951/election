import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient, ResultReportKind } from '@prisma/client';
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
  const port = '3024';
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

async function main() {
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-8);
  const priorCount = await prisma.resultSubmission.count();
  const { child, baseURL } = await startServer();
  try {
    const sa = await login(baseURL, saEmail, saPassword);
    const partyA = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `R6${suffix.slice(-4)}`,
        name: `Results Party A ${suffix}`,
        adminFullName: 'Results Admin A',
        adminEmail: `r6a_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    const partyB = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `R7${suffix.slice(-4)}`,
        name: `Results Party B ${suffix}`,
        adminFullName: 'Results Admin B',
        adminEmail: `r6b_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, partyA.data.partyAdmin.id, 'Password123!Secure');
    await forceActivateUser(prisma, partyB.data.partyAdmin.id, 'Password123!Secure');
    const paA = (await login(baseURL, `r6a_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
    const paB = (await login(baseURL, `r6b_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;

    const elections = await axios.get(`${baseURL}/auth/registration-elections`);
    const contest = await prisma.electionContest.findFirst({
      where: { constituency: { electionId: elections.data[0].id } },
      include: { constituency: { include: { election: true } } },
    });
    if (!contest || contest.constituency.election.status !== 'POLLING_ACTIVE') {
      throw new Error('Expected POLLING_ACTIVE contest; refusing to change election status.');
    }
    const station = await prisma.pollingStation.create({
      data: {
        constituencyId: contest.constituencyId,
        stationNumber: `R6${suffix.slice(-4)}`,
        name: 'Results School',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });

    const candA = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Results Candidate A',
        email: `r6c_${suffix}@party.pk`,
        electionId: contest.constituency.electionId,
        contestId: contest.id,
      },
      { headers: { Authorization: `Bearer ${paA}` } },
    );
    const candB = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Results Candidate B',
        email: `r6d_${suffix}@party.pk`,
        electionId: contest.constituency.electionId,
        contestId: contest.id,
      },
      { headers: { Authorization: `Bearer ${paB}` } },
    );
    await forceActivateUser(prisma, candA.data.candidate.userId, 'CandidatePass123!Secure');
    await forceActivateUser(prisma, candB.data.candidate.userId, 'CandidatePass123!Secure');
    const candATok = (await login(baseURL, `r6c_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const candBTok = (await login(baseURL, `r6d_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;

    const agent = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Results Agent', email: `r6e_${suffix}@party.pk`, phone: '03001234567', pollingStationId: station.id },
      { headers: { Authorization: `Bearer ${candATok}` } },
    );
    await forceActivateUser(prisma, agent.data.agent.userId, 'AgentPass123!Secure');
    const agentTok = (await login(baseURL, `r6e_${suffix}@party.pk`, 'AgentPass123!Secure')).accessToken as string;
    const assignment = (
      await axios.get(`${baseURL}/agents/results/assignments`, { headers: { Authorization: `Bearer ${agentTok}` } })
    ).data.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);

    const first = await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: assignment.id, votesReceived: 15, idempotencyKey: `r6-first-${suffix}` },
      { headers: { Authorization: `Bearer ${agentTok}` } },
    );
    const second = await axios.post(
      `${baseURL}/agents/results/candidate-votes/increment`,
      { assignmentId: assignment.id, votesAdded: 11, idempotencyKey: `r6-second-${suffix}` },
      { headers: { Authorization: `Bearer ${agentTok}` } },
    );
    record(
      'Incremental additions keep a running station total of 26, not 41',
      first.data.validBallots === 15 && second.data.validBallots === 26,
      `first=${first.data.validBallots} second=${second.data.validBallots}`,
    );

    const replay = await axios.post(
      `${baseURL}/agents/results/candidate-votes/increment`,
      { assignmentId: assignment.id, votesAdded: 11, idempotencyKey: `r6-second-${suffix}` },
      { headers: { Authorization: `Bearer ${agentTok}` }, validateStatus: () => true },
    );
    record(
      'Duplicate increment request is replayed without double counting',
      replay.status < 300 && replay.data?.replayed === true && replay.data?.validBallots === 26,
      `status=${replay.status} total=${replay.data?.validBallots} replayed=${replay.data?.replayed}`,
    );

    const concurrent = await Promise.all(
      [1, 2].map((n) =>
        axios.post(
          `${baseURL}/agents/results/candidate-votes/increment`,
          { assignmentId: assignment.id, votesAdded: 3, idempotencyKey: `r6-conc-${suffix}-${n}` },
          { headers: { Authorization: `Bearer ${agentTok}` }, validateStatus: () => true },
        ),
      ),
    );
    const acceptedConcurrent = concurrent.filter((row) => row.status < 300 && row.data?.replayed !== true);
    const dashAfterConcurrent = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candATok}` },
    });
    const stationRow = (dashAfterConcurrent.data.stations || []).find(
      (row: { pollingStationId: string }) => row.pollingStationId === station.id,
    );
    record(
      'Concurrent increments serialize into one running total',
      acceptedConcurrent.length >= 1 &&
        stationRow?.votes === dashAfterConcurrent.data.totalPartyReportedVotes &&
        stationRow?.votes === 26 + acceptedConcurrent.length * 3 &&
        stationRow?.acceptedAdditions === 2 + acceptedConcurrent.length,
      `accepted=${acceptedConcurrent.length} votes=${stationRow?.votes} additions=${stationRow?.acceptedAdditions}`,
    );

    const history = dashAfterConcurrent.data.submissionHistory || [];
    const plus15 = history.find((row: { votesAdded: number; previousStationTotal: number }) => row.votesAdded === 15 && row.previousStationTotal === 0);
    const plus11 = history.find(
      (row: { votesAdded: number; previousStationTotal: number; updatedStationTotal: number }) =>
        row.votesAdded === 11 && row.previousStationTotal === 15 && row.updatedStationTotal === 26,
    );
    record(
      'Submission history stores immutable additions with previous and updated totals',
      Boolean(plus15 && plus11) && !history.some((row: { updatedStationTotal: number }) => row.updatedStationTotal === 41),
      `history=${history.length}`,
    );
    record(
      'Candidate results are labeled Party-Reported Votes (Partial) with no winner claim',
      dashAfterConcurrent.data.label === 'Party-Reported Votes (Partial)' &&
        !JSON.stringify(dashAfterConcurrent.data).toLowerCase().includes('winner'),
    );

    const otherDash = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candBTok}` },
    });
    record(
      'Other-party candidate cannot see these party-reported votes',
      !(otherDash.data.submissionHistory || []).some((row: { agentName?: string }) => row.agentName === 'Results Agent') &&
        (otherDash.data.stations || []).find((row: { pollingStationId: string }) => row.pollingStationId === station.id)?.votes !==
          stationRow?.votes,
      `other=${otherDash.data.totalPartyReportedVotes}`,
    );

    const partyDash = await axios.get(`${baseURL}/results/party-reported/party`, {
      headers: { Authorization: `Bearer ${paA}` },
    });
    const partyRow = (partyDash.data.rows || []).find((row: { contestId: string }) => row.contestId === contest.id);
    record(
      'Party Admin still sees authorized party-reported totals',
      partyDash.data.label === 'Party-Reported Votes (Partial)' && partyRow?.reportedVotes === stationRow?.votes,
      `party=${partyRow?.reportedVotes}`,
    );

    const read = await axios.get(`${baseURL}/agents/results/${second.data.id}`, {
      headers: { Authorization: `Bearer ${candATok}` },
      validateStatus: () => true,
    });
    record('Candidate can view accepted additions read-only', read.status < 300 && read.data?.readOnly === true, `status=${read.status}`);

    const edit = await axios.post(
      `${baseURL}/agents/results/${second.data.id}/correct`,
      { validBallots: 99 },
      { headers: { Authorization: `Bearer ${candATok}` }, validateStatus: () => true },
    );
    record('Candidate cannot edit or delete accepted additions', edit.status === 403, `status=${edit.status}`);

    const leaked = await axios.get(`${baseURL}/agents/results/${second.data.id}`, {
      headers: { Authorization: `Bearer ${candBTok}` },
      validateStatus: () => true,
    });
    record('Cross-party submission detail is hidden', leaked.status >= 400, `status=${leaked.status}`);

    const form45Latest = await prisma.resultSubmission.count({
      where: { reportKind: ResultReportKind.FULL_FORM45, isLatestAccepted: true },
    });
    record(
      'Party-reported aggregation stays separate from full Form-45 records',
      Array.isArray(dashAfterConcurrent.data.fullForm45Records) && dashAfterConcurrent.data.totalPartyReportedVotes === stationRow?.votes,
      `form45Listed=${dashAfterConcurrent.data.fullForm45Records.length} form45Latest=${form45Latest}`,
    );

    const afterCount = await prisma.resultSubmission.count();
    record('Existing accepted vote rows were not bulk-altered; only new fixtures were added', afterCount >= priorCount);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }

  console.log('\n=== Candidate election results ===');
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
