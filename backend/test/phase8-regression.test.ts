import { catalogType, openElection, openSeat } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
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
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }, 2000);
  });
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function main() {
  const historicalVotes = await prisma.candidateVoteEntry.findMany({ select: { id: true, votesReceived: true } });
  const historicalSubmissions = await prisma.resultSubmission.findMany({ select: { id: true, validBallots: true, isLatestAccepted: true, reportKind: true } });
  const historicalAudit = await prisma.auditLog.count();
  const port = '3024';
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
      data: { code: `P8-${suffix}`, name: `Phase8 Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true, officialSymbol: 'Arrow' },
    });
    const otherOrg = await prisma.organization.create({
      data: { code: `P8X-${suffix}`, name: `Phase8 Other ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const admin = await prisma.user.create({
      data: { email: `p8_admin_${suffix}@party.pk`, fullName: 'Phase8 Admin', passwordHash: 'pending', role: UserRole.PARTY_ADMIN, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const otherAdmin = await prisma.user.create({
      data: { email: `p8_other_${suffix}@party.pk`, fullName: 'Phase8 Other Admin', passwordHash: 'pending', role: UserRole.PARTY_ADMIN, status: AccountStatus.ACTIVE, organizationId: otherOrg.id },
    });
    const candidateUser = await prisma.user.create({
      data: { email: `p8_candidate_${suffix}@party.pk`, fullName: 'Phase8 Own', passwordHash: 'pending', role: UserRole.CANDIDATE, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const agent = await prisma.user.create({
      data: { email: `p8_agent_${suffix}@party.pk`, fullName: 'Phase8 Agent', passwordHash: 'pending', role: UserRole.POLLING_AGENT, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    for (const user of [admin, otherAdmin, candidateUser, agent]) await forceActivateUser(prisma, user.id, 'Password123!Secure');
    const adminToken = await login(baseURL, admin.email!, 'Password123!Secure');
    const otherToken = await login(baseURL, otherAdmin.email!, 'Password123!Secure');
    const candidateToken = await login(baseURL, candidateUser.email!, 'Password123!Secure');
    const agentToken = await login(baseURL, agent.email!, 'Password123!Secure');
    const adminHeaders = { Authorization: `Bearer ${adminToken}` };
    const agentHeaders = { Authorization: `Bearer ${agentToken}` };

    const election = await openElection(prisma, {
      data: { title: `Phase8 NA ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true },
    });
    const otherElection = await openElection(prisma, {
      data: { title: `Phase8 PA ${suffix}`, typeIds: [(await catalogType(prisma, 'Provincial Assembly')).id], date: new Date('2026-11-20'), status: 'POLLING_ACTIVE', isSynthetic: true },
    });
    const seat = await openSeat(prisma, {
      data: { electionId: election.id, code: `NA-8${suffix.slice(-4)}`, name: 'Phase8 Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true },
    });
    const otherSeat = await openSeat(prisma, {
      data: { electionId: otherElection.id, code: `PP-8${suffix.slice(-4)}`, name: 'Phase8 Halqa', electionTypeId: (await catalogType(prisma, 'Provincial Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true },
    });
    const contest = await prisma.electionContest.create({ data: { constituencyId: seat.id, contestTitle: 'Phase8 contest' } });
    const otherContest = await prisma.electionContest.create({ data: { constituencyId: otherSeat.id, contestTitle: 'Phase8 other contest' } });
    const profile = await prisma.candidateProfile.create({
      data: { userId: candidateUser.id, organizationId: organization.id, assignedContestId: contest.id },
    });
    const station = await prisma.pollingStation.create({
      data: { constituencyId: seat.id, stationNumber: `P8${suffix.slice(-4)}`, name: 'Phase8 Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '8 Phase Road', registeredVoters: 10000, isSynthetic: true },
    });
    const tieStation = await prisma.pollingStation.create({
      data: { constituencyId: seat.id, stationNumber: `T8${suffix.slice(-4)}`, name: 'Tie Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '8 Tie Road', registeredVoters: 10000, isSynthetic: true },
    });
    const raceStation = await prisma.pollingStation.create({
      data: { constituencyId: seat.id, stationNumber: `R8${suffix.slice(-4)}`, name: 'Race Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '8 Race Road', registeredVoters: 10000, isSynthetic: true },
    });
    const otherStation = await prisma.pollingStation.create({
      data: { constituencyId: otherSeat.id, stationNumber: `O8${suffix.slice(-4)}`, name: 'Other Election Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '8 Other Road', registeredVoters: 10000, isSynthetic: true },
    });
    await prisma.stationContestLink.createMany({
      data: [
        { pollingStationId: station.id, contestId: contest.id },
        { pollingStationId: tieStation.id, contestId: contest.id },
        { pollingStationId: raceStation.id, contestId: contest.id },
        { pollingStationId: otherStation.id, contestId: otherContest.id },
      ],
    });
    const assignment = await prisma.pollingAgentAssignment.create({
      data: { organizationId: organization.id, userId: agent.id, pollingStationId: station.id, contestId: contest.id, assignedByUserId: admin.id },
    });
    const tieAssignment = await prisma.pollingAgentAssignment.create({
      data: { organizationId: organization.id, userId: agent.id, pollingStationId: tieStation.id, contestId: contest.id, assignedByUserId: admin.id },
    });
    const raceAssignment = await prisma.pollingAgentAssignment.create({
      data: { organizationId: organization.id, userId: agent.id, pollingStationId: raceStation.id, contestId: contest.id, assignedByUserId: admin.id },
    });
    const otherAssignment = await prisma.pollingAgentAssignment.create({
      data: { organizationId: organization.id, userId: agent.id, pollingStationId: otherStation.id, contestId: otherContest.id, assignedByUserId: admin.id },
    });

    const created = await axios.post(`${baseURL}/party/contestants`, {
      contestId: contest.id, displayName: candidateUser.fullName, affiliation: 'OWN_PARTY', candidateProfileId: profile.id, symbol: 'Arrow', ballotNumber: 1,
    }, { headers: adminHeaders });
    const opponent = await axios.post(`${baseURL}/party/contestants`, {
      contestId: contest.id, displayName: 'Opponent A', affiliation: 'OPPOSING_PARTY', partyName: 'Party A', symbol: 'Lamp', ballotNumber: 2,
    }, { headers: adminHeaders });
    const opponentB = await axios.post(`${baseURL}/party/contestants`, {
      contestId: contest.id, displayName: 'Opponent B', affiliation: 'OPPOSING_PARTY', partyName: 'Party B', symbol: 'Scale', ballotNumber: 3,
    }, { headers: adminHeaders });
    const independent = await axios.post(`${baseURL}/party/contestants`, {
      contestId: contest.id, displayName: 'Independent One', affiliation: 'INDEPENDENT', symbol: 'Book', ballotNumber: 4,
    }, { headers: adminHeaders });
    const independentTwo = await axios.post(`${baseURL}/party/contestants`, {
      contestId: contest.id, displayName: 'Independent Two', affiliation: 'INDEPENDENT', symbol: 'Pen', ballotNumber: 5,
    }, { headers: adminHeaders });
    record('Party Admin adds own, opposing, and multiple independent contestants', [created, opponent, opponentB, independent, independentTwo].every((row) => row.status === 201));
    const published = await axios.post(`${baseURL}/party/contestants/roster/publish`, {
      contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false,
    }, { headers: adminHeaders });
    record('Validated roster publishes', published.status === 201 || published.status === 200);

    const otherCandidate = await prisma.user.create({
      data: { email: `p8_candidate_b_${suffix}@party.pk`, fullName: 'Other Seat Own', passwordHash: 'pending', role: UserRole.CANDIDATE, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    await forceActivateUser(prisma, otherCandidate.id, 'Password123!Secure');
    const otherProfile = await prisma.candidateProfile.create({
      data: { userId: otherCandidate.id, organizationId: organization.id, assignedContestId: otherContest.id },
    });
    const otherOwn = await prisma.contestCandidate.create({
      data: { contestId: otherContest.id, candidateProfileId: otherProfile.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.OWN_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: 'Other Seat Own', partyName: organization.name, partySymbol: 'Arrow', ballotNumber: 1 },
    });
    const otherOpp = await prisma.contestCandidate.create({
      data: { contestId: otherContest.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.OPPOSING_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: 'Other Seat Opponent', partyName: 'Party Z', partySymbol: 'Kite', ballotNumber: 2 },
    });
    await axios.post(`${baseURL}/party/contestants/roster/publish`, {
      contestId: otherContest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false,
    }, { headers: adminHeaders });

    const draft = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${assignment.id}`, { headers: agentHeaders });
    const ids = draft.data.contestants.map((row: { id: string }) => row.id);
    record('Agent form lists every published contestant', draft.data.contestants.length === 5 && new Set(ids).size === 5);
    const rosterVersionId = draft.data.rosterVersionId as string;
    const line = (votes: number[]) => draft.data.contestants.map((row: { id: string }, index: number) => ({ contestantId: row.id, votes: votes[index] }));
    const invalid = await axios.post(`${baseURL}/agents/results/station-result/preview`, {
      assignmentId: assignment.id, rosterVersionId, entries: line([-1, 1, 1, 0, 0]),
    }, { headers: agentHeaders }).then(() => ({ status: 200 })).catch(errBody);
    record('Invalid votes are rejected', invalid.status === 400, 'message' in invalid ? String(invalid.message) : '');
    const blank = await axios.post(`${baseURL}/agents/results/station-result`, {
      assignmentId: assignment.id, rosterVersionId, idempotencyKey: `p8-blank-${suffix}`, entries: line([null as unknown as number, 1, 1, 0, 0]),
    }, { headers: agentHeaders }).then(() => ({ status: 200 })).catch(errBody);
    record('Blank votes are not stored as zero', blank.status === 400, 'message' in blank ? String(blank.message) : '');

    await axios.post(`${baseURL}/agents/results/candidate-votes`, {
      assignmentId: assignment.id, votesReceived: 7, idempotencyKey: `p8-prov-${suffix}`,
    }, { headers: agentHeaders });
    const reviewed = await axios.post(`${baseURL}/agents/results/station-result/preview`, {
      assignmentId: assignment.id, rosterVersionId, entries: line([50, 20, 10, 0, 0]),
    }, { headers: agentHeaders });
    record(
      'Review calculates share and leading status before storage',
      reviewed.data.stored === false && reviewed.data.comparison.ownVotes === 50 && reviewed.data.comparison.shares.find((row: { contestantId: string }) => row.contestantId === created.data.id).voteShare === '62.50' && reviewed.data.comparison.standing === 'LEADING' && reviewed.data.comparison.voteDifference === 30,
    );
    const confirmed = await axios.post(`${baseURL}/agents/results/station-result`, {
      assignmentId: assignment.id, rosterVersionId, idempotencyKey: `p8-final-${suffix}`, entries: line([50, 20, 10, 0, 0]),
    }, { headers: agentHeaders });
    const finalOwn = confirmed.data.comparison.shares.find((row: { contestantId: string }) => row.contestantId === created.data.id);
    record('Final snapshot locks the reviewed counts', confirmed.status === 201 && finalOwn.votes === 50 && confirmed.data.officialCertification === false);
    const duplicate = await axios.post(`${baseURL}/agents/results/station-result`, {
      assignmentId: assignment.id, rosterVersionId, idempotencyKey: `p8-final-again-${suffix}`, entries: line([1, 1, 1, 1, 1]),
    }, { headers: agentHeaders }).then(() => ({ status: 200 })).catch(errBody);
    record('Duplicate final submission is rejected', duplicate.status === 409, 'message' in duplicate ? String(duplicate.message) : '');
    const tied = await axios.post(`${baseURL}/agents/results/station-result`, {
      assignmentId: tieAssignment.id, rosterVersionId, idempotencyKey: `p8-tie-${suffix}`, entries: line([10, 10, 0, 0, 0]),
    }, { headers: agentHeaders });
    record('Equal votes are tied at the station', tied.data.comparison.standing === 'TIED' && tied.data.comparison.voteDifference === 0 && tied.data.comparison.shares.find((row: { contestantId: string }) => row.contestantId === created.data.id).voteShare === '50.00');

    const zeroDraft = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${otherAssignment.id}`, { headers: agentHeaders });
    const zeroLine = zeroDraft.data.contestants.map((row: { id: string }) => ({ contestantId: row.id, votes: 0 }));
    const zero = await axios.post(`${baseURL}/agents/results/station-result/preview`, {
      assignmentId: otherAssignment.id, rosterVersionId: zeroDraft.data.rosterVersionId, entries: zeroLine,
    }, { headers: agentHeaders });
    record('Zero votes leave the share unavailable and tied', zero.data.comparison.standing === 'TIED' && zero.data.comparison.shares.every((row: { voteShare: string | null }) => row.voteShare === null));
    await axios.post(`${baseURL}/agents/results/station-result`, {
      assignmentId: otherAssignment.id, rosterVersionId: zeroDraft.data.rosterVersionId, idempotencyKey: `p8-zero-${suffix}`, entries: [
        { contestantId: otherOwn.id, votes: 4 },
        { contestantId: otherOpp.id, votes: 4 },
      ],
    }, { headers: agentHeaders });

    const party = await axios.get(`${baseURL}/results/comparison/constituencies`, { headers: adminHeaders });
    const primary = party.data.rows.find((row: { contestId: string }) => row.contestId === contest.id);
    const separate = party.data.rows.find((row: { contestId: string }) => row.contestId === otherContest.id);
    record('Party Admin has one row per contest and does not mix elections', party.data.rows.length === 2 && primary.ownVotes === 60 && primary.election !== separate.election && separate.ownVotes === 4, JSON.stringify({ primary: primary?.ownVotes, separate: separate?.ownVotes }));
    const candidateView = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${candidateToken}` } });
    record('Candidate has one row per authorized station', candidateView.data.stations.length === 3 && candidateView.data.contestId === contest.id);
    const tieView = candidateView.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === tieStation.id);
    record('Tied station stays tied in the candidate table', tieView.status === 'Tied in Reported Votes' && tieView.voteDifference === 0);
    const detail = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations/${station.id}`, { headers: { Authorization: `Bearer ${candidateToken}` } });
    record('View Details opens the station contestants', detail.data.pollingStationId === station.id && detail.data.contestants.length === 5 && detail.data.ownVotes === 50);
    const otherParty = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${otherToken}` } }).then(() => ({ status: 200 })).catch(errBody);
    record('Cross-party results stay isolated', otherParty.status === 404, JSON.stringify(otherParty));

    const form = new FormData();
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'form45.png');
    const evidence = await axios.post(`${baseURL}/agents/results/${confirmed.data.id}/evidence`, form, { headers: agentHeaders });
    const afterEvidence = await prisma.candidateVoteEntry.findMany({ where: { submissionId: confirmed.data.id } });
    record('Form-45 evidence attaches without changing votes', evidence.status === 201 && afterEvidence.find((row) => row.contestCandidateId === created.data.id)?.votesReceived === 50);

    const blocked = await axios.post(`${baseURL}/agents/results/${confirmed.data.id}/correct`, {
      expectedVersion: 1, reason: 'Attempted silent edit',
    }, { headers: agentHeaders }).then(() => ({ status: 200 })).catch(errBody);
    const correctedProvisional = await axios.post(`${baseURL}/agents/results/candidate-votes/correct`, {
      assignmentId: assignment.id, expectedVersion: 1, votesReceived: 3, reason: 'Provisional audit correction', idempotencyKey: `p8-corr-${suffix}`,
    }, { headers: agentHeaders }).then((res) => ({ status: res.status })).catch(errBody);
    const finalStill = await prisma.candidateVoteEntry.findMany({ where: { submissionId: confirmed.data.id } });
    const refreshed = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations/${station.id}`, { headers: adminHeaders });
    record(
      'Accepted final votes cannot be silently modified',
      blocked.status === 403 && finalStill.find((row) => row.contestCandidateId === created.data.id)?.votesReceived === 50 && refreshed.data.ownVotes === 50,
      JSON.stringify({ blocked, correctedProvisional, own: refreshed.data.ownVotes }),
    );
    record('Provisional correction does not double-count the final snapshot', refreshed.data.ownVotes === 50);
    const concurrent = await Promise.all([
      axios.post(`${baseURL}/agents/results/station-result`, {
        assignmentId: raceAssignment.id, rosterVersionId, idempotencyKey: `p8-race-a-${suffix}`, entries: line([8, 1, 1, 0, 0]),
      }, { headers: agentHeaders }).then((res) => res.status).catch((err) => errBody(err).status),
      axios.post(`${baseURL}/agents/results/station-result`, {
        assignmentId: raceAssignment.id, rosterVersionId, idempotencyKey: `p8-race-b-${suffix}`, entries: line([9, 1, 0, 0, 0]),
      }, { headers: agentHeaders }).then((res) => res.status).catch((err) => errBody(err).status),
    ]);
    record('Concurrent finalizations leave one accepted snapshot', concurrent.filter((status) => status === 201).length === 1 && concurrent.filter((status) => status === 409).length === 1, JSON.stringify(concurrent));

    const afterVotes = await prisma.candidateVoteEntry.findMany({ where: { id: { in: historicalVotes.map((row) => row.id) } }, select: { id: true, votesReceived: true } });
    const voteMap = new Map(afterVotes.map((row) => [row.id, row.votesReceived]));
    const afterSubs = await prisma.resultSubmission.findMany({ where: { id: { in: historicalSubmissions.map((row) => row.id) } }, select: { id: true, validBallots: true, isLatestAccepted: true, reportKind: true } });
    const subMap = new Map(afterSubs.map((row) => [row.id, row]));
    record(
      'Existing vote records, submissions, and audit logs stay intact',
      historicalVotes.every((row) => voteMap.get(row.id) === row.votesReceived) &&
        historicalSubmissions.every((row) => {
          const current = subMap.get(row.id);
          return current?.validBallots === row.validBallots && current.isLatestAccepted === row.isLatestAccepted && current.reportKind === row.reportKind;
        }) &&
        (await prisma.auditLog.count()) >= historicalAudit,
    );
    console.log(`PHASE8_ADMIN ${admin.email}`);
    console.log(`PHASE8_CANDIDATE ${candidateUser.email}`);
    console.log(`PHASE8_AGENT ${agent.email}`);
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
