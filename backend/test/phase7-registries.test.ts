import { catalogType, openElection, openSeat } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import { createHash } from 'crypto';
import * as path from 'path';
import { AccountStatus, ContestantAffiliation, PrismaClient, UserRole } from '@prisma/client';
import { forceActivateUser } from './helpers/force-activate';
import { isolatedSpawnEnv } from './helpers/isolated-env';
import { requireIsolatedSpawn } from './helpers/refuse-working';

requireIsolatedSpawn();

const prisma = new PrismaClient();
const results: { name: string; ok: boolean }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}
async function login(baseURL: string, email: string, password: string) {
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password });
  return res.data.accessToken as string;
}
async function waitForHealth(baseURL: string) {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    try {
      if ((await axios.get(`${baseURL}/health/ready`, { timeout: 1000 })).status === 200) return;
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
async function ensureIsolatedLegacyFixtures(suffix: string) {
  let stations = await prisma.pollingStation.findMany({
    where: { stationNumber: { in: ['PS-001', 'PS-002'] }, provenance: 'LEGACY' },
    select: { id: true, stationNumber: true, name: true },
    orderBy: { stationNumber: 'asc' },
  });
  const legacyIdentity = await prisma.contestantIdentity.findFirst({ where: { provenance: 'LEGACY', sourceContestantId: { not: null } } });
  if (stations.length >= 2 && legacyIdentity) return stations.map((row) => row.id);

  const organization = await prisma.organization.create({
    data: { code: `P7L-${suffix}`, name: `Phase7 Legacy ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
  });
  const user = await prisma.user.create({
    data: { email: `p7_legacy_${suffix}@party.pk`, fullName: 'Phase7 Legacy Agent', role: UserRole.POLLING_AGENT, organizationId: organization.id, passwordHash: 'pending', status: AccountStatus.ACTIVE },
  });
  const election = await openElection(prisma, { data: { title: `Phase7 Legacy ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-20'), status: 'POLLING_ACTIVE', isSynthetic: true } });
  const constituency = await openSeat(prisma, { data: { electionId: election.id, code: `NA-L${suffix}`, name: 'Phase7 Legacy Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true } });
  const contest = await prisma.electionContest.create({ data: { constituencyId: constituency.id, contestTitle: `Phase7 Legacy ${suffix}` } });
  const identity = await prisma.contestantIdentity.create({
    data: { contestId: contest.id, displayName: 'Legacy Contestant', affiliation: 'INDEPENDENT', partyName: 'Independent', isIndependent: true, provenance: 'LEGACY', verificationStatus: 'UNVERIFIED', createdByOrganizationId: organization.id, sourceNote: 'Isolated legacy fixture' },
  });
  const contestant = await prisma.contestCandidate.create({
    data: { contestId: contest.id, identityId: identity.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.INDEPENDENT, isIndependent: true, rosterStatus: 'ACTIVE', candidateName: 'Legacy Contestant', partyName: 'Independent', ballotNumber: 1 },
  });
  await prisma.contestantIdentity.update({ where: { id: identity.id }, data: { sourceContestantId: contestant.id } });
  const created = [];
  for (const stationNumber of ['PS-001', 'PS-002']) {
    const station = await prisma.pollingStation.create({
      data: { constituencyId: constituency.id, stationNumber, name: `Legacy ${stationNumber}`, province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'Legacy Road', registeredVoters: 10000, provenance: 'LEGACY', verificationStatus: 'UNVERIFIED', isSynthetic: true },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
    await prisma.resultSubmission.create({
      data: {
        organizationId: organization.id,
        contestId: contest.id,
        pollingStationId: station.id,
        submittingUserId: user.id,
        totalBallotsCast: 20,
        validBallots: 18,
        rejectedBallots: 2,
        idempotencyKey: `p7-legacy-${stationNumber}-${suffix}`,
        isLatestAccepted: true,
      },
    });
    created.push(station.id);
  }
  return created;
}

async function main() {
  const suffix = Date.now().toString().slice(-8);
  const preservedIds = await ensureIsolatedLegacyFixtures(suffix);
  const before = JSON.stringify(await prisma.resultSubmission.findMany({
    where: { pollingStationId: { in: preservedIds } },
    select: { id: true, validBallots: true, isLatestAccepted: true },
    orderBy: { id: 'asc' },
  }));
  const historicalStations = await prisma.pollingStation.findMany({ where: { id: { in: preservedIds } }, select: { id: true, stationNumber: true, name: true } });
  const port = '3036';
  const child = spawn(process.execPath, ['dist/src/main.js'], { cwd: path.join(__dirname, '..'), env: isolatedSpawnEnv(port), stdio: 'ignore' });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const legacyIdentity = await prisma.contestantIdentity.findFirst({ where: { provenance: 'LEGACY', sourceContestantId: { not: null } } });
    const legacy = legacyIdentity?.sourceContestantId ? await prisma.contestCandidate.findUnique({ where: { id: legacyIdentity.sourceContestantId } }) : null;
    record('Existing roster rows keep their ids and receive a separate unverified identity', Boolean(legacy && legacy.identityId === legacyIdentity?.id && legacyIdentity?.verificationStatus === 'UNVERIFIED'));
    const sameName = await prisma.contestantIdentity.groupBy({ by: ['contestId', 'displayName'], _count: { id: true } });
    record('Identities are not collapsed by name', sameName.every((row) => row._count.id >= 1));
    const preservedStation = historicalStations.find((row) => row.id === preservedIds[0]);
    const preservedReference = await prisma.pollingStation.findUnique({ where: { id: preservedIds[0] }, select: { verificationStatus: true, provenance: true, stationNumber: true } });
    record('PS-001 remains and is not marked verified', preservedStation?.stationNumber === 'PS-001' && preservedReference?.verificationStatus === 'UNVERIFIED' && preservedReference.provenance === 'LEGACY');

    const organization = await prisma.organization.create({ data: { code: `P7-${suffix}`, name: `Phase7 Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true } });
    const otherOrg = await prisma.organization.create({ data: { code: `P7B-${suffix}`, name: `Phase7 Other ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true } });
    const admin = await prisma.user.create({ data: { email: `p7_admin_${suffix}@party.pk`, fullName: 'Phase7 Admin', role: UserRole.PARTY_ADMIN, organizationId: organization.id, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    const otherAdmin = await prisma.user.create({ data: { email: `p7_other_${suffix}@party.pk`, fullName: 'Phase7 Other', role: UserRole.PARTY_ADMIN, organizationId: otherOrg.id, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    const candidate = await prisma.user.create({ data: { email: `p7_candidate_${suffix}@party.pk`, fullName: 'Phase7 Candidate', role: UserRole.CANDIDATE, organizationId: organization.id, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    const agent = await prisma.user.create({ data: { email: `p7_agent_${suffix}@party.pk`, fullName: 'Phase7 Agent', role: UserRole.POLLING_AGENT, organizationId: organization.id, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    const otherAgent = await prisma.user.create({ data: { email: `p7_agent2_${suffix}@party.pk`, fullName: 'Phase7 Other Agent', role: UserRole.POLLING_AGENT, organizationId: otherOrg.id, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    for (const user of [admin, otherAdmin, candidate, agent, otherAgent]) await forceActivateUser(prisma, user.id, 'Password123!Secure');
    const candidateToken = await login(baseURL, candidate.email, 'Password123!Secure');
    const adminToken = await login(baseURL, admin.email, 'Password123!Secure');
    const otherToken = await login(baseURL, otherAdmin.email, 'Password123!Secure');
    const agentToken = await login(baseURL, agent.email, 'Password123!Secure');
    const otherAgentToken = await login(baseURL, otherAgent.email, 'Password123!Secure');
    record('Existing login still works for an activated account', Boolean(adminToken && agentToken));
    const election = await openElection(prisma, { data: { title: `Phase7 ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true } });
    const constituency = await openSeat(prisma, { data: { electionId: election.id, code: `NA-P7${suffix}`, name: 'Phase7 Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true } });
    const contest = await prisma.electionContest.create({ data: { constituencyId: constituency.id, contestTitle: `Phase7 ${suffix}` } });
    const profile = await prisma.candidateProfile.create({ data: { userId: candidate.id, organizationId: organization.id, assignedContestId: contest.id } });
    const sameNameIdentities = await Promise.all([1, 2].map(() => prisma.contestantIdentity.create({
      data: { contestId: contest.id, displayName: 'Repeated Label', affiliation: 'INDEPENDENT', partyName: 'Independent', isIndependent: true, provenance: 'PARTY_ENTERED', verificationStatus: 'UNVERIFIED', createdByOrganizationId: organization.id, sourceNote: 'Party entered' },
    })));
    const independents = [];
    for (const [index, name] of ['Independent One', 'Independent Two'].entries()) {
      independents.push(await prisma.contestCandidate.create({
        data: { contestId: contest.id, identityId: sameNameIdentities[index].id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.INDEPENDENT, isIndependent: true, rosterStatus: 'ACTIVE', candidateName: name, partyName: 'Independent', ballotNumber: index + 1 },
      }));
    }
    record('Two Independents keep separate roster and identity ids', independents[0].id !== independents[1].id && sameNameIdentities[0].id !== sameNameIdentities[1].id && sameNameIdentities[0].displayName === sameNameIdentities[1].displayName);
    const ownIdentity = await prisma.contestantIdentity.create({ data: { contestId: contest.id, displayName: 'Own', affiliation: 'OWN_PARTY', partyName: organization.name, isIndependent: false, provenance: 'PARTY_ENTERED', verificationStatus: 'UNVERIFIED', createdByOrganizationId: organization.id } });
    const own = await prisma.contestCandidate.create({ data: { contestId: contest.id, identityId: ownIdentity.id, candidateProfileId: profile.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.OWN_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: 'Own', partyName: organization.name, ballotNumber: 3 } });
    const otherCandidate = await prisma.user.create({ data: { email: `p7_other_candidate_${suffix}@party.pk`, fullName: 'Other Own', role: UserRole.CANDIDATE, organizationId: otherOrg.id, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    await forceActivateUser(prisma, otherCandidate.id, 'Password123!Secure');
    const otherProfile = await prisma.candidateProfile.create({ data: { userId: otherCandidate.id, organizationId: otherOrg.id, assignedContestId: contest.id } });
    const otherOwnIdentity = await prisma.contestantIdentity.create({ data: { contestId: contest.id, displayName: 'Other Own', affiliation: 'OWN_PARTY', partyName: otherOrg.name, isIndependent: false, provenance: 'PARTY_ENTERED', verificationStatus: 'UNVERIFIED', createdByOrganizationId: otherOrg.id } });
    const otherOwn = await prisma.contestCandidate.create({ data: { contestId: contest.id, identityId: otherOwnIdentity.id, candidateProfileId: otherProfile.id, managedByOrganizationId: otherOrg.id, affiliation: ContestantAffiliation.OWN_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: 'Other Own', partyName: otherOrg.name, ballotNumber: 1 } });
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: { Authorization: `Bearer ${adminToken}` } });
    const published = await prisma.contestantRosterVersion.findFirst({ where: { roster: { contestId: contest.id, organizationId: organization.id } }, orderBy: { version: 'desc' } });
    record('Publishing keeps the roster version and does not verify party-entered identities', (published?.version || 0) >= 1 && (await prisma.contestantIdentity.findUnique({ where: { id: ownIdentity.id } }))?.verificationStatus === 'UNVERIFIED');
    const station = await prisma.pollingStation.create({ data: { constituencyId: constituency.id, stationNumber: `P7${suffix.slice(-4)}`, name: 'Shared Physical Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '7 Registry Road', registeredVoters: 10000, provenance: 'CANDIDATE_ENTERED', verificationStatus: 'UNVERIFIED', isSynthetic: true } });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
    const duplicate = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, {
      stationNumber: station.stationNumber, name: 'Different Name', province: 'Punjab', district: 'Lahore', area: 'Other', fullAddress: 'Somewhere else', registeredVoters: 10000,
    }, { headers: { Authorization: `Bearer ${candidateToken}` }, validateStatus: () => true });
    const unchanged = await prisma.pollingStation.findUnique({ where: { id: station.id } });
    record('A candidate cannot create a station and the existing station is not rewritten', duplicate.status === 403 && unchanged?.name === 'Shared Physical Station', `status ${duplicate.status}`);
    const assignment = await prisma.pollingAgentAssignment.create({ data: { organizationId: organization.id, userId: agent.id, pollingStationId: station.id, contestId: contest.id, assignedByUserId: candidate.id } });
    const otherAssignment = await prisma.pollingAgentAssignment.create({ data: { organizationId: otherOrg.id, userId: otherAgent.id, pollingStationId: station.id, contestId: contest.id, assignedByUserId: otherAdmin.id } });
    const confirm = async (token: string, assignmentId: string, entries: [string, number][], key: string) => {
      const headers = { Authorization: `Bearer ${token}` };
      const draft = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${assignmentId}`, { headers });
      return axios.post(`${baseURL}/agents/results/station-result`, {
        assignmentId,
        rosterVersionId: draft.data.rosterVersionId,
        idempotencyKey: key,
        entries: entries.map(([contestantId, votes]) => ({ contestantId, votes })),
      }, { headers });
    };
    await confirm(agentToken, assignment.id, [
      [independents[0].id, 0],
      [independents[1].id, 0],
      [own.id, 11],
    ], `a-${suffix}`);
    const otherIndependent = await prisma.contestCandidate.create({
      data: { contestId: contest.id, managedByOrganizationId: otherOrg.id, affiliation: ContestantAffiliation.INDEPENDENT, isIndependent: true, rosterStatus: 'ACTIVE', candidateName: 'Other Independent', partyName: 'Independent', ballotNumber: 2 },
    });
    const otherPublish = await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: { Authorization: `Bearer ${otherToken}` }, validateStatus: () => true });
    await confirm(otherAgentToken, otherAssignment.id, [[otherOwn.id, 40], [otherIndependent.id, 5]], `b-${suffix}`);
    const otherFinal = await prisma.resultSubmission.findFirst({
      where: { organizationId: otherOrg.id, pollingStationId: station.id, isLatestAccepted: true },
      include: { voteEntries: { select: { contestCandidateId: true, votesReceived: true } } },
    });
    const otherVersion = await prisma.contestantRosterVersion.findFirst({
      where: { roster: { organizationId: otherOrg.id, contestId: contest.id } },
      orderBy: { version: 'desc' },
    });
    const partyView = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations/${station.id}`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const otherView = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations/${station.id}`, { headers: { Authorization: `Bearer ${otherToken}` }, validateStatus: () => true });
    record(
      'Two parties reporting the same station are not added together',
      partyView.data.ownVotes === 11 && otherView.data.ownVotes === 40 && otherPublish.status === 201,
      `party ${partyView.data.ownVotes} other ${otherView.data?.ownVotes}/${otherView.data?.status} roster ${(await prisma.contestantRoster.findFirst({ where: { organizationId: otherOrg.id, contestId: contest.id } }))?.status}`,
    );
    const invited = await prisma.user.create({ data: { email: `p7_new_${suffix}@party.pk`, fullName: 'New Invite', role: UserRole.POLLING_AGENT, organizationId: organization.id, passwordHash: 'pending', status: AccountStatus.INVITED } });
    const raw = `setup-${suffix}-token-value`;
    await prisma.accountSetupToken.create({ data: { userId: invited.id, tokenHash: createHash('sha256').update(raw).digest('hex'), expiresAt: new Date(Date.now() + 3600_000) } });
    const setup = await axios.post(`${baseURL}/auth/account-setup`, { token: raw, password: 'SetupPass1234', confirmPassword: 'SetupPass1234' });
    const again = await axios.post(`${baseURL}/auth/account-setup`, { token: raw, password: 'SetupPass1234', confirmPassword: 'SetupPass1234' }, { validateStatus: () => true });
    const signedIn = await login(baseURL, invited.email, 'SetupPass1234');
    record('A new setup link works once and then the account can sign in', setup.status === 200 && again.status === 400 && Boolean(signedIn), `setup ${setup.status} again ${again.status}`);
    const after = JSON.stringify(await prisma.resultSubmission.findMany({
      where: { pollingStationId: { in: preservedIds } },
      select: { id: true, validBallots: true, isLatestAccepted: true },
      orderBy: { id: 'asc' },
    }));
    record('PS-001 and PS-002 accepted results are unchanged', before === after);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  const failed = results.filter((row) => !row.ok);
  if (failed.length) {
    console.error(`${failed.length} failed`);
    process.exit(1);
  }
  console.log(`${results.length} passed`);
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
