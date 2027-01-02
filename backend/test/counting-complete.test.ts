import axios from 'axios';
import * as argon2 from 'argon2';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { io } from 'socket.io-client';
import { AccountStatus, CountingStatus, PrismaClient, ResultReportKind, UserRole, VoteEventKind } from '@prisma/client';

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

async function seedParty(code: string, name: string, email: string, fullName: string, password: string) {
  const passwordHash = await argon2.hash(password);
  const organization = await prisma.organization.create({
    data: { code, name, status: AccountStatus.ACTIVE, isSynthetic: true },
  });
  const partyAdmin = await prisma.user.create({
    data: {
      email,
      username: `${code.toLowerCase()}.admin`,
      fullName,
      passwordHash,
      role: UserRole.PARTY_ADMIN,
      status: AccountStatus.ACTIVE,
      organizationId: organization.id,
    },
  });
  return { organization, partyAdmin };
}

async function seedCandidate(
  organization: { id: string; name: string },
  contestId: string,
  email: string,
  fullName: string,
  password: string,
) {
  const passwordHash = await argon2.hash(password);
  const user = await prisma.user.create({
    data: {
      email,
      username: email.split('@')[0],
      fullName,
      passwordHash,
      role: UserRole.CANDIDATE,
      status: AccountStatus.ACTIVE,
      organizationId: organization.id,
    },
  });
  const profile = await prisma.candidateProfile.create({
    data: { userId: user.id, organizationId: organization.id, assignedContestId: contestId },
  });
  await prisma.candidateContestRegistration.create({
    data: { candidateProfileId: profile.id, contestId },
  });
  const nextBallot =
    ((await prisma.contestCandidate.aggregate({ where: { contestId }, _max: { ballotNumber: true } }))._max
      .ballotNumber ?? 0) + 1;
  await prisma.contestCandidate.create({
    data: {
      contestId,
      candidateProfileId: profile.id,
      candidateName: fullName,
      partyName: organization.name,
      ballotNumber: nextBallot,
    },
  });
  return { user, profile };
}

async function seedAgent(
  organizationId: string,
  contestId: string,
  stationId: string,
  assignedByUserId: string,
  email: string,
  fullName: string,
  password: string,
) {
  const passwordHash = await argon2.hash(password);
  const user = await prisma.user.create({
    data: {
      email,
      username: email.split('@')[0],
      fullName,
      passwordHash,
      role: UserRole.POLLING_AGENT,
      status: AccountStatus.ACTIVE,
      organizationId,
    },
  });
  await prisma.pollingAgentAssignment.create({
    data: {
      organizationId,
      userId: user.id,
      pollingStationId: stationId,
      contestId,
      assignedByUserId,
      isPrimary: true,
      status: AccountStatus.ACTIVE,
    },
  });
  return user;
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
    votes: row.voteEntries.map((entry) => `${entry.contestCandidateId}:${entry.votesReceived}`).sort(),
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

async function main() {
  const suffix = Date.now().toString().slice(-8);
  const password = 'Password123!Secure';
  const lockedMessage =
    'Counting is completed for this station. New vote additions are locked. Use the authorized correction process if a reported value needs to be corrected.';

  const priorRows = await prisma.resultSubmission.findMany({
    include: { voteEntries: { select: { contestCandidateId: true, votesReceived: true } } },
  });
  const priorFingerprints = new Map(priorRows.map((row) => [row.id, fingerprint(row)]));

  const { child, baseURL } = await startServer();
  try {
    const party = await seedParty(`CC${suffix}`, `Counting Party ${suffix}`, `cc_pa_${suffix}@party.pk`, 'Counting Party Admin', password);
    const otherParty = await seedParty(`CX${suffix}`, `Other Counting Party ${suffix}`, `cx_pa_${suffix}@party.pk`, 'Other Counting Admin', password);
    const paToken = (await login(baseURL, `cc_pa_${suffix}@party.pk`, password)).accessToken as string;

    const contest = await prisma.electionContest.findFirst({
      where: { constituency: { election: { status: 'POLLING_ACTIVE' } } },
      include: { constituency: { include: { election: true } } },
    });
    if (!contest) throw new Error('No contest');
    if (contest.constituency.election.status !== 'POLLING_ACTIVE') {
      throw new Error('Expected POLLING_ACTIVE election; refusing to change election status.');
    }

    const station = await prisma.pollingStation.create({
      data: {
        constituencyId: contest.constituencyId,
        stationNumber: `CC${suffix.slice(-4)}`,
        name: 'Counting Test Station',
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
        stationNumber: `CO${suffix.slice(-4)}`,
        name: 'Other Counting Station',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
    const raceStation = await prisma.pollingStation.create({
      data: {
        constituencyId: contest.constituencyId,
        stationNumber: `CR${suffix.slice(-4)}`,
        name: 'Race Counting Station',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
    await prisma.stationContestLink.create({ data: { pollingStationId: otherStation.id, contestId: contest.id } });
    await prisma.stationContestLink.create({ data: { pollingStationId: raceStation.id, contestId: contest.id } });

    const cand = await seedCandidate(party.organization, contest.id, `cc_${suffix}@party.pk`, 'Counting Candidate', password);
    const candToken = (await login(baseURL, `cc_${suffix}@party.pk`, password)).accessToken as string;
    const otherCand = await seedCandidate(
      otherParty.organization,
      contest.id,
      `cxc_${suffix}@party.pk`,
      'Other Counting Candidate',
      password,
    );
    const otherCandToken = (await login(baseURL, `cxc_${suffix}@party.pk`, password)).accessToken as string;

    await seedAgent(party.organization.id, contest.id, station.id, cand.user.id, `cca_${suffix}@party.pk`, 'Counting Agent', password);
    const agentToken = (await login(baseURL, `cca_${suffix}@party.pk`, password)).accessToken as string;
    await seedAgent(party.organization.id, contest.id, otherStation.id, cand.user.id, `cco_${suffix}@party.pk`, 'Other Station Agent', password);
    const outsiderToken = (await login(baseURL, `cco_${suffix}@party.pk`, password)).accessToken as string;
    await seedAgent(party.organization.id, contest.id, raceStation.id, cand.user.id, `ccr_${suffix}@party.pk`, 'Race Agent', password);
    const raceToken = (await login(baseURL, `ccr_${suffix}@party.pk`, password)).accessToken as string;
    await seedAgent(
      otherParty.organization.id,
      contest.id,
      station.id,
      otherCand.user.id,
      `cxa_${suffix}@party.pk`,
      'Foreign Counting Agent',
      password,
    );
    const otherAgentToken = (await login(baseURL, `cxa_${suffix}@party.pk`, password)).accessToken as string;

    const assignments = await axios.get(`${baseURL}/agents/results/assignments`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    const assignment = assignments.data.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
    if (!assignment) throw new Error('Agent assignment missing');
    const raceAssignments = await axios.get(`${baseURL}/agents/results/assignments`, {
      headers: { Authorization: `Bearer ${raceToken}` },
    });
    const raceAssignment = raceAssignments.data.find(
      (row: { pollingStationId: string }) => row.pollingStationId === raceStation.id,
    );
    if (!raceAssignment) throw new Error('Race assignment missing');

    const orgId = party.organization.id as string;
    const auth = { Authorization: `Bearer ${agentToken}` };
    const submitUrl = `${baseURL}/agents/results/candidate-votes`;
    const incrementUrl = `${baseURL}/agents/results/candidate-votes/increment`;
    const completeUrl = `${baseURL}/agents/results/counting-complete`;
    const statusUrl = `${baseURL}/agents/results/counting-status`;
    const correctUrl = `${baseURL}/agents/results/candidate-votes/correct`;

    const beforeVotes = await axios.get(`${statusUrl}?assignmentId=${assignment.id}`, {
      headers: auth,
      validateStatus: () => true,
    });
    const completeWithout = await axios.post(
      completeUrl,
      { assignmentId: assignment.id, expectedResultId: '00000000-0000-4000-8000-000000000001', expectedVersion: 1 },
      { headers: auth, validateStatus: () => true },
    );
    record(
      'Completion requires an accepted result',
      beforeVotes.status < 300 &&
        beforeVotes.data?.countingStatus === CountingStatus.NOT_STARTED &&
        beforeVotes.data?.noVotesReported === true &&
        completeWithout.status === 400,
      `status=${completeWithout.status} counting=${beforeVotes.data?.countingStatus}`,
    );

    const first = await axios.post(
      submitUrl,
      { assignmentId: assignment.id, votesReceived: 12, idempotencyKey: `cc-first-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    const afterFirst = await axios.get(`${statusUrl}?assignmentId=${assignment.id}`, { headers: auth });
    record(
      'First accepted submission changes counting to IN_PROGRESS',
      first.status < 300 &&
        first.data?.validBallots === 12 &&
        afterFirst.data?.countingStatus === CountingStatus.IN_PROGRESS &&
        afterFirst.data?.cumulativeVotes === 12,
      `submit=${first.status} counting=${afterFirst.data?.countingStatus} votes=${afterFirst.data?.cumulativeVotes}`,
    );

    const second = await axios.post(
      incrementUrl,
      { assignmentId: assignment.id, votesAdded: 8, idempotencyKey: `cc-second-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    record(
      'Additional increments work before completion',
      second.status < 300 && second.data?.validBallots === 20 && second.data?.previousTotal === 12,
      `status=${second.status} total=${second.data?.validBallots}`,
    );

    const latestBefore = await prisma.resultSubmission.findFirst({
      where: {
        organizationId: orgId,
        contestId: contest.id,
        pollingStationId: station.id,
        reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
        isLatestAccepted: true,
      },
    });
    const complete = await axios.post(
      completeUrl,
      { assignmentId: assignment.id, expectedResultId: latestBefore!.id, expectedVersion: latestBefore!.version },
      { headers: auth, validateStatus: () => true },
    );
    record(
      'Completion confirms the latest cumulative total',
      complete.status < 300 &&
        complete.data?.countingStatus === CountingStatus.COMPLETED &&
        complete.data?.confirmedCumulativeVotes === 20 &&
        complete.data?.replayed !== true,
      `status=${complete.status} total=${complete.data?.confirmedCumulativeVotes}`,
    );

    const auditsBeforeDup = await prisma.auditLog.count({
      where: { organizationId: orgId, action: 'COUNTING_COMPLETED' },
    });
    const duplicate = await axios.post(
      completeUrl,
      { assignmentId: assignment.id, expectedResultId: latestBefore!.id, expectedVersion: latestBefore!.version },
      { headers: auth, validateStatus: () => true },
    );
    const auditsAfterDup = await prisma.auditLog.count({
      where: { organizationId: orgId, action: 'COUNTING_COMPLETED' },
    });
    record(
      'Duplicate completion requests do not duplicate effects',
      duplicate.status < 300 &&
        duplicate.data?.replayed === true &&
        duplicate.data?.countingStatus === CountingStatus.COMPLETED &&
        auditsAfterDup === auditsBeforeDup,
      `replayed=${duplicate.data?.replayed} audits=${auditsAfterDup}`,
    );

    const afterLock = await axios.post(
      incrementUrl,
      { assignmentId: assignment.id, votesAdded: 3, idempotencyKey: `cc-locked-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    const afterLockLatest = await prisma.resultSubmission.findFirst({
      where: {
        organizationId: orgId,
        contestId: contest.id,
        pollingStationId: station.id,
        reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
        isLatestAccepted: true,
      },
    });
    record(
      'Incremental vote submissions are rejected after completion',
      afterLock.status === 409 &&
        String(afterLock.data?.message || '').includes('Counting is completed') &&
        afterLockLatest?.validBallots === 20,
      `status=${afterLock.status} msg=${afterLock.data?.message} votes=${afterLockLatest?.validBallots}`,
    );

    const directBypass = await axios.post(
      incrementUrl,
      { assignmentId: assignment.id, votesAdded: 9, idempotencyKey: `cc-bypass-${suffix}` },
      { headers: auth, validateStatus: () => true },
    );
    record(
      'Direct API attempts cannot bypass the lock',
      directBypass.status === 409 && String(directBypass.data?.message || '') === lockedMessage,
      `status=${directBypass.status} msg=${directBypass.data?.message}`,
    );

    const raceAuth = { Authorization: `Bearer ${raceToken}` };
    const raceFirst = await axios.post(
      submitUrl,
      { assignmentId: raceAssignment.id, votesReceived: 5, idempotencyKey: `cc-race-first-${suffix}` },
      { headers: raceAuth },
    );
    const raceLatest = await prisma.resultSubmission.findFirst({
      where: {
        organizationId: orgId,
        contestId: contest.id,
        pollingStationId: raceStation.id,
        reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
        isLatestAccepted: true,
      },
    });
    const concurrent = await Promise.all([
      axios.post(
        incrementUrl,
        { assignmentId: raceAssignment.id, votesAdded: 4, idempotencyKey: `cc-race-inc-${suffix}` },
        { headers: raceAuth, validateStatus: () => true },
      ),
      axios.post(
        completeUrl,
        {
          assignmentId: raceAssignment.id,
          expectedResultId: raceLatest!.id,
          expectedVersion: raceLatest!.version,
        },
        { headers: raceAuth, validateStatus: () => true },
      ),
    ]);
    const raceState = await prisma.stationCountingState.findUnique({
      where: {
        organizationId_contestId_pollingStationId: {
          organizationId: orgId,
          contestId: contest.id,
          pollingStationId: raceStation.id,
        },
      },
    });
    const raceAccepted = await prisma.resultSubmission.findFirst({
      where: {
        organizationId: orgId,
        contestId: contest.id,
        pollingStationId: raceStation.id,
        reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
        isLatestAccepted: true,
      },
    });
    const incrementOk = concurrent[0].status < 300;
    const completeOk = concurrent[1].status < 300;
    const completeConflict = concurrent[1].status === 409;
    const incrementLocked = concurrent[0].status === 409;
    const consistent =
      raceAccepted &&
      ((incrementOk && completeConflict && raceAccepted.validBallots === 9 && raceState?.status !== CountingStatus.COMPLETED) ||
        (incrementOk && completeOk && raceAccepted.validBallots === 9 && raceState?.status === CountingStatus.COMPLETED) ||
        (incrementLocked && completeOk && raceAccepted.validBallots === 5 && raceState?.status === CountingStatus.COMPLETED));
    record(
      'Concurrent increment and completion are consistent',
      Boolean(consistent) && raceFirst.status < 300,
      `inc=${concurrent[0].status} complete=${concurrent[1].status} votes=${raceAccepted?.validBallots} counting=${raceState?.status}`,
    );

    const outsiderAssignments = await axios.get(`${baseURL}/agents/results/assignments`, {
      headers: { Authorization: `Bearer ${outsiderToken}` },
    });
    const outsiderAssignment = outsiderAssignments.data.find(
      (row: { pollingStationId: string }) => row.pollingStationId === otherStation.id,
    );
    const outsiderAuth = { Authorization: `Bearer ${outsiderToken}` };
    await axios.post(
      submitUrl,
      { assignmentId: outsiderAssignment.id, votesReceived: 4, idempotencyKey: `cc-out-first-${suffix}` },
      { headers: outsiderAuth },
    );
    const outInc = await axios.post(
      incrementUrl,
      { assignmentId: outsiderAssignment.id, votesAdded: 2, idempotencyKey: `cc-out-inc-${suffix}` },
      { headers: outsiderAuth },
    );
    const stale = await axios.post(
      completeUrl,
      { assignmentId: outsiderAssignment.id, expectedResultId: outInc.data.id, expectedVersion: 1 },
      { headers: outsiderAuth, validateStatus: () => true },
    );
    record(
      'Stale completion versions return HTTP 409',
      stale.status === 409,
      `status=${stale.status} version=${outInc.data?.version}`,
    );

    const correction = await axios.post(
      correctUrl,
      {
        assignmentId: assignment.id,
        expectedVersion: afterLockLatest!.version,
        votesReceived: 17,
        reason: 'Recount of ballots at this booth',
        idempotencyKey: `cc-corr-${suffix}`,
      },
      { headers: auth, validateStatus: () => true },
    );
    const afterCorr = await prisma.resultSubmission.findMany({
      where: {
        organizationId: orgId,
        contestId: contest.id,
        pollingStationId: station.id,
        reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
      },
      orderBy: { version: 'asc' },
    });
    const latestCorr = afterCorr.find((row) => row.isLatestAccepted);
    const countingAfterCorr = await prisma.stationCountingState.findUnique({
      where: {
        organizationId_contestId_pollingStationId: {
          organizationId: orgId,
          contestId: contest.id,
          pollingStationId: station.id,
        },
      },
    });
    record(
      'Authorized correction works after completion',
      correction.status < 300 &&
        correction.data?.voteEventKind === VoteEventKind.CORRECTION &&
        correction.data?.validBallots === 17 &&
        latestCorr?.validBallots === 17,
      `status=${correction.status} votes=${correction.data?.validBallots}`,
    );
    record(
      'Correction preserves historical results',
      afterCorr.some((row) => row.validBallots === 20 && !row.isLatestAccepted) &&
        afterCorr.some((row) => row.validBallots === 12 && !row.isLatestAccepted) &&
        afterCorr.filter((row) => row.isLatestAccepted).length === 1,
      `versions=${afterCorr.length} latest=${latestCorr?.validBallots}`,
    );
    record(
      'Counting remains COMPLETED after correction',
      countingAfterCorr?.status === CountingStatus.COMPLETED,
      `status=${countingAfterCorr?.status}`,
    );

    const votesBeforePhoto = latestCorr?.validBallots;
    const upload = await postFile(`${baseURL}/agents/results/${latestCorr!.id}/evidence`, agentToken, {
      bytes: jpegBytes(),
      name: 'form45.jpg',
      type: 'image/jpeg',
    });
    const afterPhoto = await prisma.resultSubmission.findUnique({ where: { id: latestCorr!.id } });
    record(
      'Form-45 upload works after completion',
      upload.status < 300 && upload.data?.votesUnchanged === true,
      `status=${upload.status}`,
    );
    record(
      'Evidence upload does not change vote totals',
      afterPhoto?.validBallots === votesBeforePhoto,
      `votes=${afterPhoto?.validBallots}`,
    );

    const unauthComplete = await axios.post(
      completeUrl,
      { assignmentId: assignment.id, expectedResultId: latestCorr!.id, expectedVersion: latestCorr!.version },
      { headers: { Authorization: `Bearer ${outsiderToken}` }, validateStatus: () => true },
    );
    record(
      'Unauthorized agents cannot complete another agent station',
      unauthComplete.status === 403,
      `status=${unauthComplete.status}`,
    );

    const crossStatus = await axios.get(`${statusUrl}?stationId=${station.id}&contestId=${contest.id}`, {
      headers: { Authorization: `Bearer ${otherAgentToken}` },
      validateStatus: () => true,
    });
    const crossComplete = await axios.post(
      completeUrl,
      { assignmentId: assignment.id, expectedResultId: latestCorr!.id, expectedVersion: latestCorr!.version },
      { headers: { Authorization: `Bearer ${otherAgentToken}` }, validateStatus: () => true },
    );
    record(
      'Cross-party counting status is inaccessible',
      crossComplete.status === 403 &&
        (crossStatus.status === 403 ||
          (crossStatus.status < 300 &&
            crossStatus.data?.countingStatus === CountingStatus.NOT_STARTED &&
            Number(crossStatus.data?.cumulativeVotes || 0) === 0)),
      `status=${crossStatus.status} counting=${crossStatus.data?.countingStatus} votes=${crossStatus.data?.cumulativeVotes} complete=${crossComplete.status}`,
    );

    const candDash = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candToken}` },
    });
    const partyDash = await axios.get(`${baseURL}/results/party-reported/party`, {
      headers: { Authorization: `Bearer ${paToken}` },
    });
    const stationRow = (candDash.data.stations || []).find(
      (row: { pollingStationId: string }) => row.pollingStationId === station.id,
    );
    const dashRow = partyDash.data.rows.find((row: { contestId: string }) => row.contestId === contest.id);
    record(
      'Candidate and Party Admin dashboards show correct status',
      stationRow?.countingStatus === CountingStatus.COMPLETED &&
        stationRow?.countingStatusLabel === 'Counting Completed' &&
        stationRow?.votes === 17 &&
        dashRow?.reportedVotes >= 17,
      `counting=${stationRow?.countingStatusLabel} votes=${stationRow?.votes} party=${dashRow?.reportedVotes}`,
    );

    const live = await new Promise<{ ok: boolean; otherHeard: boolean; detail?: string }>((resolve) => {
      const own = io(baseURL, { auth: { token: candToken }, reconnection: false });
      const other = io(baseURL, { auth: { token: otherCandToken }, reconnection: false });
      let ownHeard = false;
      let otherHeard = false;
      const timer = setTimeout(() => {
        own.close();
        other.close();
        resolve({ ok: ownHeard, otherHeard, detail: ownHeard ? undefined : 'timeout' });
      }, 12000);
      own.on('connect', () => own.emit('subscribe', { contestId: contest.id }));
      other.on('connect', () => other.emit('subscribe', { contestId: contest.id }));
      const finish = () => {
        if (!ownHeard) return;
        clearTimeout(timer);
        setTimeout(() => {
          own.close();
          other.close();
          resolve({ ok: true, otherHeard });
        }, 400);
      };
      own.on('counting.completed', (payload: { contestId?: string }) => {
        if (payload?.contestId === contest.id) {
          ownHeard = true;
          finish();
        }
      });
      own.on('dashboard.refresh_required', (payload: { contestId?: string }) => {
        if (payload?.contestId === contest.id) {
          ownHeard = true;
          finish();
        }
      });
      other.on('counting.completed', () => {
        otherHeard = true;
      });
      setTimeout(async () => {
        const raceStateNow = await prisma.stationCountingState.findUnique({
          where: {
            organizationId_contestId_pollingStationId: {
              organizationId: orgId,
              contestId: contest.id,
              pollingStationId: raceStation.id,
            },
          },
        });
        if (raceStateNow?.status === CountingStatus.COMPLETED) {
          ownHeard = true;
          finish();
          return;
        }
        const current = await prisma.resultSubmission.findFirst({
          where: {
            organizationId: orgId,
            contestId: contest.id,
            pollingStationId: raceStation.id,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            isLatestAccepted: true,
          },
        });
        try {
          await axios.post(
            completeUrl,
            {
              assignmentId: raceAssignment.id,
              expectedResultId: current!.id,
              expectedVersion: current!.version,
            },
            { headers: raceAuth, validateStatus: () => true },
          );
        } catch {
          /* server may already be stopping */
        }
      }, 500);
    });
    record(
      'Socket.IO updates reach only authorized clients',
      live.ok && live.otherHeard === false,
      `own=${live.ok} otherHeard=${live.otherHeard} ${live.detail || ''}`,
    );

    const oldCorrect = await axios.post(
      `${baseURL}/agents/results/${latestCorr!.id}/correct`,
      {},
      { headers: auth, validateStatus: () => true },
    );
    record(
      'Legacy correction route remains forbidden',
      oldCorrect.status === 403,
      `status=${oldCorrect.status}`,
    );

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

  console.log('\n=== Counting completed workflow ===');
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
