import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Workbook } from 'exceljs';
import * as XLSX from 'xlsx';
import * as argon2 from 'argon2';
import { io } from 'socket.io-client';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { isolatedApiBase } from './helpers/isolated-env';
import { loadIsolatedTestEnv } from './helpers/load-isolated-env';
import { readCapturedMail } from './helpers/mock-smtp';
import { readSetCookies, sessionHeaders } from './helpers/session-cookie';
import { isWeakJwtSecret, trustProxyHops, validateEnv } from '../src/config/env';
import { isStrongPassword } from '../src/auth/password-policy';

loadIsolatedTestEnv();

const prisma = new PrismaClient();
const baseURL = isolatedApiBase();
const password = 'Phase4AFixture!2026';
const results: { name: string; pass: boolean; detail: string }[] = [];
const evidenceDir = process.env.STORAGE_LOCAL_DIR || '';

function record(name: string, pass: boolean, detail: string) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} — ${detail}`);
}

function jpeg() {
  const bytes = Buffer.alloc(24, 0);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  bytes[21] = 0xff;
  bytes[22] = 0xd9;
  return bytes;
}

function csv(headers: string[], rows: string[][]) {
  return Buffer.from([headers.join(','), ...rows.map((row) => row.join(','))].join('\n'), 'utf8');
}

async function xlsx(headers: string[], rows: string[][]) {
  const book = new Workbook();
  const sheet = book.addWorksheet('Import');
  sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await book.xlsx.writeBuffer());
}

function xls(headers: string[], rows: string[][]) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  XLSX.utils.book_append_sheet(book, sheet, 'Import');
  return XLSX.write(book, { type: 'buffer', bookType: 'xls' }) as Buffer;
}

function mimeOf(filename: string) {
  if (/\.jpe?g$/i.test(filename)) return 'image/jpeg';
  if (/\.pdf$/i.test(filename)) return 'application/pdf';
  if (/\.csv$/i.test(filename)) return 'text/csv';
  if (/\.xlsx$/i.test(filename)) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (/\.xls$/i.test(filename)) return 'application/vnd.ms-excel';
  return 'application/octet-stream';
}

async function upload(url: string, token: string, filename: string, buffer: Buffer) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeOf(filename) }), filename);
  return axios.post(url, form, { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true, timeout: 120000 });
}

function tokenFromMail(email: string, marker: string) {
  const match = [...readCapturedMail()].reverse().find((row) => row.data.toLowerCase().includes(email.toLowerCase()) && row.data.includes(marker));
  const token = match?.data.match(new RegExp(`${marker.replace('?', '\\?')}([^&\\s"']+)`))?.[1];
  if (!token) throw new Error(`No ${marker} captured for ${email}`);
  return decodeURIComponent(token);
}

async function waitForHealth(url: string, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await axios.get(`${url}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw new Error(`API not ready at ${url}`);
}

function stopServer(child: ChildProcess) {
  return new Promise<void>((resolve) => {
    if (!child.pid) return resolve();
    child.on('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }, 2000);
  });
}

function spawnApi(port: string, extra: NodeJS.ProcessEnv) {
  return spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, ...extra },
    stdio: 'ignore',
  });
}

async function expectStartupFailure(label: string, extra: NodeJS.ProcessEnv) {
  const child = spawnApi('3199', extra);
  const code: number = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve(-1);
    }, 8000);
    child.on('exit', (exitCode) => {
      clearTimeout(timer);
      resolve(exitCode ?? 1);
    });
  });
  record(label, code !== 0 && code !== -1, `exit=${code}`);
}

async function main() {
  const suffix = Date.now().toString().slice(-6);
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  if (!evidenceDir) throw new Error('STORAGE_LOCAL_DIR required');

  const strongA = crypto.randomBytes(32).toString('hex');
  const strongB = crypto.randomBytes(32).toString('hex');
  const placeholder = 'change-me-min-32-chars-development-only';
  record('Placeholder JWT secret is treated as weak', isWeakJwtSecret(placeholder), 'hyphenated change-me rejected');
  record('Development validation still accepts local secrets', (() => {
    try {
      validateEnv({ NODE_ENV: 'development', JWT_ACCESS_SECRET: 'short' });
      return true;
    } catch {
      return false;
    }
  })(), 'development path unchanged');
  try {
    validateEnv({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: placeholder,
      JWT_REFRESH_SECRET: strongB,
      DATABASE_URL: process.env.DATABASE_URL,
      CORS_ORIGINS: 'https://app.example',
    });
    record('Production rejects placeholder JWT secrets', false, 'placeholder accepted');
  } catch {
    record('Production rejects placeholder JWT secrets', true, 'threw');
  }
  try {
    validateEnv({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: strongA,
      JWT_REFRESH_SECRET: strongA,
      DATABASE_URL: process.env.DATABASE_URL,
      CORS_ORIGINS: 'https://app.example',
    });
    record('Production requires distinct JWT secrets', false, 'identical secrets accepted');
  } catch {
    record('Production requires distinct JWT secrets', true, 'threw');
  }
  record('Proxy trust stays disabled by default', trustProxyHops('') === false && trustProxyHops(undefined) === false, `default=${String(trustProxyHops(''))}`);
  record('Shared password policy requires 12 characters, a letter, and a number', !isStrongPassword('Short1') && !isStrongPassword('abcdefghijkl') && isStrongPassword('ValidPass123'), 'policy helper');

  await expectStartupFailure('Production process rejects placeholder JWT secrets', {
    NODE_ENV: 'production',
    DATABASE_URL: process.env.DATABASE_URL,
    CORS_ORIGINS: 'http://127.0.0.1:3099',
    JWT_ACCESS_SECRET: placeholder,
    JWT_REFRESH_SECRET: strongB,
  });
  await expectStartupFailure('Production process rejects identical JWT secrets', {
    NODE_ENV: 'production',
    DATABASE_URL: process.env.DATABASE_URL,
    CORS_ORIGINS: 'http://127.0.0.1:3099',
    JWT_ACCESS_SECRET: strongA,
    JWT_REFRESH_SECRET: strongA,
  });

  const prod = spawnApi('3103', {
    NODE_ENV: 'production',
    DATABASE_URL: process.env.DATABASE_URL,
    CORS_ORIGINS: 'http://127.0.0.1:8455',
    JWT_ACCESS_SECRET: strongA,
    JWT_REFRESH_SECRET: strongB,
    TRUST_PROXY: '',
  });
  try {
    await waitForHealth('http://127.0.0.1:3103');
    record('Production process starts with strong distinct secrets', true, 'health ready');
    const docs = await axios.get('http://127.0.0.1:3103/docs', { validateStatus: () => true });
    record('Swagger stays hidden in production', docs.status === 404, `status=${docs.status}`);

    const loginStatuses: number[] = [];
    for (let i = 0; i < 61; i += 1) {
      const res = await axios.post('http://127.0.0.1:3103/auth/login', {
        emailOrPhone: `missing-rate-${suffix}@example.com`,
        password: 'WrongPassword!2026',
      }, { validateStatus: () => true });
      loginStatuses.push(res.status);
    }
    record(
      'Production login allows 60 attempts then limits the shared office bucket',
      loginStatuses.slice(0, 60).every((status) => status === 401) && loginStatuses[60] === 429,
      `first=${loginStatuses[0]} lastAllowed=${loginStatuses[59]} blocked=${loginStatuses[60]}`,
    );

    const activateStatuses: number[] = [];
    for (let i = 0; i < 41; i += 1) {
      const res = await axios.post('http://127.0.0.1:3103/auth/activate', {
        token: 'not-a-real-token',
        password: 'ValidPass1234',
      }, { validateStatus: () => true });
      activateStatuses.push(res.status);
    }
    record(
      'Production activation endpoint is throttled',
      activateStatuses.slice(0, 40).every((status) => status === 404) && activateStatuses[40] === 429,
      `first=${activateStatuses[0]} blocked=${activateStatuses[40]}`,
    );

    const forwarded = await axios.post('http://127.0.0.1:3103/auth/login', {
      emailOrPhone: `missing-rate-${suffix}@example.com`,
      password: 'WrongPassword!2026',
    }, { headers: { 'X-Forwarded-For': '203.0.113.10' }, validateStatus: () => true });
    record(
      'Forwarded client headers are ignored while proxy trust is disabled',
      forwarded.status === 429,
      `status=${forwarded.status}`,
    );
  } finally {
    await stopServer(prod);
  }

  const startProd = spawn('npm', ['run', 'start:prod'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: '3104',
      NODE_ENV: 'production',
      DATABASE_URL: process.env.DATABASE_URL,
      CORS_ORIGINS: 'http://127.0.0.1:8455',
      JWT_ACCESS_SECRET: strongA,
      JWT_REFRESH_SECRET: strongB,
    },
    stdio: 'ignore',
  });
  try {
    await waitForHealth('http://127.0.0.1:3104');
    record('Corrected start:prod command starts the production build', true, 'health ready');
  } catch (error) {
    record('Corrected start:prod command starts the production build', false, error instanceof Error ? error.message : 'start failed');
  } finally {
    await stopServer(startProd);
  }

  const login = async (email: string, pass = password) =>
    axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password: pass }, { validateStatus: () => true });

  const saLogin = await login(saEmail, saPassword);
  record('Super Admin can log in', saLogin.status === 200 && saLogin.data.user?.role === 'SUPER_ADMIN', `status=${saLogin.status}`);
  const saHeaders = { Authorization: `Bearer ${saLogin.data.accessToken}` };

  const national = await catalogType(prisma, 'National Assembly');
  const election = await axios.post(`${baseURL}/elections`, {
    title: `Phase 4A ${suffix}`,
    code: `EL4A${suffix}`,
    typeIds: [national.id],
    date: '2026-12-22',
    isSynthetic: true,
  }, { headers: saHeaders });
  await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers: saHeaders });
  await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: saHeaders });

  async function makeParty(letter: string) {
    const email = `phase4a-${letter}-${suffix}@example.com`;
    const created = await axios.post(`${baseURL}/admin/parties`, {
      code: `P4${letter}${suffix}`.slice(0, 12),
      name: `Phase 4A Party ${letter} ${suffix}`,
      adminFullName: `Phase 4A Admin ${letter}`,
      adminEmail: email,
    }, { headers: saHeaders });
    return { email, created };
  }

  const partyAInvite = await makeParty('A');
  const setupToken = tokenFromMail(partyAInvite.email, 'account-setup?token=');
  const weakSetup = await axios.post(`${baseURL}/auth/account-setup`, {
    token: setupToken,
    password: 'Short1',
    confirmPassword: 'Short1',
  }, { validateStatus: () => true });
  record('Account setup rejects a password shorter than the shared policy', weakSetup.status >= 400, `status=${weakSetup.status}`);
  const setup = await axios.post(`${baseURL}/auth/account-setup`, {
    token: setupToken,
    password,
    confirmPassword: password,
  }, { validateStatus: () => true });
  const partyALogin = await login(partyAInvite.email);
  record('Account activation through setup accepts the shared password policy', setup.status < 300 && partyALogin.status === 200, `setup=${setup.status} login=${partyALogin.status}`);

  const partyBInvite = await makeParty('B');
  await forceActivateUser(prisma, partyBInvite.created.data.partyAdmin.id, password);
  const partyBLogin = await login(partyBInvite.email);
  record('Party Admin can log in', partyALogin.status === 200 && partyBLogin.status === 200, `a=${partyALogin.status} b=${partyBLogin.status}`);

  const seat = await axios.post(`${baseURL}/constituencies`, {
    electionId: election.data.id,
    code: `NA-4A${suffix}`,
    name: `Phase 4A Seat ${suffix}`,
    electionTypeId: national.id,
    province: 'Punjab',
    district: 'Lahore',
    registeredVoters: 400,
  }, { headers: saHeaders });
  const contest = await prisma.electionContest.findFirstOrThrow({ where: { constituencyId: seat.data.id } });
  const station = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, {
    stationNumber: `4A-${suffix}`,
    name: `Phase 4A Station ${suffix}`,
    province: 'Punjab',
    district: 'Lahore',
    area: 'Block',
    fullAddress: 'Phase 4A Road',
    registeredVoters: 200,
  }, { headers: saHeaders });

  const candidateEmail = `phase4a-cand-${suffix}@example.com`;
  const candidate = await axios.post(`${baseURL}/party/candidates`, {
    fullName: `Phase 4A Candidate ${suffix}`,
    email: candidateEmail,
    electionId: election.data.id,
    constituencies: [{ constituencyId: seat.data.id, electionTypeId: national.id }],
  }, { headers: { Authorization: `Bearer ${partyALogin.data.accessToken}` } });
  await forceActivateUser(prisma, candidate.data.candidate.userId, password);
  const candidateLogin = await login(candidateEmail);
  record('Candidate can log in', candidateLogin.status === 200 && candidateLogin.data.user?.role === 'CANDIDATE', `status=${candidateLogin.status}`);

  await axios.post(`${baseURL}/party/contestants`, {
    contestId: contest.id,
    displayName: `Opponent ${suffix}`,
    affiliation: 'OPPOSING_PARTY',
    partyName: 'Other',
  }, { headers: { Authorization: `Bearer ${partyALogin.data.accessToken}` } });
  await axios.post(`${baseURL}/party/contestants/roster/publish`, {
    contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false,
  }, { headers: { Authorization: `Bearer ${partyALogin.data.accessToken}` } });

  const agentEmail = `phase4a-agent-${suffix}@example.com`;
  const agent = await axios.post(`${baseURL}/agents`, {
    fullName: `Phase 4A Agent ${suffix}`,
    email: agentEmail,
    phone: '03001112233',
    pollingStationId: station.data.id,
    contestId: contest.id,
  }, { headers: { Authorization: `Bearer ${candidateLogin.data.accessToken}` } });
  await forceActivateUser(prisma, agent.data.agent.userId, password);
  const agentLogin = await login(agentEmail);
  record('Polling Agent can log in', agentLogin.status === 200 && agentLogin.data.user?.role === 'POLLING_AGENT', `status=${agentLogin.status}`);

  const legacyEmail = `phase4a-legacy-${suffix}@example.com`;
  const legacyPassword = 'legacy';
  await prisma.user.create({
    data: {
      email: legacyEmail,
      fullName: 'Legacy Password User',
      role: 'PARTY_ADMIN',
      status: 'ACTIVE',
      organizationId: partyAInvite.created.data.organization.id,
      passwordHash: await argon2.hash(legacyPassword),
    },
  });
  const legacyLogin = await login(legacyEmail, legacyPassword);
  record('Existing shorter passwords can still sign in', legacyLogin.status === 200, `status=${legacyLogin.status}`);

  const pending = await prisma.user.create({
    data: {
      email: `phase4a-activate-${suffix}@example.com`,
      fullName: 'Activation User',
      role: 'PARTY_ADMIN',
      status: 'INVITED',
      organizationId: partyAInvite.created.data.organization.id,
      passwordHash: 'pending',
    },
  });
  const rawActivate = crypto.randomBytes(24).toString('hex');
  await prisma.userActivationInvitation.create({
    data: {
      userId: pending.id,
      invitationToken: crypto.createHash('sha256').update(rawActivate).digest('hex'),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  const weakActivate = await axios.post(`${baseURL}/auth/activate`, { token: rawActivate, password: 'Short1' }, { validateStatus: () => true });
  const goodActivate = await axios.post(`${baseURL}/auth/activate`, { token: rawActivate, password: 'Activated12ab' }, { validateStatus: () => true });
  record('Invitation activation uses the shared password policy', weakActivate.status >= 400 && goodActivate.status < 300, `weak=${weakActivate.status} good=${goodActivate.status}`);

  await axios.post(`${baseURL}/auth/forgot-password`, { email: partyAInvite.email }, { validateStatus: () => true });
  const resetToken = tokenFromMail(partyAInvite.email, 'reset-password?token=');
  const weakReset = await axios.post(`${baseURL}/auth/reset-password`, {
    token: resetToken,
    password: 'Short1',
    confirmPassword: 'Short1',
  }, { validateStatus: () => true });
  const goodReset = await axios.post(`${baseURL}/auth/reset-password`, {
    token: resetToken,
    password: 'ResetPass1234',
    confirmPassword: 'ResetPass1234',
  }, { validateStatus: () => true });
  const resetLogin = await login(partyAInvite.email, 'ResetPass1234');
  record('Password reset uses the shared password policy', weakReset.status >= 400 && goodReset.status < 300 && resetLogin.status === 200, `weak=${weakReset.status} reset=${goodReset.status} login=${resetLogin.status}`);

  const firstSession = await login(partyBInvite.email);
  const firstCookies = readSetCookies(firstSession);
  const secondSession = await login(partyBInvite.email);
  const replaced = await axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(firstCookies), validateStatus: () => true });
  record('A second login replaces the previous session', replaced.status === 401 || replaced.status === 409, `status=${replaced.status}`);
  const secondCookies = readSetCookies(secondSession);
  const rotated = await axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(secondCookies), validateStatus: () => true });
  const rotatedCookies = readSetCookies(rotated);
  const reused = await axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(secondCookies), validateStatus: () => true });
  record('Refresh-token rotation rejects the previous refresh cookie', rotated.status === 200 && reused.status >= 400, `rotate=${rotated.status} reuse=${reused.status}`);

  for (const [role, session] of [
    ['SUPER_ADMIN', saLogin],
    ['PARTY_ADMIN', resetLogin],
    ['CANDIDATE', candidateLogin],
    ['POLLING_AGENT', agentLogin],
  ] as const) {
    const cookies = readSetCookies(session);
    const logout = await axios.post(`${baseURL}/auth/logout`, {}, {
      headers: { Authorization: `Bearer ${session.data.accessToken}`, ...sessionHeaders(cookies) },
      validateStatus: () => true,
    });
    const me = await axios.get(`${baseURL}/auth/me`, {
      headers: { Authorization: `Bearer ${session.data.accessToken}` },
      validateStatus: () => true,
    });
    record(`${role} can log out`, logout.status === 200 && me.status === 401, `logout=${logout.status} me=${me.status}`);
  }

  const partyAHeaders = { Authorization: `Bearer ${(await login(partyAInvite.email, 'ResetPass1234')).data.accessToken}` };
  const partyBHeaders = { Authorization: `Bearer ${(await login(partyBInvite.email)).data.accessToken}` };
  const foreignContestants = await axios.get(`${baseURL}/party/contestants`, {
    headers: partyBHeaders,
    params: { contestId: contest.id },
    validateStatus: () => true,
  });
  const foreignRows = Array.isArray(foreignContestants.data) ? foreignContestants.data : foreignContestants.data?.items || [];
  record(
    'Party Admin cannot read another party contest roster',
    foreignContestants.status >= 400 || foreignRows.length === 0,
    `status=${foreignContestants.status} rows=${foreignRows.length}`,
  );

  const partyBCandidates = await axios.get(`${baseURL}/party/candidates`, {
    headers: partyBHeaders,
    validateStatus: () => true,
  });
  const partyBCandidateRows = Array.isArray(partyBCandidates.data) ? partyBCandidates.data : partyBCandidates.data?.items || [];
  const leakedCandidate = partyBCandidateRows.some((row: { email?: string; user?: { email?: string } }) =>
    String(row.email || row.user?.email || '').includes(`phase4a-cand-${suffix}`),
  );
  record(
    'Party Admin candidate list stays inside the signed-in party',
    partyBCandidates.status === 200 && !leakedCandidate,
    `status=${partyBCandidates.status} leaked=${leakedCandidate}`,
  );

  const agentToken = (await login(agentEmail)).data.accessToken as string;
  const candidateToken = (await login(candidateEmail)).data.accessToken as string;
  const roster = await prisma.contestCandidate.findMany({ where: { contestId: contest.id, managedByOrganizationId: partyAInvite.created.data.organization.id } });
  const live = await new Promise<{ ok: boolean; detail: string }>((resolve) => {
    const socket = io(baseURL, { auth: { token: candidateToken }, reconnection: true, transports: ['websocket', 'polling'] });
    const timer = setTimeout(() => {
      socket.close();
      resolve({ ok: false, detail: 'timeout' });
    }, 12000);
    socket.on('connect', () => socket.emit('subscribe', { contestId: contest.id }));
    socket.on('subscription.ready', async () => {
      await axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
        assignmentId: agent.data.agent.assignmentId,
        idempotencyKey: `p4a-${suffix}-add`,
        additions: roster.map((row) => ({ contestantId: row.id, votesAdded: 2 })),
      }, { headers: { Authorization: `Bearer ${agentToken}` }, validateStatus: () => true });
    });
    const done = (detail: string, ok: boolean) => {
      clearTimeout(timer);
      socket.close();
      resolve({ ok, detail });
    };
    socket.on('result.accepted', () => done('result.accepted', true));
    socket.on('dashboard.refresh_required', () => done('dashboard.refresh_required', true));
    socket.on('subscription.denied', () => done('denied', false));
    socket.on('connect_error', (err) => done(err.message, false));
  });
  record('Authorized WebSocket subscription receives a live result update', live.ok, live.detail);

  const submission = await prisma.resultSubmission.findFirst({
    where: { contestId: contest.id, pollingStationId: station.data.id },
    orderBy: { submissionTime: 'desc' },
  });
  const uploaded = submission
    ? await upload(`${baseURL}/agents/results/${submission.id}/evidence`, agentToken, 'form45.jpg', jpeg())
    : { status: 0, data: {} };
  const stored = fs.existsSync(evidenceDir) ? fs.readdirSync(evidenceDir) : [];
  const storedFile = stored[0] ? path.join(evidenceDir, stored[0]) : '';
  const dirMode = fs.existsSync(evidenceDir) ? fs.statSync(evidenceDir).mode & 0o777 : 0;
  const fileMode = storedFile ? fs.statSync(storedFile).mode & 0o777 : 0;
  record('New Form-45 directory and file use service-account permissions', uploaded.status === 201 && dirMode === 0o700 && fileMode === 0o600, `upload=${uploaded.status} dir=${dirMode.toString(8)} file=${fileMode.toString(8)}`);
  const evidenceId = uploaded.data?.id;
  const ownDownload = evidenceId
    ? await axios.get(`${baseURL}/agents/results/${submission!.id}/evidence/${evidenceId}`, { headers: { Authorization: `Bearer ${agentToken}` }, validateStatus: () => true, responseType: 'arraybuffer' })
    : { status: 0 };
  const foreignDownload = evidenceId
    ? await axios.get(`${baseURL}/agents/results/${submission!.id}/evidence/${evidenceId}`, { headers: partyBHeaders, validateStatus: () => true, responseType: 'arraybuffer' })
    : { status: 0 };
  record('Authorized Form-45 download works and foreign download is denied', ownDownload.status === 200 && foreignDownload.status >= 400, `own=${ownDownload.status} foreign=${foreignDownload.status}`);

  const saToken = (await login(saEmail, saPassword)).data.accessToken as string;
  const partyCsv = csv(['full_name', 'party_code'], [[`Phase Four Party ${suffix}`, `P4C${suffix}`.slice(0, 12)]]);
  const csvPreview = await upload(`${baseURL}/imports/parties/preview`, saToken, 'parties.csv', partyCsv);
  const xlsxPreview = await upload(`${baseURL}/imports/parties/preview`, saToken, 'parties.xlsx', await xlsx(['full_name', 'party_code'], [[`Phase Four Xlsx ${suffix}`, `P4X${suffix}`.slice(0, 12)]]));
  const xlsPreview = await upload(`${baseURL}/imports/parties/preview`, saToken, 'parties.xls', xls(['full_name', 'party_code'], [[`Phase Four Xls ${suffix}`, `P4L${suffix}`.slice(0, 12)]]));
  const pdfPreview = await upload(`${baseURL}/imports/parties/preview`, saToken, 'enlisted-parties-2024-08-07.pdf', fs.readFileSync(path.join(__dirname, 'fixtures/ecp/enlisted-parties-2024-08-07.pdf')));
  record('CSV import preview still works', csvPreview.status < 300, `status=${csvPreview.status}`);
  record('XLSX import preview still works', xlsxPreview.status < 300, `status=${xlsxPreview.status}`);
  record('XLS import preview still works', xlsPreview.status < 300, `status=${xlsPreview.status}`);
  record('PDF import preview still works', pdfPreview.status < 300, `status=${pdfPreview.status}`);

  const mail = readCapturedMail();
  record('Isolated mail stayed on the local mock', mail.length > 0, `captured=${mail.length}`);

  fs.writeFileSync('/tmp/ec-p4a-browser.json', JSON.stringify({
    email: partyBInvite.email,
    password,
  }));

  await prisma.$disconnect();
  if (results.some((row) => !row.pass)) process.exit(1);
}

main().catch(async (error) => {
  console.error(error.response?.data || error.message || error);
  await prisma.$disconnect();
  process.exit(1);
});
