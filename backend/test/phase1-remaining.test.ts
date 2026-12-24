import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { io, type Socket } from 'socket.io-client';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { isolatedApiBase } from './helpers/isolated-env';
import { loadIsolatedTestEnv } from './helpers/load-isolated-env';
import { readCapturedMail } from './helpers/mock-smtp';
import { readSetCookies, sessionHeaders } from './helpers/session-cookie';

loadIsolatedTestEnv();

const prisma = new PrismaClient();
const baseURL = isolatedApiBase();
const results: { name: string; ok: boolean; detail: string }[] = [];

function record(name: string, ok: boolean, detail: string) {
  results.push({ name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name} — ${detail}`);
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

function setupToken(email: string) {
  const match = [...readCapturedMail()].reverse().find((row) => row.data.toLowerCase().includes(email.toLowerCase()) && row.data.includes('account-setup?token='));
  const token = match?.data.match(/account-setup\?token=([^&\s"']+)/)?.[1];
  if (!token) throw new Error(`No captured setup mail for ${email}`);
  return decodeURIComponent(token);
}

async function login(email: string, password: string, url = baseURL) {
  return axios.post(`${url}/auth/login`, { emailOrPhone: email, password });
}

async function waitForHealth(url: string) {
  const start = Date.now();
  while (Date.now() - start < 25000) {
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

function connectSocket(token: string) {
  return new Promise<Socket>((resolve, reject) => {
    const socket = io(baseURL, { auth: { token }, transports: ['websocket'], reconnection: false });
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 8000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function waitForDisconnect(socket: Socket) {
  return new Promise<boolean>((resolve) => {
    if (!socket.connected) return resolve(true);
    const timer = setTimeout(() => resolve(false), 5000);
    socket.on('disconnect', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function main() {
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-6);
  const known = 'Phase1Remain!2026';
  const sa = await login(saEmail, saPassword);
  const saHeaders = { Authorization: `Bearer ${sa.data.accessToken}` };

  const inviteEmail = `phase1-invite-${suffix}@example.com`;
  const party = await axios.post(`${baseURL}/admin/parties`, {
    code: `P1I${suffix}`.slice(0, 12),
    name: `Phase 1 Invite ${suffix}`,
    adminFullName: 'Invite Admin',
    adminEmail: inviteEmail,
  }, { headers: saHeaders, validateStatus: () => true });
  const captured = readCapturedMail().some((row) => row.data.toLowerCase().includes(inviteEmail) && row.data.includes('account-setup?token='));
  record('Invitation email is captured by the local mock', party.status < 300 && captured, `create=${party.status} captured=${captured}`);
  if (party.status < 300 && captured) {
    const token = setupToken(inviteEmail);
    const activated = await axios.post(`${baseURL}/auth/account-setup`, { token, password: known, confirmPassword: known }, { validateStatus: () => true });
    const reused = await axios.post(`${baseURL}/auth/account-setup`, { token, password: known, confirmPassword: known }, { validateStatus: () => true });
    const signedIn = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: inviteEmail, password: known }, { validateStatus: () => true });
    record(
      'Invitation acceptance activates the account',
      activated.status < 300 && reused.status === 400 && signedIn.status === 200 && signedIn.data.user?.role === 'PARTY_ADMIN',
      `setup=${activated.status} reuse=${reused.status} login=${signedIn.status}`,
    );
  } else {
    record('Invitation acceptance activates the account', false, 'party onboarding did not complete');
  }

  const resetUser = await prisma.user.create({
    data: {
      email: `phase1-reset-${suffix}@example.com`,
      fullName: 'Reset User',
      role: 'PARTY_ADMIN',
      status: 'ACTIVE',
      passwordHash: 'pending',
      organizationId: party.data?.organization?.id,
    },
  });
  await forceActivateUser(prisma, resetUser.id, known);
  const raw = crypto.randomBytes(32).toString('base64url');
  await prisma.passwordResetToken.create({
    data: {
      userId: resetUser.id,
      tokenHash: crypto.createHash('sha256').update(raw).digest('hex'),
      expiresAt: new Date(Date.now() - 60_000),
    },
  });
  const expired = await axios.post(`${baseURL}/auth/reset-password`, {
    token: raw,
    password: 'ExpiredReset!2026',
    confirmPassword: 'ExpiredReset!2026',
  }, { validateStatus: () => true });
  record('Expired password reset is rejected', expired.status === 400, `status=${expired.status}`);

  const first = await login(inviteEmail, known);
  const firstCookies = readSetCookies(first);
  const second = await login(inviteEmail, known);
  const secondCookies = readSetCookies(second);
  const oldRefresh = await axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(firstCookies), validateStatus: () => true });
  const newRefresh = await axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(secondCookies), validateStatus: () => true });
  record(
    'A second login invalidates the previous session',
    oldRefresh.status === 401 && newRefresh.status === 200,
    `old=${oldRefresh.status} current=${newRefresh.status}`,
  );

  const socketLogin = await login(inviteEmail, known);
  const socket = await connectSocket(socketLogin.data.accessToken);
  const replacement = await login(inviteEmail, known);
  const replaced = await waitForDisconnect(socket);
  record('Session replacement disconnects the previous WebSocket', replaced, `disconnected=${replaced}`);
  socket.close();

  const logoutSocket = await connectSocket(replacement.data.accessToken);
  const logoutCookies = readSetCookies(replacement);
  const logout = await axios.post(`${baseURL}/auth/logout`, {}, {
    headers: { ...sessionHeaders(logoutCookies), Authorization: `Bearer ${replacement.data.accessToken}` },
    validateStatus: () => true,
  });
  const loggedOut = await waitForDisconnect(logoutSocket);
  record('Logout disconnects the WebSocket', logout.status === 200 && loggedOut, `logout=${logout.status} disconnected=${loggedOut}`);
  logoutSocket.close();

  const typeId = (await catalogType(prisma, 'National Assembly')).id;
  const election = await axios.post(`${baseURL}/elections`, {
    title: `Phase 1 Remaining ${suffix}`,
    code: `ELP1${suffix}`,
    typeIds: [typeId],
    date: '2026-12-20',
    isSynthetic: true,
  }, { headers: saHeaders });
  await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers: saHeaders });
  await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: saHeaders });
  const seat = await axios.post(`${baseURL}/constituencies`, {
    electionId: election.data.id,
    code: `NA-R${suffix}`,
    name: 'Remaining Halqa',
    electionTypeId: typeId,
    province: 'Punjab',
    district: 'Lahore',
    registeredVoters: 1000,
  }, { headers: saHeaders });
  const contest = await prisma.electionContest.findFirstOrThrow({ where: { constituencyId: seat.data.id } });
  const station = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, {
    stationNumber: `P1${suffix}`,
    name: 'Remaining Station',
    province: 'Punjab',
    district: 'Lahore',
    area: 'Block',
    fullAddress: 'Remaining Road',
    registeredVoters: 500,
  }, { headers: saHeaders });

  async function partyAdmin(letter: string) {
    const email = `phase1-${letter}-${suffix}@example.com`;
    const created = await axios.post(`${baseURL}/admin/parties`, {
      code: `${letter}${suffix}`.slice(0, 12),
      name: `Remain ${letter} ${suffix}`,
      adminFullName: `Admin ${letter}`,
      adminEmail: email,
    }, { headers: saHeaders });
    await axios.post(`${baseURL}/auth/account-setup`, {
      token: setupToken(email),
      password: known,
      confirmPassword: known,
    });
    const token = (await login(email, known)).data.accessToken as string;
    return { token, orgId: created.data.organization.id as string, headers: { Authorization: `Bearer ${token}` } };
  }

  const partyA = await partyAdmin('a');
  const partyB = await partyAdmin('b');
  async function candidate(partyToken: string, email: string, name: string) {
    const created = await axios.post(`${baseURL}/party/candidates`, {
      fullName: name,
      email,
      electionId: election.data.id,
      constituencyId: seat.data.id,
    }, { headers: { Authorization: `Bearer ${partyToken}` } });
    await axios.post(`${baseURL}/auth/account-setup`, {
      token: setupToken(email),
      password: known,
      confirmPassword: known,
    });
    return { userId: created.data.candidate.userId as string, token: (await login(email, known)).data.accessToken as string };
  }
  const candA = await candidate(partyA.token, `phase1-ca-${suffix}@example.com`, `Candidate A ${suffix}`);
  const candB = await candidate(partyB.token, `phase1-cb-${suffix}@example.com`, `Candidate B ${suffix}`);
  await axios.post(`${baseURL}/party/contestants/roster/publish`, {
    contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false,
  }, { headers: partyA.headers });
  await axios.post(`${baseURL}/party/contestants/roster/publish`, {
    contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false,
  }, { headers: partyB.headers });

  const agentPhone = '03001112233';
  const agentEmail = `phase1-ag-${suffix}@example.com`;
  const agent = await axios.post(`${baseURL}/agents`, {
    fullName: 'Remain Agent',
    email: agentEmail,
    phone: agentPhone,
    pollingStationId: station.data.id,
  }, { headers: { Authorization: `Bearer ${candA.token}` } });
  await axios.post(`${baseURL}/auth/account-setup`, {
    token: setupToken(agentEmail),
    password: known,
    confirmPassword: known,
  });
  const agentToken = (await login(agentEmail, known)).data.accessToken as string;

  const ownEdit = await axios.patch(`${baseURL}/agents/${agent.data.agent.userId}/contact`, { phone: '03004445566' }, {
    headers: { Authorization: `Bearer ${candA.token}` },
    validateStatus: () => true,
  });
  const adminEdit = await axios.patch(`${baseURL}/agents/${agent.data.agent.userId}/contact`, { phone: '03007778899' }, {
    headers: partyA.headers,
    validateStatus: () => true,
  });
  const foreignEdit = await axios.patch(`${baseURL}/agents/${agent.data.agent.userId}/contact`, { phone: '03001230000' }, {
    headers: { Authorization: `Bearer ${candB.token}` },
    validateStatus: () => true,
  });
  const storedPhone = (await prisma.user.findUniqueOrThrow({ where: { id: agent.data.agent.userId } })).phone;
  record(
    'Only the owning candidate can edit an agent phone',
    ownEdit.status < 300 && adminEdit.status === 403 && foreignEdit.status >= 400 && storedPhone === '+923004445566',
    `own=${ownEdit.status} admin=${adminEdit.status} foreign=${foreignEdit.status} stored=${storedPhone}`,
  );

  const ownDirectory = await axios.get(`${baseURL}/agents/assignments`, { headers: { Authorization: `Bearer ${candA.token}` } });
  const foreignDirectory = await axios.get(`${baseURL}/agents/assignments`, { headers: { Authorization: `Bearer ${candB.token}` } });
  const ownHasPhone = (ownDirectory.data || []).some((row: { user?: { phone?: string } }) => row.user?.phone === '+923004445566');
  const foreignHasPhone = (foreignDirectory.data || []).some((row: { user?: { phone?: string; email?: string } }) => row.user?.phone === '+923004445566' || row.user?.email === agentEmail);
  record(
    'Cross-party agent directory does not expose the mobile number',
    ownHasPhone && !foreignHasPhone,
    `own=${ownHasPhone} foreign=${foreignHasPhone}`,
  );

  const lines = await prisma.contestCandidate.findMany({ where: { contestId: contest.id, managedByOrganizationId: partyA.orgId } });
  const status = await axios.get(`${baseURL}/agents/results/counting-status`, {
    headers: { Authorization: `Bearer ${agentToken}` },
    params: { assignmentId: agent.data.agent.assignmentId },
  });
  await axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
    assignmentId: agent.data.agent.assignmentId,
    idempotencyKey: `p1-${suffix}`,
    expectedVersion: status.data.currentVersion ?? undefined,
    additions: lines.map((row) => ({ contestantId: row.id, votesAdded: 2 })),
  }, { headers: { Authorization: `Bearer ${agentToken}` } });
  const review = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${agent.data.agent.assignmentId}`, {
    headers: { Authorization: `Bearer ${agentToken}` },
  });
  const finalized = await axios.post(`${baseURL}/agents/results/final-review`, {
    assignmentId: agent.data.agent.assignmentId,
    expectedResultId: review.data.provisionalResultId,
    expectedVersion: review.data.provisionalVersion,
    idempotencyKey: `p1f-${suffix}`,
  }, { headers: { Authorization: `Bearer ${agentToken}` }, validateStatus: () => true });
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(jpeg())], { type: 'image/jpeg' }), 'form45.jpg');
  const uploaded = await axios.post(`${baseURL}/agents/results/${finalized.data.submissionId}/evidence`, form, {
    headers: { Authorization: `Bearer ${agentToken}` },
    validateStatus: () => true,
  });
  const evidenceId = uploaded.data?.id || uploaded.data?.evidenceId || uploaded.data?.evidence?.id;
  const download = async (token: string) => axios.get(`${baseURL}/agents/results/${finalized.data.submissionId}/evidence/${evidenceId}`, {
    headers: { Authorization: `Bearer ${token}` },
    responseType: 'arraybuffer',
    validateStatus: () => true,
  });
  const agentDownload = evidenceId ? await download(agentToken) : { status: 0 };
  const adminDownload = evidenceId ? await download(partyA.token) : { status: 0 };
  const candidateDownload = evidenceId ? await download(candA.token) : { status: 0 };
  const foreignDownload = evidenceId ? await download(partyB.token) : { status: 0 };
  const otherAgentDenied = evidenceId ? await download(candB.token) : { status: 0 };
  record(
    'Form-45 download is limited to the owning party',
    uploaded.status === 201 && agentDownload.status === 200 && adminDownload.status === 200 && candidateDownload.status === 200 && foreignDownload.status >= 400 && otherAgentDenied.status >= 400,
    `upload=${uploaded.status} agent=${agentDownload.status} admin=${adminDownload.status} candidate=${candidateDownload.status} foreign=${foreignDownload.status} otherCandidate=${otherAgentDenied.status}`,
  );

  const mailProviders = await prisma.auditLog.findMany({
    where: { action: { in: ['PARTY_ADMIN_WELCOME_EMAIL', 'PASSWORD_RESET_REQUESTED'] } },
    select: { metadata: true },
  });
  const usedResend = mailProviders.some((row) => (row.metadata as { provider?: string } | null)?.provider === 'resend');
  record('Isolated mail stayed on the local mock', !usedResend && readCapturedMail().length > 0, `captured=${readCapturedMail().length} resend=${usedResend}`);

  const prodPort = '3102';
  const prod = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: prodPort,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'http://127.0.0.1:3102',
      JWT_ACCESS_SECRET: crypto.randomBytes(32).toString('hex'),
      JWT_REFRESH_SECRET: crypto.randomBytes(32).toString('hex'),
    },
    stdio: 'ignore',
  });
  try {
    await waitForHealth(`http://127.0.0.1:${prodPort}`);
    const statuses: number[] = [];
    for (let i = 0; i < 61; i += 1) {
      const res = await axios.post(`http://127.0.0.1:${prodPort}/auth/login`, {
        emailOrPhone: `missing-rate-${suffix}@example.com`,
        password: 'WrongPassword!2026',
      }, { validateStatus: () => true });
      statuses.push(res.status);
    }
    record(
      'Production-mode login rate limit rejects the 61st attempt',
      statuses.slice(0, 60).every((status) => status === 401) && statuses[60] === 429,
      `statuses=${statuses.join(',')}`,
    );
  } catch (error) {
    record('Production-mode login rate limit rejects the 61st attempt', false, error instanceof Error ? error.message : 'production API failed');
  } finally {
    await stopServer(prod);
  }

  await prisma.$disconnect();
  if (results.some((row) => !row.ok)) process.exit(1);
}

main().catch(async (error) => {
  console.error(error.response?.data || error.message || error);
  await prisma.$disconnect();
  process.exit(1);
});
