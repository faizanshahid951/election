import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { startMockSmtp } from './helpers/mock-smtp';

const WORKING_DATABASE = 'election_command_dev';
const ISOLATED_DATABASE = 'election_command_assign_existing';

function databaseName(connection = process.env.DATABASE_URL || '') {
  try {
    return decodeURIComponent(new URL(connection).pathname.replace(/^\//, '').split('/')[0] || '');
  } catch {
    return '';
  }
}

function assertIsolated() {
  const name = databaseName();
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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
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

async function main() {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-6);
  const createdElectionIds: string[] = [];
  const createdOrgIds: string[] = [];
  const mockPort = 2528;
  process.env.MOCK_SMTP_PORT = String(mockPort);
  process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-assign-existing-mail.jsonl';
  const smtp = await startMockSmtp(mockPort);
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: '3018',
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_MULTI_CONTEST: 'true',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(mockPort),
      SMTP_SECURE: 'false',
      SMTP_USER: '',
      SMTP_PASS: '',
      RESEND_API_KEY: '',
      RESEND_TEST_TO: '',
    },
    stdio: 'ignore',
  });
  const closed = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: '3019',
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_MULTI_CONTEST: 'false',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(mockPort),
      SMTP_SECURE: 'false',
      SMTP_USER: '',
      SMTP_PASS: '',
      RESEND_API_KEY: '',
      RESEND_TEST_TO: '',
    },
    stdio: 'ignore',
  });
  const baseURL = 'http://127.0.0.1:3018';
  const closedURL = 'http://127.0.0.1:3019';
  try {
    await Promise.all([waitForHealth(baseURL), waitForHealth(closedURL)]);
    const token = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const headers = { Authorization: `Bearer ${token}` };
    const national = await catalogType(prisma, 'National Assembly');
    const provincial = await catalogType(prisma, 'Provincial Assembly');
    const election = await axios.post(`${baseURL}/elections`, {
      title: `Assign Existing ${suffix}`,
      code: `ELAE${suffix}`,
      typeIds: [national.id, provincial.id],
      date: '2026-12-01',
      isSynthetic: true,
    }, { headers });
    createdElectionIds.push(election.data.id);
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    const seat = async (code: string, name: string, typeId: string) => (await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id, code, name, electionTypeId: typeId, province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers })).data;
    const firstSeat = await seat(`NA-AE${suffix}`, 'First Halqa', national.id);
    const secondSeat = await seat(`PP-AE${suffix}`, 'Second Halqa', provincial.id);
    const takenSeat = await seat(`NA-AT${suffix}`, 'Taken Halqa', national.id);
    const otherElection = await axios.post(`${baseURL}/elections`, {
      title: `Assign Other ${suffix}`,
      code: `ELAO${suffix}`,
      typeIds: [national.id],
      date: '2026-12-01',
      isSynthetic: true,
    }, { headers });
    createdElectionIds.push(otherElection.data.id);
    await axios.patch(`${baseURL}/elections/${otherElection.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    const foreignSeat = (await axios.post(`${baseURL}/constituencies`, {
      electionId: otherElection.data.id, code: `NA-AO${suffix}`, name: 'Other Halqa', electionTypeId: national.id,
      province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers })).data;
    const contests = await prisma.electionContest.findMany({
      where: { constituencyId: { in: [firstSeat.id, secondSeat.id, takenSeat.id, foreignSeat.id] } },
      select: { id: true, constituencyId: true },
    });
    const contestFor = (constituencyId: string) => contests.find((row) => row.constituencyId === constituencyId)!.id;
    const firstContest = contestFor(firstSeat.id);
    const secondContest = contestFor(secondSeat.id);
    const takenContest = contestFor(takenSeat.id);
    const foreignContest = contestFor(foreignSeat.id);

    const party = async (code: string, name: string, email: string) => {
      const created = await axios.post(`${baseURL}/admin/parties`, {
        code, name, adminFullName: name, adminEmail: email,
      }, { headers });
      createdOrgIds.push(created.data.organization.id);
      await forceActivateUser(prisma, created.data.partyAdmin.id, 'Password123!Secure');
      return created.data;
    };
    const partyA = await party(`AE${suffix}`, `Assign Party A ${suffix}`, `assign_a_${suffix}@party.pk`);
    const partyB = await party(`AF${suffix}`, `Assign Party B ${suffix}`, `assign_b_${suffix}@party.pk`);
    const adminA = { Authorization: `Bearer ${await login(baseURL, `assign_a_${suffix}@party.pk`, 'Password123!Secure')}` };
    const adminB = { Authorization: `Bearer ${await login(baseURL, `assign_b_${suffix}@party.pk`, 'Password123!Secure')}` };

    const created = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Assigned ${suffix}`,
      email: `assigned_${suffix}@party.pk`,
      electionId: election.data.id,
      electionTypeId: national.id,
      constituencyId: firstSeat.id,
    }, { headers: adminA, validateStatus: () => true });
    const profileId = created.data?.candidate?.profileId as string | undefined;
    const createdProfile = profileId
      ? await prisma.candidateProfile.findUnique({ where: { id: profileId }, include: { contestRegistrations: true } })
      : null;
    record(
      'Candidate creation still registers the first constituency',
      created.status < 300 && createdProfile?.contestRegistrations.length === 1 && createdProfile.contestRegistrations[0].contestId === firstContest,
      `${created.status}`,
    );
    if (!profileId || !created.data?.candidate?.userId) throw new Error('Candidate create failed');
    await forceActivateUser(prisma, created.data.candidate.userId, 'Password123!Secure');
    const candidateAuth = { Authorization: `Bearer ${await login(baseURL, `assigned_${suffix}@party.pk`, 'Password123!Secure')}` };

    const firstList = await axios.get(`${baseURL}/polling/contests`, { headers: candidateAuth });
    record(
      'A newly created candidate sees the first contest',
      firstList.status === 200 && (firstList.data || []).some((row: { id: string }) => row.id === firstContest),
      `${firstList.status}`,
    );

    const assigned = await axios.post(`${baseURL}/party/candidates/assign`, {
      userId: created.data.candidate.userId,
      electionId: election.data.id,
      electionTypeId: provincial.id,
      constituencyId: secondSeat.id,
    }, { headers: adminA, validateStatus: () => true });
    const afterAssign = await prisma.candidateProfile.findUnique({
      where: { id: profileId },
      include: { contestRegistrations: true, constituencyReservations: true },
    });
    const registered = new Set(afterAssign?.contestRegistrations.map((row) => row.contestId));
    record(
      'Assigning an existing candidate adds a second registration and keeps the first',
      assigned.status < 300 &&
        assigned.data.alreadyAssigned === false &&
        registered.has(firstContest) &&
        registered.has(secondContest) &&
        afterAssign?.contestRegistrations.length === 2 &&
        afterAssign.assignedContestId === firstContest,
      `${assigned.status} pointer=${afterAssign?.assignedContestId} regs=${afterAssign?.contestRegistrations.length}`,
    );

    const bothList = await axios.get(`${baseURL}/polling/contests`, { headers: candidateAuth });
    const visible = new Set((bothList.data || []).map((row: { id: string }) => row.id));
    const firstSummary = await axios.get(`${baseURL}/results/contests/${firstContest}/summary`, { headers: candidateAuth, validateStatus: () => true });
    const secondSummary = await axios.get(`${baseURL}/results/contests/${secondContest}/summary`, { headers: candidateAuth, validateStatus: () => true });
    record(
      'Candidate contest list and contest reads include both constituencies',
      bothList.status === 200 && visible.has(firstContest) && visible.has(secondContest) && firstSummary.status < 300 && secondSummary.status < 300,
      `${bothList.status} ${visible.size} ${firstSummary.status},${secondSummary.status}`,
    );

    const ballot = async (contestId: string) => axios.post(`${baseURL}/party/contestants`, {
      contestId,
      displayName: `Assigned ${suffix}`,
      affiliation: 'OWN_PARTY',
      candidateProfileId: profileId,
    }, { headers: adminA, validateStatus: () => true });
    const firstBallot = await ballot(firstContest);
    const secondBallot = await ballot(secondContest);
    const ballotRows = await prisma.contestCandidate.count({
      where: { candidateProfileId: profileId, contestId: { in: [firstContest, secondContest] } },
    });
    record(
      'Both eligible contests support own-party ballot registration',
      firstBallot.status !== 403 && secondBallot.status !== 403 && ballotRows === 2,
      `${firstBallot.status},${secondBallot.status} rows=${ballotRows}`,
    );

    const switched = await axios.get(`${baseURL}/results/party-reported/candidate?contestId=${secondContest}`, {
      headers: candidateAuth,
      validateStatus: () => true,
    });
    record(
      'Candidate can switch to the newly assigned contest',
      switched.status < 300 && switched.data.contestId === secondContest,
      `${switched.status}`,
    );

    const duplicate = await axios.post(`${baseURL}/party/candidates/assign`, {
      email: `assigned_${suffix}@party.pk`,
      electionId: election.data.id,
      contestId: secondContest,
    }, { headers: adminA, validateStatus: () => true });
    const afterDuplicate = await prisma.candidateContestRegistration.count({ where: { candidateProfileId: profileId } });
    record(
      'Repeating the same assignment does not create a duplicate registration',
      duplicate.status < 300 && duplicate.data.alreadyAssigned === true && afterDuplicate === 2,
      `${duplicate.status} regs=${afterDuplicate}`,
    );

    const otherParty = await axios.post(`${baseURL}/party/candidates/assign`, {
      userId: created.data.candidate.userId,
      electionId: election.data.id,
      constituencyId: takenSeat.id,
    }, { headers: adminB, validateStatus: () => true });
    const otherRead = await axios.get(`${baseURL}/party/candidates`, { headers: adminB, validateStatus: () => true });
    const otherSees = Array.isArray(otherRead.data)
      ? otherRead.data.some((row: { id?: string; userId?: string }) => row.userId === created.data.candidate.userId || row.id === profileId)
      : false;
    record(
      'Another party cannot assign or list this candidate',
      [403, 404].includes(otherParty.status) && !otherSees,
      `${otherParty.status} listed=${otherSees}`,
    );

    const mismatched = await axios.post(`${baseURL}/party/candidates/assign`, {
      userId: created.data.candidate.userId,
      electionId: election.data.id,
      contestId: foreignContest,
    }, { headers: adminA, validateStatus: () => true });
    const wrongType = await axios.post(`${baseURL}/party/candidates/assign`, {
      userId: created.data.candidate.userId,
      electionId: election.data.id,
      electionTypeId: national.id,
      constituencyId: secondSeat.id,
    }, { headers: adminA, validateStatus: () => true });
    record(
      'Invalid election and contest combinations are rejected',
      mismatched.status === 400 && wrongType.status === 400,
      `${mismatched.status},${wrongType.status}`,
    );

    const occupant = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Occupant ${suffix}`,
      email: `occupant_${suffix}@party.pk`,
      electionId: election.data.id,
      electionTypeId: national.id,
      constituencyId: takenSeat.id,
    }, { headers: adminA, validateStatus: () => true });
    const beforeFail = await prisma.candidateProfile.findUnique({
      where: { id: profileId },
      include: { contestRegistrations: true, constituencyReservations: true },
    });
    const occupied = await axios.post(`${baseURL}/party/candidates/assign`, {
      userId: created.data.candidate.userId,
      electionId: election.data.id,
      constituencyId: takenSeat.id,
    }, { headers: adminA, validateStatus: () => true });
    const afterOccupied = await prisma.candidateProfile.findUnique({
      where: { id: profileId },
      include: { contestRegistrations: true, constituencyReservations: true },
    });
    record(
      'An occupied contest is rejected without changing existing registrations',
      occupant.status < 300 &&
        occupied.status === 409 &&
        afterOccupied?.assignedContestId === beforeFail?.assignedContestId &&
        afterOccupied?.contestRegistrations.length === beforeFail?.contestRegistrations.length,
      `${occupied.status}`,
    );

    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION assign_existing_fail_registration() RETURNS trigger AS $$
      BEGIN
        IF NEW."contestId" = '${foreignContest}' THEN
          RAISE EXCEPTION 'forced registration failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS assign_existing_fail_registration ON "CandidateContestRegistration"');
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER assign_existing_fail_registration
      BEFORE INSERT ON "CandidateContestRegistration"
      FOR EACH ROW EXECUTE FUNCTION assign_existing_fail_registration();
    `);
    const beforeRollback = await prisma.candidateProfile.findUnique({
      where: { id: profileId },
      include: { contestRegistrations: true, constituencyReservations: true },
    });
    const failed = await axios.post(`${baseURL}/party/candidates/assign`, {
      userId: created.data.candidate.userId,
      electionId: otherElection.data.id,
      contestId: foreignContest,
    }, { headers: adminA, validateStatus: () => true });
    const afterRollback = await prisma.candidateProfile.findUnique({
      where: { id: profileId },
      include: { contestRegistrations: true, constituencyReservations: true },
    });
    const leakedReservation = afterRollback?.constituencyReservations.some((row) => row.constituencyId === foreignSeat.id);
    const leakedRegistration = afterRollback?.contestRegistrations.some((row) => row.contestId === foreignContest);
    record(
      'A failed registration rolls back the reservation and contest pointer',
      failed.status >= 400 &&
        afterRollback?.assignedContestId === beforeRollback?.assignedContestId &&
        afterRollback?.contestRegistrations.length === beforeRollback?.contestRegistrations.length &&
        !leakedReservation &&
        !leakedRegistration,
      `${failed.status} pointer=${afterRollback?.assignedContestId}`,
    );
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS assign_existing_fail_registration ON "CandidateContestRegistration"');
    await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS assign_existing_fail_registration()');

    const closedAdmin = { Authorization: `Bearer ${await login(closedURL, `assign_a_${suffix}@party.pk`, 'Password123!Secure')}` };
    const closedSeat = await seat(`NA-AC${suffix}`, 'Closed Halqa', national.id);
    const closedAssign = await axios.post(`${closedURL}/party/candidates/assign`, {
      userId: created.data.candidate.userId,
      electionId: election.data.id,
      constituencyId: closedSeat.id,
    }, { headers: closedAdmin, validateStatus: () => true });
    record(
      'A second contest stays unavailable when multi-contest registration is disabled',
      closedAssign.status === 403,
      `${closedAssign.status}`,
    );

    const importedEmail = `imported_${suffix}@party.pk`;
    const importFile = [
      'candidate_name,email,phone,election_code,constituency_code',
      `Imported ${suffix},${importedEmail},,${election.data.code},${firstSeat.code}`,
    ].join('\n');
    const importSeat = await seat(`NA-AI${suffix}`, 'Import Halqa', national.id);
    const importForm = new FormData();
    importForm.append('file', new Blob([[
      'candidate_name,email,phone,election_code,constituency_code',
      `Imported ${suffix},${importedEmail},,${election.data.code},${importSeat.code}`,
    ].join('\n')], { type: 'text/csv' }), 'assign-import.csv');
    const preview = await axios.post(`${baseURL}/party/candidates/import-preview`, importForm, { headers: adminA, validateStatus: () => true });
    const confirmed = preview.data?.id
      ? await axios.post(`${baseURL}/party/candidates/imports/${preview.data.id}/confirm`, {}, {
          headers: { ...adminA, 'Idempotency-Key': preview.data.id },
          validateStatus: () => true,
        })
      : { status: 0, data: {} };
    const imported = await prisma.user.findUnique({
      where: { email: importedEmail },
      include: { candidateProfile: { include: { contestRegistrations: true } } },
    });
    record(
      'Candidate import still creates a contest registration',
      preview.status < 300 && confirmed.status < 300 && imported?.candidateProfile?.contestRegistrations.length === 1,
      `${preview.status},${confirmed.status} regs=${imported?.candidateProfile?.contestRegistrations.length || 0}`,
    );
    void importFile;
    void partyA;
    void partyB;
  } finally {
    await Promise.all([stopServer(child), stopServer(closed)]);
    smtp.close();
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS assign_existing_fail_registration ON "CandidateContestRegistration"').catch(() => undefined);
    await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS assign_existing_fail_registration()').catch(() => undefined);
    if (createdOrgIds.length) {
      await prisma.contestCandidate.deleteMany({ where: { managedByOrganizationId: { in: createdOrgIds } } });
      await prisma.partyConstituencyReservation.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.candidateInvitation.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.candidateImportBatch.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      const users = await prisma.user.findMany({ where: { organizationId: { in: createdOrgIds } }, select: { id: true } });
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) }, role: { not: 'SUPER_ADMIN' } } });
    }
    if (createdElectionIds.length) await prisma.election.deleteMany({ where: { id: { in: createdElectionIds }, isSynthetic: true } });
    if (createdOrgIds.length) await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    await prisma.$disconnect();
  }
  const failed = results.filter((row) => !row.ok);
  console.log(`${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
