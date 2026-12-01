import { catalogType, openElection, openSeat } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { io } from 'socket.io-client';
import { AccountStatus, ContestantAffiliation, PrismaClient, ResultReportKind, UserRole } from '@prisma/client';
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
const results: { name: string; ok: boolean; detail?: string }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}
function errBody(err: unknown) {
  if (axios.isAxiosError(err)) return { status: err.response?.status, message: err.response?.data?.message };
  throw err;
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

async function main() {
  const historical = await prisma.candidateVoteEntry.findMany({ select: { id: true, votesReceived: true } });
  const historicalSubmissions = await prisma.resultSubmission.findMany({ select: { id: true, validBallots: true, isLatestAccepted: true, reportKind: true } });
  const port = '3022';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const suffix = Date.now().toString().slice(-8);
    const organization = await prisma.organization.create({
      data: { code: `CMP-${suffix}`, name: `Compare Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const otherOrg = await prisma.organization.create({
      data: { code: `CMX-${suffix}`, name: `Other Compare Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const admin = await prisma.user.create({
      data: { email: `cmp_admin_${suffix}@party.pk`, fullName: 'Compare Admin', passwordHash: 'pending', role: UserRole.PARTY_ADMIN, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const otherAdmin = await prisma.user.create({
      data: { email: `cmp_other_${suffix}@party.pk`, fullName: 'Other Compare Admin', passwordHash: 'pending', role: UserRole.PARTY_ADMIN, status: AccountStatus.ACTIVE, organizationId: otherOrg.id },
    });
    const candidateUser = await prisma.user.create({
      data: { email: `cmp_candidate_${suffix}@party.pk`, fullName: 'Compare Own', passwordHash: 'pending', role: UserRole.CANDIDATE, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const secondCandidateUser = await prisma.user.create({
      data: { email: `cmp_candidate2_${suffix}@party.pk`, fullName: 'Second Own', passwordHash: 'pending', role: UserRole.CANDIDATE, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const agent = await prisma.user.create({
      data: { email: `cmp_agent_${suffix}@party.pk`, fullName: 'Compare Agent', passwordHash: 'pending', role: UserRole.POLLING_AGENT, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    for (const user of [admin, otherAdmin, candidateUser, secondCandidateUser, agent]) await forceActivateUser(prisma, user.id, 'Password123!Secure');
    const adminToken = await login(baseURL, admin.email, 'Password123!Secure');
    const otherToken = await login(baseURL, otherAdmin.email, 'Password123!Secure');
    const candidateToken = await login(baseURL, candidateUser.email, 'Password123!Secure');
    const secondToken = await login(baseURL, secondCandidateUser.email, 'Password123!Secure');
    const agentToken = await login(baseURL, agent.email, 'Password123!Secure');
    const agentHeaders = { Authorization: `Bearer ${agentToken}` };
    const adminHeaders = { Authorization: `Bearer ${adminToken}` };

    const election = await openElection(prisma, {
      data: { title: `Compare NA ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true },
    });
    const otherElection = await openElection(prisma, {
      data: { title: `Compare PA ${suffix}`, typeIds: [(await catalogType(prisma, 'Provincial Assembly')).id], date: new Date('2026-11-20'), status: 'POLLING_ACTIVE', isSynthetic: true },
    });
    const seat = await openSeat(prisma, {
      data: { electionId: election.id, code: `NA-P${suffix.slice(-4)}`, name: 'Primary Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true },
    });
    const secondSeat = await openSeat(prisma, {
      data: { electionId: otherElection.id, code: `PP-S${suffix.slice(-4)}`, name: 'Primary Halqa', electionTypeId: (await catalogType(prisma, 'Provincial Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true },
    });
    const contest = await prisma.electionContest.create({ data: { constituencyId: seat.id, contestTitle: 'Primary contest' } });
    const secondContest = await prisma.electionContest.create({ data: { constituencyId: secondSeat.id, contestTitle: 'Second contest' } });
    const profile = await prisma.candidateProfile.create({
      data: { userId: candidateUser.id, organizationId: organization.id, assignedContestId: contest.id },
    });
    const secondProfile = await prisma.candidateProfile.create({
      data: { userId: secondCandidateUser.id, organizationId: organization.id, assignedContestId: secondContest.id },
    });
    const own = await prisma.contestCandidate.create({
      data: { contestId: contest.id, candidateProfileId: profile.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.OWN_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: candidateUser.fullName, partyName: organization.name, partySymbol: 'Arrow', ballotNumber: 1 },
    });
    const opponentA = await prisma.contestCandidate.create({
      data: { contestId: contest.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.OPPOSING_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: 'Opponent A', partyName: 'Party A', partySymbol: 'Lamp', ballotNumber: 2 },
    });
    const opponentB = await prisma.contestCandidate.create({
      data: { contestId: contest.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.OPPOSING_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: 'Opponent B', partyName: 'Party B', partySymbol: 'Scale', ballotNumber: 3 },
    });
    const independent = await prisma.contestCandidate.create({
      data: { contestId: contest.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.INDEPENDENT, isIndependent: true, rosterStatus: 'ACTIVE', candidateName: 'Independent One', partyName: 'Independent', partySymbol: 'Book', ballotNumber: 4 },
    });
    const independentTwo = await prisma.contestCandidate.create({
      data: { contestId: contest.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.INDEPENDENT, isIndependent: true, rosterStatus: 'ACTIVE', candidateName: 'Independent Two', partyName: 'Independent', partySymbol: 'Pen', ballotNumber: 5 },
    });
    const secondOwn = await prisma.contestCandidate.create({
      data: { contestId: secondContest.id, candidateProfileId: secondProfile.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.OWN_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: secondCandidateUser.fullName, partyName: organization.name, partySymbol: 'Arrow', ballotNumber: 1 },
    });
    const secondOpponent = await prisma.contestCandidate.create({
      data: { contestId: secondContest.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.OPPOSING_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: 'Second Opponent', partyName: 'Party C', partySymbol: 'Kite', ballotNumber: 2 },
    });
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: adminHeaders });
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: secondContest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: adminHeaders });

    async function station(contestId: string, constituencyId: string, name: string) {
      const row = await prisma.pollingStation.create({
        data: { constituencyId, stationNumber: `${name}${suffix.slice(-4)}`, name, province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '1 Compare Road', registeredVoters: 10000, isSynthetic: true },
      });
      await prisma.stationContestLink.create({ data: { pollingStationId: row.id, contestId } });
      const assignment = await prisma.pollingAgentAssignment.create({
        data: { organizationId: organization.id, userId: agent.id, pollingStationId: row.id, contestId, assignedByUserId: admin.id },
      });
      return { station: row, assignment };
    }
    const first = await station(contest.id, seat.id, 'S1');
    const second = await station(contest.id, seat.id, 'S2');
    const pending = await station(contest.id, seat.id, 'S3');
    const incomplete = await station(contest.id, seat.id, 'S4');
    const otherSeatStation = await station(secondContest.id, secondSeat.id, 'S5');

    const opened = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${first.assignment.id}`, { headers: agentHeaders });
    const rosterVersionId = opened.data.rosterVersionId as string;
    const ids = { own: own.id, a: opponentA.id, b: opponentB.id, ind: independent.id, ind2: independentTwo.id };
    const line = (votes: Record<string, number>) => Object.entries(votes).map(([contestantId, value]) => ({ contestantId, votes: value }));
    async function confirm(assignmentId: string, versionId: string, votes: Record<string, number>, key: string) {
      return axios.post(`${baseURL}/agents/results/station-result`, {
        assignmentId,
        rosterVersionId: versionId,
        idempotencyKey: key,
        entries: line(votes),
      }, { headers: agentHeaders });
    }
    await axios.post(`${baseURL}/agents/results/candidate-votes`, {
      assignmentId: first.assignment.id,
      votesReceived: 999,
      idempotencyKey: `cmp-prov-${suffix}`,
    }, { headers: agentHeaders });
    await confirm(first.assignment.id, rosterVersionId, { [ids.own]: 50, [ids.a]: 40, [ids.b]: 5, [ids.ind]: 0, [ids.ind2]: 0 }, `cmp-s1-${suffix}`);
    await confirm(second.assignment.id, rosterVersionId, { [ids.own]: 30, [ids.a]: 10, [ids.b]: 35, [ids.ind]: 5, [ids.ind2]: 0 }, `cmp-s2-${suffix}`);
    await prisma.resultSubmission.create({
      data: {
        organizationId: organization.id,
        contestId: contest.id,
        pollingStationId: incomplete.station.id,
        submittingUserId: agent.id,
        reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
        totalBallotsCast: 9,
        validBallots: 9,
        rejectedBallots: 0,
        idempotencyKey: `cmp-incomplete-${suffix}`,
        voteEntries: { create: [{ contestCandidateId: own.id, votesReceived: 9 }] },
      },
    });
    const secondOpened = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${otherSeatStation.assignment.id}`, { headers: agentHeaders });
    await confirm(otherSeatStation.assignment.id, secondOpened.data.rosterVersionId, { [secondOwn.id]: 12, [secondOpponent.id]: 8 }, `cmp-s5-${suffix}`);

    const party = await axios.get(`${baseURL}/results/comparison/constituencies`, { headers: adminHeaders });
    const primaryRow = party.data.rows.find((row: { contestId: string }) => row.contestId === contest.id);
    const secondRow = party.data.rows.find((row: { contestId: string }) => row.contestId === secondContest.id);
    record('Party admin sees one row per authorized contest', party.data.rows.length === 2 && primaryRow && secondRow && primaryRow.election !== secondRow.election && primaryRow.constituency !== secondRow.constituency);
    record(
      'Constituency totals use comparable final stations only',
      primaryRow.ownVotes === 80 && primaryRow.highestOpponentVotes === 50 && primaryRow.ownVoteShare === '45.71' && primaryRow.voteDifference === 30 && primaryRow.voteShareDifference === '17.14' && primaryRow.status === 'Leading in Reported Votes',
      JSON.stringify({ own: primaryRow?.ownVotes, highest: primaryRow?.highestOpponentVotes, share: primaryRow?.ownVoteShare, diff: primaryRow?.voteDifference, shareDiff: primaryRow?.voteShareDifference, status: primaryRow?.status }),
    );
    record(
      'Reporting coverage excludes pending and incomplete stations',
      primaryRow.stationsReported === 2 && primaryRow.totalStations === 4 && primaryRow.reportingProgress === 50,
      JSON.stringify({ reported: primaryRow?.stationsReported, total: primaryRow?.totalStations, progress: primaryRow?.reportingProgress }),
    );
    record('Second constituency is calculated separately', secondRow.ownVotes === 12 && secondRow.highestOpponentVotes === 8 && secondRow.voteDifference === 4 && secondRow.stationsReported === 1 && secondRow.totalStations === 1 && secondRow.reportingProgress === 100);
    record('Results are labeled as party-reported and not certified', party.data.label === 'Party-Reported Station Result' && party.data.officialCertification === false && primaryRow.officialCertification === false);

    const stations = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: adminHeaders });
    const s1 = stations.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === first.station.id);
    const s2 = stations.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === second.station.id);
    const s3 = stations.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === pending.station.id);
    const s4 = stations.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === incomplete.station.id);
    record('Station percentage and standing stay on that station', s1.ownVotes === 50 && s1.ownVoteShare === '52.63' && s1.voteDifference === 10 && s1.voteShareDifference === '10.53' && s1.status === 'Leading in Reported Votes' && s2.ownVotes === 30 && s2.ownVoteShare === '37.50' && s2.voteDifference === -5 && s2.status === 'Trailing in Reported Votes');
    record('Pending station has no fabricated zero total', s3.status === 'Pending' && s3.ownVotes === null && s3.highestOpponentVotes === null);
    record('Incomplete station is excluded from the comparable sum', s4.status === 'Incomplete' && s4.ownVotes === null && primaryRow.ownVotes === 80);
    record('Assigned agent is shown on the station row', s1.assignedAgent === 'Compare Agent');
    record('Provisional increment is not added to the final station total', s1.ownVotes === 50);

    const detail = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations/${first.station.id}`, { headers: adminHeaders });
    const ownLine = detail.data.contestants.find((row: { contestantId: string }) => row.contestantId === own.id);
    const independents = detail.data.contestants.filter((row: { affiliation: string }) => row.affiliation === 'INDEPENDENT');
    record('Station detail lists every published contestant and highlights the own candidate', detail.data.contestants.length === 5 && ownLine.isOwn === true && ownLine.votes === 50 && independents.length === 2 && detail.data.submittingAgent === 'Compare Agent' && detail.data.readOnly === true);

    const candidateStations = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${candidateToken}` } });
    const candidateOwn = candidateStations.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === first.station.id);
    record('Candidate sees only assigned contest station rows', candidateStations.data.contestId === contest.id && candidateOwn.ownVotes === 50 && candidateOwn.status === 'Leading in Reported Votes');
    const candidateOther = await axios.get(`${baseURL}/results/comparison/contests/${secondContest.id}/stations`, { headers: { Authorization: `Bearer ${candidateToken}` } }).then(() => ({ status: 200 })).catch(errBody);
    const secondCandidatePrimary = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${secondToken}` } }).then(() => ({ status: 200 })).catch(errBody);
    const otherParty = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${otherToken}` } }).then(() => ({ status: 200 })).catch(errBody);
    const otherList = await axios.get(`${baseURL}/results/comparison/constituencies`, { headers: { Authorization: `Bearer ${otherToken}` } });
    record('Candidate cannot open another contest', candidateOther.status === 404 && secondCandidatePrimary.status === 404, JSON.stringify({ candidateOther, secondCandidatePrimary }));
    record('Another party cannot read these results', otherParty.status === 404 && otherList.data.rows.length === 0, JSON.stringify(otherParty));

    const socket = io(baseURL, { auth: { token: adminToken }, transports: ['websocket'] });
    const otherSocket = io(baseURL, { auth: { token: otherToken }, transports: ['websocket'] });
    await Promise.all([socket, otherSocket].map((client) => new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('socket connect timeout')), 8000);
      client.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
    })));
    const denied = new Promise<boolean>((resolve) => {
      otherSocket.once('subscription.denied', () => resolve(true));
      setTimeout(() => resolve(false), 1500);
    });
    otherSocket.emit('subscribe', { contestId: contest.id });
    const accepted = new Promise<boolean>((resolve) => {
      socket.once('result.accepted', (payload: { stationId?: string }) => resolve(payload.stationId === pending.station.id));
      setTimeout(() => resolve(false), 8000);
    });
    socket.emit('subscribe', { contestId: contest.id });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await confirm(pending.assignment.id, rosterVersionId, { [ids.own]: 10, [ids.a]: 1, [ids.b]: 1, [ids.ind]: 0, [ids.ind2]: 0 }, `cmp-s3-${suffix}`);
    const eventOk = await accepted;
    const deniedOk = await denied;
    const refreshed = await axios.get(`${baseURL}/results/comparison/constituencies`, { headers: adminHeaders });
    const refreshedRow = refreshed.data.rows.find((row: { contestId: string }) => row.contestId === contest.id);
    record('Accepted final result notifies the authorized party session', eventOk === true && deniedOk === true, JSON.stringify({ eventOk, deniedOk }));
    record(
      'Refetch uses the new final snapshot once',
      refreshedRow.ownVotes === 90 && refreshedRow.highestOpponentVotes === 51 && refreshedRow.voteDifference === 39 && refreshedRow.stationsReported === 3 && refreshedRow.reportingProgress === 75 && refreshedRow.status === 'Leading in Reported Votes',
      JSON.stringify({ own: refreshedRow?.ownVotes, highest: refreshedRow?.highestOpponentVotes, diff: refreshedRow?.voteDifference, reported: refreshedRow?.stationsReported, progress: refreshedRow?.reportingProgress }),
    );
    socket.close();
    otherSocket.close();

    const after = await prisma.candidateVoteEntry.findMany({ where: { id: { in: historical.map((row) => row.id) } }, select: { id: true, votesReceived: true } });
    const afterMap = new Map(after.map((row) => [row.id, row.votesReceived]));
    const votesUnchanged = historical.every((row) => afterMap.get(row.id) === row.votesReceived);
    const afterSubmissions = await prisma.resultSubmission.findMany({ where: { id: { in: historicalSubmissions.map((row) => row.id) } }, select: { id: true, validBallots: true, isLatestAccepted: true, reportKind: true } });
    const submissionMap = new Map(afterSubmissions.map((row) => [row.id, row]));
    const submissionsUnchanged = historicalSubmissions.every((row) => {
      const current = submissionMap.get(row.id);
      return current?.validBallots === row.validBallots && current.isLatestAccepted === row.isLatestAccepted && current.reportKind === row.reportKind;
    });
    record('Historical vote rows and submissions are unchanged', votesUnchanged && submissionsUnchanged && after.length === historical.length);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  const failed = results.filter((row) => !row.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
