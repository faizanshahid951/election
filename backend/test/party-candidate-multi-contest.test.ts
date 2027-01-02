import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { isolatedSpawnEnv } from './helpers/isolated-env';
import { requireIsolatedSpawn } from './helpers/refuse-working';
import { startMockSmtp } from './helpers/mock-smtp';

requireIsolatedSpawn();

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
function startServer(port: string, multi: boolean) {
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: isolatedSpawnEnv(port, {
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_MULTI_CONTEST: multi ? 'true' : 'false',
    }),
    stdio: 'ignore',
  });
  return child;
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
  process.env.MOCK_SMTP_PORT = '2544';
  process.env.SMTP_PORT = '2544';
  process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-multi-contest-mail.jsonl';
  const smtp = await startMockSmtp(2544);
  const createdElectionIds: string[] = [];
  const createdTypeIds: string[] = [];
  const createdOrgIds: string[] = [];
  const closed = startServer('3068', false);
  const opened = startServer('3069', true);
  const closedURL = 'http://127.0.0.1:3068';
  const baseURL = 'http://127.0.0.1:3069';
  try {
    await Promise.all([waitForHealth(closedURL), waitForHealth(baseURL)]);
    const token = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const headers = { Authorization: `Bearer ${token}` };
    const national = await catalogType(prisma, 'National Assembly');
    const provincial = await catalogType(prisma, 'Provincial Assembly');
    const election = await axios.post(`${baseURL}/elections`, {
      title: `Multi Candidate ${suffix}`,
      code: `ELM${suffix}`,
      typeIds: [national.id, provincial.id],
      date: '2026-12-01',
      isSynthetic: true,
    }, { headers });
    createdElectionIds.push(election.data.id);
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    const nationalSeat = await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id, code: `NA-${suffix}`, name: 'National Halqa', electionTypeId: national.id,
      province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers });
    const provincialSeat = await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id, code: `PP-${suffix}`, name: 'Provincial Halqa', electionTypeId: provincial.id,
      province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers });
    const multiNationalSeat = await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id, code: `NA-M${suffix}`, name: 'Second National Halqa', electionTypeId: national.id,
      province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers });
    const other = await axios.post(`${baseURL}/elections`, {
      title: `Other Election ${suffix}`,
      code: `ELO${suffix}`,
      typeIds: [national.id],
      date: '2026-12-01',
      isSynthetic: true,
    }, { headers });
    createdElectionIds.push(other.data.id);
    await axios.patch(`${baseURL}/elections/${other.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    const foreignSeat = await axios.post(`${baseURL}/constituencies`, {
      electionId: other.data.id, code: `NA-X${suffix}`, name: 'Other Halqa', electionTypeId: national.id,
      province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers });
    const party = await axios.post(`${baseURL}/admin/parties`, {
      code: `M${suffix}`, name: `Multi Party ${suffix}`, adminFullName: 'Multi Admin', adminEmail: `multi_${suffix}@party.pk`,
    }, { headers });
    createdOrgIds.push(party.data.organization.id);
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    const closedAdmin = { Authorization: `Bearer ${await login(closedURL, `multi_${suffix}@party.pk`, 'Password123!Secure')}` };
    const constituencies = [
      { constituencyId: multiNationalSeat.data.id, electionTypeId: national.id },
      { constituencyId: provincialSeat.data.id, electionTypeId: provincial.id },
    ];
    const hidden = await axios.post(`${closedURL}/party/candidates`, {
      fullName: `Hidden ${suffix}`,
      email: `hidden_${suffix}@party.pk`,
      electionId: election.data.id,
      constituencies,
    }, { headers: closedAdmin, validateStatus: () => true });
    const hiddenUser = await prisma.user.findUnique({ where: { email: `hidden_${suffix}@party.pk` } });
    record('Multiple constituencies stay unavailable without the phase flag', hidden.status === 403 && !hiddenUser, `${hidden.status}`);
    const admin = { Authorization: `Bearer ${await login(baseURL, `multi_${suffix}@party.pk`, 'Password123!Secure')}` };

    const single = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Single ${suffix}`,
      email: `single_${suffix}@party.pk`,
      electionId: election.data.id,
      electionTypeId: national.id,
      constituencyId: nationalSeat.data.id,
    }, { headers: admin, validateStatus: () => true });
    const singleProfile = single.data?.candidate?.profileId
      ? await prisma.candidateProfile.findUnique({
          where: { id: single.data.candidate.profileId },
          include: { contestRegistrations: true, user: { include: { accountSetupTokens: true } } },
        })
      : null;
    const singleBallots = singleProfile
      ? await prisma.contestCandidate.count({ where: { candidateProfileId: singleProfile.id, managedByOrganizationId: party.data.organization.id } })
      : 0;
    const singleMail = singleProfile
      ? await prisma.auditLog.count({ where: { entityId: singleProfile.userId, action: 'CANDIDATE_WELCOME_EMAIL' } })
      : 0;
    record(
      'A single constituency still creates one account, registration, ballot row and email',
      single.status < 300 &&
        singleProfile?.assignedContestId === single.data.candidate.assignedContestId &&
        singleProfile.contestRegistrations.length === 1 &&
        singleProfile.contestRegistrations[0].contestId === singleProfile.assignedContestId &&
        singleProfile.user.accountSetupTokens.length === 1 &&
        singleBallots === 1 &&
        singleMail === 1,
      `${single.status} ${JSON.stringify(single.data)}`,
    );

    const mismatched = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Mismatch ${suffix}`,
      email: `mismatch_${suffix}@party.pk`,
      electionId: election.data.id,
      constituencies: [
        { constituencyId: nationalSeat.data.id, electionTypeId: provincial.id },
        { constituencyId: provincialSeat.data.id, electionTypeId: provincial.id },
      ],
    }, { headers: admin, validateStatus: () => true });
    record(
      'A constituency from another election type is rejected without an account',
      mismatched.status === 400 && !(await prisma.user.findUnique({ where: { email: `mismatch_${suffix}@party.pk` } })),
      `${mismatched.status}`,
    );
    const foreign = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Foreign ${suffix}`,
      email: `foreign_${suffix}@party.pk`,
      electionId: election.data.id,
      constituencies: [
        ...constituencies,
        { constituencyId: foreignSeat.data.id, electionTypeId: national.id },
      ],
    }, { headers: admin, validateStatus: () => true });
    record(
      'A constituency outside the election is rejected without an account',
      foreign.status === 400 && !(await prisma.user.findUnique({ where: { email: `foreign_${suffix}@party.pk` } })),
      `${foreign.status}`,
    );
    const duplicated = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Duplicate Seats ${suffix}`,
      email: `dupeseat_${suffix}@party.pk`,
      electionId: election.data.id,
      constituencies: [constituencies[0], constituencies[0]],
    }, { headers: admin, validateStatus: () => true });
    record('The same constituency cannot be registered twice', duplicated.status === 400, `${duplicated.status}`);

    const created = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Several ${suffix}`,
      email: `several_${suffix}@party.pk`,
      electionId: election.data.id,
      constituencies,
    }, { headers: admin, validateStatus: () => true });
    const profile = created.data?.candidate?.profileId
      ? await prisma.candidateProfile.findUnique({
          where: { id: created.data.candidate.profileId },
          include: { contestRegistrations: true, user: { include: { accountSetupTokens: true } } },
        })
      : null;
    const ballots = profile
      ? await prisma.contestCandidate.count({ where: { candidateProfileId: profile.id, affiliation: 'OWN_PARTY', managedByOrganizationId: party.data.organization.id } })
      : 0;
    const welcome = profile
      ? await prisma.auditLog.count({ where: { entityId: profile.userId, action: 'CANDIDATE_WELCOME_EMAIL' } })
      : 0;
    const registeredIds = new Set(profile?.contestRegistrations.map((row) => row.contestId));
    record(
      'Several constituencies create one account, one token, one email and one registration per contest',
      created.status < 300 &&
        profile?.assignedContestId === created.data.candidate.assignedContestId &&
        profile.contestRegistrations.length === 2 &&
        registeredIds.has(profile.assignedContestId || '') &&
        created.data.candidate.contestIds.length === 2 &&
        profile.user.accountSetupTokens.length === 1 &&
        ballots === 2 &&
        welcome === 1,
      `${created.status}`,
    );

    const extra = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Several ${suffix}`,
      email: `several_${suffix}@party.pk`,
      electionId: election.data.id,
      constituencies,
    }, { headers: admin, validateStatus: () => true });
    const stillOne = await prisma.user.count({ where: { email: `several_${suffix}@party.pk` } });
    record('An existing candidate cannot gain more constituencies', extra.status === 400 && stillOne === 1, `${extra.status}`);

    await forceActivateUser(prisma, created.data.candidate.userId, 'Password123!Secure');
    const raced = await Promise.all([
      axios.post(`${baseURL}/party/candidates`, {
        fullName: `Race A ${suffix}`, email: `race_a_${suffix}@party.pk`, electionId: election.data.id,
        electionTypeId: national.id, constituencyId: nationalSeat.data.id,
      }, { headers: admin, validateStatus: () => true }),
      axios.post(`${baseURL}/party/candidates`, {
        fullName: `Race B ${suffix}`, email: `race_b_${suffix}@party.pk`, electionId: election.data.id,
        electionTypeId: national.id, constituencyId: nationalSeat.data.id,
      }, { headers: admin, validateStatus: () => true }),
    ]);
    const raceUsers = await prisma.user.count({ where: { email: { in: [`race_a_${suffix}@party.pk`, `race_b_${suffix}@party.pk`] } } });
    record(
      'Concurrent requests cannot add another active candidate to an occupied contest',
      raced.every((row) => row.status === 409) && raceUsers === 0,
      raced.map((row) => row.status).join(','),
    );
  } finally {
    await Promise.all([stopServer(closed), stopServer(opened)]);
    smtp.close();
    if (createdOrgIds.length) {
      const users = await prisma.user.findMany({ where: { organizationId: { in: createdOrgIds } }, select: { id: true } });
      const userIds = users.map((user) => user.id);
      await prisma.user.deleteMany({ where: { id: { in: userIds }, role: { not: 'SUPER_ADMIN' } } });
    }
    if (createdElectionIds.length) await prisma.election.deleteMany({ where: { id: { in: createdElectionIds }, isSynthetic: true } });
    if (createdOrgIds.length) await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    if (createdTypeIds.length) {
      await prisma.electionTypeCatalog.deleteMany({ where: { id: { in: createdTypeIds }, elections: { none: {} }, constituencies: { none: {} } } });
    }
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.ok)) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
