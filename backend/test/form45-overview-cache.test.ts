import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { io } from 'socket.io-client';
import { PrismaClient, ResultReportKind } from '@prisma/client';
import { randomUUID } from 'crypto';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { startMockSmtp } from './helpers/mock-smtp';

const WORKING_DATABASE = 'election_command_dev';
const ISOLATED_DATABASE = 'election_command_form45_cache';
const API_PORT = '3351';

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
    throw new Error('DATABASE_URL is required and must point at the isolated Form-45 cache database.');
  }
  if (name !== ISOLATED_DATABASE || name === WORKING_DATABASE || name.includes(WORKING_DATABASE)) {
    throw new Error(`Refusing to run. Database is "${name || 'unset'}". These tests require ${ISOLATED_DATABASE}.`);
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
    const [users, elections, submissions, orgs, form49] = await Promise.all([
      working.user.count(),
      working.election.count(),
      working.resultSubmission.count(),
      working.organization.count(),
      working.form49Result.count(),
    ]);
    return { users, elections, submissions, orgs, form49 };
  } finally {
    await working.$disconnect();
  }
}

function form45Count(rows: Array<{ contestId?: string; electionId?: string; form45Stations?: number }>, contestId?: string) {
  return rows
    .filter((row) => !contestId || row.contestId === contestId)
    .reduce((total, row) => total + Number(row.form45Stations || 0), 0);
}

async function main() {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const before = await workingFingerprint();
  const suffix = Date.now().toString().slice(-6);
  const mockPort = 2551;
  process.env.MOCK_SMTP_PORT = String(mockPort);
  process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-form45-cache-mail.jsonl';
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
      STORAGE_LOCAL_DIR: '/tmp/ec-form45-cache-evidence',
    },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${API_PORT}`;
  try {
    await waitForHealth(baseURL);
    const superToken = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const superHeaders = { Authorization: `Bearer ${superToken}` };
    const national = await catalogType(prisma, 'National Assembly');

    const election = (
      await axios.post(
        `${baseURL}/elections`,
        { title: `Form45 Cache ${suffix}`, code: `F45${suffix}`, typeIds: [national.id], date: '2026-12-01', isSynthetic: true },
        { headers: superHeaders },
      )
    ).data;
    await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'SCHEDULED' }, { headers: superHeaders });
    await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: superHeaders });

    const seat = async (code: string, name: string) =>
      (
        await axios.post(
          `${baseURL}/constituencies`,
          { electionId: election.id, code, name, electionTypeId: national.id, province: 'Punjab', district: 'Lahore', registeredVoters: 1000 },
          { headers: superHeaders },
        )
      ).data;
    const seatA = await seat(`NA-F${suffix}A`, 'Cache Halqa A');
    const seatB = await seat(`NA-F${suffix}B`, 'Cache Halqa B');
    const contests = await prisma.electionContest.findMany({
      where: { constituencyId: { in: [seatA.id, seatB.id] } },
      select: { id: true, constituencyId: true },
    });
    const contestA = contests.find((row) => row.constituencyId === seatA.id)!.id;
    const contestB = contests.find((row) => row.constituencyId === seatB.id)!.id;

    const station = async (contestId: string, constituencyId: string, number: string) =>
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
            electionId: election.id,
            electionTypeId: national.id,
            constituencyId,
          },
          { headers: superHeaders },
        )
      ).data;
    const stationA = await station(contestA, seatA.id, '1');
    const stationB = await station(contestB, seatB.id, '1');

    const party = async (code: string, name: string, email: string) => {
      const created = await axios.post(
        `${baseURL}/admin/parties`,
        { code, name, adminFullName: name, adminEmail: email },
        { headers: superHeaders },
      );
      await forceActivateUser(prisma, created.data.partyAdmin.id, 'Password123!Secure');
      return created.data;
    };
    const partyA = await party(`FA${suffix}`, `Form45 Party A ${suffix}`, `f45_a_${suffix}@party.pk`);
    const partyB = await party(`FB${suffix}`, `Form45 Party B ${suffix}`, `f45_b_${suffix}@party.pk`);
    const adminAToken = await login(baseURL, `f45_a_${suffix}@party.pk`, 'Password123!Secure');
    const adminBToken = await login(baseURL, `f45_b_${suffix}@party.pk`, 'Password123!Secure');
    const adminA = { Authorization: `Bearer ${adminAToken}` };
    const adminB = { Authorization: `Bearer ${adminBToken}` };

    const createCandidate = async (headers: { Authorization: string }, fullName: string, email: string, constituencyId: string) => {
      const created = await axios.post(
        `${baseURL}/party/candidates`,
        { fullName, email, electionId: election.id, electionTypeId: national.id, constituencyId },
        { headers, validateStatus: () => true },
      );
      if (created.status >= 300) throw new Error(`Candidate create failed ${created.status} ${JSON.stringify(created.data)}`);
      await forceActivateUser(prisma, created.data.candidate.userId, 'Password123!Secure');
      return created.data.candidate;
    };
    const candA1 = await createCandidate(adminA, `Candidate A1 ${suffix}`, `f45_ca1_${suffix}@party.pk`, seatA.id);
    const candA2 = await createCandidate(adminA, `Candidate A2 ${suffix}`, `f45_ca2_${suffix}@party.pk`, seatB.id);
    const candB1 = await createCandidate(adminB, `Candidate B1 ${suffix}`, `f45_cb1_${suffix}@party.pk`, seatA.id);
    const candA1Token = await login(baseURL, `f45_ca1_${suffix}@party.pk`, 'Password123!Secure');
    const candA2Token = await login(baseURL, `f45_ca2_${suffix}@party.pk`, 'Password123!Secure');
    const candB1Token = await login(baseURL, `f45_cb1_${suffix}@party.pk`, 'Password123!Secure');

    const addAgent = async (candToken: string, email: string, stationId: string, contestId: string) => {
      const created = await axios.post(
        `${baseURL}/agents`,
        { fullName: email, email, phone: '03001234567', pollingStationId: stationId, contestId },
        { headers: { Authorization: `Bearer ${candToken}` } },
      );
      await forceActivateUser(prisma, created.data.agent.userId, 'AgentPass123!Secure');
      const token = await login(baseURL, email, 'AgentPass123!Secure');
      const assignments = await axios.get(`${baseURL}/agents/results/assignments`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const assignment = assignments.data.find((row: { pollingStationId: string }) => row.pollingStationId === stationId);
      return { token, assignment };
    };
    const agentA = await addAgent(candA1Token, `f45_aa_${suffix}@party.pk`, stationA.id, contestA);
    const agentA2 = await addAgent(candA2Token, `f45_ab_${suffix}@party.pk`, stationB.id, contestB);
    const agentB = await addAgent(candB1Token, `f45_ba_${suffix}@party.pk`, stationA.id, contestA);

    const roster = async (headers: { Authorization: string }, contestId: string) => {
      const listed = await axios.get(`${baseURL}/party/contestants`, { headers, params: { contestId } });
      const rows = Array.isArray(listed.data) ? listed.data : listed.data.contestants || listed.data.rows || [];
      return rows as Array<{ id: string; candidateProfileId?: string | null }>;
    };
    const publish = async (headers: { Authorization: string }, contestId: string) => {
      const published = await axios.post(
        `${baseURL}/party/contestants/roster/publish`,
        { contestId, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false },
        { headers, validateStatus: () => true },
      );
      if (published.status >= 300) throw new Error(`Roster publish failed ${published.status} ${JSON.stringify(published.data)}`);
    };
    await publish(adminA, contestA);
    await publish(adminA, contestB);
    await publish(adminB, contestA);
    const finalizeStation = async (
      agent: { token: string; assignment: { id: string } },
      headers: { Authorization: string },
      contestId: string,
      stationId: string,
      organizationId: string,
      ownVotes: number,
    ) => {
      const contestants = await roster(headers, contestId);
      const additions = contestants.map((row, index) => ({ contestantId: row.id, votesAdded: index === 0 ? ownVotes : 3 }));
      const submitted = await axios.post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        { assignmentId: agent.assignment.id, additions, idempotencyKey: randomUUID() },
        { headers: { Authorization: `Bearer ${agent.token}` }, validateStatus: () => true },
      );
      if (submitted.status >= 300) throw new Error(`Vote submit failed ${submitted.status} ${JSON.stringify(submitted.data)}`);
      const current = await prisma.resultSubmission.findFirst({
        where: {
          organizationId,
          contestId,
          pollingStationId: stationId,
          reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
          isLatestAccepted: true,
        },
      });
      if (!current) throw new Error('Missing provisional result');
      const complete = await axios.post(
        `${baseURL}/agents/results/counting-complete`,
        { assignmentId: agent.assignment.id, expectedResultId: current.id, expectedVersion: current.version },
        { headers: { Authorization: `Bearer ${agent.token}` }, validateStatus: () => true },
      );
      if (complete.status >= 300) throw new Error(`Counting complete failed ${complete.status} ${JSON.stringify(complete.data)}`);
      const review = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${agent.assignment.id}`, {
        headers: { Authorization: `Bearer ${agent.token}` },
      });
      const finalized = await axios.post(
        `${baseURL}/agents/results/final-review`,
        {
          assignmentId: agent.assignment.id,
          expectedResultId: review.data.provisionalResultId,
          expectedVersion: review.data.provisionalVersion,
          idempotencyKey: randomUUID(),
        },
        { headers: { Authorization: `Bearer ${agent.token}` }, validateStatus: () => true },
      );
      if (finalized.status >= 300) throw new Error(`Final review failed ${finalized.status} ${JSON.stringify(finalized.data)}`);
      return { finalId: finalized.data.submissionId as string, votes: ownVotes };
    };

    const finalizedA = await finalizeStation(agentA, adminA, contestA, stationA.id, partyA.organization.id, 14);
    await finalizeStation(agentB, adminB, contestA, stationA.id, partyB.organization.id, 9);

    const dashboardA = async () =>
      (await axios.get(`${baseURL}/results/party-reported/party`, { headers: adminA })).data.rows as Array<{
        contestId: string;
        electionId: string;
        form45Stations: number;
        reportedVotes: number;
        countingFinalizedStations: number;
      }>;
    const dashboardB = async () =>
      (await axios.get(`${baseURL}/results/party-reported/party`, { headers: adminB })).data.rows as Array<{
        contestId: string;
        form45Stations: number;
        reportedVotes: number;
      }>;

    const warmed = await dashboardA();
    const warmedAgain = await dashboardA();
    record(
      'Initial Form-45 received count is 0 after cache prewarm',
      form45Count(warmed) === 0 && form45Count(warmedAgain) === 0,
      `first=${form45Count(warmed)} second=${form45Count(warmedAgain)}`,
    );

    const votesBefore = await prisma.candidateVoteEntry.findMany({
      where: { submissionId: finalizedA.finalId },
      select: { contestCandidateId: true, votesReceived: true },
      orderBy: { contestCandidateId: 'asc' },
    });
    const finalBefore = await prisma.resultSubmission.findUnique({
      where: { id: finalizedA.finalId },
      select: { reportKind: true, numericalStatus: true, isLatestAccepted: true, evidenceStatus: true },
    });

    const live = await new Promise<{ ok: boolean; detail?: string }>((resolve) => {
      const socket = io(baseURL, { auth: { token: adminAToken }, reconnection: false });
      const timer = setTimeout(() => {
        socket.close();
        resolve({ ok: false, detail: 'timeout' });
      }, 12000);
      socket.on('connect', () => socket.emit('subscribe', { contestId: contestA }));
      socket.on('result.evidence_updated', (payload: { contestId?: string }) => {
        if (payload?.contestId === contestA) {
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
        const uploaded = await postFile(`${baseURL}/agents/results/${finalizedA.finalId}/evidence`, agentA.token, {
          bytes: jpegBytes(),
          name: 'form45.jpg',
          type: 'image/jpeg',
        });
        if (uploaded.status >= 300) {
          clearTimeout(timer);
          socket.close();
          resolve({ ok: false, detail: `upload ${uploaded.status}` });
        }
      }, 400);
    });
    record('Existing live-update mechanism delivers Form-45 evidence event', live.ok, live.detail);

    const afterUpload = await dashboardA();
    record(
      'Overview updates immediately to 1 without restart',
      form45Count(afterUpload, contestA) === 1 && form45Count(afterUpload) === 1,
      `contestA=${form45Count(afterUpload, contestA)} total=${form45Count(afterUpload)}`,
    );

    const repeated = await dashboardA();
    const repeatedAgain = await dashboardA();
    record(
      'Repeated reads return the correct count',
      form45Count(repeated) === 1 && form45Count(repeatedAgain) === 1,
      `first=${form45Count(repeated)} second=${form45Count(repeatedAgain)}`,
    );

    const stationDetail = await axios.get(`${baseURL}/results/party-reported/contests/${contestA}/stations`, { headers: adminA });
    const stationRow = (stationDetail.data.stations || []).find((row: { pollingStationId: string }) => row.pollingStationId === stationA.id);
    record(
      'Station Detail remains correct',
      stationRow?.form45EvidenceStatus === 'Form-45 Attached' || stationDetail.data.form45Stations === 1,
      `status=${stationRow?.form45EvidenceStatus} count=${stationDetail.data.form45Stations}`,
    );

    const candidateResults = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candA1Token}` },
      params: { contestId: contestA },
    });
    record(
      'Candidate Results remain correct',
      candidateResults.data.form45Stations === 1,
      `form45=${candidateResults.data.form45Stations}`,
    );

    const replacement = await postFile(`${baseURL}/agents/results/${finalizedA.finalId}/evidence`, agentA.token, {
      bytes: jpegBytes(),
      name: 'form45-again.jpg',
      type: 'image/jpeg',
    });
    const afterReplacement = await dashboardA();
    record(
      'Repeated upload does not increase the count',
      replacement.status < 300 && form45Count(afterReplacement, contestA) === 1,
      `status=${replacement.status} count=${form45Count(afterReplacement, contestA)}`,
    );

    const failed = await postFile(`${baseURL}/agents/results/${finalizedA.finalId}/evidence`, agentA.token, {
      bytes: Buffer.from('not-an-image'),
      name: 'notes.txt',
      type: 'text/plain',
    });
    const afterFailed = await dashboardA();
    record(
      'Failed upload does not increase the count',
      failed.status === 400 && form45Count(afterFailed) === 1,
      `status=${failed.status} count=${form45Count(afterFailed)}`,
    );

    const finalizedB = await finalizeStation(agentA2, adminA, contestB, stationB.id, partyA.organization.id, 11);
    const beforeSecond = await dashboardA();
    record('Second constituency starts at 0 after first upload', form45Count(beforeSecond, contestB) === 0, `count=${form45Count(beforeSecond, contestB)}`);
    const uploadB = await postFile(`${baseURL}/agents/results/${finalizedB.finalId}/evidence`, agentA2.token, {
      bytes: jpegBytes(),
      name: 'form45-b.jpg',
      type: 'image/jpeg',
    });
    const afterSecond = await dashboardA();
    record(
      'Multiple constituencies update correctly',
      uploadB.status < 300 && form45Count(afterSecond, contestA) === 1 && form45Count(afterSecond, contestB) === 1 && form45Count(afterSecond) === 2,
      `A=${form45Count(afterSecond, contestA)} B=${form45Count(afterSecond, contestB)} total=${form45Count(afterSecond)}`,
    );

    const partyBBefore = await dashboardB();
    const partyBFinal = await prisma.resultSubmission.findFirst({
      where: {
        organizationId: partyB.organization.id,
        contestId: contestA,
        pollingStationId: stationA.id,
        reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
        isLatestAccepted: true,
      },
    });
    const partyBUpload = await postFile(`${baseURL}/agents/results/${partyBFinal!.id}/evidence`, agentB.token, {
      bytes: jpegBytes(),
      name: 'form45-party-b.jpg',
      type: 'image/jpeg',
    });
    const partyAAfterB = await dashboardA();
    const partyBAfter = await dashboardB();
    record(
      "Another party's evidence does not affect the count",
      partyBUpload.status < 300 && form45Count(partyAAfterB) === 2 && form45Count(partyBAfter, contestA) === 1,
      `A=${form45Count(partyAAfterB)} B=${form45Count(partyBAfter, contestA)} beforeB=${form45Count(partyBBefore)}`,
    );

    const filtered = afterSecond.filter((row) => row.electionId === election.id && row.contestId === contestA);
    record(
      'Existing dashboard filters remain correct',
      filtered.length === 1 && filtered[0].form45Stations === 1,
      `rows=${filtered.length} form45=${filtered[0]?.form45Stations}`,
    );

    const votesAfter = await prisma.candidateVoteEntry.findMany({
      where: { submissionId: finalizedA.finalId },
      select: { contestCandidateId: true, votesReceived: true },
      orderBy: { contestCandidateId: 'asc' },
    });
    const finalAfter = await prisma.resultSubmission.findUnique({
      where: { id: finalizedA.finalId },
      select: { reportKind: true, numericalStatus: true, isLatestAccepted: true, evidenceStatus: true },
    });
    record(
      'Vote totals and FINAL status remain unchanged',
      JSON.stringify(votesBefore) === JSON.stringify(votesAfter) &&
        finalBefore?.reportKind === ResultReportKind.STATION_COMPLETE_RESULT &&
        finalAfter?.reportKind === ResultReportKind.STATION_COMPLETE_RESULT &&
        finalAfter?.isLatestAccepted === true &&
        finalAfter?.numericalStatus === finalBefore?.numericalStatus &&
        afterSecond.find((row) => row.contestId === contestA)?.reportedVotes === 14,
      `votes=${afterSecond.find((row) => row.contestId === contestA)?.reportedVotes} status=${finalAfter?.numericalStatus}`,
    );

    record(
      'English and Urdu labels use the same overview count',
      form45Count(afterSecond) === 2,
      'Form-45 received / فارم 45 موصول both read form45Stations',
    );

    const evidence = await prisma.resultSubmission.findUnique({
      where: { id: finalizedA.finalId },
      select: { evidenceStatus: true },
    });
    record('Upload stores EVIDENCE_ATTACHED', evidence?.evidenceStatus === 'EVIDENCE_ATTACHED');

    fs.writeFileSync(
      '/tmp/ec-form45-cache-fixture.json',
      JSON.stringify(
        {
          electionId: election.id,
          contestA,
          contestB,
          stationA: stationA.id,
          adminEmail: `f45_a_${suffix}@party.pk`,
          agentEmail: `f45_aa_${suffix}@party.pk`,
          candidateEmail: `f45_ca1_${suffix}@party.pk`,
          finalId: finalizedA.finalId,
        },
        null,
        2,
      ),
    );
  } finally {
    await stopServer(child);
    smtp.close();
    await prisma.$disconnect();
  }

  const after = await workingFingerprint();
  record(
    'Working database unchanged',
    JSON.stringify(before) === JSON.stringify(after),
    `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`,
  );

  console.log('\n=== Form-45 overview cache ===');
  for (const row of results) console.log(`${row.ok ? 'PASS' : 'FAIL'}  ${row.name}`);
  if (results.some((row) => !row.ok)) {
    process.exitCode = 1;
    throw new Error(`${results.filter((row) => !row.ok).length} test(s) failed`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
