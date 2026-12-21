import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient, ResultReportKind } from '@prisma/client';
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
  const port = '3018';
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

async function main() {
  assertIsolatedDatabase();
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-8);
  const mailbox = process.env.RESEND_TEST_TO?.trim();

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
        code: `CV${suffix}`,
        name: `Candidate Vote Party ${suffix}`,
        adminFullName: 'CV Party Admin',
        adminEmail: `cv_pa_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    const paToken = (await login(baseURL, `cv_pa_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;

    const otherParty = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `CX${suffix}`,
        name: `Other Vote Party ${suffix}`,
        adminFullName: 'Other Party Admin',
        adminEmail: `cx_pa_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, otherParty.data.partyAdmin.id, 'Password123!Secure');
    const otherPaToken = (await login(baseURL, `cx_pa_${suffix}@party.pk`, 'Password123!Secure'))
      .accessToken as string;

    const elections = await axios.get(`${baseURL}/auth/registration-elections`);
    const contest = await prisma.electionContest.findFirst({
      where: { constituency: { electionId: elections.data[0].id } },
      include: { constituency: { include: { election: true } }, candidates: true },
    });
    if (!contest) throw new Error('No contest');
    if (contest.constituency.election.status !== 'POLLING_ACTIVE') {
      throw new Error('Expected POLLING_ACTIVE election; refusing to change election status.');
    }

    const station = await prisma.pollingStation.create({
      data: {
        constituencyId: contest.constituencyId,
        stationNumber: `CV${suffix.slice(-4)}`,
        name: 'Party Vote Test Station',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
    await prisma.stationContestLink.create({
      data: { pollingStationId: station.id, contestId: contest.id },
    });

    const candEmail = mailbox?.includes('@') ? mailbox.replace('@', `+cvc${suffix}@`) : `cvc_${suffix}@party.pk`;
    const cand = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Vote Owner Candidate',
        email: candEmail.toLowerCase(),
        electionId: contest.constituency.electionId,
        contestId: contest.id,
      },
      { headers: { Authorization: `Bearer ${paToken}` } },
    );
    await forceActivateUser(prisma, cand.data.candidate.userId, 'CandidatePass123!Secure');
    const candToken = (await login(baseURL, candEmail.toLowerCase(), 'CandidatePass123!Secure')).accessToken as string;

    const otherCandEmail = `cxc_${suffix}@party.pk`;
    const otherCand = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Other Party Candidate',
        email: otherCandEmail,
        electionId: contest.constituency.electionId,
        contestId: contest.id,
      },
      { headers: { Authorization: `Bearer ${otherPaToken}` } },
    );
    await forceActivateUser(prisma, otherCand.data.candidate.userId, 'CandidatePass123!Secure');
    const otherCandToken = (await login(baseURL, otherCandEmail, 'CandidatePass123!Secure')).accessToken as string;

    const ownContestCandidate = await prisma.contestCandidate.findFirst({
      where: { contestId: contest.id, candidateProfileId: cand.data.candidate.profileId },
    });
    const otherContestCandidate = await prisma.contestCandidate.findFirst({
      where: { contestId: contest.id, candidateProfileId: otherCand.data.candidate.profileId },
    });
    if (!ownContestCandidate || !otherContestCandidate) throw new Error('Contest candidates missing');

    const allCandidates = await prisma.contestCandidate.findMany({ where: { contestId: contest.id } });
    const historical = await prisma.resultSubmission.create({
      data: {
        organizationId: party.data.organization.id,
        contestId: contest.id,
        pollingStationId: station.id,
        submittingUserId: cand.data.candidate.userId,
        version: 1,
        isLatestAccepted: true,
        reportKind: ResultReportKind.FULL_FORM45,
        totalBallotsCast: allCandidates.length * 10,
        validBallots: allCandidates.length * 10,
        rejectedBallots: 0,
        idempotencyKey: `hist-${suffix}-${crypto.randomUUID()}`,
        voteEntries: {
          create: allCandidates.map((row) => ({
            contestCandidateId: row.id,
            votesReceived: row.id === ownContestCandidate.id ? 17 : 10,
          })),
        },
      },
      include: { voteEntries: true },
    });
    const historicalFp = fingerprint(historical);

    const beforeDash = await axios.get(`${baseURL}/results/candidate/dashboard`, {
      headers: { Authorization: `Bearer ${candToken}` },
    });
    const ownDashVotes = beforeDash.data.candidates?.find(
      (row: { id: string }) => row.id === ownContestCandidate.id,
    )?.votes;

    const createdAgent = await axios.post(
      `${baseURL}/agents`,
      {
        fullName: 'Vote Submit Agent',
        email: `cva_${suffix}@party.pk`,
        phone: '03001234567',
        pollingStationId: station.id,
      },
      { headers: { Authorization: `Bearer ${candToken}` } },
    );
    await forceActivateUser(prisma, createdAgent.data.agent.userId, 'AgentPass123!Secure');
    const agentToken = (await login(baseURL, `cva_${suffix}@party.pk`, 'AgentPass123!Secure')).accessToken as string;

    const otherAgent = await axios.post(
      `${baseURL}/agents`,
      {
        fullName: 'Other Party Agent',
        email: `cxa_${suffix}@party.pk`,
        phone: '03001234567',
        pollingStationId: station.id,
      },
      { headers: { Authorization: `Bearer ${otherCandToken}` } },
    );
    await forceActivateUser(prisma, otherAgent.data.agent.userId, 'AgentPass123!Secure');
    const otherAgentToken = (await login(baseURL, `cxa_${suffix}@party.pk`, 'AgentPass123!Secure'))
      .accessToken as string;

    const assignments = await axios.get(`${baseURL}/agents/results/assignments`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    const assignment = assignments.data.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
    if (!assignment) throw new Error('Agent assignment missing');

    const submitUrl = `${baseURL}/agents/results/candidate-votes`;
    const auth = { Authorization: `Bearer ${agentToken}` };
    const validKey = `cv-ok-${suffix}`;

    const valid = await axios.post(
      submitUrl,
      { assignmentId: assignment.id, votesReceived: 42, idempotencyKey: validKey },
      { headers: auth, validateStatus: () => true },
    );
    record(
      'Valid submission',
      valid.status === 201 || valid.status === 200,
      `status=${valid.status} kind=${valid.data?.reportKind}`,
    );
    const acceptedId = valid.data?.id as string | undefined;
    const stored = acceptedId
      ? await prisma.resultSubmission.findUnique({
          where: { id: acceptedId },
          include: { voteEntries: true },
        })
      : null;
    record(
      'Accepted record is PARTY_REPORTED_CANDIDATE_VOTES with assignment-derived ownership',
      Boolean(
        stored &&
          stored.reportKind === ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES &&
          stored.contestId === contest.id &&
          stored.pollingStationId === station.id &&
          stored.organizationId === party.data.organization.id &&
          stored.submittingUserId === createdAgent.data.agent.userId &&
          stored.validBallots === 42 &&
          stored.voteEntries.length === 1 &&
          stored.voteEntries[0].contestCandidateId === ownContestCandidate.id &&
          stored.voteEntries[0].votesReceived === 42 &&
          stored.isLatestAccepted,
      ),
    );
    const audit = acceptedId
      ? await prisma.auditLog.findFirst({
          where: { entityId: acceptedId, action: 'PARTY_REPORTED_CANDIDATE_VOTES_ACCEPTED' },
        })
      : null;
    record('Audit history records agent, timestamp, and status', Boolean(audit?.createdAt && audit.userId));

    const replay = await axios.post(
      submitUrl,
      { assignmentId: assignment.id, votesReceived: 42, idempotencyKey: validKey },
      { headers: auth, validateStatus: () => true },
    );
    record('Idempotent replay of the same accepted payload', replay.status < 300 && replay.data?.replayed === true);

    const negative = await axios.post(
      submitUrl,
      { assignmentId: assignment.id, votesReceived: -1, idempotencyKey: `cv-neg-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    record('Invalid vote count (negative)', negative.status === 400);

    const fractional = await axios.post(
      submitUrl,
      { assignmentId: assignment.id, votesReceived: 1.5, idempotencyKey: `cv-frac-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    record('Invalid vote count (non-integer)', fractional.status === 400);

    const unauthorized = await axios.post(
      submitUrl,
      { assignmentId: crypto.randomUUID(), votesReceived: 3, idempotencyKey: `cv-unauth-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    record('Unauthorized station / assignment', unauthorized.status === 403);

    const wrongParty = await axios.post(
      submitUrl,
      { assignmentId: assignment.id, votesReceived: 9, idempotencyKey: `cv-wp-${suffix}` },
      { headers: { Authorization: `Bearer ${otherAgentToken}` }, validateStatus: () => true },
    );
    record('Wrong party (foreign assignment)', wrongParty.status === 403);

    const wrongCandidate = await axios.post(
      submitUrl,
      {
        assignmentId: assignment.id,
        votesReceived: 9,
        contestCandidateId: otherContestCandidate.id,
        candidateId: otherCand.data.candidate.profileId,
        idempotencyKey: `cv-wc-${suffix}`,
      },
      { headers: auth, validateStatus: () => true },
    );
    record(
      'Wrong candidate (client-supplied candidate id rejected)',
      wrongCandidate.status === 400,
      `status=${wrongCandidate.status}`,
    );

    const duplicate = await axios.post(
      submitUrl,
      { assignmentId: assignment.id, votesReceived: 99, idempotencyKey: `cv-dup-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    record('Duplicate accepted report for same party/contest/station', duplicate.status === 409);

    const concurrentKeys = [`cv-c1-${suffix}`, `cv-c2-${suffix}`];
    const concurrentStation = await prisma.pollingStation.create({
      data: {
        constituencyId: contest.constituencyId,
        stationNumber: `CC${suffix.slice(-4)}`,
        name: 'Concurrent Vote Station',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
    await prisma.stationContestLink.create({
      data: { pollingStationId: concurrentStation.id, contestId: contest.id },
    });
    const concurrentAgent = await axios.post(
      `${baseURL}/agents`,
      {
        fullName: 'Concurrent Agent',
        email: `cvcnc_${suffix}@party.pk`,
        phone: '03001234567',
        pollingStationId: concurrentStation.id,
      },
      { headers: { Authorization: `Bearer ${candToken}` } },
    );
    await forceActivateUser(prisma, concurrentAgent.data.agent.userId, 'AgentPass123!Secure');
    const concurrentToken = (await login(baseURL, `cvcnc_${suffix}@party.pk`, 'AgentPass123!Secure'))
      .accessToken as string;
    const concurrentAssignments = await axios.get(`${baseURL}/agents/results/assignments`, {
      headers: { Authorization: `Bearer ${concurrentToken}` },
    });
    const concurrentAssignment = concurrentAssignments.data.find(
      (row: { pollingStationId: string }) => row.pollingStationId === concurrentStation.id,
    );
    const concurrent = await Promise.all(
      concurrentKeys.map((key) =>
        axios.post(
          submitUrl,
          { assignmentId: concurrentAssignment.id, votesReceived: 11, idempotencyKey: key },
          { headers: { Authorization: `Bearer ${concurrentToken}` }, validateStatus: () => true },
        ),
      ),
    );
    const okCount = concurrent.filter((row) => row.status < 300 && row.data?.replayed !== true).length;
    const conflictCount = concurrent.filter((row) => row.status === 409).length;
    const replayCount = concurrent.filter((row) => row.status < 300 && row.data?.replayed === true).length;
    record(
      'Concurrent submissions stay atomic (one accepted)',
      okCount === 1 && conflictCount + replayCount === 1,
      `accepted=${okCount} conflict=${conflictCount} replayed=${replayCount}`,
    );
    const concurrentAccepted = await prisma.resultSubmission.count({
      where: {
        pollingStationId: concurrentStation.id,
        reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
        isLatestAccepted: true,
      },
    });
    record('Concurrent submissions do not double-count', concurrentAccepted === 1);

    if (acceptedId) {
      const mutate = await axios.post(
        `${baseURL}/agents/results/${acceptedId}/correct`,
        {
          pollingStationId: station.id,
          contestId: contest.id,
          idempotencyKey: `cv-fix-${suffix}`,
          totalBallotsCast: 1,
          validBallots: 1,
          rejectedBallots: 0,
          votes: [{ contestCandidateId: ownContestCandidate.id, votesReceived: 1 }],
          expectedVersion: 1,
          reason: 'should fail',
        },
        { headers: auth, validateStatus: () => true },
      );
      record('Accepted vote counts are immutable', mutate.status === 403);
    } else {
      record('Accepted vote counts are immutable', false, 'no accepted id');
    }

    const afterHist = await prisma.resultSubmission.findUnique({
      where: { id: historical.id },
      include: { voteEntries: { select: { contestCandidateId: true, votesReceived: true } } },
    });
    record(
      'Historical full Form-45 row intact',
      Boolean(afterHist && fingerprint(afterHist) === historicalFp && afterHist.reportKind === ResultReportKind.FULL_FORM45),
    );

    const afterDash = await axios.get(`${baseURL}/results/candidate/dashboard`, {
      headers: { Authorization: `Bearer ${candToken}` },
    });
    const afterOwnVotes = afterDash.data.candidates?.find(
      (row: { id: string }) => row.id === ownContestCandidate.id,
    )?.votes;
    record(
      'Legacy Form-45 aggregates ignore party-reported candidate votes',
      ownDashVotes === afterOwnVotes,
      `before=${ownDashVotes} after=${afterOwnVotes}`,
    );

    const afterPrior = await prisma.resultSubmission.findMany({
      where: { id: { in: [...priorFingerprints.keys()] } },
      include: { voteEntries: { select: { contestCandidateId: true, votesReceived: true } } },
    });
    const mutatedPrior = afterPrior.filter((row) => fingerprint(row) !== priorFingerprints.get(row.id));
    record(
      'Existing submitted election results unchanged',
      mutatedPrior.length === 0 && afterPrior.length === priorFingerprints.size,
      mutatedPrior.length ? `changed=${mutatedPrior.length}` : undefined,
    );
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }

  const failed = results.filter((row) => !row.pass);
  console.log('\n=== Phase 2 candidate-vote submit ===');
  for (const row of results) {
    console.log(`${row.pass ? 'PASS' : 'FAIL'}  ${row.name}${row.detail ? ` (${row.detail})` : ''}`);
  }
  if (failed.length) {
    process.exitCode = 1;
    throw new Error(`${failed.length} test(s) failed`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
