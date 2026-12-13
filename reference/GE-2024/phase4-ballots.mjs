import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const backend = path.join(root, "backend");
const require = createRequire(path.join(backend, "package.json"));
const { PrismaClient, Prisma } = require("@prisma/client");
const { createUnverifiedContestantIdentity } = await import(
  pathToFileURL(path.join(backend, "src/party/contestant-identity.ts")).href
);

const prisma = new PrismaClient();
const ELECTION_ID = "fcc71d9f-a391-4449-9315-7d602eeb8374";
const PTI_ID = "f2dac0dd-7aa3-4528-99e5-307fb4cd68af";
const ADMIN_EMAIL = "faizanrana951+adminimran2000@gmail.com";
const PARTY_IDS = {
  PTI: PTI_ID,
  "PML-N": "1e69e869-af1e-4027-b854-bb5f6ba506b9",
  PPP: "cdc49ae7-b304-47d9-93d7-c86b3fd51a77",
  TLP: "ba1a86af-2279-4267-918b-ecb0e7327e9d",
  "JUI-F": "a6dcd83f-1a5e-482f-b0fc-a24e53c135d1",
};
const SYMBOLS = { PTI: "Bat", "PML-N": "Tiger", PPP: "Arrow", TLP: "Crane", "JUI-F": "Book" };
const ORDER = ["PTI", "PML-N", "PPP", "TLP", "JUI-F"];

const OPPOSITION = {
  "PP-1": { "PML-N": "Khalid Mehmood", PPP: "Ayesha Siddiqui", TLP: "Qari Usman Ali", "JUI-F": "Maulana Ijaz Ahmad" },
  "PP-2": { "PML-N": "Tariq Javed", PPP: "Samina Kausar", TLP: "Hafiz Bilal", "JUI-F": "Maulana Rafique" },
  "NA-100": { "PML-N": "Imtiaz Hussain", PPP: "Farzana Latif", TLP: "Qari Nadeem", "JUI-F": "Maulana Shabbir" },
  "NA-102": { "PML-N": "Asif Raza", PPP: "Hina Pervez", TLP: "Hafiz Kamran", "JUI-F": "Maulana Yousaf" },
  "NA-103": { "PML-N": "Javed Iqbal", PPP: "Saima Nawaz", TLP: "Qari Haroon", "JUI-F": "Maulana Zafar" },
  "PS-01": { "PML-N": "Ali Hassan Khoso", PPP: "Shazia Soomro", TLP: "Hafiz Qurban", "JUI-F": "Maulana Abdullah Brohi" },
  "PS-02": { "PML-N": "Ghulam Hussain", PPP: "Naheed Mahar", TLP: "Qari Sadiq", "JUI-F": "Maulana Noor Ahmed" },
  "NA-190": { "PML-N": "Allah Bakhsh", PPP: "Rehana Shaikh", TLP: "Hafiz Mushtaq", "JUI-F": "Maulana Ghulam Rasool" },
  "NA-191": { "PML-N": "Muhammad Bux", PPP: "Farzana Bijar", TLP: "Qari Latif", "JUI-F": "Maulana Abdul Ghafoor" },
  "NA-192": { "PML-N": "Sikandar Ali", PPP: "Nasreen Khoso", TLP: "Hafiz Ameen", "JUI-F": "Maulana Pir Bakhsh" },
  "NA-3": { "PML-N": "Ahmad Shah", PPP: "Salma Bibi", TLP: "Hafiz Rahman", "JUI-F": "Maulana Said Karim" },
  "PK-3": { "PML-N": "Gul Muhammad", PPP: "Bibi Amina", TLP: "Qari Fazal", "JUI-F": "Maulana Habib" },
  "PK-10": { "PML-N": "Zahir Shah", PPP: "Naheed Akhtar", TLP: "Hafiz Ihsan", "JUI-F": "Maulana Sher Muhammad" },
  "NA-13": { "PML-N": "Khan Afsar", PPP: "Bibi Haleema", TLP: "Qari Javed", "JUI-F": "Maulana Mir Afzal" },
  "PK-2": { "PML-N": "Sher Alam", PPP: "Fatima Bibi", TLP: "Hafiz Noor", "JUI-F": "Maulana Wazir" },
  "NA-262": { "PML-N": "Abdul Malik", PPP: "Zarina Baloch", TLP: "Hafiz Essa", "JUI-F": "Maulana Abdul Bari" },
  "NA-263": { "PML-N": "Muhammad Akbar", PPP: "Bibi Gul", TLP: "Qari Dad Muhammad", "JUI-F": "Maulana Abdul Samad" },
  "PB-8": { "PML-N": "Mehrab Khan", PPP: "Shahida Bibi", TLP: "Hafiz Lal Muhammad", "JUI-F": "Maulana Dur Muhammad" },
  "PB-47": { "PML-N": "Abdul Manan", PPP: "Bibi Khatun", TLP: "Qari Niaz", "JUI-F": "Maulana Abdul Hakeem" },
  "PB-3": { "PML-N": "Baz Muhammad", PPP: "Nazia Bibi", TLP: "Hafiz Shahbaz", "JUI-F": "Maulana Abdul Nabi" },
};

function fail(message) {
  throw new Error(message);
}

async function loadContext() {
  const parties = await prisma.organization.findMany({
    where: { id: { in: Object.values(PARTY_IDS) } },
    select: { id: true, code: true, name: true, status: true, officialSymbol: true },
  });
  if (parties.length !== 5) fail("The five political party records were not all found.");
  const byId = new Map(parties.map((party) => [party.id, party]));
  for (const [code, id] of Object.entries(PARTY_IDS)) {
    const party = byId.get(id);
    if (!party || party.code !== code || party.status !== "ACTIVE") {
      fail(`Party ${code} is not the expected active record.`);
    }
  }
  const admin = await prisma.user.findUnique({
    where: { email: ADMIN_EMAIL },
    select: { id: true, fullName: true, role: true, status: true, organizationId: true },
  });
  if (!admin || admin.role !== "PARTY_ADMIN" || admin.status !== "ACTIVE" || admin.organizationId !== PTI_ID) {
    fail("The PTI Party Admin is not an active party administrator.");
  }
  const election = await prisma.election.findUnique({ where: { id: ELECTION_ID }, select: { id: true, status: true, title: true } });
  if (!election || election.status !== "SCHEDULED") fail("GE-2024 is not open for roster publication.");
  const contests = await prisma.electionContest.findMany({
    where: { constituency: { electionId: ELECTION_ID } },
    select: {
      id: true,
      constituencyId: true,
      constituency: { select: { code: true, name: true, province: true, electionId: true } },
    },
    orderBy: { constituency: { code: "asc" } },
  });
  if (contests.length !== 20) fail(`Expected 20 GE-2024 contests, found ${contests.length}.`);
  const registrations = await prisma.candidateContestRegistration.findMany({
    where: { contest: { constituency: { electionId: ELECTION_ID } }, candidateProfile: { organizationId: PTI_ID } },
    select: {
      contestId: true,
      candidateProfile: {
        select: {
          id: true,
          organizationId: true,
          electoralSymbol: true,
          user: { select: { id: true, fullName: true, email: true, role: true, status: true, organizationId: true } },
        },
      },
    },
  });
  return { parties: byId, admin, election, contests, registrations };
}

function planFor(contests, registrations, parties) {
  const byContest = new Map();
  for (const registration of registrations) {
    const list = byContest.get(registration.contestId) || [];
    list.push(registration);
    byContest.set(registration.contestId, list);
  }
  const activeProfiles = new Set();
  const seats = [];
  for (const contest of contests) {
    const assigned = byContest.get(contest.id) || [];
    if (assigned.length !== 1) fail(`${contest.constituency.code} does not have exactly one PTI candidate.`);
    const profile = assigned[0].candidateProfile;
    const user = profile.user;
    if (user.role !== "CANDIDATE" || user.status !== "ACTIVE" || user.organizationId !== PTI_ID || !user.email?.endsWith("@example.com")) {
      fail(`${contest.constituency.code} candidate account is not an active PTI candidate.`);
    }
    activeProfiles.add(profile.id);
    const opposition = OPPOSITION[contest.constituency.code];
    if (!opposition) fail(`No opposition names were prepared for ${contest.constituency.code}.`);
    const contestants = ORDER.map((code, index) => {
      const party = parties.get(PARTY_IDS[code]);
      const own = code === "PTI";
      return {
        ballotNumber: index + 1,
        code,
        partyId: party.id,
        partyName: party.name,
        symbol: SYMBOLS[code],
        affiliation: own ? "OWN_PARTY" : "OPPOSING_PARTY",
        displayName: own ? user.fullName.trim() : opposition[code],
        candidateProfileId: own ? profile.id : null,
        isIndependent: false,
      };
    });
    const names = new Set(contestants.map((row) => row.displayName.toLocaleLowerCase()));
    if (names.size !== 5) fail(`${contest.constituency.code} has a duplicate contestant name.`);
    seats.push({ contest, profile, user, contestants });
  }
  if (activeProfiles.size !== 17) fail(`Expected 17 active PTI candidate accounts, found ${activeProfiles.size}.`);
  if (seats.length !== 20) fail("Constituency coverage is incomplete.");
  return seats;
}

function sameRoster(existing, expected) {
  if (existing.length !== expected.length) return false;
  const byBallot = new Map(existing.map((row) => [row.ballotNumber, row]));
  return expected.every((row) => {
    const found = byBallot.get(row.ballotNumber);
    return (
      found &&
      found.candidateName === row.displayName &&
      found.partyName === row.partyName &&
      found.partySymbol === row.symbol &&
      found.affiliation === row.affiliation &&
      found.candidateProfileId === row.candidateProfileId &&
      found.isIndependent === false &&
      found.rosterStatus === "ACTIVE" &&
      found.managedByOrganizationId === PTI_ID
    );
  });
}

async function publishSeat(tx, seat, adminId) {
  const contest = seat.contest;
  const created = [];
  for (const contestant of seat.contestants) {
    const identity = await createUnverifiedContestantIdentity(tx, {
      contestId: contest.id,
      organizationId: PTI_ID,
      displayName: contestant.displayName,
      affiliation: contestant.affiliation,
      partyName: contestant.partyName,
      symbol: contestant.symbol,
      isIndependent: false,
    });
    const row = await tx.contestCandidate.create({
      data: {
        contestId: contest.id,
        identityId: identity.id,
        candidateProfileId: contestant.candidateProfileId,
        candidateName: contestant.displayName,
        partyName: contestant.partyName,
        partySymbol: contestant.symbol,
        ballotNumber: contestant.ballotNumber,
        managedByOrganizationId: PTI_ID,
        affiliation: contestant.affiliation,
        isIndependent: false,
        rosterStatus: "ACTIVE",
      },
    });
    await tx.auditLog.create({
      data: {
        userId: adminId,
        organizationId: PTI_ID,
        action: "CONTESTANT_CREATED",
        entityType: "ContestCandidate",
        entityId: row.id,
        metadata: {
          contestId: contest.id,
          constituencyId: contest.constituencyId,
          electionId: contest.constituency.electionId,
          affiliation: row.affiliation,
          isIndependent: row.isIndependent,
          candidateProfileId: row.candidateProfileId,
          ballotNumber: row.ballotNumber,
        },
      },
    });
    created.push(row);
  }
  const roster = await tx.contestantRoster.create({
    data: { organizationId: PTI_ID, contestId: contest.id },
  });
  const version = roster.version + 1;
  const snapshot = created
    .slice()
    .sort((a, b) => a.ballotNumber - b.ballotNumber)
    .map((row) => ({
      id: row.id,
      displayName: row.candidateName,
      affiliation: row.affiliation,
      partyName: row.partyName,
      isIndependent: row.isIndependent,
      symbol: row.partySymbol,
      ballotNumber: row.ballotNumber,
      candidateProfileId: row.candidateProfileId,
    }));
  const versionRow = await tx.contestantRosterVersion.create({
    data: {
      rosterId: roster.id,
      version,
      publishedByUserId: adminId,
      contestantCount: snapshot.length,
      snapshot,
    },
  });
  const referenced = await tx.candidateVoteEntry.findFirst({
    where: {
      contestCandidate: { contestId: contest.id, managedByOrganizationId: PTI_ID },
      submission: { organizationId: PTI_ID, isLatestAccepted: true, numericalStatus: "PROVISIONAL_ACCEPTED" },
    },
    select: { id: true },
  });
  if (referenced) fail(`${contest.constituency.code} already has accepted results, so it cannot be published.`);
  const now = new Date();
  await tx.contestantRoster.update({
    where: { id: roster.id },
    data: {
      status: "PUBLISHED",
      version,
      reviewedAt: now,
      reviewedByUserId: adminId,
      publishedAt: now,
      publishedByUserId: adminId,
      lockedAt: null,
      sourceKind: "NONE",
      sourceReference: null,
      sourceNotedAt: null,
      completenessAcknowledged: false,
      officiallyVerified: false,
    },
  });
  await tx.auditLog.create({
    data: {
      userId: adminId,
      organizationId: PTI_ID,
      action: "CONTESTANT_ROSTER_PUBLISHED",
      entityType: "ContestantRoster",
      entityId: roster.id,
      metadata: {
        contestId: contest.id,
        version,
        status: "PUBLISHED",
        snapshotId: versionRow.id,
        contestantCount: snapshot.length,
        sourceKind: "NONE",
        officiallyVerified: false,
      },
    },
  });
}

async function footprint() {
  const [users, organizations, agents, invitations, results, historicalBallots, geBallots] = await Promise.all([
    prisma.user.count(),
    prisma.organization.count(),
    prisma.pollingAgentAssignment.count(),
    prisma.pollingAgentInvitation.count(),
    prisma.resultSubmission.count(),
    prisma.contestCandidate.count({ where: { contest: { constituency: { electionId: { not: ELECTION_ID } } } } }),
    prisma.contestCandidate.count({ where: { contest: { constituency: { electionId: ELECTION_ID } } } }),
  ]);
  return { users, organizations, agents, invitations, results, historicalBallots, geBallots };
}

async function main() {
  const before = await footprint();
  const context = await loadContext();
  const seats = planFor(context.contests, context.registrations, context.parties);
  const contestIds = seats.map((seat) => seat.contest.id);
  const existingRows = await prisma.contestCandidate.findMany({
    where: { contestId: { in: contestIds }, managedByOrganizationId: PTI_ID },
  });
  const rosters = await prisma.contestantRoster.findMany({
    where: { organizationId: PTI_ID, contestId: { in: contestIds } },
  });
  const complete =
    existingRows.length === 100 &&
    rosters.length === 20 &&
    rosters.every((roster) => roster.status === "PUBLISHED" && roster.publishedByUserId === context.admin.id && roster.officiallyVerified === false) &&
    seats.every((seat) => sameRoster(existingRows.filter((row) => row.contestId === seat.contest.id), seat.contestants));
  if (existingRows.length || rosters.length) {
    if (!complete) fail("GE-2024 ballot lists are partially present. No additional rows were written.");
    console.log(JSON.stringify({ status: "already-present", ...summarize(seats, existingRows, rosters) }, null, 2));
    return;
  }
  if (before.geBallots !== 0) fail("GE-2024 already has ballot entries outside the PTI roster.");

  await prisma.$transaction(
    async (tx) => {
      for (const seat of seats) await publishSeat(tx, seat, context.admin.id);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 120000 },
  );

  const after = await footprint();
  const rows = await prisma.contestCandidate.findMany({
    where: { contestId: { in: contestIds } },
    include: { identity: true },
  });
  const published = await prisma.contestantRoster.findMany({
    where: { organizationId: PTI_ID, contestId: { in: contestIds } },
    include: { versions: true },
  });
  const linkedProfiles = new Set(rows.filter((row) => row.affiliation === "OWN_PARTY").map((row) => row.candidateProfileId));
  const oppositionAccounts = rows.filter((row) => row.affiliation !== "OWN_PARTY" && row.candidateProfileId);
  const otherOwners = rows.filter((row) => row.managedByOrganizationId !== PTI_ID);
  const audits = await prisma.auditLog.count({
    where: {
      userId: context.admin.id,
      organizationId: PTI_ID,
      action: { in: ["CONTESTANT_CREATED", "CONTESTANT_ROSTER_PUBLISHED"] },
      entityId: { in: [...rows.map((row) => row.id), ...published.map((roster) => roster.id)] },
    },
  });
  const problems = [];
  if (rows.length !== 100) problems.push(`ballot entries ${rows.length}`);
  if (published.length !== 20 || published.some((roster) => roster.status !== "PUBLISHED" || roster.versions.length !== 1 || roster.versions[0].contestantCount !== 5)) {
    problems.push("published roster count");
  }
  if (rows.filter((row) => row.affiliation === "OWN_PARTY").length !== 20 || linkedProfiles.size !== 17) problems.push("own-candidate links");
  if (rows.filter((row) => row.affiliation === "OPPOSING_PARTY").length !== 80 || oppositionAccounts.length) problems.push("opposition entries");
  if (otherOwners.length) problems.push("party isolation");
  if (audits !== 120) problems.push(`audit rows ${audits}`);
  if (after.users !== before.users || after.organizations !== before.organizations) problems.push("accounts or parties changed");
  if (after.agents !== before.agents || after.invitations !== before.invitations || after.results !== before.results) problems.push("agents or results changed");
  if (after.historicalBallots !== before.historicalBallots) problems.push("historical ballots changed");
  if (rows.some((row) => !row.identityId || row.identity?.verificationStatus !== "UNVERIFIED")) problems.push("contestant identity");
  if (!seats.every((seat) => sameRoster(rows.filter((row) => row.contestId === seat.contest.id), seat.contestants))) problems.push("contestant composition");
  if (problems.length) fail(`Validation failed after insert: ${problems.join("; ")}.`);
  console.log(JSON.stringify({ status: "published", ...summarize(seats, rows, published) }, null, 2));
}

function summarize(seats, rows, rosters) {
  const rosterByContest = new Map(rosters.map((roster) => [roster.contestId, roster.status]));
  return {
    lists: seats.map((seat) => ({
      code: seat.contest.constituency.code,
      name: seat.contest.constituency.name,
      province: seat.contest.constituency.province,
      publicationStatus: rosterByContest.get(seat.contest.id) || "PUBLISHED",
      contestants: seat.contestants.map((row) => ({
        name: row.displayName,
        party: row.code,
        symbol: row.symbol,
      })),
    })),
  };
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
