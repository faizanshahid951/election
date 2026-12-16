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
  const port = '3019';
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

async function postFile(
  url: string,
  token: string,
  file: { bytes: Buffer; name: string; type: string },
) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
  return axios.post(url, form, {
    headers: { Authorization: `Bearer ${token}` },
    validateStatus: () => true,
  });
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
        code: `EV${suffix}`,
        name: `Evidence Party ${suffix}`,
        adminFullName: 'Evidence Party Admin',
        adminEmail: `ev_pa_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    const paToken = (await login(baseURL, `ev_pa_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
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
        stationNumber: `EV${suffix.slice(-4)}`,
        name: 'Evidence Test Station',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
    const cand = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Evidence Candidate',
        email: `evc_${suffix}@party.pk`,
        electionId: contest.constituency.electionId,
        contestId: contest.id,
      },
      { headers: { Authorization: `Bearer ${paToken}` } },
    );
    await forceActivateUser(prisma, cand.data.candidate.userId, 'CandidatePass123!Secure');
    const candToken = (await login(baseURL, `evc_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const agent = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Evidence Agent', email: `eva_${suffix}@party.pk`, phone: '03001234567', pollingStationId: station.id },
      { headers: { Authorization: `Bearer ${candToken}` } },
    );
    await forceActivateUser(prisma, agent.data.agent.userId, 'AgentPass123!Secure');
    const agentToken = (await login(baseURL, `eva_${suffix}@party.pk`, 'AgentPass123!Secure')).accessToken as string;
    const otherAgent = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Other Evidence Agent', email: `evb_${suffix}@party.pk`, phone: '03001234567', pollingStationId: station.id },
      { headers: { Authorization: `Bearer ${candToken}` } },
    );
    await forceActivateUser(prisma, otherAgent.data.agent.userId, 'AgentPass123!Secure');
    const otherToken = (await login(baseURL, `evb_${suffix}@party.pk`, 'AgentPass123!Secure')).accessToken as string;
    const assignments = await axios.get(`${baseURL}/agents/results/assignments`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    const assignment = assignments.data.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
    const jpeg = jpegBytes();

    const during = await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: assignment.id, votesReceived: 21, idempotencyKey: `ev-during-${suffix}` },
      { headers: { Authorization: `Bearer ${agentToken}` } },
    );
    const duringId = during.data.id as string;
    const beforeVotes = await prisma.candidateVoteEntry.findMany({
      where: { submissionId: duringId },
      orderBy: { contestCandidateId: 'asc' },
    });
    const duringUpload = await postFile(`${baseURL}/agents/results/${duringId}/evidence`, agentToken, {
      bytes: jpeg,
      name: 'during.jpg',
      type: 'image/jpeg',
    });
    record(
      'Upload during submission',
      duringUpload.status < 300 && duringUpload.data?.evidenceStatus === 'EVIDENCE_ATTACHED' && duringUpload.data?.votesUnchanged === true,
      `status=${duringUpload.status}`,
    );
    record('Upload response does not leak storage key', !('fileKey' in (duringUpload.data || {})));

    const afterUpload = await postFile(`${baseURL}/agents/results/${duringId}/evidence`, agentToken, {
      bytes: jpeg,
      name: 'after.jpg',
      type: 'image/jpeg',
    });
    const files = await prisma.resultEvidence.findMany({ where: { submissionId: duringId }, orderBy: { createdAt: 'asc' } });
    record(
      'Upload after submission preserves previous evidence',
      afterUpload.status < 300 && files.length === 2,
      `files=${files.length}`,
    );

    const invalid = await postFile(`${baseURL}/agents/results/${duringId}/evidence`, agentToken, {
      bytes: Buffer.from('not an image'),
      name: 'notes.txt',
      type: 'text/plain',
    });
    record('Invalid file rejected', invalid.status === 400);

    const unauthorized = await postFile(`${baseURL}/agents/results/${duringId}/evidence`, otherToken, {
      bytes: jpeg,
      name: 'steal.jpg',
      type: 'image/jpeg',
    });
    record('Unauthorized evidence upload rejected', unauthorized.status === 403 || unauthorized.status === 404, `status=${unauthorized.status}`);

    const afterVotes = await prisma.candidateVoteEntry.findMany({
      where: { submissionId: duringId },
      orderBy: { contestCandidateId: 'asc' },
    });
    record(
      'Vote count remains unchanged',
      JSON.stringify(beforeVotes.map((row) => `${row.contestCandidateId}:${row.votesReceived}`)) ===
        JSON.stringify(afterVotes.map((row) => `${row.contestCandidateId}:${row.votesReceived}`)) &&
        afterVotes.every((row) => row.votesReceived === 21),
    );

    const row = await prisma.resultSubmission.findUnique({
      where: { id: duringId },
      include: { evidenceFiles: true, voteEntries: true },
    });
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: 'ResultEvidence', action: 'EVIDENCE_ATTACHED', entityId: files[0]?.id },
    });
    const meta = (audit?.metadata || {}) as Record<string, unknown>;
    record(
      'Correct attachment ownership',
      Boolean(
        row &&
          row.reportKind === ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES &&
          row.pollingStationId === station.id &&
          row.contestId === contest.id &&
          row.organizationId === party.data.organization.id &&
          files.every((file) => file.uploadedByUserId === agent.data.agent.userId && file.submissionId === duringId) &&
          meta.contestId === contest.id &&
          meta.pollingStationId === station.id &&
          meta.contestCandidateId === row.voteEntries[0].contestCandidateId,
      ),
    );

    const leaked = JSON.stringify(duringUpload.data || {}).includes(files[0]?.fileKey || 'nope');
    record('Stored evidence is not returned as a public file key', !leaked);

    const downloadOk = await axios.get(`${baseURL}/agents/results/${duringId}/evidence/${files[0].id}`, {
      headers: { Authorization: `Bearer ${agentToken}` },
      validateStatus: () => true,
      responseType: 'arraybuffer',
    });
    const downloadDenied = await axios.get(`${baseURL}/agents/results/${duringId}/evidence/${files[0].id}`, {
      headers: { Authorization: `Bearer ${otherToken}` },
      validateStatus: () => true,
    });
    record(
      'Evidence download is authorized for the submitting agent only',
      downloadOk.status === 200 && (downloadDenied.status === 403 || downloadDenied.status === 404),
    );
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }

  console.log('\n=== Phase 4 Form-45 evidence ===');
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
