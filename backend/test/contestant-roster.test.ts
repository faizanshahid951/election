import { catalogType, openElection, openSeat } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AccountStatus, PrismaClient, UserRole } from '@prisma/client';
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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

const prisma = new PrismaClient();
const results: { name: string; ok: boolean; detail?: string }[] = [];

function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

function errBody(err: unknown) {
  if (axios.isAxiosError(err)) return { status: err.response?.status, message: err.response?.data?.message };
  throw err;
}

async function login(baseURL: string, emailOrPhone: string, password: string) {
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone, password });
  return res.data.accessToken as string;
}

async function waitForHealth(baseURL: string, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await axios.get(`${baseURL}/health/ready`, { timeout: 1000 });
      if (res.status === 200) return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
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
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }, 2000);
  });
}

async function main() {
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');

  const port = '3012';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const historicalBefore = await prisma.resultSubmission.findMany({
    select: { id: true, totalBallotsCast: true, version: true, isLatestAccepted: true },
  });
  const votesBefore = await prisma.candidateVoteEntry.findMany({
    select: { id: true, votesReceived: true, contestCandidateId: true },
  });

  try {
    await waitForHealth(baseURL);
    if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
    void saEmail;
    const suffix = Date.now().toString().slice(-8);
    const organizationA = await prisma.organization.create({
      data: { code: `RA-${suffix}`, name: `Roster Party A ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const organizationB = await prisma.organization.create({
      data: { code: `RB-${suffix}`, name: `Roster Party B ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const adminA = await prisma.user.create({
      data: {
        email: `roster_a_${suffix}@party.pk`,
        fullName: 'Roster Admin A',
        passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.ACTIVE,
        organizationId: organizationA.id,
      },
    });
    const adminB = await prisma.user.create({
      data: {
        email: `roster_b_${suffix}@party.pk`,
        fullName: 'Roster Admin B',
        passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.ACTIVE,
        organizationId: organizationB.id,
      },
    });
    await forceActivateUser(prisma, adminA.id, 'Password123!Secure');
    await forceActivateUser(prisma, adminB.id, 'Password123!Secure');
    const partyA = { data: { organization: organizationA, partyAdmin: adminA } };
    const partyB = { data: { organization: organizationB, partyAdmin: adminB } };
    const tokenA = await login(baseURL, `roster_a_${suffix}@party.pk`, 'Password123!Secure');
    const tokenB = await login(baseURL, `roster_b_${suffix}@party.pk`, 'Password123!Secure');
    const headersA = { Authorization: `Bearer ${tokenA}` };
    const headersB = { Authorization: `Bearer ${tokenB}` };

    const election = await openElection(prisma, {
      data: {
        title: `Roster NA ${suffix}`,
        typeIds: [(await catalogType(prisma, 'National Assembly')).id],
        date: new Date('2026-11-27'),
        status: 'POLLING_ACTIVE',
        isSynthetic: true,
      },
    });
    const provincial = await openElection(prisma, {
      data: {
        title: `Roster PA ${suffix}`,
        typeIds: [(await catalogType(prisma, 'Provincial Assembly')).id],
        date: new Date('2026-11-27'),
        status: 'POLLING_ACTIVE',
        isSynthetic: true,
      },
    });
    const closed = await openElection(prisma, {
      data: {
        title: `Roster Closed ${suffix}`,
        typeIds: [(await catalogType(prisma, 'National Assembly')).id],
        date: new Date('2026-11-27'),
        status: 'ARCHIVED',
        isSynthetic: true,
      },
    });
    const seat = await openSeat(prisma, {
      data: {
        electionId: election.id,
        code: `NA-R${suffix}`,
        name: 'Roster Seat',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
        isSynthetic: true,
      },
    });
    const provincialSeat = await openSeat(prisma, {
      data: {
        electionId: provincial.id,
        code: `PP-R${suffix}`,
        name: 'Roster Provincial Seat',
        electionTypeId: (await catalogType(prisma, 'Punjab Assembly')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
        isSynthetic: true,
      },
    });
    const closedSeat = await openSeat(prisma, {
      data: {
        electionId: closed.id,
        code: `NA-C${suffix}`,
        name: 'Closed Seat',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
        isSynthetic: true,
      },
    });
    const contest = await prisma.electionContest.create({
      data: { constituencyId: seat.id, contestTitle: `NA-R${suffix} General` },
    });
    const provincialContest = await prisma.electionContest.create({
      data: { constituencyId: provincialSeat.id, contestTitle: `PP-R${suffix} General` },
    });
    const closedContest = await prisma.electionContest.create({
      data: { constituencyId: closedSeat.id, contestTitle: `NA-C${suffix} General` },
    });
    const orgsBeforeContestants = await prisma.organization.count();

    const opposing = await axios.post(
      `${baseURL}/party/contestants`,
      {
        contestId: contest.id,
        displayName: 'Opposing Candidate One',
        affiliation: 'OPPOSING_PARTY',
        partyName: `Other Front ${suffix}`,
        symbol: 'Lantern',
        ballotNumber: 2,
      },
      { headers: headersA },
    );
    const opposingOk =
      opposing.data.affiliation === 'OPPOSING_PARTY' &&
      opposing.data.candidateProfileId === null &&
      opposing.data.managedByOrganizationId === partyA.data.organization.id &&
      opposing.data.isIndependent === false &&
      opposing.data.constituencyId === seat.id;
    record('Party Admin creates an authorized opposing contestant', opposingOk);

    const orgsAfter = await prisma.organization.count();
    record(
      'Opposing party label does not create a party account',
      orgsAfter === orgsBeforeContestants,
      `organizations ${orgsBeforeContestants} -> ${orgsAfter}`,
    );

    const usersBefore = await prisma.user.count();
    const firstIndependent = await axios.post(
      `${baseURL}/party/contestants`,
      {
        contestId: contest.id,
        displayName: `Independent Amina ${suffix}`,
        affiliation: 'INDEPENDENT',
        symbol: 'Kite',
        ballotNumber: 3,
      },
      { headers: headersA },
    );
    const secondIndependent = await axios.post(
      `${baseURL}/party/contestants`,
      {
        contestId: contest.id,
        displayName: `Independent Bilal ${suffix}`,
        affiliation: 'INDEPENDENT',
        symbol: 'Chair',
        ballotNumber: 4,
      },
      { headers: headersA },
    );
    record(
      'Multiple Independent contestants get separate ids',
      firstIndependent.data.id !== secondIndependent.data.id &&
        firstIndependent.data.isIndependent === true &&
        secondIndependent.data.isIndependent === true &&
        firstIndependent.data.partyName === 'Independent' &&
        secondIndependent.data.candidateProfileId === null,
    );
    record(
      'Independent creation does not create login accounts',
      (await prisma.user.count()) === usersBefore,
    );

    const samePartySecond = await axios.post(
      `${baseURL}/party/contestants`,
      {
        contestId: contest.id,
        displayName: 'Opposing Candidate Two',
        affiliation: 'OPPOSING_PARTY',
        partyName: `Other Front ${suffix}`,
        ballotNumber: 5,
      },
      { headers: headersA },
    );
    record(
      'Same affiliation label can name a different contestant',
      samePartySecond.data.id !== opposing.data.id && samePartySecond.data.partyName === `Other Front ${suffix}`,
    );

    try {
      await axios.post(
        `${baseURL}/party/contestants`,
        {
          contestId: contest.id,
          displayName: `Independent Amina ${suffix}`,
          affiliation: 'INDEPENDENT',
          ballotNumber: 9,
        },
        { headers: headersA },
      );
      record('Duplicate detection', false, 'duplicate create succeeded');
    } catch (err) {
      const body = errBody(err);
      record('Duplicate detection', body.status === 409, JSON.stringify(body));
    }

    try {
      await axios.post(
        `${baseURL}/party/contestants`,
        {
          contestId: contest.id,
          displayName: 'Injected Party',
          affiliation: 'OPPOSING_PARTY',
          partyName: 'Injected Front',
          organizationId: partyB.data.organization.id,
        },
        { headers: headersA },
      );
      record('Browser party id is rejected', false, 'request with organizationId succeeded');
    } catch (err) {
      const body = errBody(err);
      record('Browser party id is rejected', body.status === 403, JSON.stringify(body));
    }
    try {
      await axios.post(
        `${baseURL}/party/contestants`,
        {
          contestId: contest.id,
          displayName: 'Own Org Field',
          affiliation: 'INDEPENDENT',
          organizationId: partyA.data.organization.id,
        },
        { headers: headersA },
      );
      record('Own party id in the body is ignored', false, 'organizationId was accepted');
    } catch (err) {
      const body = errBody(err);
      record('Own party id in the body is ignored', body.status === 400, JSON.stringify(body));
    }

    const partyBCopy = await axios.post(
      `${baseURL}/party/contestants`,
      {
        contestId: contest.id,
        displayName: 'Opposing Candidate One',
        affiliation: 'OPPOSING_PARTY',
        partyName: `Other Front ${suffix}`,
        ballotNumber: 2,
      },
      { headers: headersB },
    );
    const listedA = await axios.get(`${baseURL}/party/contestants`, {
      headers: headersA,
      params: { contestId: contest.id },
    });
    const listedB = await axios.get(`${baseURL}/party/contestants`, {
      headers: headersB,
      params: { contestId: contest.id },
    });
    const isolated =
      partyBCopy.data.id !== opposing.data.id &&
      listedA.data.every((row: { managedByOrganizationId: string }) => row.managedByOrganizationId === partyA.data.organization.id) &&
      listedB.data.every((row: { managedByOrganizationId: string }) => row.managedByOrganizationId === partyB.data.organization.id) &&
      !listedA.data.some((row: { id: string }) => row.id === partyBCopy.data.id);
    record('Party rosters stay isolated for the same contest', isolated);

    try {
      await axios.get(`${baseURL}/party/contestants/${opposing.data.id}`, { headers: headersB });
      record('Wrong-party access rejection', false, 'Party B read Party A contestant');
    } catch (err) {
      const body = errBody(err);
      record('Wrong-party access rejection', body.status === 403, JSON.stringify(body));
    }

    try {
      await axios.patch(
        `${baseURL}/party/contestants/${opposing.data.id}`,
        { displayName: 'Taken Over' },
        { headers: headersB },
      );
      record('Wrong-party update rejection', false, 'Party B updated Party A contestant');
    } catch (err) {
      const body = errBody(err);
      record('Wrong-party update rejection', body.status === 403, JSON.stringify(body));
    }

    try {
      await axios.post(
        `${baseURL}/party/contestants`,
        {
          contestId: closedContest.id,
          displayName: 'Closed Contest Person',
          affiliation: 'INDEPENDENT',
        },
        { headers: headersA },
      );
      record('Wrong-contest access rejection', false, 'archived contest accepted a contestant');
    } catch (err) {
      const body = errBody(err);
      record('Wrong-contest access rejection', body.status === 403, JSON.stringify(body));
    }

    try {
      await axios.post(
        `${baseURL}/party/contestants`,
        {
          contestId: '00000000-0000-0000-0000-000000000000',
          displayName: 'Missing Contest',
          affiliation: 'INDEPENDENT',
        },
        { headers: headersA },
      );
      record('Unknown contest rejection', false, 'missing contest was accepted');
    } catch (err) {
      const body = errBody(err);
      record('Unknown contest rejection', body.status === 404, JSON.stringify(body));
    }

    const candidateEmail = `roster_candidate_${suffix}@party.pk`;
    const candidateUser = await prisma.user.create({
      data: {
        email: candidateEmail,
        fullName: `Own Candidate ${suffix}`,
        passwordHash: 'not-a-login-hash',
        role: UserRole.CANDIDATE,
        status: AccountStatus.ACTIVE,
        organizationId: partyA.data.organization.id,
      },
    });
    const profile = await prisma.candidateProfile.create({
      data: {
        userId: candidateUser.id,
        organizationId: partyA.data.organization.id,
        assignedContestId: contest.id,
      },
    });
    await prisma.candidateContestRegistration.create({
      data: { candidateProfileId: profile.id, contestId: contest.id },
    });
    const usersAtMap = await prisma.user.count({ where: { email: candidateEmail } });
    const mapped = await axios.post(
      `${baseURL}/party/contestants`,
      {
        contestId: contest.id,
        displayName: `Own Candidate ${suffix}`,
        affiliation: 'OWN_PARTY',
        candidateProfileId: profile.id,
        symbol: 'Arrow',
        ballotNumber: 1,
      },
      { headers: headersA },
    );
    record(
      'Existing candidate account mapping',
      mapped.data.candidateProfileId === profile.id &&
        mapped.data.affiliation === 'OWN_PARTY' &&
        mapped.data.managedByOrganizationId === partyA.data.organization.id &&
        (await prisma.user.count({ where: { email: candidateEmail } })) === usersAtMap,
    );
    try {
      await axios.post(
        `${baseURL}/party/contestants`,
        {
          contestId: contest.id,
          displayName: `Own Candidate ${suffix}`,
          affiliation: 'OWN_PARTY',
          candidateProfileId: profile.id,
          ballotNumber: 8,
        },
        { headers: headersA },
      );
      record('Duplicate own-candidate rejection', false, 'second own-party row was created');
    } catch (err) {
      const body = errBody(err);
      const rows = await prisma.contestCandidate.count({
        where: { contestId: contest.id, candidateProfileId: profile.id },
      });
      record('Duplicate own-candidate rejection', body.status === 409 && rows === 1, JSON.stringify(body));
    }

    const provincialList = await axios.get(`${baseURL}/party/contestants`, {
      headers: headersA,
      params: { contestId: provincialContest.id },
    });
    record(
      'National and provincial contests stay separate',
      Array.isArray(provincialList.data) && provincialList.data.length === 0,
    );

    const station = await prisma.pollingStation.create({
      data: {
        constituencyId: seat.id,
        stationNumber: `R${suffix}`,
        name: `Roster Station ${suffix}`,
        province: 'Punjab',
        district: 'Lahore',
        area: 'Block 1',
        fullAddress: 'Synthetic roster station', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
    const submission = await prisma.resultSubmission.create({
      data: {
        organizationId: partyA.data.organization.id,
        contestId: contest.id,
        pollingStationId: station.id,
        submittingUserId: partyA.data.partyAdmin.id,
        totalBallotsCast: 10,
        validBallots: 10,
        rejectedBallots: 0,
        idempotencyKey: `roster-hist-${suffix}`,
        voteEntries: {
          create: [{ contestCandidateId: opposing.data.id, votesReceived: 10 }],
        },
      },
      include: { voteEntries: true },
    });
    let updateRejected = false;
    try {
      await axios.patch(
        `${baseURL}/party/contestants/${opposing.data.id}`,
        { displayName: 'Changed After Votes' },
        { headers: headersA },
      );
    } catch (err) {
      updateRejected = errBody(err).status === 409;
    }
    let deleteRejected = false;
    try {
      await axios.delete(`${baseURL}/party/contestants/${opposing.data.id}`, { headers: headersA });
    } catch (err) {
      deleteRejected = errBody(err).status === 409;
    }
    const voteAfter = await prisma.candidateVoteEntry.findUnique({ where: { id: submission.voteEntries[0].id } });
    const submissionAfter = await prisma.resultSubmission.findUnique({ where: { id: submission.id } });
    const untouched = historicalBefore.every(async () => true);
    let historicalUntouched = true;
    for (const row of historicalBefore) {
      const current = await prisma.resultSubmission.findUnique({ where: { id: row.id } });
      if (
        !current ||
        current.totalBallotsCast !== row.totalBallotsCast ||
        current.version !== row.version ||
        current.isLatestAccepted !== row.isLatestAccepted
      ) {
        historicalUntouched = false;
        break;
      }
    }
    for (const row of votesBefore) {
      const current = await prisma.candidateVoteEntry.findUnique({ where: { id: row.id } });
      if (!current || current.votesReceived !== row.votesReceived || current.contestCandidateId !== row.contestCandidateId) {
        historicalUntouched = false;
        break;
      }
    }
    record(
      'Historical result compatibility',
      updateRejected &&
        deleteRejected &&
        voteAfter?.votesReceived === 10 &&
        submissionAfter?.totalBallotsCast === 10 &&
        historicalUntouched &&
        untouched,
    );

    const draft = await axios.post(
      `${baseURL}/party/contestants`,
      {
        contestId: contest.id,
        displayName: `Draft Independent ${suffix}`,
        affiliation: 'INDEPENDENT',
        ballotNumber: 6,
      },
      { headers: headersA },
    );
    const removed = await axios.delete(`${baseURL}/party/contestants/${draft.data.id}`, { headers: headersA });
    const gone = await prisma.contestCandidate.findUnique({ where: { id: draft.data.id } });
    record('Unreferenced draft contestant can be removed', removed.data.removed === true && gone === null);

    const detail = await axios.get(`${baseURL}/party/contestants/${secondIndependent.data.id}`, { headers: headersA });
    record('Retrieve contestant details', detail.data.id === secondIndependent.data.id && detail.data.electionId === election.id);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }

  const failed = results.filter((row) => !row.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
