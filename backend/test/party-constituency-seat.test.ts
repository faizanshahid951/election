import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AccountStatus, PrismaClient, UserRole } from '@prisma/client';
import { hashSecret } from '../src/auth/token-hash';
import { catalogType, openElection, openSeat } from './helpers/catalog';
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
const taken = 'This constituency is already assigned to another candidate from your party.';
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

async function main() {
  const password = 'Password123!Secure';
  const suffix = Date.now().toString().slice(-8);
  const port = '3021';
  const baseURL = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, PARTY_ADMIN_CREATE_CANDIDATE: 'true', CANDIDATE_MULTI_CONTEST: 'true' },
    stdio: 'ignore',
  });
  const createdOrgIds: string[] = [];
  const createdElectionIds: string[] = [];
  try {
    await waitForHealth(baseURL);
    const national = await catalogType(prisma, 'National Assembly');
    const partyA = await prisma.organization.create({
      data: { code: `SA${suffix}`, name: `Seat Party A ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const partyB = await prisma.organization.create({
      data: { code: `SB${suffix}`, name: `Seat Party B ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    createdOrgIds.push(partyA.id, partyB.id);
    const adminA = await prisma.user.create({
      data: {
        email: `seat_admin_a_${suffix}@party.pk`, fullName: 'Seat Admin A', passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN, status: AccountStatus.ACTIVE, organizationId: partyA.id,
      },
    });
    const adminB = await prisma.user.create({
      data: {
        email: `seat_admin_b_${suffix}@party.pk`, fullName: 'Seat Admin B', passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN, status: AccountStatus.ACTIVE, organizationId: partyB.id,
      },
    });
    await forceActivateUser(prisma, adminA.id, password);
    await forceActivateUser(prisma, adminB.id, password);
    const headersA = { Authorization: `Bearer ${await login(baseURL, adminA.email, password)}` };
    const headersB = { Authorization: `Bearer ${await login(baseURL, adminB.email, password)}` };
    const election = await openElection(prisma, {
      data: { code: `EL-S${suffix}`, title: `Seat Rule ${suffix}`, typeIds: [national.id], date: new Date('2026-12-01'), status: 'POLLING_ACTIVE', isSynthetic: true },
    });
    createdElectionIds.push(election.id);
    const seats = [];
    for (let index = 1; index <= 5; index += 1) {
      const seat = await openSeat(prisma, {
        data: {
          electionId: election.id, code: `NA-S${index}${suffix}`, name: `Seat ${index}`, electionTypeId: national.id,
          province: 'Punjab', district: 'Lahore', registeredVoters: 1000, isSynthetic: true,
        },
      });
      const contest = await prisma.electionContest.create({ data: { constituencyId: seat.id, contestTitle: `Seat ${index}` } });
      seats.push({ ...seat, contestId: contest.id });
    }
    const [seat1, seat2, seat3, seat4, seat5] = seats;
    const create = (headers: { Authorization: string }, name: string, email: string, seat: { id: string }, contestId?: string) => axios.post(`${baseURL}/party/candidates`, {
      fullName: name, email, electionId: election.id, electionTypeId: national.id, constituencyId: seat.id, ...(contestId ? { contestId } : {}),
    }, { headers, validateStatus: () => true });

    const votesBefore = await prisma.candidateVoteEntry.count();
    const ballotsBefore = await prisma.contestCandidate.count();
    const agentsBefore = await prisma.pollingAgentAssignment.count();
    const formsBefore = await prisma.resultSubmission.count();
    const auditsBefore = await prisma.auditLog.count();

    const invited = await create(headersA, `Invited ${suffix}`, `invited_${suffix}@party.pk`, seat1);
    const second = await create(headersA, `Second ${suffix}`, `second_${suffix}@party.pk`, seat1);
    record('An invited candidate reserves the constituency', invited.status < 300 && second.status === 409 && second.data?.message === taken, `${invited.status} ${second.status} ${second.data?.message}`);

    const pendingUser = await prisma.user.findUnique({ where: { email: `invited_${suffix}@party.pk` } });
    await prisma.user.update({ where: { id: pendingUser!.id }, data: { status: AccountStatus.PENDING_APPROVAL } });
    const whilePending = await create(headersA, `Pending Block ${suffix}`, `pending_block_${suffix}@party.pk`, seat1);
    await prisma.user.update({ where: { id: pendingUser!.id }, data: { status: AccountStatus.INVITED } });
    record('A pending candidate still reserves the constituency', whilePending.status === 409 && whilePending.data?.message === taken, whilePending.data?.message);

    const otherParty = await create(headersB, `Other Party ${suffix}`, `other_party_${suffix}@party.pk`, seat1);
    record('Another party can use the same constituency', otherParty.status < 300, `${otherParty.status}`);

    const added = await axios.patch(`${baseURL}/party/candidates/${pendingUser!.id}`, {
      fullName: `Invited ${suffix}`,
      electionId: election.id,
      constituencies: [
        { constituencyId: seat1.id, electionTypeId: national.id },
        { constituencyId: seat2.id, electionTypeId: national.id },
      ],
    }, { headers: headersA, validateStatus: () => true });
    const registrations = await prisma.candidateContestRegistration.count({ where: { candidateProfile: { userId: pendingUser!.id } } });
    const accounts = await prisma.user.count({ where: { email: `invited_${suffix}@party.pk` } });
    record('The same candidate can take another constituency without a new account', added.status < 300 && registrations === 2 && accounts === 1, `${added.status} ${registrations}`);

    const removed = await axios.patch(`${baseURL}/party/candidates/${pendingUser!.id}`, {
      fullName: `Invited ${suffix}`,
      electionId: election.id,
      constituencies: [{ constituencyId: seat2.id, electionTypeId: national.id }],
    }, { headers: headersA, validateStatus: () => true });
    const replacement = await create(headersA, `Replacement ${suffix}`, `replacement_${suffix}@party.pk`, seat1);
    record('Removing the assignment releases the constituency', removed.status < 300 && replacement.status < 300, `${removed.status} ${replacement.status}`);

    const duplicateContest = await prisma.electionContest.create({ data: { constituencyId: seat1.id, contestTitle: 'Second contest for the same seat' } });
    const throughOtherContest = await create(headersA, `Duplicate Contest ${suffix}`, `duplicate_contest_${suffix}@party.pk`, seat1, duplicateContest.id);
    record('A second contest for the same constituency is still the same seat', throughOtherContest.status === 409 && throughOtherContest.data?.message === taken, throughOtherContest.data?.message);

    const holdFile = [
      'candidate_name,email,phone,election_code,constituency_code',
      `Held Person ${suffix},,,${election.code},${seat3.code}`,
    ].join('\n');
    const holdForm = new FormData();
    holdForm.append('file', new Blob([holdFile], { type: 'text/csv' }), 'hold.csv');
    const holdPreview = await axios.post(`${baseURL}/party/candidates/import-preview`, holdForm, { headers: headersA, validateStatus: () => true });
    const holdConfirmed = await axios.post(`${baseURL}/party/candidates/imports/${holdPreview.data.id}/confirm`, {}, {
      headers: { ...headersA, 'Idempotency-Key': holdPreview.data.id }, validateStatus: () => true,
    });
    const conflictFile = [
      'candidate_name,email,phone,election_code,constituency_code',
      `Imported Rival ${suffix},rival_${suffix}@party.pk,,${election.code},${seat3.code}`,
    ].join('\n');
    const conflictForm = new FormData();
    conflictForm.append('file', new Blob([conflictFile], { type: 'text/csv' }), 'conflict.csv');
    const conflictPreview = await axios.post(`${baseURL}/party/candidates/import-preview`, conflictForm, { headers: headersA, validateStatus: () => true });
    record(
      'Import preview flags a constituency reserved by a pending invitation',
      holdConfirmed.status < 300 && conflictPreview.data?.rows?.[0]?.decision === 'error' && conflictPreview.data.rows[0].detail === taken,
      conflictPreview.data?.rows?.[0]?.detail,
    );

    const invite = await axios.post(`${baseURL}/party/candidates/invite`, {
      fullName: `Token ${suffix}`, email: `token_${suffix}@party.pk`, phone: '03001234567', contestId: seat4.contestId,
    }, { headers: headersA, validateStatus: () => true });
    const invitedSeat = await create(headersA, `After Invite ${suffix}`, `after_invite_${suffix}@party.pk`, seat4);
    const activated = await axios.post(`${baseURL}/auth/activate-candidate`, {
      token: invite.data.invitationToken, password,
    }, { validateStatus: () => true });
    const afterActivation = await create(headersA, `After Activation ${suffix}`, `after_activation_${suffix}@party.pk`, seat4);
    record(
      'A candidate invitation reserves the seat and activation keeps it',
      invite.status < 300 && invitedSeat.status === 409 && activated.status < 300 && afterActivation.status === 409,
      `${invite.status} ${invitedSeat.status} ${activated.status} ${afterActivation.status}`,
    );

    const rival = await prisma.user.create({
      data: {
        email: `legacy_${suffix}@party.pk`, fullName: `Legacy ${suffix}`, passwordHash: 'pending',
        role: UserRole.CANDIDATE, status: AccountStatus.INVITED, organizationId: partyA.id,
      },
    });
    const rivalProfile = await prisma.candidateProfile.create({
      data: { userId: rival.id, organizationId: partyA.id, assignedContestId: seat4.contestId },
    });
    await prisma.candidateContestRegistration.create({ data: { candidateProfileId: rivalProfile.id, contestId: seat4.contestId } });
    const raw = `setup-${suffix}`;
    await prisma.accountSetupToken.create({
      data: { userId: rival.id, tokenHash: hashSecret(raw), expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    const setup = await axios.post(`${baseURL}/auth/account-setup`, {
      token: raw, password, confirmPassword: password,
    }, { validateStatus: () => true });
    const stillInvited = await prisma.user.findUnique({ where: { id: rival.id }, select: { status: true } });
    record('Account activation is refused when another candidate already holds the constituency', setup.status === 409 && setup.data?.message === taken && stillInvited?.status === 'INVITED', `${setup.status} ${stillInvited?.status}`);

    const raced = await Promise.all([
      create(headersA, `Race A ${suffix}`, `race_a_${suffix}@party.pk`, seat5),
      create(headersA, `Race B ${suffix}`, `race_b_${suffix}@party.pk`, seat5),
    ]);
    record(
      'Concurrent requests leave one candidate on the constituency',
      raced.filter((row) => row.status < 300).length === 1 && raced.filter((row) => row.status === 409).length === 1,
      raced.map((row) => row.status).join(','),
    );

    const firstIndependent = await axios.post(`${baseURL}/party/contestants`, {
      contestId: seat5.contestId, displayName: `Independent One ${suffix}`, affiliation: 'INDEPENDENT',
    }, { headers: headersA, validateStatus: () => true });
    const secondIndependent = await axios.post(`${baseURL}/party/contestants`, {
      contestId: seat5.contestId, displayName: `Independent Two ${suffix}`, affiliation: 'INDEPENDENT',
    }, { headers: headersA, validateStatus: () => true });
    record('Several independent contestants can stay on one ballot list', firstIndependent.status < 300 && secondIndependent.status < 300, `${firstIndependent.status} ${secondIndependent.status}`);

    const occupied = await axios.get(`${baseURL}/party/candidates/occupied-constituencies?electionId=${election.id}`, { headers: headersA, validateStatus: () => true });
    const seat1Names = (occupied.data || []).filter((row: { constituencyId: string }) => row.constituencyId === seat1.id).map((row: { candidateName: string }) => row.candidateName);
    record('Occupied constituencies include the assigned candidate name', occupied.status === 200 && seat1Names.includes(`Replacement ${suffix}`), seat1Names.join(', '));

    record('Existing votes were not changed', (await prisma.candidateVoteEntry.count()) === votesBefore);
    record('Existing ballot rows belonging to other contests were not removed', (await prisma.contestCandidate.count()) >= ballotsBefore);
    record('Existing agent assignments were not changed', (await prisma.pollingAgentAssignment.count()) === agentsBefore);
    record('Existing Form-45 submissions were not changed', (await prisma.resultSubmission.count()) === formsBefore);
    record('Existing audit history was not deleted', (await prisma.auditLog.count()) >= auditsBefore);
  } finally {
    await new Promise<void>((resolve) => {
      if (!child.pid) return resolve();
      child.on('exit', () => resolve());
      child.kill('SIGTERM');
      setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* gone */ }
        resolve();
      }, 2000);
    });
    if (createdOrgIds.length) {
      await prisma.contestCandidate.deleteMany({ where: { managedByOrganizationId: { in: createdOrgIds } } });
      await prisma.partyConstituencyReservation.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.candidateInvitation.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.candidateImportBatch.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      const users = await prisma.user.findMany({ where: { organizationId: { in: createdOrgIds } }, select: { id: true } });
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    if (createdElectionIds.length) await prisma.election.deleteMany({ where: { id: { in: createdElectionIds }, isSynthetic: true } });
    await prisma.$disconnect();
  }
  const failed = results.filter((row) => !row.ok);
  console.log(`${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
