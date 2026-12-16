import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { io, type Socket } from 'socket.io-client';
import { PrismaClient } from '@prisma/client';
import { hashSecret } from '../src/auth/token-hash';
import { columns } from '../src/stations/station-file';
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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!process.env[key]) process.env[key] = value;
  }
}

if (!process.env.DATABASE_URL?.includes('agent_contact_validation')) {
  throw new Error('Refusing to run without the isolated validation database.');
}

const prisma = new PrismaClient();
const results: { id: string; pass: boolean; detail: string }[] = [];
function record(id: string, pass: boolean, detail: string) {
  results.push({ id, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${id} — ${detail}`);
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

async function login(baseURL: string, emailOrPhone: string, password: string) {
  return (await axios.post(`${baseURL}/auth/login`, { emailOrPhone, password })).data;
}

function startServer() {
  const logs: string[] = [];
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: '3027',
      CANDIDATE_CREATE_AGENT: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      SUPER_ADMIN_CREATE_PARTY: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const collect = (chunk: Buffer) => {
    logs.push(chunk.toString());
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  return { child, logs, baseURL: 'http://127.0.0.1:3027' };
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

function sheet(values: string[]) {
  const csv = `${columns.join(',')}\n${values.join(',')}\n`;
  const form = new FormData();
  form.set('file', new Blob([csv], { type: 'text/csv' }), 'stations.csv');
  return form;
}

function connect(baseURL: string, token: string, contestId: string) {
  const events: Record<string, unknown>[] = [];
  const socket = io(baseURL, { auth: { token }, reconnection: false, transports: ['websocket'] });
  socket.on('dashboard.refresh_required', (payload) => events.push(payload));
  return new Promise<{ socket: Socket; events: Record<string, unknown>[]; ready: boolean }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('socket timeout')), 8000);
    socket.on('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.on('subscription.denied', () => {
      clearTimeout(timer);
      resolve({ socket, events, ready: false });
    });
    socket.on('connect', () => socket.emit('subscribe', { contestId }));
    socket.on('subscription.ready', () => {
      clearTimeout(timer);
      resolve({ socket, events, ready: true });
    });
  });
}

async function main() {
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const beforeAgents = await prisma.user.findMany({
    where: { role: 'POLLING_AGENT' },
    select: { id: true, phone: true, status: true, role: true, organizationId: true, email: true },
  });
  const suffix = Date.now().toString().slice(-8);
  const started = startServer();
  await waitForHealth(started.baseURL);
  const baseURL = started.baseURL;
  try {
    const sa = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', saPassword);
    const saHeaders = { Authorization: `Bearer ${sa.accessToken}` };
    const party = await axios.post(
      `${baseURL}/admin/parties`,
      { code: `CV${suffix.slice(-4)}`, name: `Validation Party ${suffix}`, adminFullName: 'Validation Admin', adminEmail: `cva_${suffix}@party.pk` },
      { headers: saHeaders },
    );
    const other = await axios.post(
      `${baseURL}/admin/parties`,
      { code: `CW${suffix.slice(-4)}`, name: `Other Validation ${suffix}`, adminFullName: 'Other Admin', adminEmail: `cvb_${suffix}@party.pk` },
      { headers: saHeaders },
    );
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    await forceActivateUser(prisma, other.data.partyAdmin.id, 'Password123!Secure');
    const adminToken = (await login(baseURL, `cva_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
    const otherAdminToken = (await login(baseURL, `cvb_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
    const contests = await prisma.electionContest.findMany({
      where: { constituency: { election: { status: { in: ['SCHEDULED', 'POLLING_ACTIVE'] } } } },
      include: { constituency: true },
    });
    const grouped = new Map<string, typeof contests>();
    for (const contest of contests) {
      const rows = grouped.get(contest.constituency.electionId) || [];
      rows.push(contest);
      grouped.set(contest.constituency.electionId, rows);
    }
    const pair = [...grouped.values()].find((rows) => rows.length >= 2);
    if (!pair) throw new Error('Isolated database needs two contests.');
    const [contestA, contestB] = pair;
    async function makeStation(contest: typeof contestA, number: string) {
      const row = await prisma.pollingStation.create({
        data: {
          constituencyId: contest.constituencyId,
          stationNumber: number,
          name: number,
          province: contest.constituency.province || 'Punjab',
          district: contest.constituency.district || 'Lahore',
          area: 'Validation',
          fullAddress: 'Validation Road',
          registeredVoters: 50,
          isSynthetic: true,
        },
      });
      await prisma.stationContestLink.create({ data: { pollingStationId: row.id, contestId: contest.id } });
      return row;
    }
    const stationA = await makeStation(contestA, `CV${suffix.slice(-4)}`);
    const stationA2 = await makeStation(contestA, `CW${suffix.slice(-4)}`);
    const candidate = await axios.post(
      `${baseURL}/party/candidates`,
      { fullName: 'Validation Candidate', email: `cvc_${suffix}@party.pk`, electionId: contestA.constituency.electionId, contestId: contestA.id },
      { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    const outside = await axios.post(
      `${baseURL}/party/candidates`,
      { fullName: 'Outside Candidate', email: `cvd_${suffix}@party.pk`, electionId: contestB.constituency.electionId, contestId: contestB.id },
      { headers: { Authorization: `Bearer ${otherAdminToken}` } },
    );
    await forceActivateUser(prisma, candidate.data.candidate.userId, 'CandidatePass123!Secure');
    await forceActivateUser(prisma, outside.data.candidate.userId, 'CandidatePass123!Secure');
    const candidateToken = (await login(baseURL, `cvc_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const outsideToken = (await login(baseURL, `cvd_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const candidateHeaders = { Authorization: `Bearer ${candidateToken}` };

    const baseRow = [
      `NX${suffix.slice(-4)}`,
      'New School',
      contestA.constituency.province || 'Punjab',
      contestA.constituency.district || 'Lahore',
      '',
      'Block',
      'Import Road',
      '',
      '',
      '10',
    ];
    async function preview(phone: string, email = `new_${suffix}@party.pk`, number = baseRow[0]) {
      const response = await axios.post(
        `${baseURL}/polling/contests/${contestA.id}/imports`,
        sheet([number, ...baseRow.slice(1, 10), email, phone]),
        { headers: saHeaders, validateStatus: () => true },
      );
      return response;
    }
    const invitationsBefore = await prisma.pollingAgentInvitation.count();
    const missing = await preview('');
    const missingConfirm = missing.status < 300
      ? await axios.post(`${baseURL}/polling/contests/${contestA.id}/imports/${missing.data.id}/confirm`, {}, { headers: saHeaders, validateStatus: () => true })
      : null;
    const invalid = await preview('abc', `bad_${suffix}@party.pk`, `NY${suffix.slice(-4)}`);
    const invalidConfirm = invalid.status < 300
      ? await axios.post(`${baseURL}/polling/contests/${contestA.id}/imports/${invalid.data.id}/confirm`, {}, { headers: saHeaders, validateStatus: () => true })
      : null;
    const invitationsAfterReject = await prisma.pollingAgentInvitation.count();
    const missingText = JSON.stringify(missing.data?.rows?.[0]?.errors || missing.data);
    const invalidText = JSON.stringify(invalid.data?.rows?.[0]?.errors || invalid.data);
    record(
      '1',
      missing.status < 300 && /phone number is required/i.test(missingText) && missingConfirm?.status === 400 &&
        invalid.status < 300 && /valid phone number/i.test(invalidText) && invalidConfirm?.status === 400 &&
        invitationsAfterReject === invitationsBefore,
      `missing=${missing.status}/${missingConfirm?.status} invalid=${invalid.status}/${invalidConfirm?.status} invitations=${invitationsBefore}->${invitationsAfterReject}`,
    );

    const created = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Activation Agent', email: `act_${suffix}@party.pk`, phone: '0300-123-4567', pollingStationId: stationA.id },
      { headers: candidateHeaders },
    );
    const setupToken = `setup-${suffix}`;
    await prisma.accountSetupToken.create({
      data: { userId: created.data.agent.userId, tokenHash: hashSecret(setupToken), expiresAt: new Date(Date.now() + 3600000) },
    });
    const setup = await axios.post(
      `${baseURL}/auth/account-setup`,
      { token: setupToken, password: 'AgentPass123!Secure', confirmPassword: 'AgentPass123!Secure' },
      { validateStatus: () => true },
    );
    const activated = await prisma.user.findUnique({ where: { id: created.data.agent.userId } });
    const invite = await axios.post(
      `${baseURL}/agents/invite`,
      { emailOrPhone: `acc_${suffix}@party.pk`, phone: '00923001234567', pollingStationId: stationA2.id, contestId: contestA.id },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    const accepted = invite.status < 300
      ? await axios.post(`${baseURL}/auth/activate-agent`, { token: invite.data.invitationToken, password: 'AgentPass123!Secure' }, { validateStatus: () => true })
      : null;
    const acceptedUser = await prisma.user.findUnique({ where: { email: `acc_${suffix}@party.pk` } });
    record(
      '2',
      setup.status < 300 && activated?.phone === '+923001234567' && activated.status === 'ACTIVE' &&
        accepted?.status < 300 && acceptedUser?.phone === '+923001234567' && acceptedUser.status === 'ACTIVE',
      `setup=${setup.status} phone=${activated?.phone} invite=${invite.status} accepted=${accepted?.status} phone=${acceptedUser?.phone}`,
    );

    const existing = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Existing Agent', email: `ex_${suffix}@party.pk`, phone: '+14155552671', pollingStationId: stationA.id },
      { headers: candidateHeaders },
    );
    const assigned = await axios.post(
      `${baseURL}/polling/contests/${contestA.id}/assignments`,
      { stationId: stationA2.id, userId: existing.data.agent.userId },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    const existingPreview = await preview('', `ex_${suffix}@party.pk`, `EZ${suffix.slice(-4)}`);
    const phoneErrors = (existingPreview.data?.rows?.[0]?.errors || []).filter((error: string) => /phone/i.test(error));
    record(
      '3',
      assigned.status < 300 && existingPreview.status < 300 && phoneErrors.length === 0,
      `assign=${assigned.status} preview=${existingPreview.status} phoneErrors=${phoneErrors.join('; ')}`,
    );

    const beforePhone = (await prisma.user.findUnique({ where: { id: existing.data.agent.userId } }))?.phone;
    const overwrite = await preview('03001112233', `ex_${suffix}@party.pk`, `OW${suffix.slice(-4)}`);
    const overwriteConfirm = overwrite.status < 300
      ? await axios.post(`${baseURL}/polling/contests/${contestA.id}/imports/${overwrite.data.id}/confirm`, {}, { headers: saHeaders, validateStatus: () => true })
      : null;
    const afterPhone = (await prisma.user.findUnique({ where: { id: existing.data.agent.userId } }))?.phone;
    record(
      '4',
      beforePhone === '+14155552671' && afterPhone === beforePhone && /left unchanged/i.test(JSON.stringify(overwrite.data?.rows?.[0]?.notices || [])),
      `confirm=${overwriteConfirm?.status} phone=${afterPhone}`,
    );

    const resultsBefore = await prisma.resultSubmission.findMany({
      where: { contestId: contestA.id },
      select: { id: true, validBallots: true, verificationStatus: true, numericalStatus: true, version: true },
      orderBy: { id: 'asc' },
    });
    const stationsBefore = await axios.get(`${baseURL}/results/party-reported/contests/${contestA.id}/stations`, { headers: candidateHeaders });
    const ownBefore = (stationsBefore.data.stations || []).find((row: { pollingStationId: string }) => row.pollingStationId === stationA.id);
    const ownSocket = await connect(baseURL, candidateToken, contestA.id);
    const otherSocket = await connect(baseURL, outsideToken, contestA.id);
    const saved = await axios.patch(
      `${baseURL}/agents/${existing.data.agent.userId}/contact`,
      { phone: '+442079460958' },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    const refresh = ownSocket.events[0];
    const stationsAfter = await axios.get(`${baseURL}/results/party-reported/contests/${contestA.id}/stations`, { headers: candidateHeaders });
    const ownAfter = (stationsAfter.data.stations || []).find((row: { pollingStationId: string }) => row.pollingStationId === stationA.id);
    const keys = refresh ? Object.keys(refresh).sort() : [];
    record(
      '5',
      saved.status < 300 && ownSocket.ready && refresh?.contestId === contestA.id && ownAfter?.assignedAgentPhone?.includes('+442079460958'),
      `saved=${saved.status} ready=${ownSocket.ready} event=${JSON.stringify(keys)}`,
    );
    const unchangedFigures = JSON.stringify({
      votes: ownBefore?.votes,
      verification: ownBefore?.verificationStatus,
      final: ownBefore?.countingFinal,
      contestants: ownBefore?.contestants,
    }) === JSON.stringify({
      votes: ownAfter?.votes,
      verification: ownAfter?.verificationStatus,
      final: ownAfter?.countingFinal,
      contestants: ownAfter?.contestants,
    });
    const resultsAfter = await prisma.resultSubmission.findMany({
      where: { contestId: contestA.id },
      select: { id: true, validBallots: true, verificationStatus: true, numericalStatus: true, version: true },
      orderBy: { id: 'asc' },
    });
    record(
      '6',
      otherSocket.events.length === 0 && keys.join(',') === 'at,contestId,stationId' && unchangedFigures &&
        JSON.stringify(resultsBefore) === JSON.stringify(resultsAfter),
      `otherEvents=${otherSocket.events.length} otherReady=${otherSocket.ready} keys=${keys.join(',')} figures=${unchangedFigures}`,
    );
    const logText = started.logs.join('');
    const circular = /circular dependency/i.test(logText);
    record(
      '7',
      ownSocket.socket.connected && !circular,
      `connected=${ownSocket.socket.connected} circularWarning=${circular}`,
    );
    ownSocket.socket.close();
    otherSocket.socket.close();
  } finally {
    await stopServer(started.child);
    const afterAgents = await prisma.user.findMany({
      where: { id: { in: beforeAgents.map((row) => row.id) } },
      select: { id: true, phone: true, status: true, role: true, organizationId: true, email: true },
    });
    const afterById = new Map(afterAgents.map((row) => [row.id, row]));
    const preserved = beforeAgents.every((row) => JSON.stringify(afterById.get(row.id)) === JSON.stringify(row));
    record('8', preserved && afterAgents.length === beforeAgents.length, `before=${beforeAgents.length} after=${afterAgents.length}`);
    await prisma.$disconnect();
  }
  const failed = results.filter((row) => !row.pass);
  if (failed.length) process.exit(1);
}

main().catch(async (error) => {
  console.error(error?.response?.data || error);
  await prisma.$disconnect();
  process.exit(1);
});
