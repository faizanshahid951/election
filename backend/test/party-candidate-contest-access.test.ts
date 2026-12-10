import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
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

async function main() {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-6);
  const createdElectionIds: string[] = [];
  const createdOrgIds: string[] = [];
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: '3070',
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_MULTI_CONTEST: 'true',
    },
    stdio: 'ignore',
  });
  const baseURL = 'http://127.0.0.1:3070';
  try {
    await waitForHealth(baseURL);
    const token = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const headers = { Authorization: `Bearer ${token}` };
    const national = await catalogType(prisma, 'National Assembly');
    const provincial = await catalogType(prisma, 'Provincial Assembly');
    const election = await axios.post(`${baseURL}/elections`, {
      title: `Access Election ${suffix}`, code: `ELA${suffix}`, typeIds: [national.id, provincial.id], date: '2026-12-01', isSynthetic: true,
    }, { headers });
    createdElectionIds.push(election.data.id);
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    const seat = async (code: string, name: string, typeId: string) => (await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id, code, name, electionTypeId: typeId, province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers })).data;
    const nationalSeat = await seat(`NA-A${suffix}`, 'National Halqa', national.id);
    const provincialSeat = await seat(`PP-A${suffix}`, 'Provincial Halqa', provincial.id);
    const outsideSeat = await seat(`NA-B${suffix}`, 'Outside Halqa', national.id);
    const emptySeat = await seat(`PP-B${suffix}`, 'Empty Halqa', provincial.id);
    const contests = await prisma.electionContest.findMany({
      where: { constituencyId: { in: [nationalSeat.id, provincialSeat.id, outsideSeat.id, emptySeat.id] } },
      select: { id: true, constituencyId: true },
    });
    const contestFor = (constituencyId: string) => contests.find((row) => row.constituencyId === constituencyId)!.id;
    const party = async (code: string, name: string, email: string) => {
      const created = await axios.post(`${baseURL}/admin/parties`, {
        code, name, adminFullName: name, adminEmail: email,
      }, { headers });
      createdOrgIds.push(created.data.organization.id);
      await forceActivateUser(prisma, created.data.partyAdmin.id, 'Password123!Secure');
      return created.data;
    };
    const partyA = await party(`A${suffix}`, `Access Party A ${suffix}`, `access_a_${suffix}@party.pk`);
    const partyB = await party(`B${suffix}`, `Access Party B ${suffix}`, `access_b_${suffix}@party.pk`);
    const adminA = { Authorization: `Bearer ${await login(baseURL, `access_a_${suffix}@party.pk`, 'Password123!Secure')}` };
    const multi = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Multi ${suffix}`,
      email: `multi_access_${suffix}@party.pk`,
      electionId: election.data.id,
      constituencies: [
        { constituencyId: nationalSeat.id, electionTypeId: national.id },
        { constituencyId: provincialSeat.id, electionTypeId: provincial.id },
      ],
    }, { headers: adminA });
    await forceActivateUser(prisma, multi.data.candidate.userId, 'Password123!Secure');
    const multiToken = await login(baseURL, `multi_access_${suffix}@party.pk`, 'Password123!Secure');
    const multiAuth = { Authorization: `Bearer ${multiToken}` };
    const visible = await axios.get(`${baseURL}/polling/contests`, { headers: multiAuth });
    const visibleIds = new Set((visible.data || []).map((row: { id: string }) => row.id));
    record(
      'A multi-constituency candidate sees only registered contests',
      visible.status === 200 && visibleIds.has(contestFor(nationalSeat.id)) && visibleIds.has(contestFor(provincialSeat.id)) && !visibleIds.has(contestFor(outsideSeat.id)),
      `${visible.status} ${visibleIds.size}`,
    );
    const nationalSummary = await axios.get(`${baseURL}/results/contests/${contestFor(nationalSeat.id)}/summary`, { headers: multiAuth, validateStatus: () => true });
    const provincialSummary = await axios.get(`${baseURL}/results/contests/${contestFor(provincialSeat.id)}/summary`, { headers: multiAuth, validateStatus: () => true });
    const outsideSummary = await axios.get(`${baseURL}/results/contests/${contestFor(outsideSeat.id)}/summary`, { headers: multiAuth, validateStatus: () => true });
    const outsideWorkspace = await axios.get(`${baseURL}/polling/contests/${contestFor(outsideSeat.id)}`, { headers: multiAuth, validateStatus: () => true });
    record(
      'Registered contests are readable and an unregistered contest is hidden',
      nationalSummary.status < 300 && provincialSummary.status < 300 && outsideSummary.status === 404 && outsideWorkspace.status === 404,
      `${nationalSummary.status},${provincialSummary.status},${outsideSummary.status},${outsideWorkspace.status}`,
    );

    const before = await prisma.candidateProfile.findUnique({
      where: { id: multi.data.candidate.profileId },
      include: { contestRegistrations: true },
    });
    const reassignment = await axios.patch(`${baseURL}/candidates/${multi.data.candidate.profileId}/assignment`, {
      contestId: contestFor(outsideSeat.id),
    }, { headers: adminA, validateStatus: () => true });
    const after = await prisma.candidateProfile.findUnique({
      where: { id: multi.data.candidate.profileId },
      include: { contestRegistrations: true },
    });
    record(
      'Reassignment cannot add or replace contest registrations',
      reassignment.status === 403 &&
        before?.assignedContestId === after?.assignedContestId &&
        before?.contestRegistrations.length === 2 &&
        after?.contestRegistrations.length === 2,
      `${reassignment.status}`,
    );

    const adminB = { Authorization: `Bearer ${await login(baseURL, `access_b_${suffix}@party.pk`, 'Password123!Secure')}` };
    const other = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Other ${suffix}`,
      email: `other_access_${suffix}@party.pk`,
      electionId: election.data.id,
      electionTypeId: national.id,
      constituencyId: outsideSeat.id,
    }, { headers: adminB });
    await forceActivateUser(prisma, other.data.candidate.userId, 'Password123!Secure');
    const otherAuth = { Authorization: `Bearer ${await login(baseURL, `other_access_${suffix}@party.pk`, 'Password123!Secure')}` };
    const ownSummary = await axios.get(`${baseURL}/results/contests/${contestFor(outsideSeat.id)}/summary`, { headers: otherAuth, validateStatus: () => true });
    const crossSummary = await axios.get(`${baseURL}/results/contests/${contestFor(nationalSeat.id)}/summary`, { headers: otherAuth, validateStatus: () => true });
    const crossList = await axios.get(`${baseURL}/polling/contests`, { headers: otherAuth });
    const crossIds = new Set((crossList.data || []).map((row: { id: string }) => row.id));
    record(
      'A single-constituency candidate is isolated from another party contest',
      ownSummary.status < 300 && crossSummary.status === 404 && crossIds.has(contestFor(outsideSeat.id)) && !crossIds.has(contestFor(nationalSeat.id)),
      `${ownSummary.status},${crossSummary.status}`,
    );

    const agentUser = await prisma.user.create({
      data: {
        email: `agent_access_${suffix}@party.pk`,
        fullName: `Agent ${suffix}`,
        passwordHash: 'pending',
        role: 'POLLING_AGENT',
        status: 'INVITED',
        organizationId: partyA.organization.id,
      },
    });
    await prisma.pollingAgentAssignment.create({
      data: {
        userId: agentUser.id,
        organizationId: partyA.organization.id,
        contestId: contestFor(nationalSeat.id),
        pollingStationId: (await prisma.pollingStation.create({
          data: {
            constituencyId: nationalSeat.id,
            stationNumber: `PS-${suffix}`,
            name: `Station ${suffix}`,
            province: 'Punjab',
            district: 'Lahore',
            area: 'Model Town',
            fullAddress: 'Model Town',
            registeredVoters: 100,
          },
        })).id,
        assignedByUserId: multi.data.candidate.userId,
        status: 'ACTIVE',
      },
    });
    await forceActivateUser(prisma, agentUser.id, 'Password123!Secure');
    const agentAuth = { Authorization: `Bearer ${await login(baseURL, `agent_access_${suffix}@party.pk`, 'Password123!Secure')}` };
    const agentContests = await axios.get(`${baseURL}/polling/contests`, { headers: agentAuth, validateStatus: () => true });
    const agentIds = new Set((agentContests.data || []).map((row: { id: string }) => row.id));
    record(
      'A polling agent still sees only the assigned contest',
      agentContests.status === 200 && agentIds.has(contestFor(nationalSeat.id)) && !agentIds.has(contestFor(provincialSeat.id)),
      `${agentContests.status} ${agentIds.size}`,
    );

    const raced = await Promise.all([
      axios.post(`${baseURL}/party/candidates`, {
        fullName: `Race A ${suffix}`, email: `race_access_a_${suffix}@party.pk`, electionId: election.data.id,
        electionTypeId: provincial.id, constituencyId: emptySeat.id,
      }, { headers: adminA, validateStatus: () => true }),
      axios.post(`${baseURL}/party/candidates`, {
        fullName: `Race B ${suffix}`, email: `race_access_b_${suffix}@party.pk`, electionId: election.data.id,
        electionTypeId: provincial.id, constituencyId: emptySeat.id,
      }, { headers: adminA, validateStatus: () => true }),
    ]);
    const raceEmails = [`race_access_a_${suffix}@party.pk`, `race_access_b_${suffix}@party.pk`];
    const raceUsers = await prisma.user.findMany({ where: { email: { in: raceEmails } }, select: { id: true, status: true, organizationId: true } });
    const winner = raceUsers[0];
    if (winner) await forceActivateUser(prisma, winner.id, 'Password123!Secure');
    const blocked = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Race C ${suffix}`, email: `race_access_c_${suffix}@party.pk`, electionId: election.data.id,
      electionTypeId: provincial.id, constituencyId: emptySeat.id,
    }, { headers: adminA, validateStatus: () => true });
    record(
      'Simultaneous creation on an empty contest keeps one invited candidate and blocks the other',
      raced.filter((row) => row.status === 201).length === 1 &&
        raced.filter((row) => row.status === 409).length === 1 &&
        raceUsers.length === 1 &&
        raceUsers.every((row) => row.organizationId === partyA.organization.id) &&
        blocked.status === 409,
      `${raced.map((row) => row.status).join(',')} then ${blocked.status}`,
    );
  } finally {
    await stopServer(child);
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
  const response = (error as { response?: { status?: number; data?: unknown } }).response;
  console.error(response ? `${response.status} ${JSON.stringify(response.data)}` : (error instanceof Error ? error.message : error));
  process.exit(1);
});
