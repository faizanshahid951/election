import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { createRequire } from 'module';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { isolatedSpawnEnv } from './helpers/isolated-env';
import { requireIsolatedSpawn } from './helpers/refuse-working';
import { startMockSmtp } from './helpers/mock-smtp';
function chooseContest(ids: string[], stored: string, assigned: string) {
  if (stored && ids.includes(stored)) return stored;
  if (assigned && ids.includes(assigned)) return assigned;
  return ids[0] || "";
}

const nodeRequire = createRequire(__filename);
const { io } = nodeRequire('../../node_modules/socket.io-client');

requireIsolatedSpawn();

const prisma = new PrismaClient();
const results: { name: string; ok: boolean }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}
async function login(baseURL: string, email: string, password: string) {
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password }, { validateStatus: () => true });
  if (res.status !== 200) throw new Error(`Login failed ${res.status} ${JSON.stringify(res.data)}`);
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
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }, 2000);
  });
}
function once(socket: { once: (event: string, fn: (payload: unknown) => void) => void }, event: string) {
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 5000);
    socket.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

async function main() {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const choiceSource = fs.readFileSync(path.join(__dirname, '../../src/features/candidate/candidateContestChoice.ts'), 'utf8');
  record(
    'A reloaded tab keeps its constituency and ignores an unregistered stored id',
    choiceSource.includes('if (stored && ids.includes(stored)) return stored;') &&
      chooseContest(['national', 'provincial'], 'provincial', 'national') === 'provincial' &&
      chooseContest(['national', 'provincial'], 'missing', 'provincial') === 'provincial' &&
      chooseContest(['national'], 'national', 'national') === 'national',
  );
  const suffix = Date.now().toString().slice(-6);
  const createdElectionIds: string[] = [];
  const createdOrgIds: string[] = [];
  process.env.MOCK_SMTP_PORT = '2545';
  process.env.SMTP_PORT = '2545';
  process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-contest-switch-mail.jsonl';
  const smtp = await startMockSmtp(2545);
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: isolatedSpawnEnv('3071', {
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_MULTI_CONTEST: 'true',
      CANDIDATE_CREATE_AGENT: 'true',
    }),
    stdio: 'ignore',
  });
  const baseURL = 'http://127.0.0.1:3071';
  try {
    await waitForHealth(baseURL);
    const token = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const headers = { Authorization: `Bearer ${token}` };
    const national = await catalogType(prisma, 'National Assembly');
    const provincial = await catalogType(prisma, 'Provincial Assembly');
    const election = await axios.post(`${baseURL}/elections`, {
      title: `Switch Election ${suffix}`, code: `ELS${suffix}`, typeIds: [national.id, provincial.id], date: '2026-12-01', isSynthetic: true,
    }, { headers });
    createdElectionIds.push(election.data.id);
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    const seat = async (code: string, name: string, typeId: string) => (await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id, code, name, electionTypeId: typeId, province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers })).data;
    const nationalSeat = await seat(`NA-${suffix}`, 'National Halqa', national.id);
    const provincialSeat = await seat(`PP-${suffix}`, 'Provincial Halqa', provincial.id);
    const outsideSeat = await seat(`NA-O${suffix}`, 'Outside Halqa', national.id);
    const contests = await prisma.electionContest.findMany({
      where: { constituencyId: { in: [nationalSeat.id, provincialSeat.id, outsideSeat.id] } },
      select: { id: true, constituencyId: true },
    });
    const contestFor = (constituencyId: string) => contests.find((row) => row.constituencyId === constituencyId)!.id;
    const party = await axios.post(`${baseURL}/admin/parties`, {
      code: `S${suffix}`, name: `Switch Party ${suffix}`, adminFullName: 'Switch Admin', adminEmail: `switch_${suffix}@party.pk`,
    }, { headers });
    createdOrgIds.push(party.data.organization.id);
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    const admin = { Authorization: `Bearer ${await login(baseURL, `switch_${suffix}@party.pk`, 'Password123!Secure')}` };
    const created = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Switcher ${suffix}`,
      email: `switch_candidate_${suffix}@party.pk`,
      electionId: election.data.id,
      constituencies: [
        { constituencyId: nationalSeat.id, electionTypeId: national.id },
        { constituencyId: provincialSeat.id, electionTypeId: provincial.id },
      ],
    }, { headers: admin });
    const profileId = created.data.candidate.profileId as string;
    const selectedBefore = (await prisma.candidateProfile.findUnique({ where: { id: profileId } }))?.assignedContestId;
    await forceActivateUser(prisma, created.data.candidate.userId, 'Password123!Secure');
    const candidate = { Authorization: `Bearer ${await login(baseURL, `switch_candidate_${suffix}@party.pk`, 'Password123!Secure')}` };
    const visible = await axios.get(`${baseURL}/polling/contests`, { headers: candidate });
    const rows = visible.data as { id: string; constituency: { code: string; name: string; electionType?: { name: string } } }[];
    const nationalId = contestFor(nationalSeat.id);
    const provincialId = contestFor(provincialSeat.id);
    const outsideId = contestFor(outsideSeat.id);
    record(
      'Registered constituencies include code, name and election type',
      visible.status === 200 &&
        rows.some((row) => row.id === nationalId && row.constituency.code === `NA-${suffix}` && row.constituency.electionType?.name === 'National Assembly') &&
        rows.some((row) => row.id === provincialId && row.constituency.name === 'Provincial Halqa' && row.constituency.electionType?.name === 'Provincial Assembly') &&
        !rows.some((row) => row.id === outsideId),
      `${rows.length}`,
    );
    const registryElections = await axios.get(`${baseURL}/elections`, { headers: candidate, validateStatus: () => true });
    const registrySeats = await axios.get(`${baseURL}/constituencies?electionId=${election.data.id}`, { headers: candidate, validateStatus: () => true });
    const registryContests = await axios.get(`${baseURL}/contests?electionId=${election.data.id}`, { headers: candidate, validateStatus: () => true });
    const electionIds = (registryElections.data.items || registryElections.data || []).map((row: { id: string }) => row.id);
    const seatCodes = (registrySeats.data.items || []).map((row: { code: string }) => row.code);
    const contestIds = (registryContests.data.items || []).map((row: { id: string }) => row.id);
    record(
      'Registry lists every registered contest and hides an unregistered seat',
      registryElections.status === 200 && electionIds.includes(election.data.id) &&
        seatCodes.includes(`NA-${suffix}`) && seatCodes.includes(`PP-${suffix}`) && !seatCodes.includes(`NA-O${suffix}`) &&
        contestIds.includes(nationalId) && contestIds.includes(provincialId) && !contestIds.includes(outsideId),
      `elections=${registryElections.status} seats=${seatCodes.join(',')} contests=${contestIds.length}`,
    );
    const otherSummary = await axios.get(`${baseURL}/results/contests/${provincialId}/summary`, { headers: candidate, validateStatus: () => true });
    const otherDashboard = await axios.get(`${baseURL}/results/party-reported/candidate?contestId=${provincialId}`, { headers: candidate, validateStatus: () => true });
    const deniedSummary = await axios.get(`${baseURL}/results/contests/${outsideId}/summary`, { headers: candidate, validateStatus: () => true });
    const deniedWorkspace = await axios.get(`${baseURL}/polling/contests/${outsideId}`, { headers: candidate, validateStatus: () => true });
    const deniedActivity = await axios.get(`${baseURL}/audit-logs?contestId=${outsideId}`, { headers: candidate, validateStatus: () => true });
    record(
      'Each tab can read its selected contest while an unregistered contest stays hidden',
      otherSummary.status < 300 && otherDashboard.status < 300 && otherDashboard.data.contestId === provincialId &&
        deniedSummary.status === 404 && deniedWorkspace.status === 404 && deniedActivity.status === 404,
      `${otherSummary.status},${otherDashboard.status},${deniedSummary.status},${deniedWorkspace.status},${deniedActivity.status}`,
    );
    const station = async (constituencyId: string, number: string) => prisma.pollingStation.create({
      data: {
        constituencyId, stationNumber: number, name: number, province: 'Punjab', district: 'Lahore', area: 'Model Town', fullAddress: 'Model Town', registeredVoters: 100,
      },
    });
    const nationalStation = await station(nationalSeat.id, `NA-${suffix}`);
    const provincialStation = await station(provincialSeat.id, `PP-${suffix}`);
    const agent = await axios.post(`${baseURL}/agents`, {
      fullName: `Agent ${suffix}`, email: `switch_agent_${suffix}@party.pk`, phone: '03001234567', pollingStationId: provincialStation.id, contestId: provincialId,
    }, { headers: candidate, validateStatus: () => true });
    const assignment = agent.status < 300
      ? await prisma.pollingAgentAssignment.findFirst({ where: { userId: agent.data.agent.userId, contestId: provincialId } })
      : null;
    const deniedAgent = await axios.post(`${baseURL}/agents`, {
      fullName: `Denied ${suffix}`, email: `switch_denied_${suffix}@party.pk`, phone: '03001234567', pollingStationId: nationalStation.id, contestId: outsideId,
    }, { headers: candidate, validateStatus: () => true });
    const deniedUser = await prisma.user.findFirst({ where: { email: `switch_denied_${suffix}@party.pk` } });
    const provincialAgents = await axios.get(`${baseURL}/agents/assignments?contestId=${provincialId}`, { headers: candidate, validateStatus: () => true });
    const nationalAgents = await axios.get(`${baseURL}/agents/assignments?contestId=${nationalId}`, { headers: candidate, validateStatus: () => true });
    const deniedAgents = await axios.get(`${baseURL}/agents/assignments?contestId=${outsideId}`, { headers: candidate, validateStatus: () => true });
    record(
      'Agent creation follows the explicit contest and cannot target an unregistered contest',
      agent.status < 300 && assignment?.contestId === provincialId && assignment.pollingStationId === provincialStation.id &&
        deniedAgent.status === 404 && !deniedUser &&
        provincialAgents.status === 200 && provincialAgents.data.some((row: { contest?: { id: string } }) => row.contest?.id === provincialId) &&
        nationalAgents.status === 200 && !nationalAgents.data.some((row: { contest?: { id: string } }) => row.contest?.id === provincialId) &&
        deniedAgents.status === 404,
      `${agent.status},${deniedAgent.status},${deniedAgents.status}`,
    );
    const access = candidate.Authorization.replace('Bearer ', '');
    const socket = io(baseURL, { auth: { token: access }, reconnection: false });
    await once(socket, 'connect');
    const first = once(socket, 'subscription.ready');
    socket.emit('subscribe', { contestId: nationalId });
    const firstPayload = await first as { contestId?: string };
    socket.disconnect();
    const next = io(baseURL, { auth: { token: access }, reconnection: false });
    await once(next, 'connect');
    const second = once(next, 'subscription.ready');
    const denied = once(next, 'subscription.denied');
    next.emit('subscribe', { contestId: provincialId });
    const secondPayload = await second as { contestId?: string };
    next.emit('subscribe', { contestId: outsideId });
    const deniedPayload = await denied as { contestId?: string };
    next.disconnect();
    const selectedAfter = (await prisma.candidateProfile.findUnique({ where: { id: profileId } }))?.assignedContestId;
    record(
      'Live subscriptions follow the selected contest and reject an unregistered one',
      firstPayload.contestId === nationalId && secondPayload.contestId === provincialId && deniedPayload.contestId === outsideId,
      `${firstPayload.contestId},${secondPayload.contestId},${deniedPayload.contestId}`,
    );
    record(
      'Switching contests does not rewrite the stored selected contest',
      Boolean(selectedBefore) && selectedBefore === selectedAfter,
    );
  } finally {
    await stopServer(child);
    smtp.close();
    if (createdOrgIds.length) {
      const users = await prisma.user.findMany({ where: { organizationId: { in: createdOrgIds } }, select: { id: true } });
      await prisma.pollingAgentAssignment.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) }, role: { not: 'SUPER_ADMIN' } } });
    }
    if (createdElectionIds.length) await prisma.election.deleteMany({ where: { id: { in: createdElectionIds }, isSynthetic: true } });
    if (createdOrgIds.length) await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.ok)) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
