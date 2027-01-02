import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { io, type Socket } from 'socket.io-client';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { readCapturedMail, startMockSmtp } from './helpers/mock-smtp';
import { readSetCookies, sessionHeaders } from './helpers/session-cookie';

const WORKING_DATABASE = 'election_command_dev';
const ISOLATED_DATABASE = 'election_command_phase9e';
const API_PORT = '3029';
const MAIL_PORT = 2542;

function databaseName(connection = process.env.DATABASE_URL || '') {
  try {
    return decodeURIComponent(new URL(connection).pathname.replace(/^\//, '').split('/')[0] || '');
  } catch {
    return '';
  }
}

function assertIsolated() {
  const name = databaseName();
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required and must point at the isolated Phase 9E database.');
  if (name !== ISOLATED_DATABASE || name.includes(WORKING_DATABASE)) {
    throw new Error(`Refusing to run. Database is "${name || 'unset'}". These tests require ${ISOLATED_DATABASE}.`);
  }
}

const MAIL_KEYS = new Set(['RESEND_API_KEY', 'RESEND_FROM', 'RESEND_TEST_TO', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'SMTP_SECURE', 'MAIL_FROM', 'MAIL_DEV_LOG_RESET_URL']);
const envFile = path.join(__dirname, '../.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq);
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (key === 'DATABASE_URL' || MAIL_KEYS.has(key)) continue;
    if (!process.env[key]) process.env[key] = value;
  }
}
process.env.RESEND_API_KEY = '';
process.env.RESEND_TEST_TO = '';
process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = String(MAIL_PORT);
process.env.SMTP_SECURE = 'false';
assertIsolated();

const prisma = new PrismaClient();
const results: { name: string; ok: boolean }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function login(baseURL: string, email: string, password: string) {
  return axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password }, { validateStatus: () => true });
}

async function meStatus(baseURL: string, token: string) {
  return (await axios.get(`${baseURL}/auth/me`, { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true })).status;
}

async function activityStatus(baseURL: string, token: string) {
  return (await axios.post(`${baseURL}/auth/activity`, {}, { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true })).status;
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
      try { child.kill('SIGKILL'); } catch { /* gone */ }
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

function startApi() {
  return spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: API_PORT,
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_CREATE_AGENT: 'true',
      CANDIDATE_MULTI_CONTEST: 'true',
      SESSION_SOCKET_CHECK_MS: '500',
      RESEND_API_KEY: '',
      RESEND_TEST_TO: '',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(MAIL_PORT),
      SMTP_SECURE: 'false',
      SMTP_USER: '',
      SMTP_PASS: '',
    },
    stdio: 'ignore',
  });
}

function connectSocket(baseURL: string, token: string) {
  return io(baseURL, { auth: { token }, transports: ['websocket'], reconnection: false });
}

function waitFor(socket: Socket, event: string, ms: number) {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    socket.once(event, () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function subscribe(socket: Socket, contestId: string) {
  const ready = waitFor(socket, 'subscription.ready', 5000);
  const denied = waitFor(socket, 'subscription.denied', 5000);
  socket.emit('subscribe', { contestId });
  return Promise.race([
    ready.then((ok) => (ok ? 'ready' : 'timeout')),
    denied.then((ok) => (ok ? 'denied' : 'timeout')),
  ]);
}

async function addVotes(baseURL: string, token: string, assignmentId: string, contestantIds: string[], key: string) {
  return axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
    assignmentId,
    idempotencyKey: key,
    additions: contestantIds.map((contestantId) => ({ contestantId, votesAdded: 1 })),
  }, { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true });
}

async function expectLive(socket: Socket, trigger: () => Promise<unknown>, ms = 4000) {
  const pending = waitFor(socket, 'result.accepted', ms);
  await trigger();
  return pending;
}

async function main() {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const before = await workingFingerprint();
  const startedAt = new Date();
  const suffix = Date.now().toString().slice(-6);
  process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-phase9e-mail.jsonl';
  const smtp = await startMockSmtp(MAIL_PORT);
  const child = startApi();
  const baseURL = `http://127.0.0.1:${API_PORT}`;
  const sockets: Socket[] = [];
  try {
    await waitForHealth(baseURL);
    const superLogin = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const superHeaders = { Authorization: `Bearer ${superLogin.data.accessToken}` };
    const national = await catalogType(prisma, 'National Assembly');
    const election = (await axios.post(`${baseURL}/elections`, {
      title: `Phase 9E ${suffix}`, code: `E9E${suffix}`, typeIds: [national.id], date: '2026-12-01', isSynthetic: true,
    }, { headers: superHeaders })).data;
    await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'SCHEDULED' }, { headers: superHeaders });
    await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: superHeaders });
    const seatA = (await axios.post(`${baseURL}/constituencies`, {
      electionId: election.id, code: `NA-9EA${suffix}`, name: 'Seat A', electionTypeId: national.id, province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers: superHeaders })).data;
    const seatB = (await axios.post(`${baseURL}/constituencies`, {
      electionId: election.id, code: `NA-9EB${suffix}`, name: 'Seat B', electionTypeId: national.id, province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers: superHeaders })).data;
    const contestA = await prisma.electionContest.findFirstOrThrow({ where: { constituencyId: seatA.id } });
    const contestB = await prisma.electionContest.findFirstOrThrow({ where: { constituencyId: seatB.id } });
    const stationA = (await axios.post(`${baseURL}/polling/contests/${contestA.id}/stations`, {
      stationNumber: '1', name: 'Station A', province: 'Punjab', district: 'Lahore', area: 'A', fullAddress: 'Road A', registeredVoters: 200,
      electionId: election.id, electionTypeId: national.id, constituencyId: seatA.id,
    }, { headers: superHeaders })).data;

    const makeParty = async (code: string, email: string) => {
      const created = (await axios.post(`${baseURL}/admin/parties`, {
        code, name: code, adminFullName: code, adminEmail: email,
      }, { headers: superHeaders })).data;
      await forceActivateUser(prisma, created.partyAdmin.id, 'Password123!Secure');
      return created;
    };
    const partyA = await makeParty(`P9EA${suffix}`, `p9e_a_${suffix}@party.pk`);
    const partyB = await makeParty(`P9EB${suffix}`, `p9e_b_${suffix}@party.pk`);
    const adminALogin = await login(baseURL, `p9e_a_${suffix}@party.pk`, 'Password123!Secure');
    const adminBLogin = await login(baseURL, `p9e_b_${suffix}@party.pk`, 'Password123!Secure');
    const adminA = { Authorization: `Bearer ${adminALogin.data.accessToken}` };
    const adminB = { Authorization: `Bearer ${adminBLogin.data.accessToken}` };

    const candA = (await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Cand A ${suffix}`, email: `cand_a_${suffix}@party.pk`, electionId: election.id, electionTypeId: national.id, constituencyId: seatA.id,
    }, { headers: adminA })).data;
    const candB = (await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Cand B ${suffix}`, email: `cand_b_${suffix}@party.pk`, electionId: election.id, electionTypeId: national.id, constituencyId: seatB.id,
    }, { headers: adminB })).data;
    await forceActivateUser(prisma, candA.candidate.userId, 'Password123!Secure');
    await forceActivateUser(prisma, candB.candidate.userId, 'Password123!Secure');
    const candALogin = await login(baseURL, `cand_a_${suffix}@party.pk`, 'Password123!Secure');
    const candBLogin = await login(baseURL, `cand_b_${suffix}@party.pk`, 'Password123!Secure');
    await axios.post(`${baseURL}/party/contestants`, { contestId: contestA.id, displayName: `Opp A ${suffix}`, affiliation: 'OPPOSING_PARTY', partyName: 'Other' }, { headers: adminA });
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contestA.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: adminA });
    await axios.post(`${baseURL}/party/contestants`, { contestId: contestB.id, displayName: `Opp B ${suffix}`, affiliation: 'OPPOSING_PARTY', partyName: 'Other' }, { headers: adminB });
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contestB.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: adminB });

    const agentA = (await axios.post(`${baseURL}/agents`, {
      fullName: `Agent A ${suffix}`, email: `agent_a_${suffix}@party.pk`, phone: '03001234567', pollingStationId: stationA.id, contestId: contestA.id,
    }, { headers: { Authorization: `Bearer ${candALogin.data.accessToken}` } })).data;
    await forceActivateUser(prisma, agentA.agent.userId, 'Password123!Secure');
    const agentALogin = await login(baseURL, `agent_a_${suffix}@party.pk`, 'Password123!Secure');
    const rosterA = await prisma.contestCandidate.findMany({ where: { contestId: contestA.id, managedByOrganizationId: partyA.organization.id } });
    const contestantIds = rosterA.map((row) => row.id);
    let voteSeq = 0;
    const pushVotes = () => addVotes(baseURL, agentALogin.data.accessToken, agentA.agent.assignmentId, contestantIds, `p9e-${suffix}-${++voteSeq}`);

    const candSocket = connectSocket(baseURL, candALogin.data.accessToken);
    sockets.push(candSocket);
    await waitFor(candSocket, 'connect', 5000);
    const ready = await subscribe(candSocket, contestA.id);
    const firstLive = await expectLive(candSocket, pushVotes);
    record('Authorized live updates arrive before session expiry', ready === 'ready' && firstLive && candSocket.connected, `ready=${ready} live=${firstLive}`);

    const otherSocket = connectSocket(baseURL, candBLogin.data.accessToken);
    sockets.push(otherSocket);
    await waitFor(otherSocket, 'connect', 5000);
    const foreign = await subscribe(otherSocket, contestA.id);
    const ownB = await subscribe(otherSocket, contestB.id);
    record('Party and candidate contest isolation remains intact', foreign === 'denied' && ownB === 'ready', `foreign=${foreign} own=${ownB}`);

    await prisma.user.update({
      where: { id: candA.candidate.userId },
      data: { lastUserActivityAt: new Date(Date.now() - 61 * 60 * 1000) },
    });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const idleLive = await expectLive(candSocket, pushVotes, 1500);
    const idleResub = await subscribe(candSocket, contestA.id);
    record(
      'Idle-expired socket stops receiving protected events without another HTTP request',
      !idleLive && !candSocket.connected && idleResub !== 'ready',
      `live=${idleLive} connected=${candSocket.connected} resub=${idleResub}`,
    );

    const candALogin2 = await login(baseURL, `cand_a_${suffix}@party.pk`, 'Password123!Secure');
    const absSocket = connectSocket(baseURL, candALogin2.data.accessToken);
    sockets.push(absSocket);
    await waitFor(absSocket, 'connect', 5000);
    await subscribe(absSocket, contestA.id);
    await prisma.user.update({
      where: { id: candA.candidate.userId },
      data: { sessionStartedAt: new Date(Date.now() - 13 * 60 * 60 * 1000) },
    });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const absLive = await expectLive(absSocket, pushVotes, 1500);
    record(
      'Absolute-expired socket stops receiving protected events without another HTTP request',
      !absLive && !absSocket.connected,
      `live=${absLive} connected=${absSocket.connected}`,
    );

    const candALogin3 = await login(baseURL, `cand_a_${suffix}@party.pk`, 'Password123!Secure');
    const logoutSocket = connectSocket(baseURL, candALogin3.data.accessToken);
    sockets.push(logoutSocket);
    await waitFor(logoutSocket, 'connect', 5000);
    await subscribe(logoutSocket, contestA.id);
    const logoutCookies = readSetCookies(candALogin3);
    const logout = await axios.post(`${baseURL}/auth/logout`, {}, {
      headers: { Authorization: `Bearer ${candALogin3.data.accessToken}`, ...sessionHeaders(logoutCookies) },
      validateStatus: () => true,
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const logoutLive = await expectLive(logoutSocket, pushVotes, 1500);
    const logoutResub = connectSocket(baseURL, candALogin3.data.accessToken);
    sockets.push(logoutResub);
    const logoutReconnect = await Promise.race([
      waitFor(logoutResub, 'connect', 2000).then((ok) => (ok ? 'connected' : 'closed')),
      waitFor(logoutResub, 'connect_error', 2000).then((ok) => (ok ? 'denied' : 'closed')),
    ]);
    const logoutMe = await meStatus(baseURL, candALogin3.data.accessToken);
    const logoutWrite = await activityStatus(baseURL, candALogin3.data.accessToken);
    record(
      'Logout disconnects the relevant session and blocks resubscribe',
      logout.status === 200 && !logoutLive && !logoutSocket.connected && logoutReconnect !== 'connected',
      `logout=${logout.status} live=${logoutLive} reconnect=${logoutReconnect}`,
    );
    record(
      'Immediate request after logout returns 401 for the revoked access token',
      logoutMe === 401 && logoutWrite === 401,
      `me=${logoutMe} activity=${logoutWrite}`,
    );

    const candALogin4 = await login(baseURL, `cand_a_${suffix}@party.pk`, 'Password123!Secure');
    const restored = connectSocket(baseURL, candALogin4.data.accessToken);
    sockets.push(restored);
    await waitFor(restored, 'connect', 5000);
    const restoredReady = await subscribe(restored, contestA.id);
    const restoredLive = await expectLive(restored, pushVotes);
    record('Fresh authorized login restores live updates', restoredReady === 'ready' && restoredLive, `ready=${restoredReady} live=${restoredLive}`);

    const suspend = await axios.patch(`${baseURL}/party/candidates/${candA.candidate.userId}/status`, { status: 'SUSPENDED' }, { headers: adminA, validateStatus: () => true });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const suspendLive = await expectLive(restored, pushVotes, 1500);
    const otherStill = otherSocket.connected;
    const suspendedMe = await meStatus(baseURL, candALogin4.data.accessToken);
    const suspendedWrite = await activityStatus(baseURL, candALogin4.data.accessToken);
    record(
      'Suspended candidate loses protected live access without affecting the other party',
      suspend.status < 300 && !suspendLive && !restored.connected && otherStill,
      `suspend=${suspend.status} live=${suspendLive} other=${otherStill}`,
    );
    record(
      'Suspended candidate cannot use cached credentials on protected HTTP endpoints',
      suspendedMe === 401 && suspendedWrite === 401,
      `me=${suspendedMe} activity=${suspendedWrite}`,
    );
    await axios.patch(`${baseURL}/party/candidates/${candA.candidate.userId}/status`, { status: 'ACTIVE' }, { headers: adminA, validateStatus: () => true });

    const agentSocket = connectSocket(baseURL, agentALogin.data.accessToken);
    sockets.push(agentSocket);
    await waitFor(agentSocket, 'connect', 5000);
    await subscribe(agentSocket, contestA.id);
    await prisma.user.update({ where: { id: agentA.agent.userId }, data: { status: 'DEACTIVATED' } });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const agentLive = await expectLive(agentSocket, pushVotes, 1500);
    const deactivatedMe = await meStatus(baseURL, agentALogin.data.accessToken);
    record('Deactivated polling agent loses protected live access', !agentLive && !agentSocket.connected, `live=${agentLive} connected=${agentSocket.connected}`);
    record('Deactivated polling agent cannot use cached credentials', deactivatedMe === 401, `me=${deactivatedMe}`);
    await prisma.user.update({ where: { id: agentA.agent.userId }, data: { status: 'ACTIVE' } });

    const invited = (await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Invited ${suffix}`, email: `invited_${suffix}@party.pk`, electionId: election.id, electionTypeId: national.id, constituencyId: seatB.id,
    }, { headers: adminA, validateStatus: () => true }));
    const invitedId = invited.data?.candidate?.userId as string | undefined;
    if (invitedId) {
      await prisma.user.update({
        where: { id: invitedId },
        data: { status: 'INVITED', refreshTokenHash: 'sid:placeholder' },
      });
    }
    const candALogin5 = await login(baseURL, `cand_a_${suffix}@party.pk`, 'Password123!Secure');
    const revokeSocket = connectSocket(baseURL, candALogin5.data.accessToken);
    sockets.push(revokeSocket);
    await waitFor(revokeSocket, 'connect', 5000);
    await subscribe(revokeSocket, contestA.id);
    await axios.post(`${baseURL}/auth/forgot-password`, { email: `cand_a_${suffix}@party.pk` }, { validateStatus: () => true });
    const resetMail = [...readCapturedMail()].reverse().find((row) => row.data.includes('reset-password?token='));
    const resetToken = resetMail?.data.match(/reset-password\?token=([A-Za-z0-9._-]+)/)?.[1] || '';
    const reset = await axios.post(`${baseURL}/auth/reset-password`, {
      token: resetToken, password: 'Password123!Secure2', confirmPassword: 'Password123!Secure2',
    }, { validateStatus: () => true });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const resetLive = await expectLive(revokeSocket, pushVotes, 1500);
    const resetMe = await meStatus(baseURL, candALogin5.data.accessToken);
    record('Revoked credentials invalidate the affected socket', reset.status < 300 && !resetLive && !revokeSocket.connected, `reset=${reset.status} live=${resetLive}`);
    record('Password reset immediately rejects the previous access token', resetMe === 401, `me=${resetMe}`);

    const candALogin6 = await login(baseURL, `cand_a_${suffix}@party.pk`, 'Password123!Secure2');
    const replaceSocket = connectSocket(baseURL, candALogin6.data.accessToken);
    sockets.push(replaceSocket);
    await waitFor(replaceSocket, 'connect', 5000);
    await subscribe(replaceSocket, contestA.id);
    const replacement = await login(baseURL, `cand_a_${suffix}@party.pk`, 'Password123!Secure2');
    await new Promise((resolve) => setTimeout(resolve, 400));
    const replaceLive = await expectLive(replaceSocket, pushVotes, 1500);
    const replacedMe = await meStatus(baseURL, candALogin6.data.accessToken);
    const replacementMe = await meStatus(baseURL, replacement.data.accessToken);
    record('A replacement login disconnects the previous session socket', replacement.status === 200 && !replaceLive && !replaceSocket.connected, `login=${replacement.status} live=${replaceLive}`);
    record(
      'Replacement login rejects the old session and accepts the new one immediately',
      replacedMe === 401 && replacementMe === 200,
      `old=${replacedMe} fresh=${replacementMe}`,
    );

    const refreshLogin = await login(baseURL, `p9e_a_${suffix}@party.pk`, 'Password123!Secure');
    const refreshCookies = readSetCookies(refreshLogin);
    const [firstRefresh, secondRefresh] = await Promise.all([
      axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(refreshCookies), validateStatus: () => true }),
      axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(refreshCookies), validateStatus: () => true }),
    ]);
    const afterConcurrent = await prisma.user.findUnique({ where: { id: partyA.partyAdmin.id }, select: { refreshTokenHash: true } });
    const winner = firstRefresh.status === 200 ? firstRefresh : secondRefresh.status === 200 ? secondRefresh : null;
    const winnerFollow = winner
      ? await axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(readSetCookies(winner)), validateStatus: () => true })
      : { status: 0 };
    record(
      'Concurrent refresh keeps one successful rotation without revoking the active session',
      [firstRefresh.status, secondRefresh.status].includes(200) &&
        [firstRefresh.status, secondRefresh.status].includes(409) &&
        Boolean(afterConcurrent?.refreshTokenHash) &&
        winnerFollow.status === 200,
      `a=${firstRefresh.status} b=${secondRefresh.status} follow=${winnerFollow.status}`,
    );

    const replayLogin = await login(baseURL, `p9e_b_${suffix}@party.pk`, 'Password123!Secure');
    const replayCookies = readSetCookies(replayLogin);
    const rotated = await axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(replayCookies), validateStatus: () => true });
    const reused = await axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(replayCookies), validateStatus: () => true });
    const afterReplay = await prisma.user.findUnique({ where: { id: partyB.partyAdmin.id }, select: { refreshTokenHash: true } });
    record(
      'Refresh-token replay protection remains effective',
      rotated.status === 200 && reused.status >= 400 && !afterReplay?.refreshTokenHash,
      `rotate=${rotated.status} reuse=${reused.status} alive=${Boolean(afterReplay?.refreshTokenHash)}`,
    );

    const roleLogins = [
      ['SUPER_ADMIN', await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password)],
      ['PARTY_ADMIN', await login(baseURL, `p9e_a_${suffix}@party.pk`, 'Password123!Secure')],
      ['CANDIDATE', await login(baseURL, `cand_b_${suffix}@party.pk`, 'Password123!Secure')],
      ['POLLING_AGENT', await login(baseURL, `agent_a_${suffix}@party.pk`, 'Password123!Secure')],
    ] as const;
    const unrelated = await login(baseURL, `p9e_b_${suffix}@party.pk`, 'Password123!Secure');
    let fourRoleOk = unrelated.status === 200;
    const fourRoleDetail: string[] = [];
    for (const [role, session] of roleLogins) {
      const beforeMe = await meStatus(baseURL, session.data.accessToken);
      const cookies = readSetCookies(session);
      const loggedOut = await axios.post(`${baseURL}/auth/logout`, {}, {
        headers: { Authorization: `Bearer ${session.data.accessToken}`, ...sessionHeaders(cookies) },
        validateStatus: () => true,
      });
      const afterMe = await meStatus(baseURL, session.data.accessToken);
      const afterWrite = await activityStatus(baseURL, session.data.accessToken);
      const fresh = await login(baseURL, role === 'SUPER_ADMIN'
        ? (process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal')
        : role === 'PARTY_ADMIN'
          ? `p9e_a_${suffix}@party.pk`
          : role === 'CANDIDATE'
            ? `cand_b_${suffix}@party.pk`
            : `agent_a_${suffix}@party.pk`,
        role === 'SUPER_ADMIN' ? password : 'Password123!Secure');
      const freshMe = fresh.status === 200 ? await meStatus(baseURL, fresh.data.accessToken) : 0;
      const unrelatedMe = await meStatus(baseURL, unrelated.data.accessToken);
      const ok = beforeMe === 200 && loggedOut.status === 200 && afterMe === 401 && afterWrite === 401 && freshMe === 200 && unrelatedMe === 200;
      fourRoleOk = fourRoleOk && ok;
      fourRoleDetail.push(`${role}:me=${beforeMe}/${afterMe} write=${afterWrite} fresh=${freshMe} other=${unrelatedMe}`);
    }
    record('All four roles lose protected access immediately after logout', fourRoleOk, fourRoleDetail.join(' | '));

    const resend = await prisma.auditLog.count({
      where: { createdAt: { gte: startedAt }, metadata: { path: ['provider'], equals: 'resend' } },
    });
    record('Isolated mail stayed on the local mock for this run', resend === 0 && readCapturedMail().length > 0, `captured=${readCapturedMail().length} resend=${resend}`);
  } finally {
    for (const socket of sockets) socket.close();
    await stopServer(child);
    smtp.close();
    await prisma.$disconnect();
    const after = await workingFingerprint();
    const unchanged = before.users === after.users && before.elections === after.elections && before.submissions === after.submissions && before.orgs === after.orgs;
    record('Working database fingerprint is unchanged', unchanged, `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
    const failed = results.filter((row) => !row.ok);
    console.log(`Phase 9E session sockets: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
