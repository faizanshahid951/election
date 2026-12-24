import { randomUUID } from 'crypto';
import * as argon2 from 'argon2';
import {
  AccountStatus,
  ContestantAffiliation,
  ElectionStatus,
  PrismaClient,
  ResultReportKind,
  RosterPublicationStatus,
  UserRole,
  VoteEventKind,
} from '@prisma/client';
import { loadPhase5Env, PHASE5_PASSWORD } from './env';

loadPhase5Env();

const prisma = new PrismaClient();
const CONSTITUENCIES = Number(process.env.PHASE5_CONSTITUENCIES || 40);
const STATIONS = Number(process.env.PHASE5_STATIONS || 400);
const ADMINS = Number(process.env.PHASE5_ADMINS || 40);
const AGENTS = Number(process.env.PHASE5_AGENTS || 80);
const REPORTED_RATIO = Number(process.env.PHASE5_REPORTED_RATIO || 0.35);

const PROVINCES = ['Punjab', 'Sindh', 'Khyber Pakhtunkhwa', 'Balochistan', 'Islamabad'];

function chunk<T>(rows: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

async function createMany<T>(label: string, rows: T[], write: (batch: T[]) => Promise<unknown>) {
  for (const batch of chunk(rows, 500)) await write(batch);
  console.log(`[phase5] ${label}: ${rows.length}`);
}

async function main() {
  if (!Number.isInteger(CONSTITUENCIES) || CONSTITUENCIES < 1) throw new Error('Invalid constituency count.');
  if (!Number.isInteger(STATIONS) || STATIONS < CONSTITUENCIES) throw new Error('Station count must cover every constituency.');

  const passwordHash = await argon2.hash(PHASE5_PASSWORD);
  const partyA = await prisma.organization.create({
    data: { code: 'P5A', name: 'Phase 5 Party A', officialSymbol: 'Lantern', status: AccountStatus.ACTIVE, isSynthetic: true },
  });
  const partyB = await prisma.organization.create({
    data: { code: 'P5B', name: 'Phase 5 Party B', officialSymbol: 'Book', status: AccountStatus.ACTIVE, isSynthetic: true },
  });

  const type = await prisma.electionTypeCatalog.findFirst({ where: { name: 'National Assembly' } })
    ?? await prisma.electionTypeCatalog.create({ data: { name: 'National Assembly', code: 'NA', active: true } });
  const election = await prisma.election.create({
    data: {
      code: 'P5-GE',
      title: 'Phase 5 Synthetic General Election',
      date: new Date('2026-02-08T00:00:00.000Z'),
      status: ElectionStatus.POLLING_ACTIVE,
      isSynthetic: true,
    },
  });
  await prisma.electionTypeSelection.create({ data: { electionId: election.id, electionTypeId: type.id } });
  const assembly = await prisma.assemblyBody.findFirst({ where: { name: 'National Assembly' } })
    ?? await prisma.assemblyBody.create({ data: { name: 'National Assembly', code: 'NA' } });
  await prisma.electionAssemblySelection.create({ data: { electionId: election.id, assemblyBodyId: assembly.id } });

  const adminA = await prisma.user.create({
    data: {
      email: 'phase5-admin-a@example.com',
      fullName: 'Phase 5 Party A Admin',
      passwordHash,
      role: UserRole.PARTY_ADMIN,
      status: AccountStatus.ACTIVE,
      organizationId: partyA.id,
    },
  });
  const adminB = await prisma.user.create({
    data: {
      email: 'phase5-admin-b@example.com',
      fullName: 'Phase 5 Party B Admin',
      passwordHash,
      role: UserRole.PARTY_ADMIN,
      status: AccountStatus.ACTIVE,
      organizationId: partyB.id,
    },
  });

  const extraAdmins = Array.from({ length: Math.max(0, ADMINS - 1) }, (_, i) => ({
    id: randomUUID(),
    email: `phase5-admin-a-${i + 2}@example.com`,
    fullName: `Phase 5 Party A Admin ${i + 2}`,
    passwordHash,
    role: UserRole.PARTY_ADMIN,
    status: AccountStatus.ACTIVE,
    organizationId: partyA.id,
  }));
  await createMany('extra party admins', extraAdmins, (batch) => prisma.user.createMany({ data: batch }));

  const stationsPer = Math.floor(STATIONS / CONSTITUENCIES);
  const remainder = STATIONS % CONSTITUENCIES;
  const contests: Array<{
    contestId: string;
    constituencyId: string;
    candidateUserId: string;
    profileId: string;
    ownContestantId: string;
    opponentContestantId: string;
    stationIds: string[];
  }> = [];

  for (let i = 0; i < CONSTITUENCIES; i += 1) {
    const province = PROVINCES[i % PROVINCES.length];
    const constituency = await prisma.constituency.create({
      data: {
        electionId: election.id,
        code: `NA-${i + 1}`,
        name: `${province} Phase 5 Seat ${i + 1}`,
        province,
        district: `${province} District ${(i % 8) + 1}`,
        registeredVoters: 180000 + i * 250,
        electionTypeId: type.id,
        isSynthetic: true,
      },
    });
    const contest = await prisma.electionContest.create({
      data: { constituencyId: constituency.id, contestTitle: `NA-${i + 1} Phase 5 Contest` },
    });
    const candidateUser = await prisma.user.create({
      data: {
        email: `phase5-cand-a-${i + 1}@example.com`,
        fullName: `Phase 5 Candidate A ${i + 1}`,
        passwordHash,
        role: UserRole.CANDIDATE,
        status: AccountStatus.ACTIVE,
        organizationId: partyA.id,
      },
    });
    const profile = await prisma.candidateProfile.create({
      data: {
        userId: candidateUser.id,
        organizationId: partyA.id,
        assignedContestId: contest.id,
        electoralSymbol: 'Lantern',
      },
    });
    await prisma.candidateContestRegistration.create({ data: { candidateProfileId: profile.id, contestId: contest.id } });
    await prisma.partyConstituencyReservation.create({
      data: {
        organizationId: partyA.id,
        electionId: election.id,
        constituencyId: constituency.id,
        candidateProfileId: profile.id,
      },
    });
    const own = await prisma.contestCandidate.create({
      data: {
        contestId: contest.id,
        candidateProfileId: profile.id,
        candidateName: candidateUser.fullName,
        partyName: partyA.name,
        partySymbol: 'Lantern',
        ballotNumber: 1,
        managedByOrganizationId: partyA.id,
        affiliation: ContestantAffiliation.OWN_PARTY,
      },
    });
    const opponent = await prisma.contestCandidate.create({
      data: {
        contestId: contest.id,
        candidateName: `Phase 5 Opponent ${i + 1}`,
        partyName: partyB.name,
        partySymbol: 'Book',
        ballotNumber: 2,
        managedByOrganizationId: partyA.id,
        affiliation: ContestantAffiliation.OTHER_PARTY,
      },
    });
    const roster = await prisma.contestantRoster.create({
      data: {
        organizationId: partyA.id,
        contestId: contest.id,
        status: RosterPublicationStatus.PUBLISHED,
        version: 1,
        publishedAt: new Date(),
        publishedByUserId: adminA.id,
        reviewedAt: new Date(),
        reviewedByUserId: adminA.id,
        completenessAcknowledged: true,
      },
    });
    await prisma.contestantRosterVersion.create({
      data: {
        rosterId: roster.id,
        version: 1,
        publishedByUserId: adminA.id,
        contestantCount: 2,
        snapshot: [
          { id: own.id, displayName: own.candidateName, affiliation: 'OWN_PARTY', partyName: partyA.name, isIndependent: false, symbol: 'Lantern', ballotNumber: 1, candidateProfileId: profile.id },
          { id: opponent.id, displayName: opponent.candidateName, affiliation: 'OTHER_PARTY', partyName: partyB.name, isIndependent: false, symbol: 'Book', ballotNumber: 2, candidateProfileId: null },
        ],
      },
    });

    const stationCount = stationsPer + (i < remainder ? 1 : 0);
    const stationRows = Array.from({ length: stationCount }, (_, s) => ({
      id: randomUUID(),
      constituencyId: constituency.id,
      stationNumber: String(s + 1).padStart(3, '0'),
      name: `PS ${i + 1}-${s + 1}`,
      province,
      district: constituency.district,
      area: `Area ${s + 1}`,
      fullAddress: `Phase 5 Station ${i + 1}-${s + 1}`,
      registeredVoters: 800 + ((i + s) % 400),
      maleVoters: 420,
      femaleVoters: 380,
      isSynthetic: true,
    }));
    await prisma.pollingStation.createMany({ data: stationRows });
    await prisma.stationContestLink.createMany({
      data: stationRows.map((row) => ({ id: randomUUID(), pollingStationId: row.id, contestId: contest.id })),
    });
    contests.push({
      contestId: contest.id,
      constituencyId: constituency.id,
      candidateUserId: candidateUser.id,
      profileId: profile.id,
      ownContestantId: own.id,
      opponentContestantId: opponent.id,
      stationIds: stationRows.map((row) => row.id),
    });
  }

  const agentRows = Array.from({ length: AGENTS }, (_, i) => ({
    id: randomUUID(),
    email: `phase5-agent-${i + 1}@example.com`,
    fullName: `Phase 5 Agent ${i + 1}`,
    phone: `+92300${String(1000000 + i).slice(-7)}`,
    passwordHash,
    role: UserRole.POLLING_AGENT,
    status: AccountStatus.ACTIVE,
    organizationId: partyA.id,
  }));
  await createMany('agents', agentRows, (batch) => prisma.user.createMany({ data: batch }));

  const allStations = contests.flatMap((contest) => contest.stationIds.map((stationId) => ({ contest, stationId })));
  const assignments = allStations.map((row, index) => {
    const agent = agentRows[index % agentRows.length];
    return {
      id: randomUUID(),
      organizationId: partyA.id,
      userId: agent.id,
      pollingStationId: row.stationId,
      contestId: row.contest.contestId,
      assignedByUserId: row.contest.candidateUserId,
      isPrimary: true,
      status: AccountStatus.ACTIVE,
    };
  });
  await createMany('assignments', assignments, (batch) => prisma.pollingAgentAssignment.createMany({ data: batch }));

  const reportedCount = Math.floor(allStations.length * REPORTED_RATIO);
  const submissions = [];
  const votes = [];
  for (let i = 0; i < reportedCount; i += 1) {
    const row = allStations[i];
    const assignment = assignments[i];
    const submissionId = randomUUID();
    const ownVotes = 40 + (i % 30);
    const opponentVotes = 25 + (i % 20);
    submissions.push({
      id: submissionId,
      organizationId: partyA.id,
      contestId: row.contest.contestId,
      pollingStationId: row.stationId,
      submittingUserId: assignment.userId,
      version: 1,
      isLatestAccepted: true,
      reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
      voteEventKind: VoteEventKind.INITIAL,
      totalBallotsCast: ownVotes + opponentVotes,
      validBallots: ownVotes + opponentVotes,
      rejectedBallots: 0,
      idempotencyKey: `phase5-seed-${submissionId}`,
    });
    votes.push(
      { id: randomUUID(), submissionId, contestCandidateId: row.contest.ownContestantId, votesReceived: ownVotes },
      { id: randomUUID(), submissionId, contestCandidateId: row.contest.opponentContestantId, votesReceived: opponentVotes },
    );
  }
  await createMany('seed submissions', submissions, (batch) => prisma.resultSubmission.createMany({ data: batch }));
  await createMany('seed vote entries', votes, (batch) => prisma.candidateVoteEntry.createMany({ data: batch }));

  const summary = {
    constituencies: CONSTITUENCIES,
    stations: STATIONS,
    contests: contests.length,
    admins: ADMINS,
    candidates: CONSTITUENCIES,
    agents: AGENTS,
    reportedStations: reportedCount,
    partyA: partyA.id,
    partyB: partyB.id,
    adminA: adminA.email,
    adminB: adminB.email,
    firstContestId: contests[0].contestId,
    firstStationId: contests[0].stationIds[0],
    firstCandidateEmail: 'phase5-cand-a-1@example.com',
    openStationId: allStations[reportedCount]?.stationId || allStations[allStations.length - 1].stationId,
  };
  console.log(JSON.stringify(summary));
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
