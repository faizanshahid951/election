import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';
import { CandidateImportStatus, Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { startMockSmtp, readCapturedMail } from './helpers/mock-smtp';
import { hashSecret, newSetupSecret } from '../src/auth/token-hash';

const WORKING_DATABASE = 'election_command_dev';
const ISOLATED_DATABASE = 'election_command_phase9c';
const API_PORT = '3023';
const MULTI_OFF_PORT = '3025';
const MAIL_FAIL_PORT = '3026';
const MAIL_HANG_PORT = '3027';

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
    throw new Error('DATABASE_URL is required and must point at the isolated Phase 9C database.');
  }
  if (name !== ISOLATED_DATABASE || name.includes(WORKING_DATABASE)) {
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

function csvFile(rows: string[]) {
  return ['candidate_name,email,phone,election_code,constituency_code', ...rows].join('\n');
}

async function preview(baseURL: string, headers: { Authorization: string }, csv: string, name = 'candidates.csv') {
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), name);
  return axios.post(`${baseURL}/party/candidates/import-preview`, form, { headers, validateStatus: () => true });
}

async function confirm(
  baseURL: string,
  headers: { Authorization: string },
  batchId: string,
  key = batchId,
) {
  return axios.post(
    `${baseURL}/party/candidates/imports/${batchId}/confirm`,
    {},
    { headers: { ...headers, 'Idempotency-Key': key }, validateStatus: () => true },
  );
}

function startApi(port: string, extra: Record<string, string> = {}) {
  return spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: port,
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_CREATE_AGENT: 'true',
      CANDIDATE_MULTI_CONTEST: 'true',
      RESEND_API_KEY: '',
      RESEND_TEST_TO: '',
      SMTP_SECURE: 'false',
      SMTP_USER: '',
      SMTP_PASS: '',
      ...extra,
    },
    stdio: 'ignore',
  });
}

function startRejectingSmtp(port: number) {
  const server = net.createServer((socket) => {
    socket.write('220 reject-smtp\r\n');
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8').toUpperCase();
      if (text.includes('EHLO') || text.includes('HELO')) socket.write('250 OK\r\n');
      else if (text.includes('MAIL FROM:') || text.includes('RCPT TO:')) socket.write('250 OK\r\n');
      else if (text.includes('DATA')) socket.write('354 end with .\r\n');
      else if (text.includes('\r\n.\r\n') || text.trim() === '.') socket.write('550 mailbox unavailable\r\n');
      else if (text.includes('QUIT')) {
        socket.write('221 bye\r\n');
        socket.end();
      } else socket.write('250 OK\r\n');
    });
  });
  return new Promise<net.Server>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

function startHangingSmtp(port: number) {
  const server = net.createServer((socket) => {
    socket.write('220 hang-smtp\r\n');
  });
  return new Promise<net.Server>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const before = await workingFingerprint();
  const suffix = Date.now().toString().slice(-6);
  const mockPort = 2533;
  const rejectPort = 2534;
  process.env.MOCK_SMTP_PORT = String(mockPort);
  process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-phase9c-mail.jsonl';
  const smtp = await startMockSmtp(mockPort);
  const rejectSmtp = await startRejectingSmtp(rejectPort);
  const child = startApi(API_PORT, {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(mockPort),
  });
  const baseURL = `http://127.0.0.1:${API_PORT}`;
  let multiOff: ChildProcess | null = null;
  let mailFail: ChildProcess | null = null;
  let mailHang: ChildProcess | null = null;
  let hangSmtp: net.Server | null = null;
  try {
    await waitForHealth(baseURL);
    const superToken = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const superHeaders = { Authorization: `Bearer ${superToken}` };
    const national = await catalogType(prisma, 'National Assembly');

    const election = (
      await axios.post(
        `${baseURL}/elections`,
        { title: `Phase 9C ${suffix}`, code: `E9C${suffix}`, typeIds: [national.id], date: '2026-12-01', isSynthetic: true },
        { headers: superHeaders },
      )
    ).data;
    await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'SCHEDULED' }, { headers: superHeaders });
    await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: superHeaders });

    const seat = async (code: string, name: string) =>
      (
        await axios.post(
          `${baseURL}/constituencies`,
          {
            electionId: election.id,
            code,
            name,
            electionTypeId: national.id,
            province: 'Punjab',
            district: 'Lahore',
            registeredVoters: 5000,
          },
          { headers: superHeaders },
        )
      ).data;
    const seat1 = await seat(`NA-9C1${suffix}`, 'Import Seat 1');
    const seat2 = await seat(`NA-9C2${suffix}`, 'Import Seat 2');
    const seat3 = await seat(`NA-9C3${suffix}`, 'Import Seat 3');
    const seat4 = await seat(`NA-9C4${suffix}`, 'Import Seat 4');
    const seat5 = await seat(`NA-9C5${suffix}`, 'Import Seat 5');
    const seat6 = await seat(`NA-9C6${suffix}`, 'Import Seat 6');
    const seat7 = await seat(`NA-9C7${suffix}`, 'Import Seat 7');
    const seat8 = await seat(`NA-9C8${suffix}`, 'Import Seat 8');
    const seat9 = await seat(`NA-9C9${suffix}`, 'Import Seat 9');
    const contests = await prisma.electionContest.findMany({
      where: { constituencyId: { in: [seat1.id, seat2.id, seat3.id, seat4.id, seat5.id, seat6.id, seat7.id, seat8.id, seat9.id] } },
      select: { id: true, constituencyId: true },
    });
    const contestFor = (constituencyId: string) => contests.find((row) => row.constituencyId === constituencyId)!.id;
    const contest1 = contestFor(seat1.id);
    const contest2 = contestFor(seat2.id);

    const station = (
      await axios.post(
        `${baseURL}/polling/contests/${contest1}/stations`,
        {
          stationNumber: '1',
          name: 'Import Station 1',
          province: 'Punjab',
          district: 'Lahore',
          area: 'Model Town',
          fullAddress: '1 Test Road',
          registeredVoters: 1000,
          electionId: election.id,
          electionTypeId: national.id,
          constituencyId: seat1.id,
        },
        { headers: superHeaders },
      )
    ).data;

    const party = async (code: string, name: string, email: string) => {
      const created = await axios.post(
        `${baseURL}/admin/parties`,
        { code, name, adminFullName: name, adminEmail: email },
        { headers: superHeaders },
      );
      await forceActivateUser(prisma, created.data.partyAdmin.id, 'Password123!Secure');
      return created.data;
    };
    const partyA = await party(`P9CA${suffix}`, `Phase9C Party A ${suffix}`, `p9c_a_${suffix}@party.pk`);
    const partyB = await party(`P9CB${suffix}`, `Phase9C Party B ${suffix}`, `p9c_b_${suffix}@party.pk`);
    let adminA = { Authorization: `Bearer ${await login(baseURL, `p9c_a_${suffix}@party.pk`, 'Password123!Secure')}` };
    const adminB = { Authorization: `Bearer ${await login(baseURL, `p9c_b_${suffix}@party.pk`, 'Password123!Secure')}` };

    const ballotsBefore = await prisma.contestCandidate.count({ where: { contestId: contest1 } });
    const importEmail = `imp_${suffix}@party.pk`;
    const importName = `Imported Candidate ${suffix}`;
    const firstPreview = await preview(
      baseURL,
      adminA,
      csvFile([`${importName},${importEmail},,${election.code},${seat1.code}`]),
    );
    const firstConfirm = await confirm(baseURL, adminA, firstPreview.data.id);
    const imported = await prisma.user.findUnique({
      where: { email: importEmail },
      include: { candidateProfile: { include: { contestRegistrations: true } } },
    });
    const ballotsAfterImport = await prisma.contestCandidate.count({ where: { contestId: contest1 } });
    record(
      'Successful new candidate import creates one invited account and contest registration',
      firstPreview.status < 300 &&
        firstConfirm.status < 300 &&
        firstConfirm.data.created === 1 &&
        imported?.status === 'INVITED' &&
        imported.candidateProfile?.contestRegistrations.length === 1 &&
        imported.candidateProfile.assignedContestId === contest1,
      `${firstConfirm.status} created=${firstConfirm.data?.created}`,
    );
    record(
      'Candidate import leaves the ballot list unchanged',
      ballotsAfterImport === ballotsBefore,
      `before=${ballotsBefore} after=${ballotsAfterImport}`,
    );

    const replay = await confirm(baseURL, adminA, firstPreview.data.id);
    record(
      'Duplicate confirmation requests replay without creating another user',
      replay.status < 300 &&
        replay.data.replayed === true &&
        (await prisma.user.count({ where: { email: importEmail } })) === 1,
      errDetail(replay),
    );

    const secret = newSetupSecret();
    await prisma.accountSetupToken.updateMany({
      where: { userId: imported!.id, usedAt: null },
      data: { tokenHash: hashSecret(secret), expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    const activated = await axios.post(
      `${baseURL}/auth/account-setup`,
      { token: secret, password: 'Password123!Secure', confirmPassword: 'Password123!Secure' },
      { validateStatus: () => true },
    );
    const candToken = await login(baseURL, importEmail, 'Password123!Secure');
    const candHeaders = { Authorization: `Bearer ${candToken}` };
    const me = await axios.get(`${baseURL}/auth/me`, { headers: candHeaders, validateStatus: () => true });
    const overview = await axios.get(`${baseURL}/results/party-reported/candidate/overview`, {
      headers: candHeaders,
      validateStatus: () => true,
    });
    record(
      'Imported candidate can complete setup and open the candidate portal',
      activated.status < 300 && me.status === 200 && overview.status === 200,
      `setup=${activated.status} me=${me.status} overview=${overview.status}`,
    );

    const profileId = imported!.candidateProfile!.id;
    const addOwn = await axios.post(
      `${baseURL}/party/contestants`,
      {
        contestId: contest1,
        displayName: importName,
        affiliation: 'OWN_PARTY',
        candidateProfileId: profileId,
        symbol: 'Lantern',
      },
      { headers: adminA, validateStatus: () => true },
    );
    const publish = await axios.post(
      `${baseURL}/party/contestants/roster/publish`,
      { contestId: contest1, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: true },
      { headers: adminA, validateStatus: () => true },
    );
    const portal = await axios.get(`${baseURL}/results/party-reported/candidate?contestId=${contest1}`, {
      headers: candHeaders,
      validateStatus: () => true,
    });
    record(
      'Ballot preparation and publication remain functional for an imported candidate',
      addOwn.status < 300 && publish.status < 300 && portal.status === 200,
      `add=${addOwn.status} ${JSON.stringify(addOwn.data?.message || '')} publish=${publish.status} portal=${portal.status}`,
    );

    const agentCreate = await axios.post(
      `${baseURL}/agents`,
      {
        fullName: `Import Agent ${suffix}`,
        email: `ag_imp_${suffix}@party.pk`,
        phone: '03009876541',
        pollingStationId: station.id,
        contestId: contest1,
      },
      { headers: candHeaders, validateStatus: () => true },
    );
    if (agentCreate.status < 300) await forceActivateUser(prisma, agentCreate.data.agent.id, 'Password123!Secure');
    const agentToken =
      agentCreate.status < 300 ? await login(baseURL, `ag_imp_${suffix}@party.pk`, 'Password123!Secure') : '';
    const assignments = agentToken
      ? await axios.get(`${baseURL}/agents/results/assignments`, {
          headers: { Authorization: `Bearer ${agentToken}` },
          validateStatus: () => true,
        })
      : { status: 0, data: [] };
    const assignment = (assignments.data as { id: string }[])[0];
    const votes = assignment
      ? await axios.post(
          `${baseURL}/agents/results/candidate-votes`,
          { assignmentId: assignment.id, votesReceived: 12, idempotencyKey: randomUUID() },
          { headers: { Authorization: `Bearer ${agentToken}` }, validateStatus: () => true },
        )
      : { status: 0, data: {} };
    record(
      'Imported candidate workflow can assign an agent and report votes after ballot publication',
      agentCreate.status < 300 && votes.status === 201,
      `agent=${agentCreate.status} ${JSON.stringify(agentCreate.data?.message || '')} votes=${votes.status} ${JSON.stringify(votes.data?.message || '')}`,
    );

    const existingPreview = await preview(
      baseURL,
      adminA,
      csvFile([`${importName},${importEmail},,${election.code},${seat2.code}`]),
    );
    const existingConfirm = await confirm(baseURL, adminA, existingPreview.data.id);
    const afterAssign = await prisma.candidateProfile.findUnique({
      where: { id: profileId },
      include: { contestRegistrations: true },
    });
    record(
      'Existing candidate imported into another contest keeps the original registration and selected-contest pointer',
      existingConfirm.status < 300 &&
        afterAssign?.contestRegistrations.length === 2 &&
        afterAssign.assignedContestId === contest1 &&
        (await prisma.user.count({ where: { email: importEmail } })) === 1,
      `${existingConfirm.status} regs=${afterAssign?.contestRegistrations.length} pointer=${afterAssign?.assignedContestId === contest1}`,
    );

    const repeatPreview = await preview(
      baseURL,
      adminA,
      csvFile([`${importName},${importEmail},,${election.code},${seat1.code}`]),
    );
    record(
      'Repeated import of the same contest is rejected',
      repeatPreview.status < 300 && repeatPreview.data.valid === false,
      JSON.stringify(repeatPreview.data?.rows?.[0]?.detail || repeatPreview.data),
    );

    const otherPartyPreview = await preview(
      baseURL,
      adminB,
      csvFile([`Other Party Person ${suffix},${importEmail},,${election.code},${seat3.code}`]),
    );
    record(
      'Same email belonging to another party is rejected',
      otherPartyPreview.status < 300 && otherPartyPreview.data.valid === false,
      JSON.stringify(otherPartyPreview.data?.rows?.[0]?.detail || ''),
    );

    const occupiedPreview = await preview(
      baseURL,
      adminA,
      csvFile([`Second Seat Candidate ${suffix},second_${suffix}@party.pk,,${election.code},${seat1.code}`]),
    );
    record(
      'Occupied party constituency is rejected',
      occupiedPreview.status < 300 && occupiedPreview.data.valid === false,
      JSON.stringify(occupiedPreview.data?.rows?.[0]?.detail || ''),
    );

    const persistPreview = await preview(
      baseURL,
      adminA,
      csvFile([`Persist Fail ${suffix},persist_${suffix}@party.pk,,${election.code},${seat3.code}`]),
    );
    const occupier = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: `Occupier ${suffix}`,
        email: `occupier_${suffix}@party.pk`,
        electionId: election.id,
        electionTypeId: national.id,
        constituencyId: seat3.id,
      },
      { headers: adminA, validateStatus: () => true },
    );
    const persistConfirm = await confirm(baseURL, adminA, persistPreview.data.id);
    const persistBatch = await prisma.candidateImportBatch.findUnique({ where: { id: persistPreview.data.id } });
    record(
      'Failure during database persistence leaves the batch unconfirmed and creates no imported user',
      occupier.status < 300 &&
        persistConfirm.status >= 400 &&
        persistBatch?.status === CandidateImportStatus.PREVIEWED &&
        (await prisma.user.count({ where: { email: `persist_${suffix}@party.pk` } })) === 0,
      `occupier=${occupier.status} confirm=${persistConfirm.status} batch=${persistBatch?.status}`,
    );

    const existingBeforeMailFail = await prisma.user.findUnique({
      where: { email: importEmail },
      include: { candidateProfile: { include: { contestRegistrations: true } } },
    });
    mailFail = startApi(MAIL_FAIL_PORT, {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1',
    });
    const mailFailURL = `http://127.0.0.1:${MAIL_FAIL_PORT}`;
    await waitForHealth(mailFailURL);
    const mailFailAdmin = {
      Authorization: `Bearer ${await login(mailFailURL, `p9c_a_${suffix}@party.pk`, 'Password123!Secure')}`,
    };
    const failPreview = await preview(
      mailFailURL,
      mailFailAdmin,
      csvFile([`Mail Fail ${suffix},mailfail_${suffix}@party.pk,,${election.code},${seat4.code}`]),
    );
    const failConfirm = await confirm(mailFailURL, mailFailAdmin, failPreview.data.id);
    const failBatch = await prisma.candidateImportBatch.findUnique({ where: { id: failPreview.data.id } });
    const mailFailUser = await prisma.user.findUnique({
      where: { email: `mailfail_${suffix}@party.pk` },
      include: { candidateProfile: { include: { contestRegistrations: true } } },
    });
    const failWelcome = mailFailUser
      ? await prisma.auditLog.findFirst({
          where: { action: 'CANDIDATE_WELCOME_EMAIL', entityId: mailFailUser.id },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    const existingAfterMailFail = await prisma.user.findUnique({
      where: { email: importEmail },
      include: { candidateProfile: { include: { contestRegistrations: true } } },
    });
    const directoryAfterFail = await axios.get(`${mailFailURL}/party/candidates`, {
      headers: mailFailAdmin,
      validateStatus: () => true,
    });
    const directoryRows = Array.isArray(directoryAfterFail.data)
      ? directoryAfterFail.data
      : Array.isArray(directoryAfterFail.data?.candidates)
        ? directoryAfterFail.data.candidates
        : [];
    const listedMailFail = directoryRows.some(
      (row: { email?: string; status?: string; user?: { email?: string; status?: string } }) =>
        (row.user?.email === `mailfail_${suffix}@party.pk` && row.user?.status === 'INVITED') ||
        (row.email === `mailfail_${suffix}@party.pk` && row.status === 'INVITED'),
    );
    record(
      'Invitation delivery failure keeps the confirmed batch and invited candidate',
      failConfirm.status === 502 &&
        String(failConfirm.data?.message || '').includes('Candidates were imported successfully') &&
        String(failConfirm.data?.message || '').includes('Invitation email delivery failed') &&
        String(failConfirm.data?.message || '').includes('Resend credentials') &&
        !String(failConfirm.data?.message || '').toLowerCase().includes('rolled back') &&
        !String(failConfirm.data?.message || '').toLowerCase().includes('not onboarded') &&
        failBatch?.status === CandidateImportStatus.CONFIRMED &&
        mailFailUser?.status === 'INVITED' &&
        mailFailUser.candidateProfile?.contestRegistrations.length === 1 &&
        listedMailFail &&
        (failWelcome?.metadata as { delivered?: boolean } | null)?.delivered === false,
      `${failConfirm.status} ${JSON.stringify(failConfirm.data?.message || '')} batch=${failBatch?.status} listed=${listedMailFail} dir=${directoryAfterFail.status} delivered=${(failWelcome?.metadata as { delivered?: boolean } | null)?.delivered}`,
    );
    record(
      'Existing candidates survive invitation delivery failure',
      existingAfterMailFail?.id === existingBeforeMailFail?.id &&
        existingAfterMailFail?.candidateProfile?.contestRegistrations.length ===
          existingBeforeMailFail?.candidateProfile?.contestRegistrations.length,
      `regs=${existingAfterMailFail?.candidateProfile?.contestRegistrations.length}`,
    );

    hangSmtp = await startHangingSmtp(2535);
    mailHang = startApi(MAIL_HANG_PORT, {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '2535',
    });
    const mailHangURL = `http://127.0.0.1:${MAIL_HANG_PORT}`;
    await waitForHealth(mailHangURL);
    const hangAdmin = {
      Authorization: `Bearer ${await login(mailHangURL, `p9c_a_${suffix}@party.pk`, 'Password123!Secure')}`,
    };
    const hangPreview = await preview(
      mailHangURL,
      hangAdmin,
      csvFile([`Hang Mail ${suffix},hang_${suffix}@party.pk,,${election.code},${seat6.code}`]),
    );
    const hangConfirmPromise = confirm(mailHangURL, hangAdmin, hangPreview.data.id).catch(() => ({
      status: 0,
      data: {},
    }));
    const hangStarted = Date.now();
    let hangBatch = await prisma.candidateImportBatch.findUnique({ where: { id: hangPreview.data.id } });
    while (Date.now() - hangStarted < 8000 && hangBatch?.status !== CandidateImportStatus.CONFIRMED) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      hangBatch = await prisma.candidateImportBatch.findUnique({ where: { id: hangPreview.data.id } });
    }
    const hangUserBeforeKill = await prisma.user.count({ where: { email: `hang_${suffix}@party.pk` } });
    await stopServer(mailHang);
    mailHang = null;
    await hangConfirmPromise;
    hangBatch = await prisma.candidateImportBatch.findUnique({ where: { id: hangPreview.data.id } });
    record(
      'Failure after database commit but before mail delivery leaves a confirmed batch and one invited user',
      hangBatch?.status === CandidateImportStatus.CONFIRMED && hangUserBeforeKill === 1,
      `batch=${hangBatch?.status} users=${hangUserBeforeKill}`,
    );
    adminA = { Authorization: `Bearer ${await login(baseURL, `p9c_a_${suffix}@party.pk`, 'Password123!Secure')}` };
    const hangRetry = await confirm(baseURL, adminA, hangPreview.data.id);
    const hangUser = await prisma.user.findUnique({ where: { email: `hang_${suffix}@party.pk` } });
    record(
      'Retry after a crash before mail delivery replays the confirmed import without duplicating the user',
      hangRetry.status < 300 &&
        hangRetry.data.replayed === true &&
        (await prisma.user.count({ where: { email: `hang_${suffix}@party.pk` } })) === 1,
      errDetail(hangRetry),
    );

    const mailFailResend = mailFailUser
      ? await axios.post(`${baseURL}/party/candidates/${mailFailUser.id}/resend-credentials`, {}, { headers: adminA, validateStatus: () => true })
      : { status: 0, data: {} };
    const hangResend = hangUser
      ? await axios.post(`${baseURL}/party/candidates/${hangUser.id}/resend-credentials`, {}, { headers: adminA, validateStatus: () => true })
      : { status: 0, data: {} };
    const importedResend = await axios.post(
      `${baseURL}/party/candidates/${imported!.id}/resend-credentials`,
      {},
      { headers: adminA, validateStatus: () => true },
    );
    record(
      'Resend credentials recovers imported invitations without storing a new import',
      mailFailResend.status < 300 &&
        hangResend.status < 300 &&
        importedResend.status >= 400 &&
        (await prisma.user.findUnique({ where: { id: mailFailUser!.id } }))?.status === 'INVITED' &&
        (await prisma.user.count({ where: { email: `mailfail_${suffix}@party.pk` } })) === 1,
      `mailFail=${mailFailResend.status} hang=${hangResend.status} active=${importedResend.status}`,
    );

    const concurrentPreview = await preview(
      baseURL,
      adminA,
      csvFile([`Concurrent Candidate ${suffix},concurrent_${suffix}@party.pk,,${election.code},${seat7.code}`]),
    );
    const concurrent = await Promise.all([
      confirm(baseURL, adminA, concurrentPreview.data.id, `concurrent-a-${concurrentPreview.data.id}`),
      confirm(baseURL, adminA, concurrentPreview.data.id, `concurrent-b-${concurrentPreview.data.id}`),
    ]);
    const concurrentBatch = await prisma.candidateImportBatch.findUnique({ where: { id: concurrentPreview.data.id } });
    record(
      'Concurrent confirmation of the same batch creates one user and one confirmed batch',
      concurrent.every((row) => row.status < 300) &&
        concurrentBatch?.status === CandidateImportStatus.CONFIRMED &&
        (await prisma.user.count({ where: { email: `concurrent_${suffix}@party.pk` } })) === 1 &&
        (await prisma.candidateContestRegistration.count({
          where: { candidateProfile: { user: { email: `concurrent_${suffix}@party.pk` } } },
        })) === 1,
      concurrent.map((row) => `${row.status}:${row.data?.replayed === true}:${JSON.stringify(row.data?.message || '')}`).join(','),
    );

    const overlapCsv = csvFile([`Overlap Candidate ${suffix},overlap_${suffix}@party.pk,,${election.code},${seat8.code}`]);
    const overlapA = await preview(baseURL, adminA, overlapCsv, 'overlap-a.csv');
    const overlapB = await preview(baseURL, adminA, overlapCsv, 'overlap-b.csv');
    const overlapConfirmA = await confirm(baseURL, adminA, overlapA.data.id);
    const overlapConfirmB = await confirm(baseURL, adminA, overlapB.data.id);
    const overlapBatchB = await prisma.candidateImportBatch.findUnique({ where: { id: overlapB.data.id } });
    record(
      'Overlapping import batches do not attribute the first batch registration to the second batch',
      overlapConfirmA.status < 300 &&
        overlapConfirmB.status === 409 &&
        overlapBatchB?.status === CandidateImportStatus.PREVIEWED &&
        (await prisma.user.count({ where: { email: `overlap_${suffix}@party.pk` } })) === 1,
      `a=${overlapConfirmA.status} b=${overlapConfirmB.status} batchB=${overlapBatchB?.status}`,
    );

    const stalePreview = await preview(
      baseURL,
      adminA,
      csvFile([`Stale Candidate ${suffix},stale_${suffix}@party.pk,,${election.code},${seat9.code}`]),
    );
    const ownerPreview = await preview(
      baseURL,
      adminA,
      csvFile([`Stale Candidate ${suffix},stale_${suffix}@party.pk,,${election.code},${seat9.code}`]),
      'owner.csv',
    );
    const ownerConfirm = await confirm(baseURL, adminA, ownerPreview.data.id);
    const staleConfirm = await confirm(baseURL, adminA, stalePreview.data.id);
    const staleBatch = await prisma.candidateImportBatch.findUnique({ where: { id: stalePreview.data.id } });
    const laterBallots = await prisma.contestCandidate.findMany({
      where: { contestId: { in: contests.map((row) => row.id) } },
      select: { contestId: true, candidateName: true },
    });
    const laterBallotCount = laterBallots.length;
    record(
      'A later registration is not treated as a successful replay of an earlier preview',
      ownerConfirm.status < 300 &&
        staleConfirm.status === 409 &&
        staleBatch?.status === CandidateImportStatus.PREVIEWED &&
        (await prisma.user.count({ where: { email: `stale_${suffix}@party.pk` } })) === 1,
      `owner=${ownerConfirm.status} stale=${staleConfirm.status} batch=${staleBatch?.status}`,
    );
    const importedOnlyContestIds = contests
      .filter((row) => row.constituencyId !== seat1.id && row.constituencyId !== seat3.id)
      .map((row) => row.id);
    const importedOnlyBallots = laterBallots.filter((row) => importedOnlyContestIds.includes(row.contestId));
    record(
      'Candidate import still leaves ballot lists unchanged',
      importedOnlyBallots.length === 0 && laterBallots.some((row) => row.contestId === contest1),
      `importedBallots=${importedOnlyBallots.length} published=${laterBallots.filter((row) => row.contestId === contest1).length}`,
    );

    const interruptPreview = await preview(
      baseURL,
      adminA,
      csvFile([`Interrupt Candidate ${suffix},interrupt_${suffix}@party.pk,,${election.code},${seat5.code}`]),
    );
    const interruptConfirm = await confirm(baseURL, adminA, interruptPreview.data.id);
    await prisma.candidateImportBatch.update({
      where: { id: interruptPreview.data.id },
      data: {
        status: CandidateImportStatus.PREVIEWED,
        confirmedAt: null,
        idempotencyKey: null,
        resultJson: Prisma.DbNull,
      },
    });
    const interruptRetry = await confirm(baseURL, adminA, interruptPreview.data.id, `retry-${interruptPreview.data.id}`);
    const interruptBatch = await prisma.candidateImportBatch.findUnique({ where: { id: interruptPreview.data.id } });
    const interruptUser = await prisma.user.findUnique({ where: { email: `interrupt_${suffix}@party.pk` } });
    const interruptResend = interruptUser
      ? await axios.post(`${baseURL}/party/candidates/${interruptUser.id}/resend-credentials`, {}, { headers: adminA, validateStatus: () => true })
      : { status: 0 };
    record(
      'Retry after an interrupted preview returns a conflict and does not duplicate or auto-confirm the batch',
      interruptConfirm.status < 300 &&
        interruptRetry.status === 409 &&
        interruptBatch?.status === CandidateImportStatus.PREVIEWED &&
        (await prisma.user.count({ where: { email: `interrupt_${suffix}@party.pk` } })) === 1 &&
        interruptResend.status < 300,
      `first=${interruptConfirm.status} retry=${interruptRetry.status} ${JSON.stringify(interruptRetry.data?.message || interruptRetry.data)} batch=${interruptBatch?.status} resend=${interruptResend.status}`,
    );

    const confirmedBatch = await prisma.candidateImportBatch.findUnique({ where: { id: firstPreview.data.id } });
    const confirmAudits = await prisma.auditLog.count({
      where: { organizationId: partyA.organization.id, action: 'CANDIDATE_IMPORT_CONFIRMED', entityId: firstPreview.data.id },
    });
    const createdAudits = await prisma.auditLog.count({
      where: { organizationId: partyA.organization.id, action: 'CANDIDATE_ACCOUNT_CREATED', entityId: imported!.id },
    });
    const failConfirmAudits = await prisma.auditLog.count({
      where: { organizationId: partyA.organization.id, action: 'CANDIDATE_IMPORT_CONFIRMED', entityId: failPreview.data.id },
    });
    record(
      'Import batch status and audit records match the committed import',
      confirmedBatch?.status === CandidateImportStatus.CONFIRMED &&
        confirmAudits === 1 &&
        createdAudits === 1 &&
        failBatch?.status === CandidateImportStatus.CONFIRMED &&
        failConfirmAudits === 1,
      `batch=${confirmedBatch?.status} confirmAudits=${confirmAudits} createdAudits=${createdAudits} failAudits=${failConfirmAudits}`,
    );

    const captured = readCapturedMail();
    record('Invitation delivery used mocked mail only', captured.length >= 1, `captured=${captured.length}`);

    multiOff = startApi(MULTI_OFF_PORT, {
      CANDIDATE_MULTI_CONTEST: 'false',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(mockPort),
    });
    const multiOffURL = `http://127.0.0.1:${MULTI_OFF_PORT}`;
    await waitForHealth(multiOffURL);
    const multiOffAdmin = {
      Authorization: `Bearer ${await login(multiOffURL, `p9c_a_${suffix}@party.pk`, 'Password123!Secure')}`,
    };
    const multiPreview = await preview(
      multiOffURL,
      multiOffAdmin,
      csvFile([
        `Multi Off ${suffix},multioff_${suffix}@party.pk,,${election.code},${seat2.code}`,
        `Multi Off ${suffix},multioff_${suffix}@party.pk,,${election.code},${seat3.code}`,
      ]),
    );
    record(
      'Multi-contest disabled rejects a two-constituency import',
      multiPreview.status < 300 && multiPreview.data.valid === false,
      JSON.stringify(multiPreview.data?.rows?.[0]?.detail || ''),
    );

    void contest2;
    void partyB;
  } finally {
    await stopServer(child);
    if (multiOff) await stopServer(multiOff);
    if (mailFail) await stopServer(mailFail);
    if (mailHang) await stopServer(mailHang);
    smtp.close();
    rejectSmtp.close();
    hangSmtp?.close();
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
    console.log(`Phase 9C candidate import: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
