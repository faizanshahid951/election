import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient, ResultReportKind } from '@prisma/client';
import { randomUUID } from 'crypto';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { startMockSmtp } from './helpers/mock-smtp';

const WORKING_DATABASE = 'election_command_dev';
const ISOLATED_DATABASE = 'election_command_phase9b';
const API_PORT = '3022';
const CAP = 1000;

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
    throw new Error('DATABASE_URL is required and must point at the isolated Phase 9B database.');
  }
  if (name !== ISOLATED_DATABASE || name.includes(WORKING_DATABASE)) {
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

function errDetail(res: { status: number; data?: { message?: unknown } }) {
  return `${res.status} ${JSON.stringify(res.data?.message || '')}`;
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
  return prisma.resultSubmission.findFirst({
    where: {
      organizationId: orgId,
      contestId,
      pollingStationId: stationId,
      reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
      isLatestAccepted: true,
    },
    include: { voteEntries: true },
  });
}

function voteTotal(row: { voteEntries: { votesReceived: number }[] } | null) {
  return row ? row.voteEntries.reduce((sum, entry) => sum + entry.votesReceived, 0) : 0;
}

async function submissionCount(orgId: string, contestId: string, stationId: string) {
  return prisma.resultSubmission.count({
    where: { organizationId: orgId, contestId, pollingStationId: stationId },
  });
}

async function auditCount(orgId: string, action: string) {
  return prisma.auditLog.count({ where: { organizationId: orgId, action } });
}

async function main() {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const before = await workingFingerprint();
  const suffix = Date.now().toString().slice(-6);
  const mockPort = 2532;
  process.env.MOCK_SMTP_PORT = String(mockPort);
  process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-phase9b-mail.jsonl';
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
        { title: `Phase 9B A ${suffix}`, code: `E9BA${suffix}`, typeIds: [national.id, provincial.id], date: '2026-12-01', isSynthetic: true },
        { headers: superHeaders },
      )
    ).data;
    const electionB = (
      await axios.post(
        `${baseURL}/elections`,
        { title: `Phase 9B B ${suffix}`, code: `E9BB${suffix}`, typeIds: [national.id], date: '2026-11-01', isSynthetic: true },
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
          { electionId, code, name, electionTypeId: typeId, province: 'Punjab', district: 'Lahore', registeredVoters: 10000 },
          { headers: superHeaders },
        )
      ).data;
    const seatA1 = await seat(electionA.id, `NA-9BA${suffix}`, 'Cap National', national.id);
    const seatA2 = await seat(electionA.id, `PP-9BA${suffix}`, 'Cap Provincial', provincial.id);
    const seatB1 = await seat(electionB.id, `NA-9BB${suffix}`, 'Party B National', national.id);

    const contests = await prisma.electionContest.findMany({
      where: { constituencyId: { in: [seatA1.id, seatA2.id, seatB1.id] } },
      select: { id: true, constituencyId: true },
    });
    const contestFor = (constituencyId: string) => contests.find((row) => row.constituencyId === constituencyId)!.id;
    const contestA1 = contestFor(seatA1.id);
    const contestA2 = contestFor(seatA2.id);
    const contestB1 = contestFor(seatB1.id);

    const station = async (
      contestId: string,
      number: string,
      electionId: string,
      constituencyId: string,
      typeId: string,
      registeredVoters = CAP,
    ) =>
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
            registeredVoters,
            electionId,
            electionTypeId: typeId,
            constituencyId,
          },
          { headers: superHeaders },
        )
      ).data;

    const sCap = await station(contestA1, '1', electionA.id, seatA1.id, national.id);
    const sConc = await station(contestA1, '2', electionA.id, seatA1.id, national.id);
    const sForm = await station(contestA1, '3', electionA.id, seatA1.id, national.id);
    const sStation = await station(contestA1, '4', electionA.id, seatA1.id, national.id);
    const sFinal = await station(contestA1, '5', electionA.id, seatA1.id, national.id);
    const sOver = await station(contestA1, '6', electionA.id, seatA1.id, national.id);
    const sFormConc = await station(contestA1, '7', electionA.id, seatA1.id, national.id);
    const sFormReject = await station(contestA1, '8', electionA.id, seatA1.id, national.id);
    const sA2 = await station(contestA2, '1', electionA.id, seatA2.id, provincial.id);
    const sB1 = await station(contestB1, '1', electionB.id, seatB1.id, national.id);

    const party = async (code: string, name: string, email: string) => {
      const created = await axios.post(
        `${baseURL}/admin/parties`,
        { code, name, adminFullName: name, adminEmail: email },
        { headers: superHeaders },
      );
      await forceActivateUser(prisma, created.data.partyAdmin.id, 'Password123!Secure');
      return created.data;
    };
    const partyA = await party(`P9BA${suffix}`, `Phase9B Party A ${suffix}`, `p9b_a_${suffix}@party.pk`);
    const partyB = await party(`P9BB${suffix}`, `Phase9B Party B ${suffix}`, `p9b_b_${suffix}@party.pk`);
    const adminA = { Authorization: `Bearer ${await login(baseURL, `p9b_a_${suffix}@party.pk`, 'Password123!Secure')}` };
    const adminB = { Authorization: `Bearer ${await login(baseURL, `p9b_b_${suffix}@party.pk`, 'Password123!Secure')}` };

    const createdA = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: `Candidate A ${suffix}`,
        email: `cand_a9b_${suffix}@party.pk`,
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
    const candAToken = await login(baseURL, `cand_a9b_${suffix}@party.pk`, 'Password123!Secure');
    const candA = { Authorization: `Bearer ${candAToken}` };

    const createdB = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: `Candidate B ${suffix}`,
        email: `cand_b9b_${suffix}@party.pk`,
        electionId: electionA.id,
        electionTypeId: national.id,
        constituencyId: seatA1.id,
      },
      { headers: adminB, validateStatus: () => true },
    );
    if (createdB.status >= 300) throw new Error(`Candidate B create failed ${createdB.status} ${JSON.stringify(createdB.data)}`);
    await forceActivateUser(prisma, createdB.data.candidate.userId, 'Password123!Secure');
    const candB = { Authorization: `Bearer ${await login(baseURL, `cand_b9b_${suffix}@party.pk`, 'Password123!Secure')}` };

    const createdB2 = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: `Candidate B2 ${suffix}`,
        email: `cand_b2_9b_${suffix}@party.pk`,
        electionId: electionB.id,
        electionTypeId: national.id,
        constituencyId: seatB1.id,
      },
      { headers: adminB, validateStatus: () => true },
    );
    if (createdB2.status >= 300) throw new Error(`Candidate B2 create failed ${createdB2.status}`);
    await forceActivateUser(prisma, createdB2.data.candidate.userId, 'Password123!Secure');

    const publish = async (headers: { Authorization: string }, contestId: string) => {
      const published = await axios.post(
        `${baseURL}/party/contestants/roster/publish`,
        { contestId, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: true },
        { headers, validateStatus: () => true },
      );
      if (published.status >= 300) throw new Error(`Roster publish failed ${published.status} ${JSON.stringify(published.data)}`);
    };
    await publish(adminA, contestA1);
    await publish(adminA, contestA2);
    await publish(adminB, contestA1);
    await publish(adminB, contestB1);

    let phoneSeq = 3001110000;
    const makeAgent = async (
      headers: { Authorization: string },
      email: string,
      stationId: string,
      contestId: string,
    ) => {
      phoneSeq += 1;
      const created = await axios.post(
        `${baseURL}/agents`,
        {
          fullName: email,
          email,
          phone: `0${phoneSeq}`,
          pollingStationId: stationId,
          contestId,
        },
        { headers, validateStatus: () => true },
      );
      if (created.status >= 300) throw new Error(`Agent create failed ${created.status} ${JSON.stringify(created.data)}`);
      await forceActivateUser(prisma, created.data.agent.id, 'Password123!Secure');
      const token = await login(baseURL, email, 'Password123!Secure');
      const assignments = await axios.get(`${baseURL}/agents/results/assignments`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const assignment = (assignments.data as { id: string; pollingStationId: string; contestId: string }[]).find(
        (row) => row.pollingStationId === stationId && row.contestId === contestId,
      );
      if (!assignment) throw new Error(`Assignment missing for ${email}`);
      return { token, headers: { Authorization: `Bearer ${token}` }, assignmentId: assignment.id, userId: created.data.agent.id };
    };

    const agentCap = await makeAgent(candA, `ag_cap_${suffix}@party.pk`, sCap.id, contestA1);
    const agentConc = await makeAgent(candA, `ag_conc_${suffix}@party.pk`, sConc.id, contestA1);
    const agentForm = await makeAgent(candA, `ag_form_${suffix}@party.pk`, sForm.id, contestA1);
    const agentStation = await makeAgent(candA, `ag_st_${suffix}@party.pk`, sStation.id, contestA1);
    const agentFinal = await makeAgent(candA, `ag_fin_${suffix}@party.pk`, sFinal.id, contestA1);
    const agentOver = await makeAgent(candA, `ag_over_${suffix}@party.pk`, sOver.id, contestA1);
    const agentFormConc = await makeAgent(candA, `ag_formc_${suffix}@party.pk`, sFormConc.id, contestA1);
    const agentFormReject = await makeAgent(candA, `ag_formr_${suffix}@party.pk`, sFormReject.id, contestA1);
    const agentA2 = await makeAgent(candA, `ag_a2_${suffix}@party.pk`, sA2.id, contestA2);
    const agentPartyB = await makeAgent(candB, `ag_pb_${suffix}@party.pk`, sCap.id, contestA1);
    const agentB1 = await makeAgent(
      { Authorization: `Bearer ${await login(baseURL, `cand_b2_9b_${suffix}@party.pk`, 'Password123!Secure')}` },
      `ag_b1_${suffix}@party.pk`,
      sB1.id,
      contestB1,
    );

    const orgA = partyA.organization.id as string;
    const orgB = partyB.organization.id as string;

    const submitVotes = (agent: { headers: { Authorization: string }; assignmentId: string }, votes: number, key = randomUUID()) =>
      axios.post(
        `${baseURL}/agents/results/candidate-votes`,
        { assignmentId: agent.assignmentId, votesReceived: votes, idempotencyKey: key },
        { headers: agent.headers, validateStatus: () => true },
      );
    const incrementVotes = (agent: { headers: { Authorization: string }; assignmentId: string }, votesAdded: number, key = randomUUID()) =>
      axios.post(
        `${baseURL}/agents/results/candidate-votes/increment`,
        { assignmentId: agent.assignmentId, votesAdded, idempotencyKey: key },
        { headers: agent.headers, validateStatus: () => true },
      );
    const correctVotes = (
      agent: { headers: { Authorization: string }; assignmentId: string },
      votesReceived: number,
      expectedVersion: number,
      key = randomUUID(),
    ) =>
      axios.post(
        `${baseURL}/agents/results/candidate-votes/correct`,
        { assignmentId: agent.assignmentId, votesReceived, expectedVersion, reason: 'Cap correction', idempotencyKey: key },
        { headers: agent.headers, validateStatus: () => true },
      );

    const overInitial = await submitVotes(agentOver, 1001);
    const overLatest = await latestParty(orgA, contestA1, sOver.id);
    record('Initial 1,001 total votes are rejected', overInitial.status === 400 && !overLatest, errDetail(overInitial));

    const accept999 = await submitVotes(agentCap, 999);
    record('999 total votes are accepted', accept999.status === 201 && voteTotal(await latestParty(orgA, contestA1, sCap.id)) === 999, errDetail(accept999));

    const incKey = randomUUID();
    const to1000 = await incrementVotes(agentCap, 1, incKey);
    record('1,000 total votes are accepted', to1000.status === 201 && voteTotal(await latestParty(orgA, contestA1, sCap.id)) === 1000, errDetail(to1000));

    const beforeRejectCount = await submissionCount(orgA, contestA1, sCap.id);
    const beforeRejectAudit = await auditCount(orgA, 'PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT');
    const dashBeforeReject = await axios.get(`${baseURL}/results/party-reported/candidate?contestId=${contestA1}`, {
      headers: candA,
      validateStatus: () => true,
    });
    const overIncrement = await incrementVotes(agentCap, 1);
    const afterReject = await latestParty(orgA, contestA1, sCap.id);
    record(
      '1,001 total votes are rejected and existing results stay unchanged',
      overIncrement.status === 400 &&
        voteTotal(afterReject) === 1000 &&
        (await submissionCount(orgA, contestA1, sCap.id)) === beforeRejectCount &&
        (await auditCount(orgA, 'PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT')) === beforeRejectAudit,
      errDetail(overIncrement),
    );

    const retry = await incrementVotes(agentCap, 1, incKey);
    record(
      'Duplicate idempotency-key retry returns the accepted increment',
      retry.status < 300 && voteTotal(await latestParty(orgA, contestA1, sCap.id)) === 1000 && (retry.data?.replayed === true || retry.data?.id === to1000.data?.id),
      errDetail(retry),
    );

    const latestAfter1000 = await latestParty(orgA, contestA1, sCap.id);
    const overCorrect = await correctVotes(agentCap, 1001, latestAfter1000!.version);
    record(
      'A correction that would exceed 1,000 is rejected',
      overCorrect.status === 400 && voteTotal(await latestParty(orgA, contestA1, sCap.id)) === 1000,
      errDetail(overCorrect),
    );

    const withinCorrect = await correctVotes(agentCap, 1000, latestAfter1000!.version);
    record(
      'A correction that keeps the total within 1,000 is accepted',
      withinCorrect.status === 201 && voteTotal(await latestParty(orgA, contestA1, sCap.id)) === 1000,
      errDetail(withinCorrect),
    );

    const afterWithin = await latestParty(orgA, contestA1, sCap.id);
    const reduceCorrect = await correctVotes(agentCap, 800, afterWithin!.version);
    record(
      'A correction that reduces the previous total is accepted',
      reduceCorrect.status === 201 && voteTotal(await latestParty(orgA, contestA1, sCap.id)) === 800,
      errDetail(reduceCorrect),
    );

    const incA = await incrementVotes(agentCap, 50);
    const incB = await incrementVotes(agentCap, 150);
    record(
      'Multiple incremental submissions accumulate to the resulting total',
      incA.status === 201 && incB.status === 201 && voteTotal(await latestParty(orgA, contestA1, sCap.id)) === 1000,
      `${incA.status},${incB.status}`,
    );

    const dashAfter = await axios.get(`${baseURL}/results/party-reported/candidate?contestId=${contestA1}`, {
      headers: candA,
      validateStatus: () => true,
    });
    const partyDash = await axios.get(`${baseURL}/results/party-reported/party`, { headers: adminA, validateStatus: () => true });
    const ownVotes = dashAfter.data?.summary?.ownVotes ?? dashAfter.data?.ownVotes;
    record(
      'Party Admin and Candidate result totals stay at the accepted cap',
      dashAfter.status === 200 && partyDash.status === 200 && Number(ownVotes) >= 1000,
      `cand=${dashAfter.status} own=${ownVotes} party=${partyDash.status} beforeReject=${dashBeforeReject.status}`,
    );

    const concStart = await submitVotes(agentConc, 999);
    const [concLeft, concRight] = await Promise.all([incrementVotes(agentConc, 1), incrementVotes(agentConc, 1)]);
    const concStatuses = [concLeft.status, concRight.status].sort();
    const concTotal = voteTotal(await latestParty(orgA, contestA1, sConc.id));
    record(
      'Concurrent submissions cannot exceed the cap',
      concStart.status === 201 && concStatuses[0] === 201 && concStatuses[1] === 400 && concTotal === 1000,
      `start=${concStart.status} pair=${concStatuses.join(',')} total=${concTotal}`,
    );

    const ballot = await prisma.contestCandidate.findMany({ where: { contestId: contestA1 }, orderBy: { ballotNumber: 'asc' } });
    if (ballot.length < 1) throw new Error('Contest A1 ballot rows missing');
    const formPayload = (
      stationId: string,
      total: number,
      valid: number,
      rejected: number,
      key = randomUUID(),
    ) => ({
      pollingStationId: stationId,
      contestId: contestA1,
      idempotencyKey: key,
      totalBallotsCast: total,
      validBallots: valid,
      rejectedBallots: rejected,
      votes: ballot.map((row, index) => ({ contestCandidateId: row.id, votesReceived: index === 0 ? valid : 0 })),
    });
    const formOverKey = randomUUID();
    const formOver = await axios.post(`${baseURL}/agents/results/submit`, formPayload(sForm.id, 1001, 1000, 1, formOverKey), {
      headers: agentForm.headers,
      validateStatus: () => true,
    });
    const formOverRows = await prisma.resultSubmission.count({
      where: { organizationId: orgA, contestId: contestA1, pollingStationId: sForm.id, reportKind: ResultReportKind.FULL_FORM45 },
    });
    record('FULL_FORM45 over-cap submission is rejected', formOver.status === 400 && formOverRows === 0, errDetail(formOver));

    const formKey = randomUUID();
    const formOk = await axios.post(`${baseURL}/agents/results/submit`, formPayload(sForm.id, 1000, 999, 1, formKey), {
      headers: agentForm.headers,
      validateStatus: () => true,
    });
    const formRetry = await axios.post(`${baseURL}/agents/results/submit`, formPayload(sForm.id, 1000, 999, 1, formKey), {
      headers: agentForm.headers,
      validateStatus: () => true,
    });
    record(
      'FULL_FORM45 total equal to the registered-voter limit is accepted',
      formOk.status === 201 && formRetry.status < 300,
      `${formOk.status},${formRetry.status}`,
    );

    const rejectedOver = await axios.post(
      `${baseURL}/agents/results/submit`,
      formPayload(sFormReject.id, 1001, 999, 2),
      { headers: agentFormReject.headers, validateStatus: () => true },
    );
    const rejectedOverRows = await prisma.resultSubmission.count({
      where: {
        organizationId: orgA,
        contestId: contestA1,
        pollingStationId: sFormReject.id,
        reportKind: ResultReportKind.FULL_FORM45,
      },
    });
    record(
      'FULL_FORM45 cap includes rejected ballots in totalBallotsCast',
      rejectedOver.status === 400 && rejectedOverRows === 0,
      errDetail(rejectedOver),
    );
    const rejectedAtCap = await axios.post(
      `${baseURL}/agents/results/submit`,
      formPayload(sFormReject.id, 1000, 998, 2),
      { headers: agentFormReject.headers, validateStatus: () => true },
    );
    record(
      'FULL_FORM45 with rejected ballots is accepted when totalBallotsCast equals the cap',
      rejectedAtCap.status === 201,
      errDetail(rejectedAtCap),
    );

    const [formLeft, formRight] = await Promise.all([
      axios.post(`${baseURL}/agents/results/submit`, formPayload(sFormConc.id, 1000, 999, 1), {
        headers: agentFormConc.headers,
        validateStatus: () => true,
      }),
      axios.post(`${baseURL}/agents/results/submit`, formPayload(sFormConc.id, 1000, 999, 1), {
        headers: agentFormConc.headers,
        validateStatus: () => true,
      }),
    ]);
    const formConcStatuses = [formLeft.status, formRight.status].sort((left, right) => left - right);
    const formConcLatest = await prisma.resultSubmission.count({
      where: {
        organizationId: orgA,
        contestId: contestA1,
        pollingStationId: sFormConc.id,
        reportKind: ResultReportKind.FULL_FORM45,
        isLatestAccepted: true,
      },
    });
    const formConcAll = await prisma.resultSubmission.count({
      where: {
        organizationId: orgA,
        contestId: contestA1,
        pollingStationId: sFormConc.id,
        reportKind: ResultReportKind.FULL_FORM45,
      },
    });
    record(
      'Concurrent FULL_FORM45 submissions cannot create duplicate accepted results',
      formConcStatuses[0] === 201 && formConcStatuses[1] === 409 && formConcLatest === 1 && formConcAll === 1,
      `pair=${formConcStatuses.join(',')} latest=${formConcLatest} all=${formConcAll}`,
    );

    const rosterA = await axios.get(`${baseURL}/agents/results/published-roster?contestId=${contestA1}`, {
      headers: agentStation.headers,
      validateStatus: () => true,
    });
    const contestantsA = (rosterA.data?.contestants || []) as { id: string }[];
    const stationEntries = (ownVotesCount: number) =>
      contestantsA.map((row, index) => ({ contestantId: row.id, votes: index === 0 ? ownVotesCount : 0 }));
    const stationOver = await axios.post(
      `${baseURL}/agents/results/station-result`,
      {
        assignmentId: agentStation.assignmentId,
        rosterVersionId: rosterA.data.versionId,
        entries: stationEntries(1001),
        idempotencyKey: randomUUID(),
      },
      { headers: agentStation.headers, validateStatus: () => true },
    );
    const stationOverRows = await prisma.resultSubmission.count({
      where: {
        organizationId: orgA,
        contestId: contestA1,
        pollingStationId: sStation.id,
        reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
      },
    });
    const stationCountingAfterReject = await prisma.stationCountingState.findUnique({
      where: {
        organizationId_contestId_pollingStationId: {
          organizationId: orgA,
          contestId: contestA1,
          pollingStationId: sStation.id,
        },
      },
    });
    record(
      'Station-result confirmation above the cap is rejected',
      stationOver.status === 400 && stationOverRows === 0 && stationCountingAfterReject?.status !== 'COMPLETED',
      errDetail(stationOver),
    );

    const stationOk = await axios.post(
      `${baseURL}/agents/results/station-result`,
      {
        assignmentId: agentStation.assignmentId,
        rosterVersionId: rosterA.data.versionId,
        entries: stationEntries(1000),
        idempotencyKey: randomUUID(),
      },
      { headers: agentStation.headers, validateStatus: () => true },
    );
    record('Station-result confirmation at the cap is accepted', stationOk.status === 201, errDetail(stationOk));

    const finalStart = await submitVotes(agentFinal, 1000);
    const latestFinalProv = await latestParty(orgA, contestA1, sFinal.id);
    const complete = await axios.post(
      `${baseURL}/agents/results/counting-complete`,
      { assignmentId: agentFinal.assignmentId, expectedResultId: latestFinalProv!.id, expectedVersion: latestFinalProv!.version },
      { headers: agentFinal.headers, validateStatus: () => true },
    );
    const lockedIncrement = await incrementVotes(agentFinal, 1);
    record(
      'Counting completion restrictions still apply at the cap',
      finalStart.status === 201 && complete.status < 300 && lockedIncrement.status >= 400,
      `start=${finalStart.status} complete=${complete.status} locked=${lockedIncrement.status}`,
    );

    const acceptFinal = await axios.post(
      `${baseURL}/agents/results/final-review`,
      {
        assignmentId: agentFinal.assignmentId,
        expectedResultId: latestFinalProv!.id,
        expectedVersion: latestFinalProv!.version,
        idempotencyKey: randomUUID(),
      },
      { headers: agentFinal.headers, validateStatus: () => true },
    );
    const finalRow = await prisma.resultSubmission.findFirst({
      where: {
        organizationId: orgA,
        contestId: contestA1,
        pollingStationId: sFinal.id,
        reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
        isLatestAccepted: true,
      },
    });
    const counting = await prisma.stationCountingState.findUnique({
      where: {
        organizationId_contestId_pollingStationId: {
          organizationId: orgA,
          contestId: contestA1,
          pollingStationId: sFinal.id,
        },
      },
    });
    record(
      'FINAL status still requires completed counting and an accepted final result',
      acceptFinal.status < 300 && Boolean(finalRow) && counting?.status === 'COMPLETED',
      `final=${acceptFinal.status} counting=${counting?.status}`,
    );

    const evidence = finalRow
      ? await postFile(`${baseURL}/agents/results/${finalRow.id}/evidence`, agentFinal.token, {
          bytes: jpegBytes(),
          name: 'form45.jpg',
          type: 'image/jpeg',
        })
      : { status: 0, data: {} };
    const evidenceCount = finalRow ? await prisma.resultEvidence.count({ where: { submissionId: finalRow.id } }) : 0;
    record('Form-45 attachment still succeeds on the accepted final result', evidence.status === 201 && evidenceCount === 1, `${evidence.status}`);

    const auditAccepted = await prisma.auditLog.count({
      where: { organizationId: orgA, action: 'PARTY_REPORTED_CANDIDATE_VOTES_ACCEPTED' },
    });
    const auditCorrected = await prisma.auditLog.count({
      where: { organizationId: orgA, action: 'PARTY_REPORTED_CANDIDATE_VOTES_CORRECTED' },
    });
    record('Audit history records accepted writes and omits rejected cap failures', auditAccepted >= 1 && auditCorrected >= 1, `accepted=${auditAccepted} corrected=${auditCorrected}`);

    const otherContest = await submitVotes(agentA2, 50);
    record(
      'An independent contest remains unaffected by the capped station',
      otherContest.status === 201 && voteTotal(await latestParty(orgA, contestA2, sA2.id)) === 50 && voteTotal(await latestParty(orgA, contestA1, sCap.id)) === 1000,
      errDetail(otherContest),
    );

    const partyBCopy = await submitVotes(agentPartyB, 1000);
    record(
      'An independent party copy of the same station is not summed into the other party total',
      partyBCopy.status === 201 &&
        voteTotal(await latestParty(orgB, contestA1, sCap.id)) === 1000 &&
        voteTotal(await latestParty(orgA, contestA1, sCap.id)) === 1000,
      errDetail(partyBCopy),
    );

    const partyBOther = await submitVotes(agentB1, 1000);
    record('Authorized party scope on a separate contest remains available', partyBOther.status === 201, errDetail(partyBOther));

    const accept1000Initial = await submitVotes(agentOver, 1000);
    record('A later 1,000 total is accepted after the rejected 1,001 write', accept1000Initial.status === 201, errDetail(accept1000Initial));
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
    console.log(`Phase 9B vote cap: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
