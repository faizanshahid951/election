import { catalogType, openElection, openSeat } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { io } from 'socket.io-client';
import { AccountStatus, ContestantAffiliation, PrismaClient, UserRole } from '@prisma/client';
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
const preservedIds = ['3fee15a8-a86b-4346-bdb6-3521682d7b68', '6896cb4f-c90d-4f50-81fd-b8d697b10cfa'];

async function main() {
  const before = JSON.stringify(await prisma.resultSubmission.findMany({
    where: { pollingStationId: { in: preservedIds } },
    select: { id: true, validBallots: true, isLatestAccepted: true, voteEntries: { select: { votesReceived: true } } },
    orderBy: { id: 'asc' },
  }));
  const port = '3035';
  const child = spawn(process.execPath, ['dist/src/main.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: port }, stdio: 'ignore' });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const suffix = Date.now().toString().slice(-8);
    const organization = await prisma.organization.create({ data: { code: `P6-${suffix}`, name: `Phase6 Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true } });
    const otherOrg = await prisma.organization.create({ data: { code: `P6B-${suffix}`, name: `Phase6 Other ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true } });
    const users = {
      admin: { email: `p6_admin_${suffix}@party.pk`, fullName: 'Phase6 Admin', role: UserRole.PARTY_ADMIN, organizationId: organization.id },
      agent: { email: `p6_agent_${suffix}@party.pk`, fullName: 'Phase6 Agent', role: UserRole.POLLING_AGENT, organizationId: organization.id },
      other: { email: `p6_other_${suffix}@party.pk`, fullName: 'Phase6 Other Admin', role: UserRole.PARTY_ADMIN, organizationId: otherOrg.id },
      candidate: { email: `p6_candidate_${suffix}@party.pk`, fullName: 'Own Candidate', role: UserRole.CANDIDATE, organizationId: organization.id },
      secondCandidate: { email: `p6_candidate2_${suffix}@party.pk`, fullName: 'Second Own', role: UserRole.CANDIDATE, organizationId: organization.id },
    };
    const created: Record<string, { id: string }> = {};
    for (const [key, value] of Object.entries(users)) {
      const user = await prisma.user.create({ data: { ...value, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
      await forceActivateUser(prisma, user.id, 'Password123!Secure');
      created[key] = user;
    }
    const adminToken = await login(baseURL, users.admin.email, 'Password123!Secure');
    const agentToken = await login(baseURL, users.agent.email, 'Password123!Secure');
    const otherToken = await login(baseURL, users.other.email, 'Password123!Secure');
    const candidateToken = await login(baseURL, users.candidate.email, 'Password123!Secure');
    const headers = { Authorization: `Bearer ${agentToken}` };
    const adminHeaders = { Authorization: `Bearer ${adminToken}` };
    const election = await openElection(prisma, { data: { title: `Phase6 NA ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true } });
    const secondElection = await openElection(prisma, { data: { title: `Phase6 PA ${suffix}`, typeIds: [(await catalogType(prisma, 'Provincial Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true } });
    const constituency = await openSeat(prisma, { data: { electionId: election.id, code: `NA-P6${suffix}`, name: 'Phase6 Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true } });
    const secondConstituency = await openSeat(prisma, { data: { electionId: secondElection.id, code: `PP-P6${suffix}`, name: 'Phase6 Second Halqa', electionTypeId: (await catalogType(prisma, 'Provincial Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true } });
    const contest = await prisma.electionContest.create({ data: { constituencyId: constituency.id, contestTitle: `Phase6 contest ${suffix}` } });
    const secondContest = await prisma.electionContest.create({ data: { constituencyId: secondConstituency.id, contestTitle: `Phase6 second ${suffix}` } });
    const profile = await prisma.candidateProfile.create({ data: { userId: created.candidate.id, organizationId: organization.id, assignedContestId: contest.id } });
    const names = [
      ['Own Candidate', ContestantAffiliation.OWN_PARTY, profile.id],
      ['Independent A', ContestantAffiliation.INDEPENDENT, null],
      ['Independent B', ContestantAffiliation.INDEPENDENT, null],
      ['Independent C', ContestantAffiliation.INDEPENDENT, null],
    ] as const;
    const rows = [];
    for (const [index, [name, affiliation, profileId]] of names.entries()) {
      rows.push(await prisma.contestCandidate.create({
        data: {
          contestId: contest.id,
          candidateProfileId: profileId,
          managedByOrganizationId: organization.id,
          affiliation,
          isIndependent: affiliation === ContestantAffiliation.INDEPENDENT,
          rosterStatus: 'ACTIVE',
          candidateName: name,
          partyName: affiliation === ContestantAffiliation.OWN_PARTY ? organization.name : 'Independent',
          ballotNumber: index + 1,
        },
      }));
    }
    const secondProfile = await prisma.candidateProfile.create({ data: { userId: created.secondCandidate.id, organizationId: organization.id, assignedContestId: secondContest.id } });
    const secondOwn = await prisma.contestCandidate.create({ data: { contestId: secondContest.id, candidateProfileId: secondProfile.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.OWN_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: 'Second Own', partyName: organization.name, ballotNumber: 1 } });
    const secondOpp = await prisma.contestCandidate.create({ data: { contestId: secondContest.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.OPPOSING_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: 'Second Opponent', partyName: 'Other', ballotNumber: 2 } });
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: adminHeaders });
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: secondContest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: adminHeaders });
    const makeStation = async (code: string, name: string, constituencyId: string, contestId: string) => {
      const station = await prisma.pollingStation.create({ data: { constituencyId, stationNumber: code, name, province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: `${name} Road`, registeredVoters: 10000, isSynthetic: true } });
      await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId } });
      const assignment = await prisma.pollingAgentAssignment.create({ data: { organizationId: organization.id, userId: created.agent.id, pollingStationId: station.id, contestId, assignedByUserId: created.candidate.id } });
      return { station, assignment };
    };
    const first = await makeStation(`A6${suffix.slice(-4)}`, 'Phase6 Station A', constituency.id, contest.id);
    const second = await makeStation(`B6${suffix.slice(-4)}`, 'Phase6 Station B', constituency.id, contest.id);
    const missing = await makeStation(`C6${suffix.slice(-4)}`, 'Phase6 Missing Station', constituency.id, contest.id);
    const otherHalqa = await makeStation(`D6${suffix.slice(-4)}`, 'Phase6 Other Halqa', secondConstituency.id, secondContest.id);
    const confirm = async (assignmentId: string, votes: Record<string, number>, key: string) => {
      const draft = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${assignmentId}`, { headers });
      return axios.post(`${baseURL}/agents/results/station-result`, {
        assignmentId,
        rosterVersionId: draft.data.rosterVersionId,
        idempotencyKey: key,
        entries: Object.entries(votes).map(([contestantId, value]) => ({ contestantId, votes: value })),
      }, { headers });
    };
    await prisma.resultSubmission.create({
      data: {
        organizationId: organization.id,
        contestId: contest.id,
        pollingStationId: first.station.id,
        submittingUserId: created.agent.id,
        reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES',
        isLatestAccepted: true,
        totalBallotsCast: 500,
        validBallots: 500,
        rejectedBallots: 0,
        idempotencyKey: `prov-${suffix}`,
        voteEntries: { create: [{ contestCandidateId: rows[0].id, votesReceived: 500 }] },
      },
    });
    await confirm(first.assignment.id, { [rows[0].id]: 20, [rows[1].id]: 15, [rows[2].id]: 2, [rows[3].id]: 0 }, `s1-${suffix}`);
    await confirm(second.assignment.id, { [rows[0].id]: 20, [rows[1].id]: 3, [rows[2].id]: 18, [rows[3].id]: 0 }, `s2-${suffix}`);
    await confirm(otherHalqa.assignment.id, { [secondOwn.id]: 7, [secondOpp.id]: 4 }, `s4-${suffix}`);
    const party = await axios.get(`${baseURL}/results/comparison/constituencies`, { headers: adminHeaders });
    const primary = party.data.rows.find((row: { contestId: string }) => row.contestId === contest.id);
    const secondary = party.data.rows.find((row: { contestId: string }) => row.contestId === secondContest.id);
    const stations = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: adminHeaders });
    const stationA = stations.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === first.station.id);
    const stationB = stations.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === second.station.id);
    const stationC = stations.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === missing.station.id);
    const detail = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations/${first.station.id}`, { headers: adminHeaders });
    const zeroLine = detail.data.contestants.find((row: { contestantId: string }) => row.contestantId === rows[3].id);
    record('One station keeps its own highest opponent', stationA.ownVotes === 20 && stationA.highestOpponentVotes === 15 && stationA.ownVoteShare === '54.05' && stationA.finalResultStatus === 'Final Submitted' && stationA.assignedAgent === 'Phase6 Agent');
    record('A different station can have a different highest opponent', stationB.highestOpponentVotes === 18 && stationB.highestOpponentVotes !== stationA.highestOpponentVotes);
    record('Halqa total follows contestant ids, not the sum of station opponents', primary.ownVotes === 40 && primary.highestOpponentVotes === 20 && primary.highestOpponentContestantId === rows[2].id && primary.voteDifference === 20 && primary.ownVoteShare === '51.28');
    record('An explicit zero stays zero and a missing station is not counted as zero', zeroLine.votes === 0 && stationC.ownVotes === null && stationC.finalResultStatus === 'Pending' && primary.stationsReported === 2 && primary.totalStations === 3);
    record('Coverage is labeled from registered stations', primary.reportingProgress === 67 && primary.coverageLabel === 'Registered Stations Reporting' && party.data.officialCertification === false);
    record('A second halqa is aggregated separately', secondary.ownVotes === 7 && secondary.highestOpponentVotes === 4 && secondary.constituency !== primary.constituency);
    record('Provisional votes are not mixed into the final total', primary.ownVotes === 40);
    const request = await axios.post(`${baseURL}/agents/results/final-corrections`, {
      assignmentId: first.assignment.id,
      contestantId: rows[0].id,
      correctedVotes: 10,
      reason: 'Recount of the own candidate bundle',
      idempotencyKey: `req-${suffix}`,
    }, { headers });
    const socket = io(baseURL, { auth: { token: adminToken }, transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('socket connect timeout')), 8000);
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    const corrected = new Promise<boolean>((resolve) => {
      socket.once('result.corrected', () => resolve(true));
      setTimeout(() => resolve(false), 8000);
    });
    socket.emit('subscribe', { contestId: contest.id });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await axios.post(`${baseURL}/results/final-corrections/${request.data.id}/apply`, { idempotencyKey: `apply-${suffix}` }, { headers: adminHeaders });
    const live = await corrected;
    const refreshed = await axios.get(`${baseURL}/results/comparison/constituencies`, { headers: adminHeaders });
    const again = await axios.get(`${baseURL}/results/comparison/constituencies`, { headers: adminHeaders });
    const updated = refreshed.data.rows.find((row: { contestId: string }) => row.contestId === contest.id);
    const repeated = again.data.rows.find((row: { contestId: string }) => row.contestId === contest.id);
    record('An approved correction replaces the station total once', live && updated.ownVotes === 30 && updated.highestOpponentVotes === 20 && updated.voteDifference === 10);
    record('Refreshing returns the same server totals', repeated.ownVotes === updated.ownVotes && repeated.highestOpponentContestantId === updated.highestOpponentContestantId);
    socket.close();
    const candidateStations = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${candidateToken}` } });
    const candidateOther = await axios.get(`${baseURL}/results/comparison/contests/${secondContest.id}/stations`, { headers: { Authorization: `Bearer ${candidateToken}` }, validateStatus: () => true });
    const otherParty = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${otherToken}` }, validateStatus: () => true });
    record('A candidate sees only the assigned contest', candidateStations.data.stations.length === 3 && candidateOther.status === 404 && otherParty.status === 404);
    const after = JSON.stringify(await prisma.resultSubmission.findMany({
      where: { pollingStationId: { in: preservedIds } },
      select: { id: true, validBallots: true, isLatestAccepted: true, voteEntries: { select: { votesReceived: true } } },
      orderBy: { id: 'asc' },
    }));
    record('PS-001 and PS-002 records are unchanged', before === after);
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
