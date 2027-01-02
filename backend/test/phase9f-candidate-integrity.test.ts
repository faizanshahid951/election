import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { isolatedSpawnEnv } from './helpers/isolated-env';
import { requireIsolatedSpawn } from './helpers/refuse-working';
import { startMockSmtp } from './helpers/mock-smtp';

const WORKING_DATABASE = 'election_command_dev';
const ISOLATED_DATABASE = 'election_command_phase9f';

requireIsolatedSpawn();
if (!process.env.DATABASE_URL?.includes(ISOLATED_DATABASE) || process.env.DATABASE_URL.includes(WORKING_DATABASE)) {
  throw new Error(`These tests require ${ISOLATED_DATABASE}.`);
}

const prisma = new PrismaClient();
const results: { name: string; ok: boolean }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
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

async function main() {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const before = await workingFingerprint();
  const suffix = Date.now().toString().slice(-6);
  process.env.MOCK_SMTP_PORT = '2547';
  process.env.SMTP_PORT = '2547';
  process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-phase9f-mail.jsonl';
  const smtp = await startMockSmtp(2547);
  const open = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: isolatedSpawnEnv('3031', {
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_MULTI_CONTEST: 'true',
    }),
    stdio: 'ignore',
  });
  const closed = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: isolatedSpawnEnv('3032', {
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_MULTI_CONTEST: 'false',
    }),
    stdio: 'ignore',
  });
  const baseURL = 'http://127.0.0.1:3031';
  const closedURL = 'http://127.0.0.1:3032';
  try {
    await Promise.all([waitForHealth(baseURL), waitForHealth(closedURL)]);
    const superToken = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const headers = { Authorization: `Bearer ${superToken}` };
    const national = await catalogType(prisma, 'National Assembly');
    const provincial = await catalogType(prisma, 'Provincial Assembly');
    const election = (await axios.post(`${baseURL}/elections`, {
      title: `Phase 9F ${suffix}`, code: `E9F${suffix}`, typeIds: [national.id, provincial.id], date: '2026-12-01', isSynthetic: true,
    }, { headers })).data;
    await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'SCHEDULED' }, { headers });
    const other = (await axios.post(`${baseURL}/elections`, {
      title: `Phase 9F Other ${suffix}`, code: `E9FO${suffix}`, typeIds: [national.id], date: '2026-12-01', isSynthetic: true,
    }, { headers })).data;
    await axios.patch(`${baseURL}/elections/${other.id}/status`, { status: 'SCHEDULED' }, { headers });
    const seat = async (electionId: string, code: string, name: string, typeId: string) => (await axios.post(`${baseURL}/constituencies`, {
      electionId, code, name, electionTypeId: typeId, province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers })).data;
    const nationalSeat = await seat(election.id, `NA-${suffix}`, 'National Halqa', national.id);
    const provincialSeat = await seat(election.id, `PP-${suffix}`, 'Provincial Halqa', provincial.id);
    const extraSeat = await seat(election.id, `NA-E${suffix}`, 'Extra Halqa', national.id);
    const freeSeat = await seat(election.id, `NA-N${suffix}`, 'Free Halqa', national.id);
    const occupiedSeat = await seat(election.id, `NA-C${suffix}`, 'Occupied Halqa', national.id);
    const foreignSeat = await seat(other.id, `NA-F${suffix}`, 'Foreign Halqa', national.id);
    const contestFor = async (constituencyId: string) => (await prisma.electionContest.findFirstOrThrow({ where: { constituencyId } })).id;
    const nationalId = await contestFor(nationalSeat.id);
    const provincialId = await contestFor(provincialSeat.id);
    const extraId = await contestFor(extraSeat.id);
    const freeId = await contestFor(freeSeat.id);
    const occupiedId = await contestFor(occupiedSeat.id);
    const foreignId = await contestFor(foreignSeat.id);

    const partyA = (await axios.post(`${baseURL}/admin/parties`, {
      code: `F9A${suffix}`, name: `Phase 9F A ${suffix}`, adminFullName: 'Admin A', adminEmail: `p9f_a_${suffix}@party.pk`,
    }, { headers })).data;
    const partyB = (await axios.post(`${baseURL}/admin/parties`, {
      code: `F9B${suffix}`, name: `Phase 9F B ${suffix}`, adminFullName: 'Admin B', adminEmail: `p9f_b_${suffix}@party.pk`,
    }, { headers })).data;
    await forceActivateUser(prisma, partyA.partyAdmin.id, 'Password123!Secure');
    await forceActivateUser(prisma, partyB.partyAdmin.id, 'Password123!Secure');
    const adminA = { Authorization: `Bearer ${await login(baseURL, `p9f_a_${suffix}@party.pk`, 'Password123!Secure')}` };
    const adminB = { Authorization: `Bearer ${await login(baseURL, `p9f_b_${suffix}@party.pk`, 'Password123!Secure')}` };

    const single = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Single ${suffix}`, email: `single_${suffix}@party.pk`, electionId: election.id,
      electionTypeId: national.id, constituencyId: nationalSeat.id,
    }, { headers: adminA, validateStatus: () => true });
    if (single.status >= 300 || !single.data?.candidate?.userId) {
      throw new Error(`Single candidate create failed: ${single.status} ${JSON.stringify(single.data?.message || single.data)}`);
    }
    await forceActivateUser(prisma, single.data.candidate.userId, 'Password123!Secure');
    const singleToken = await login(baseURL, `single_${suffix}@party.pk`, 'Password123!Secure');
    const singleSeats = await axios.get(`${baseURL}/constituencies?electionId=${election.id}`, { headers: { Authorization: `Bearer ${singleToken}` } });
    const singleCodes = (singleSeats.data.items || []).map((row: { code: string }) => row.code);
    record(
      'A candidate registered in one constituency sees only that registry seat',
      single.status < 300 && singleCodes.includes(`NA-${suffix}`) && !singleCodes.includes(`PP-${suffix}`),
      singleCodes.join(','),
    );

    const multi = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Multi ${suffix}`, email: `multi_${suffix}@party.pk`, electionId: election.id,
      constituencies: [
        { constituencyId: provincialSeat.id, electionTypeId: provincial.id },
        { constituencyId: extraSeat.id, electionTypeId: national.id },
      ],
    }, { headers: adminA, validateStatus: () => true });
    await forceActivateUser(prisma, multi.data.candidate.userId, 'Password123!Secure');
    const multiUserId = multi.data.candidate.userId as string;
    const multiProfileId = multi.data.candidate.profileId as string;
    const selectedBefore = (await prisma.candidateProfile.findUniqueOrThrow({ where: { id: multiProfileId } })).assignedContestId;
    await prisma.candidateProfile.update({ where: { id: multiProfileId }, data: { assignedContestId: provincialId } });
    const multiToken = await login(baseURL, `multi_${suffix}@party.pk`, 'Password123!Secure');
    const multiHeaders = { Authorization: `Bearer ${multiToken}` };
    const elections = await axios.get(`${baseURL}/elections`, { headers: multiHeaders });
    const seats = await axios.get(`${baseURL}/constituencies?electionId=${election.id}`, { headers: multiHeaders });
    const contests = await axios.get(`${baseURL}/contests?electionId=${election.id}`, { headers: multiHeaders });
    const otherElection = await axios.get(`${baseURL}/elections/${other.id}`, { headers: multiHeaders, validateStatus: () => true });
    const foreignContest = await axios.get(`${baseURL}/contests/${foreignId}`, { headers: multiHeaders, validateStatus: () => true });
    const seatCodes = (seats.data.items || []).map((row: { code: string }) => row.code);
    const contestIds = (contests.data.items || []).map((row: { id: string }) => row.id);
    record(
      'A multi-contest candidate keeps registry access after the selected contest changes',
      elections.status === 200 &&
        (elections.data.items || []).some((row: { id: string }) => row.id === election.id) &&
        seatCodes.includes(`PP-${suffix}`) && seatCodes.includes(`NA-E${suffix}`) &&
        contestIds.includes(provincialId) && contestIds.includes(extraId) &&
        otherElection.status === 404 && foreignContest.status === 404,
      `seats=${seatCodes.join(',')} other=${otherElection.status} foreign=${foreignContest.status} selectedBefore=${selectedBefore}`,
    );

    const otherParty = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Other ${suffix}`, email: `other_${suffix}@party.pk`, electionId: election.id,
      electionTypeId: national.id, constituencyId: occupiedSeat.id,
    }, { headers: adminB, validateStatus: () => true });
    await forceActivateUser(prisma, otherParty.data.candidate.userId, 'Password123!Secure');
    const otherToken = await login(baseURL, `other_${suffix}@party.pk`, 'Password123!Secure');
    const otherSeats = await axios.get(`${baseURL}/constituencies?electionId=${election.id}`, { headers: { Authorization: `Bearer ${otherToken}` } });
    const otherCodes = (otherSeats.data.items || []).map((row: { code: string }) => row.code);
    record(
      'Cross-party registry access stays isolated',
      otherCodes.includes(`NA-C${suffix}`) && !otherCodes.includes(`PP-${suffix}`) && !otherCodes.includes(`NA-E${suffix}`),
      otherCodes.join(','),
    );

    const dangling = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Dangling ${suffix}`, email: `dangling_${suffix}@party.pk`, electionId: election.id,
      electionTypeId: national.id, constituencyId: extraSeat.id,
    }, { headers: adminB, validateStatus: () => true });
    const danglingProfile = dangling.data?.candidate?.profileId as string | undefined;
    if (danglingProfile) {
      await prisma.candidateContestRegistration.deleteMany({ where: { candidateProfileId: danglingProfile } });
      await prisma.candidateProfile.update({ where: { id: danglingProfile }, data: { assignedContestId: extraId } });
    }
    await forceActivateUser(prisma, dangling.data.candidate.userId, 'Password123!Secure');
    const danglingToken = await login(baseURL, `dangling_${suffix}@party.pk`, 'Password123!Secure');
    const danglingSeats = await axios.get(`${baseURL}/constituencies?electionId=${election.id}`, {
      headers: { Authorization: `Bearer ${danglingToken}` }, validateStatus: () => true,
    });
    const danglingCodes = (danglingSeats.data.items || []).map((row: { code: string }) => row.code);
    const danglingContest = await axios.get(`${baseURL}/contests/${extraId}`, {
      headers: { Authorization: `Bearer ${danglingToken}` }, validateStatus: () => true,
    });
    record(
      'A dangling selected-contest pointer does not grant registry access',
      dangling.status < 300 && !danglingCodes.includes(`NA-E${suffix}`) && danglingContest.status === 404,
      `create=${dangling.status} codes=${danglingCodes.join(',')} contest=${danglingContest.status}`,
    );

    const updateDangling = await axios.patch(`${baseURL}/party/candidates/${dangling.data.candidate.userId}`, {
      fullName: `Dangling ${suffix}`,
      electionId: election.id,
      constituencies: [{ constituencyId: extraSeat.id, electionTypeId: national.id }],
    }, { headers: adminB, validateStatus: () => true });
    const danglingRegs = danglingProfile
      ? await prisma.candidateContestRegistration.findMany({ where: { candidateProfileId: danglingProfile } })
      : [];
    const danglingBallots = danglingProfile
      ? await prisma.contestCandidate.count({ where: { candidateProfileId: danglingProfile, contestId: extraId } })
      : 0;
    record(
      'Updating a candidate with a dangling pointer registers only the requested contest',
      updateDangling.status < 300 && danglingRegs.length === 1 && danglingRegs[0].contestId === extraId && danglingBallots === 1,
      `update=${updateDangling.status} regs=${danglingRegs.length} ballots=${danglingBallots}`,
    );

    const assigned = await axios.post(`${baseURL}/party/candidates/assign`, {
      userId: multiUserId, electionId: election.id, electionTypeId: national.id, constituencyId: nationalSeat.id,
    }, { headers: adminA, validateStatus: () => true });
    record('An occupied constituency cannot be assigned to another candidate in the same party', assigned.status === 409, `${assigned.status}`);

    const added = await axios.patch(`${baseURL}/party/candidates/${multiUserId}`, {
      fullName: `Multi ${suffix}`,
      electionId: election.id,
      constituencies: [
        { constituencyId: provincialSeat.id, electionTypeId: provincial.id },
        { constituencyId: extraSeat.id, electionTypeId: national.id },
        { constituencyId: freeSeat.id, electionTypeId: national.id },
      ],
    }, { headers: adminA, validateStatus: () => true });
    const afterAdd = await prisma.candidateContestRegistration.findMany({ where: { candidateProfileId: multiProfileId } });
    const selectedAfterAdd = (await prisma.candidateProfile.findUniqueOrThrow({ where: { id: multiProfileId } })).assignedContestId;
    record(
      'Adding another constituency preserves existing registrations and the selected pointer',
      added.status < 300 && afterAdd.length === 3 && selectedAfterAdd === provincialId,
      `add=${added.status} regs=${afterAdd.length} selected=${selectedAfterAdd === provincialId}`,
    );

    const repeated = await axios.post(`${baseURL}/party/candidates/assign`, {
      userId: multiUserId, electionId: election.id, electionTypeId: provincial.id, constituencyId: provincialSeat.id,
    }, { headers: adminA, validateStatus: () => true });
    const afterRepeat = await prisma.candidateContestRegistration.count({ where: { candidateProfileId: multiProfileId } });
    record(
      'Repeating the same assignment keeps one registration per contest',
      repeated.status < 300 && afterRepeat === 3,
      `repeat=${repeated.status} regs=${afterRepeat}`,
    );

    const beforeRollback = await prisma.candidateContestRegistration.count({ where: { candidateProfileId: multiProfileId } });
    const rollback = await axios.patch(`${baseURL}/party/candidates/${multiUserId}`, {
      fullName: `Multi ${suffix}`,
      electionId: election.id,
      constituencies: [
        { constituencyId: provincialSeat.id, electionTypeId: provincial.id },
        { constituencyId: nationalSeat.id, electionTypeId: national.id },
      ],
    }, { headers: adminA, validateStatus: () => true });
    const afterRollback = await prisma.candidateContestRegistration.count({ where: { candidateProfileId: multiProfileId } });
    const selectedAfterRollback = (await prisma.candidateProfile.findUniqueOrThrow({ where: { id: multiProfileId } })).assignedContestId;
    record(
      'A failed constituency update rolls back registration and pointer changes',
      rollback.status >= 400 && afterRollback === beforeRollback && selectedAfterRollback === provincialId,
      `status=${rollback.status} regs=${afterRollback} selected=${selectedAfterRollback === provincialId}`,
    );

    const closedAdmin = { Authorization: `Bearer ${await login(closedURL, `p9f_a_${suffix}@party.pk`, 'Password123!Secure')}` };
    const closedAssign = await axios.post(`${closedURL}/party/candidates/assign`, {
      userId: multiUserId, electionId: election.id, electionTypeId: national.id, constituencyId: nationalSeat.id,
    }, { headers: closedAdmin, validateStatus: () => true });
    record('Multi-contest disabled refuses another constituency', closedAssign.status === 403, `${closedAssign.status}`);
  } finally {
    await Promise.all([stopServer(open), stopServer(closed)]);
    smtp.close();
    await prisma.$disconnect();
    const after = await workingFingerprint();
    const unchanged = before.users === after.users && before.elections === after.elections && before.submissions === after.submissions && before.orgs === after.orgs;
    record('Working database fingerprint is unchanged', unchanged, `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
    const failed = results.filter((row) => !row.ok);
    console.log(`Phase 9F candidate integrity: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
