import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as path from 'path';
import { io } from 'socket.io-client';
import { PrismaClient } from '@prisma/client';
import { forceActivateUser } from './helpers/force-activate';
import { assertIsolatedDatabase } from './helpers/isolated-env';
import { loadIsolatedTestEnv } from './helpers/load-isolated-env';
import { startMockSmtp } from './helpers/mock-smtp';
import { catalogType } from './helpers/catalog';

loadIsolatedTestEnv();
process.env.MOCK_SMTP_PORT = '2543';
process.env.SMTP_PORT = '2543';
process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-candidate-realtime-mail.jsonl';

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
  const response = await axios.post(`${baseURL}/auth/login`, { emailOrPhone, password }, { validateStatus: () => true });
  if (response.status !== 200 && response.status !== 201) {
    throw new Error(`Login failed with status ${response.status}`);
  }
  return response.data;
}

async function startServer() {
  const port = '3025';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: port,
      CANDIDATE_CREATE_AGENT: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      SUPER_ADMIN_CREATE_PARTY: 'true',
      RESEND_API_KEY: '',
      RESEND_TEST_TO: '',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '2543',
      SMTP_SECURE: 'false',
      SMTP_USER: '',
      SMTP_PASS: '',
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

function waitForAccepted(baseURL: string, token: string, contestId: string, after: () => Promise<unknown>) {
  return new Promise<{ count: number; ok: boolean; detail?: string }>((resolve) => {
    const socket = io(baseURL, { auth: { token }, reconnection: false });
    let count = 0;
    const timer = setTimeout(() => {
      socket.close();
      resolve({ count, ok: count > 0, detail: count ? 'timed out after events' : 'timeout' });
    }, 12000);
    socket.on('connect', () => socket.emit('subscribe', { contestId }));
    socket.on('result.accepted', (payload: { contestId?: string }) => {
      if (payload?.contestId === contestId) count += 1;
    });
    socket.on('subscription.denied', () => {
      clearTimeout(timer);
      socket.close();
      resolve({ count: 0, ok: false, detail: 'denied' });
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      socket.close();
      resolve({ count: 0, ok: false, detail: err.message });
    });
    setTimeout(async () => {
      await after();
      setTimeout(() => {
        clearTimeout(timer);
        socket.close();
        resolve({ count, ok: count > 0 });
      }, 1500);
    }, 400);
  });
}

async function main() {
  assertIsolatedDatabase();
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-8);
  const smtp = await startMockSmtp(2543);
  const { child, baseURL } = await startServer();
  try {
    const sa = await login(baseURL, saEmail, saPassword);
    const partyA = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `RT${suffix.slice(-4)}`,
        name: `Realtime Party A ${suffix}`,
        adminFullName: 'Realtime Admin A',
        adminEmail: `rta_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    const partyB = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `RU${suffix.slice(-4)}`,
        name: `Realtime Party B ${suffix}`,
        adminFullName: 'Realtime Admin B',
        adminEmail: `rtb_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, partyA.data.partyAdmin.id, 'Password123!Secure');
    await forceActivateUser(prisma, partyB.data.partyAdmin.id, 'Password123!Secure');
    const paA = (await login(baseURL, `rta_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
    const paB = (await login(baseURL, `rtb_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;

    const national = await catalogType(prisma, 'National Assembly');
    const election = (await axios.post(`${baseURL}/elections`, {
      title: `Realtime ${suffix}`,
      code: `RT${suffix.slice(-6)}`,
      typeIds: [national.id],
      date: '2026-12-01',
      isSynthetic: true,
    }, { headers: { Authorization: `Bearer ${sa.accessToken}` } })).data;
    await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'SCHEDULED' }, { headers: { Authorization: `Bearer ${sa.accessToken}` } });
    await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: { Authorization: `Bearer ${sa.accessToken}` } });
    const seat = (await axios.post(`${baseURL}/constituencies`, {
      electionId: election.id,
      code: `NA-RT${suffix.slice(-4)}`,
      name: 'Realtime Seat',
      electionTypeId: national.id,
      province: 'Punjab',
      district: 'Lahore',
      registeredVoters: 1000,
    }, { headers: { Authorization: `Bearer ${sa.accessToken}` } })).data;
    const contest = await prisma.electionContest.findFirst({
      where: { constituencyId: seat.id },
      include: { constituency: { include: { election: true } } },
    });
    if (!contest || contest.constituency.election.status !== 'POLLING_ACTIVE') {
      throw new Error('Expected POLLING_ACTIVE contest; refusing to change election status.');
    }
    const station = await prisma.pollingStation.create({
      data: {
        constituencyId: contest.constituencyId,
        stationNumber: `RT${suffix.slice(-4)}`,
        name: 'Realtime School',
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
        fullName: 'Realtime Candidate A',
        email: `rtc_${suffix}@party.pk`,
        electionId: contest.constituency.electionId,
        contestId: contest.id,
      },
      { headers: { Authorization: `Bearer ${paA}` } },
    );
    const candB = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Realtime Candidate B',
        email: `rtd_${suffix}@party.pk`,
        electionId: contest.constituency.electionId,
        contestId: contest.id,
      },
      { headers: { Authorization: `Bearer ${paB}` } },
    );
    await forceActivateUser(prisma, candA.data.candidate.userId, 'CandidatePass123!Secure');
    await forceActivateUser(prisma, candB.data.candidate.userId, 'CandidatePass123!Secure');
    const candATok = (await login(baseURL, `rtc_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const candBTok = (await login(baseURL, `rtd_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;

    const agent = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Realtime Agent', email: `rte_${suffix}@party.pk`, phone: '03001234567', pollingStationId: station.id },
      { headers: { Authorization: `Bearer ${candATok}` } },
    );
    await forceActivateUser(prisma, agent.data.agent.userId, 'AgentPass123!Secure');
    const agentTok = (await login(baseURL, `rte_${suffix}@party.pk`, 'AgentPass123!Secure')).accessToken as string;
    const assignment = (
      await axios.get(`${baseURL}/agents/results/assignments`, { headers: { Authorization: `Bearer ${agentTok}` } })
    ).data.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);

    await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: assignment.id, votesReceived: 10, idempotencyKey: `rt-first-${suffix}` },
      { headers: { Authorization: `Bearer ${agentTok}` } },
    );

    const liveCand = await waitForAccepted(baseURL, candATok, contest.id, () =>
      axios.post(
        `${baseURL}/agents/results/candidate-votes/increment`,
        { assignmentId: assignment.id, votesAdded: 4, idempotencyKey: `rt-inc-${suffix}` },
        { headers: { Authorization: `Bearer ${agentTok}` } },
      ),
    );
    const liveParty = await waitForAccepted(baseURL, paA, contest.id, () =>
      axios.post(
        `${baseURL}/agents/results/candidate-votes/increment`,
        { assignmentId: assignment.id, votesAdded: 2, idempotencyKey: `rt-inc2-${suffix}` },
        { headers: { Authorization: `Bearer ${agentTok}` } },
      ),
    );
    const liveOther = await waitForAccepted(baseURL, candBTok, contest.id, () =>
      axios.post(
        `${baseURL}/agents/results/candidate-votes/increment`,
        { assignmentId: assignment.id, votesAdded: 1, idempotencyKey: `rt-inc3-${suffix}` },
        { headers: { Authorization: `Bearer ${agentTok}` } },
      ),
    );

    const dash = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candATok}` },
    });
    const dashAgain = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candATok}` },
    });
    const partyDash = await axios.get(`${baseURL}/results/party-reported/party`, {
      headers: { Authorization: `Bearer ${paA}` },
    });
    const partyRow = (partyDash.data.rows || []).find((row: { contestId: string }) => row.contestId === contest.id);
    record('Agent submission notifies the Candidate over WebSocket', liveCand.ok, liveCand.detail);
    record('Party Admin receives authorized contest updates', liveParty.ok, liveParty.detail);
    record(
      'Cross-party Candidate does not receive the other party room event',
      liveOther.count === 0,
      `otherEvents=${liveOther.count} ${liveOther.detail || ''}`,
    );
    record(
      'Dashboard totals stay authoritative after refresh',
      dash.data.totalPartyReportedVotes === 17 &&
        dashAgain.data.totalPartyReportedVotes === dash.data.totalPartyReportedVotes &&
        partyRow?.reportedVotes === 17,
      `votes=${dash.data.totalPartyReportedVotes} party=${partyRow?.reportedVotes}`,
    );

    const replay = await axios.post(
      `${baseURL}/agents/results/candidate-votes/increment`,
      { assignmentId: assignment.id, votesAdded: 1, idempotencyKey: `rt-inc3-${suffix}` },
      { headers: { Authorization: `Bearer ${agentTok}` } },
    );
    const afterReplay = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candATok}` },
    });
    record(
      'Duplicate increment / repeated events do not double-count',
      replay.data?.replayed === true && afterReplay.data.totalPartyReportedVotes === 17,
      `replayed=${replay.data?.replayed} votes=${afterReplay.data.totalPartyReportedVotes}`,
    );

    const otherDash = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candBTok}` },
    });
    record('Cross-party dashboard stays isolated', otherDash.data.totalPartyReportedVotes === 0, `other=${otherDash.data.totalPartyReportedVotes}`);

    const audit = await axios.get(`${baseURL}/audit-logs?take=50`, { headers: { Authorization: `Bearer ${candATok}` } });
    const incrementRow = (audit.data.rows || []).find(
      (row: { action: string; actorName?: string; pollingStation?: string }) =>
        row.action === 'PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT' && row.actorName === 'Realtime Agent',
    );
    record(
      'Audit history identifies the submitting agent and station',
      Boolean(
        incrementRow &&
          incrementRow.pollingStation?.includes(station.stationNumber) &&
          incrementRow.actorName === 'Realtime Agent',
      ),
      `actor=${incrementRow?.actorName} station=${incrementRow?.pollingStation} detail=${incrementRow?.detail}`,
    );

    const otherAudit = await axios.get(`${baseURL}/audit-logs?take=50`, {
      headers: { Authorization: `Bearer ${candBTok}` },
    });
    record(
      'Cross-party audit history does not expose these events',
      !(otherAudit.data.rows || []).some((row: { actorName?: string }) => row.actorName === 'Realtime Agent'),
    );

    const denied = await new Promise<boolean>((resolve) => {
      const socket = io(baseURL, { auth: { token: candATok }, reconnection: false });
      const timer = setTimeout(() => {
        socket.close();
        resolve(false);
      }, 4000);
      socket.on('connect', () => socket.emit('subscribe', { contestId: 'not-this-contest' }));
      socket.on('subscription.denied', () => {
        clearTimeout(timer);
        socket.close();
        resolve(true);
      });
    });
    record('Unauthorized contest subscription is denied', denied);
  } finally {
    await stopServer(child);
    smtp.close();
    await prisma.$disconnect();
  }

  console.log('\n=== Candidate realtime and activity ===');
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
