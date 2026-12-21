import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { io } from 'socket.io-client';
import { PrismaClient, ResultReportKind, VoteEventKind } from '@prisma/client';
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
  const port = '3021';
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

function fingerprint(row: {
  id: string;
  reportKind: ResultReportKind;
  totalBallotsCast: number;
  validBallots: number;
  rejectedBallots: number;
  isLatestAccepted: boolean;
  submittingUserId: string;
  voteEntries: { contestCandidateId: string; votesReceived: number }[];
}) {
  return JSON.stringify({
    reportKind: row.reportKind,
    totalBallotsCast: row.totalBallotsCast,
    validBallots: row.validBallots,
    rejectedBallots: row.rejectedBallots,
    isLatestAccepted: row.isLatestAccepted,
    submittingUserId: row.submittingUserId,
    votes: row.voteEntries
      .map((entry) => `${entry.contestCandidateId}:${entry.votesReceived}`)
      .sort(),
  });
}

function jpegBytes() {
  const bytes = Buffer.alloc(24, 0);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  bytes[21] = 0xff;
  bytes[22] = 0xd9;
  return bytes;
}

async function postFile(url: string, token: string, file: { bytes: Buffer; name: string; type: string }) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
  return axios.post(url, form, {
    headers: { Authorization: `Bearer ${token}` },
    validateStatus: () => true,
  });
}

async function latestParty(orgId: string, contestId: string, stationId: string) {
  return prisma.resultSubmission.findMany({
    where: {
      organizationId: orgId,
      contestId,
      pollingStationId: stationId,
      reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
    },
    include: { voteEntries: true },
    orderBy: { version: 'asc' },
  });
}

async function main() {
  assertIsolatedDatabase();
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-8);

  const priorRows = await prisma.resultSubmission.findMany({
    include: { voteEntries: { select: { contestCandidateId: true, votesReceived: true } } },
  });
  const priorFingerprints = new Map(priorRows.map((row) => [row.id, fingerprint(row)]));

  const { child, baseURL } = await startServer();
  try {
    const sa = await login(baseURL, saEmail, saPassword);
    const party = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `IN${suffix}`,
        name: `Increment Party ${suffix}`,
        adminFullName: 'Increment Party Admin',
        adminEmail: `in_pa_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    const paToken = (await login(baseURL, `in_pa_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;

    const otherParty = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `IX${suffix}`,
        name: `Other Increment Party ${suffix}`,
        adminFullName: 'Other Increment Admin',
        adminEmail: `ix_pa_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, otherParty.data.partyAdmin.id, 'Password123!Secure');
    const otherPaToken = (await login(baseURL, `ix_pa_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;

    const elections = await axios.get(`${baseURL}/auth/registration-elections`);
    const contest = await prisma.electionContest.findFirst({
      where: { constituency: { electionId: elections.data[0].id } },
      include: { constituency: { include: { election: true } } },
    });
    if (!contest) throw new Error('No contest');
    if (contest.constituency.election.status !== 'POLLING_ACTIVE') {
      throw new Error('Expected POLLING_ACTIVE election; refusing to change election status.');
    }

    const station = await prisma.pollingStation.create({
      data: {
        constituencyId: contest.constituencyId,
        stationNumber: `IN${suffix.slice(-4)}`,
        name: 'Increment Test Station',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
    const otherStation = await prisma.pollingStation.create({
      data: {
        constituencyId: contest.constituencyId,
        stationNumber: `IO${suffix.slice(-4)}`,
        name: 'Other Agent Station',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
    await prisma.stationContestLink.create({ data: { pollingStationId: otherStation.id, contestId: contest.id } });

    const cand = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Increment Candidate',
        email: `inc_${suffix}@party.pk`,
        electionId: contest.constituency.electionId,
        contestId: contest.id,
      },
      { headers: { Authorization: `Bearer ${paToken}` } },
    );
    await forceActivateUser(prisma, cand.data.candidate.userId, 'CandidatePass123!Secure');
    const candToken = (await login(baseURL, `inc_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;

    const otherCand = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Other Increment Candidate',
        email: `ixc_${suffix}@party.pk`,
        electionId: contest.constituency.electionId,
        contestId: contest.id,
      },
      { headers: { Authorization: `Bearer ${otherPaToken}` } },
    );
    await forceActivateUser(prisma, otherCand.data.candidate.userId, 'CandidatePass123!Secure');
    const otherCandToken = (await login(baseURL, `ixc_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;

    const agent = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Increment Agent', email: `ina_${suffix}@party.pk`, phone: '03001234567', pollingStationId: station.id },
      { headers: { Authorization: `Bearer ${candToken}` } },
    );
    await forceActivateUser(prisma, agent.data.agent.userId, 'AgentPass123!Secure');
    const agentToken = (await login(baseURL, `ina_${suffix}@party.pk`, 'AgentPass123!Secure')).accessToken as string;

    const outsider = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Same Party Other Station', email: `ino_${suffix}@party.pk`, phone: '03001234567', pollingStationId: otherStation.id },
      { headers: { Authorization: `Bearer ${candToken}` } },
    );
    await forceActivateUser(prisma, outsider.data.agent.userId, 'AgentPass123!Secure');
    const outsiderToken = (await login(baseURL, `ino_${suffix}@party.pk`, 'AgentPass123!Secure')).accessToken as string;

    const otherAgent = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Foreign Increment Agent', email: `ixa_${suffix}@party.pk`, phone: '03001234567', pollingStationId: station.id },
      { headers: { Authorization: `Bearer ${otherCandToken}` } },
    );
    await forceActivateUser(prisma, otherAgent.data.agent.userId, 'AgentPass123!Secure');
    const otherAgentToken = (await login(baseURL, `ixa_${suffix}@party.pk`, 'AgentPass123!Secure')).accessToken as string;

    const assignments = await axios.get(`${baseURL}/agents/results/assignments`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    const assignment = assignments.data.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
    if (!assignment) throw new Error('Agent assignment missing');
    const orgId = party.data.organization.id as string;
    const auth = { Authorization: `Bearer ${agentToken}` };
    const submitUrl = `${baseURL}/agents/results/candidate-votes`;
    const incrementUrl = `${baseURL}/agents/results/candidate-votes/increment`;

    const first = await axios.post(
      submitUrl,
      { assignmentId: assignment.id, votesReceived: 11, idempotencyKey: `in-first-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    record(
      'First submission creates an accepted provisional result',
      first.status < 300 && first.data?.validBallots === 11 && first.data?.voteEventKind === VoteEventKind.INITIAL,
      `status=${first.status} votes=${first.data?.validBallots}`,
    );

    const second = await axios.post(
      incrementUrl,
      { assignmentId: assignment.id, votesAdded: 7, idempotencyKey: `in-second-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    record(
      'Second valid increment increases the cumulative total',
      second.status < 300 &&
        second.data?.validBallots === 18 &&
        second.data?.incrementAmount === 7 &&
        second.data?.previousTotal === 11 &&
        second.data?.voteEventKind === VoteEventKind.INCREMENT &&
        second.data?.replayed !== true,
      `status=${second.status} total=${second.data?.validBallots}`,
    );

    const third = await axios.post(
      incrementUrl,
      { assignmentId: assignment.id, votesAdded: 5, idempotencyKey: `in-third-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    record(
      'Third increment increases it again',
      third.status < 300 && third.data?.validBallots === 23 && third.data?.previousTotal === 18,
      `status=${third.status} total=${third.data?.validBallots}`,
    );

    const retry = await axios.post(
      incrementUrl,
      { assignmentId: assignment.id, votesAdded: 5, idempotencyKey: `in-third-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    const afterRetry = await latestParty(orgId, contest.id, station.id);
    const latestAfterRetry = afterRetry.filter((row) => row.isLatestAccepted);
    record(
      'Duplicate retry does not increase totals',
      retry.status < 300 && retry.data?.replayed === true && retry.data?.validBallots === 23 && latestAfterRetry.length === 1 && latestAfterRetry[0].validBallots === 23,
      `replayed=${retry.data?.replayed} latest=${latestAfterRetry[0]?.validBallots}`,
    );

    const concurrent = await Promise.all([
      axios.post(
        incrementUrl,
        { assignmentId: assignment.id, votesAdded: 3, idempotencyKey: `in-c1-${suffix}` },
        { headers: auth, validateStatus: () => true },
      ),
      axios.post(
        incrementUrl,
        { assignmentId: assignment.id, votesAdded: 4, idempotencyKey: `in-c2-${suffix}` },
        { headers: auth, validateStatus: () => true },
      ),
    ]);
    const afterConcurrent = await latestParty(orgId, contest.id, station.id);
    const latestConcurrent = afterConcurrent.filter((row) => row.isLatestAccepted);
    record(
      'Concurrent increments produce the correct total',
      concurrent.every((row) => row.status < 300) && latestConcurrent.length === 1 && latestConcurrent[0].validBallots === 30,
      `statuses=${concurrent.map((row) => row.status).join(',')} total=${latestConcurrent[0]?.validBallots} latestCount=${latestConcurrent.length}`,
    );

    const unauthorized = await axios.post(
      incrementUrl,
      { assignmentId: assignment.id, votesAdded: 2, idempotencyKey: `in-unauth-${suffix}` },
      { headers: { Authorization: `Bearer ${outsiderToken}` }, validateStatus: () => true },
    );
    record('Unauthorized agents cannot increment', unauthorized.status === 403, `status=${unauthorized.status}`);

    const crossParty = await axios.post(
      incrementUrl,
      { assignmentId: assignment.id, votesAdded: 2, idempotencyKey: `in-xp-${suffix}` },
      { headers: { Authorization: `Bearer ${otherAgentToken}` }, validateStatus: () => true },
    );
    record('Cross-party increments are denied', crossParty.status === 403, `status=${crossParty.status}`);

    const latestCount = (
      await prisma.resultSubmission.count({
        where: {
          organizationId: orgId,
          contestId: contest.id,
          pollingStationId: station.id,
          reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
          isLatestAccepted: true,
        },
      })
    );
    record('An increment does not create duplicate current accepted versions', latestCount === 1, `count=${latestCount}`);

    const current = latestConcurrent[0];
    const correction = await axios.post(
      `${baseURL}/agents/results/${current.id}/correct`,
      {},
      { headers: auth, validateStatus: () => true },
    );
    const afterCorrection = await prisma.resultSubmission.findUnique({ where: { id: current.id } });
    record(
      'Corrections preserve the correct cumulative total',
      correction.status === 403 && afterCorrection?.validBallots === 30 && afterCorrection.isLatestAccepted,
      `status=${correction.status} total=${afterCorrection?.validBallots}`,
    );

    const history = await latestParty(orgId, contest.id, station.id);
    const incrementAudit = await prisma.auditLog.findMany({
      where: {
        organizationId: orgId,
        action: 'PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT',
        entityType: 'ResultSubmission',
      },
      orderBy: { createdAt: 'asc' },
    });
    record(
      'Historical increments remain auditable',
      history.some((row) => row.voteEventKind === VoteEventKind.INITIAL && row.validBallots === 11 && !row.isLatestAccepted) &&
        history.filter((row) => row.voteEventKind === VoteEventKind.INCREMENT).length >= 4 &&
        incrementAudit.length >= 4 &&
        incrementAudit.every((row) => row.metadata && typeof row.metadata === 'object'),
      `versions=${history.length} audits=${incrementAudit.length}`,
    );

    const live = await new Promise<{ ok: boolean; detail?: string }>((resolve) => {
      const socket = io(baseURL, { auth: { token: candToken }, reconnection: false });
      const timer = setTimeout(() => {
        socket.close();
        resolve({ ok: false, detail: 'timeout' });
      }, 12000);
      socket.on('connect', () => socket.emit('subscribe', { contestId: contest.id }));
      socket.on('result.accepted', (payload: { contestId?: string }) => {
        if (payload?.contestId === contest.id) {
          clearTimeout(timer);
          socket.close();
          resolve({ ok: true });
        }
      });
      socket.on('connect_error', (err) => {
        clearTimeout(timer);
        socket.close();
        resolve({ ok: false, detail: err.message });
      });
      setTimeout(async () => {
        await axios.post(
          incrementUrl,
          { assignmentId: assignment.id, votesAdded: 1, idempotencyKey: `in-live-${suffix}` },
          { headers: auth },
        );
      }, 400);
    });
    const candDash = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candToken}` },
    });
    const partyDash = await axios.get(`${baseURL}/results/party-reported/party`, {
      headers: { Authorization: `Bearer ${paToken}` },
    });
    const dashRow = partyDash.data.rows.find((row: { contestId: string }) => row.contestId === contest.id);
    const stationRow = (candDash.data.stations || []).find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
    record(
      'Candidate and Party Admin dashboards update',
      live.ok && candDash.data.totalPartyReportedVotes >= 31 && stationRow?.votes === 31 && dashRow?.reportedVotes >= 31,
      `live=${live.ok || live.detail} cand=${candDash.data.totalPartyReportedVotes} station=${stationRow?.votes} party=${dashRow?.reportedVotes}`,
    );

    const latest = await prisma.resultSubmission.findFirst({
      where: {
        organizationId: orgId,
        contestId: contest.id,
        pollingStationId: station.id,
        reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
        isLatestAccepted: true,
      },
    });
    const votesBeforePhoto = latest?.validBallots;
    const upload = await postFile(`${baseURL}/agents/results/${latest!.id}/evidence`, agentToken, {
      bytes: jpegBytes(),
      name: 'form45.jpg',
      type: 'image/jpeg',
    });
    const afterPhoto = await prisma.resultSubmission.findUnique({ where: { id: latest!.id } });
    record(
      'Form-45 uploads do not affect totals',
      upload.status < 300 && upload.data?.votesUnchanged === true && afterPhoto?.validBallots === votesBeforePhoto,
      `status=${upload.status} votes=${afterPhoto?.validBallots}`,
    );

    const zero = await axios.post(
      incrementUrl,
      { assignmentId: assignment.id, votesAdded: 0, idempotencyKey: `in-zero-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    record('Zero increment rejected', zero.status === 400, `status=${zero.status}`);

    const after = await prisma.resultSubmission.findMany({
      include: { voteEntries: { select: { contestCandidateId: true, votesReceived: true } } },
    });
    const mutated = after.filter((row) => {
      const previous = priorFingerprints.get(row.id);
      return previous && previous !== fingerprint(row);
    });
    record('Historical submissions outside this fixture were not mutated', mutated.length === 0, `mutated=${mutated.length}`);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }

  console.log('\n=== Incremental party-reported votes ===');
  for (const row of results) console.log(`${row.pass ? 'PASS' : 'FAIL'}  ${row.name}${row.detail ? `  (${row.detail})` : ''}`);
  const failed = results.filter((row) => !row.pass);
  if (failed.length) {
    process.exitCode = 1;
    console.error(`\n${failed.length} failed`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
