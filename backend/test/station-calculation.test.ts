import { catalogType, openElection, openSeat } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AccountStatus, ContestantAffiliation, PrismaClient, UserRole } from '@prisma/client';
import { forceActivateUser } from './helpers/force-activate';
import { stationComparison } from '../src/results/station-standing';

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
  const votesBefore = await prisma.candidateVoteEntry.findMany({ select: { id: true, votesReceived: true, contestCandidateId: true } });
  const incomplete = stationComparison({
    lines: [{ contestantId: 'own', votes: 4 }],
    ownContestantId: null,
    rosterIds: ['own', 'missing'],
  });
  record('Incomplete roster does not present a standing', incomplete.complete === false && incomplete.standing === null);

  const port = '3020';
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
      data: { code: `SC-${suffix}`, name: `Calc Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const otherOrg = await prisma.organization.create({
      data: { code: `SX-${suffix}`, name: `Other Calc Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const admin = await prisma.user.create({
      data: { email: `calc_admin_${suffix}@party.pk`, fullName: 'Calc Admin', passwordHash: 'pending', role: UserRole.PARTY_ADMIN, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const candidateUser = await prisma.user.create({
      data: { email: `calc_candidate_${suffix}@party.pk`, fullName: 'Calc Own', passwordHash: 'pending', role: UserRole.CANDIDATE, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const agent = await prisma.user.create({
      data: { email: `calc_agent_${suffix}@party.pk`, fullName: 'Calc Agent', passwordHash: 'pending', role: UserRole.POLLING_AGENT, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const otherAgent = await prisma.user.create({
      data: { email: `calc_agent_b_${suffix}@party.pk`, fullName: 'Other Calc Agent', passwordHash: 'pending', role: UserRole.POLLING_AGENT, status: AccountStatus.ACTIVE, organizationId: otherOrg.id },
    });
    for (const user of [admin, candidateUser, agent, otherAgent]) await forceActivateUser(prisma, user.id, 'Password123!Secure');
    const adminToken = await login(baseURL, admin.email, 'Password123!Secure');
    const agentToken = await login(baseURL, agent.email, 'Password123!Secure');
    const otherToken = await login(baseURL, otherAgent.email, 'Password123!Secure');
    const headers = { Authorization: `Bearer ${agentToken}` };
    const election = await openElection(prisma, {
      data: { title: `Calc NA ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true },
    });
    const seat = await openSeat(prisma, {
      data: { electionId: election.id, code: `NA-C${suffix}`, name: 'Calc Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true },
    });
    const contest = await prisma.electionContest.create({ data: { constituencyId: seat.id, contestTitle: 'Calc contest' } });
    const profile = await prisma.candidateProfile.create({
      data: { userId: candidateUser.id, organizationId: organization.id, assignedContestId: contest.id },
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
      data: { contestId: contest.id, managedByOrganizationId: organization.id, affiliation: ContestantAffiliation.INDEPENDENT, isIndependent: true, rosterStatus: 'ACTIVE', candidateName: 'Calc Independent', partyName: 'Independent', partySymbol: 'Book', ballotNumber: 4 },
    });
    await axios.post(
      `${baseURL}/party/contestants/roster/publish`,
      { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false },
      { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    async function station(name: string) {
      const row = await prisma.pollingStation.create({
        data: { constituencyId: seat.id, stationNumber: `${name}${suffix.slice(-4)}`, name, province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '1 Calc Road', registeredVoters: 10000, isSynthetic: true },
      });
      await prisma.stationContestLink.create({ data: { pollingStationId: row.id, contestId: contest.id } });
      const assignment = await prisma.pollingAgentAssignment.create({
        data: { organizationId: organization.id, userId: agent.id, pollingStationId: row.id, contestId: contest.id, assignedByUserId: candidateUser.id },
      });
      return assignment;
    }
    const primary = await station('Primary');
    const second = await station('Concurrent');
    const opened = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${primary.id}`, { headers });
    const rosterVersionId = opened.data.rosterVersionId as string;
    const ids = { own: own.id, a: opponentA.id, b: opponentB.id, ind: independent.id };
    const line = (votes: Record<string, number>) => Object.entries(votes).map(([contestantId, value]) => ({ contestantId, votes: value }));
    async function preview(votes: Record<string, number>, extra: Record<string, unknown> = {}) {
      const res = await axios.post(
        `${baseURL}/agents/results/station-result/preview`,
        { assignmentId: primary.id, rosterVersionId, entries: line(votes), ...extra },
        { headers },
      );
      return res.data;
    }

    const beforePreview = await prisma.resultSubmission.count();
    const leading = await preview({ [ids.own]: 50, [ids.a]: 20, [ids.b]: 10, [ids.ind]: 0 });
    record('Percentage calculations', leading.comparison.shares.find((row: { contestantId: string }) => row.contestantId === ids.own).voteShare === '62.50' && leading.comparison.shares.find((row: { contestantId: string }) => row.contestantId === ids.a).voteShare === '25.00' && leading.comparison.totalValidCandidateVotes === 80);
    record('Leading result', leading.comparison.standing === 'LEADING' && leading.comparison.standingLabel === 'Leading at This Station' && leading.comparison.voteDifference === 30 && leading.comparison.voteShareDifference === '37.50');
    record('Independent contestant remains in the station total', leading.comparison.shares.some((row: { contestantId: string; votes: number }) => row.contestantId === ids.ind && row.votes === 0));
    const trailing = await preview({ [ids.own]: 10, [ids.a]: 40, [ids.b]: 5, [ids.ind]: 0 });
    record('Trailing result', trailing.comparison.standing === 'TRAILING' && trailing.comparison.standingLabel === 'Trailing at This Station' && trailing.comparison.voteDifference === -30);
    const tied = await preview({ [ids.own]: 15, [ids.a]: 15, [ids.b]: 0, [ids.ind]: 0 });
    record('Tied result', tied.comparison.standing === 'TIED' && tied.comparison.standingLabel === 'Tied at This Station' && tied.comparison.voteDifference === 0);
    const multiple = await preview({ [ids.own]: 10, [ids.a]: 30, [ids.b]: 30, [ids.ind]: 0 });
    record(
      'Multiple highest contestants',
      multiple.comparison.highestOpponentVotes === 30 && multiple.comparison.tiedForHighestOpponentIds.length === 2 && multiple.comparison.standing === 'TRAILING',
    );
    const zero = await preview({ [ids.own]: 0, [ids.a]: 0, [ids.b]: 0, [ids.ind]: 0 });
    record(
      'Zero-vote case leaves vote share unavailable',
      zero.comparison.standing === 'TIED' && zero.comparison.shares.every((row: { voteShare: string | null }) => row.voteShare === null) && zero.comparison.voteShareDifference === null,
    );
    record('Preview does not store a result', (await prisma.resultSubmission.count()) === beforePreview && leading.stored === false);

    const unknown = await axios.post(`${baseURL}/agents/results/station-result/preview`, {
      assignmentId: primary.id,
      rosterVersionId,
      entries: [{ contestantId: '11111111-1111-4111-8111-111111111111', votes: 1 }, { contestantId: ids.a, votes: 1 }, { contestantId: ids.b, votes: 1 }, { contestantId: ids.ind, votes: 1 }],
    }, { headers }).then(() => ({ status: 200, message: '' })).catch(errBody);
    record('Incorrect contestant IDs are rejected', unknown.status === 400, String(unknown.message));
    const fractional = await axios.post(`${baseURL}/agents/results/station-result/preview`, {
      assignmentId: primary.id,
      rosterVersionId,
      entries: line({ [ids.own]: 1.5 as unknown as number, [ids.a]: 1, [ids.b]: 1, [ids.ind]: 1 }),
    }, { headers }).then(() => ({ status: 200, message: '' })).catch(errBody);
    record('Fractional votes are rejected', fractional.status === 400, String(fractional.message));
    const partyBody = await axios.post(`${baseURL}/agents/results/station-result/preview`, {
      assignmentId: primary.id,
      rosterVersionId,
      organizationId: organization.id,
      entries: line({ [ids.own]: 1, [ids.a]: 1, [ids.b]: 1, [ids.ind]: 1 }),
    }, { headers }).then(() => ({ status: 200, message: '' })).catch(errBody);
    record('Client-supplied party id is rejected', partyBody.status === 400, String(partyBody.message));
    const wrongVersion = await axios.post(`${baseURL}/agents/results/station-result/preview`, {
      assignmentId: primary.id,
      rosterVersionId: '22222222-2222-4222-8222-222222222222',
      entries: line({ [ids.own]: 1, [ids.a]: 1, [ids.b]: 1, [ids.ind]: 1 }),
    }, { headers }).then(() => ({ status: 200, message: '' })).catch(errBody);
    record('Wrong roster version is rejected', wrongVersion.status === 400, String(wrongVersion.message));
    const other = await axios.post(`${baseURL}/agents/results/station-result/preview`, {
      assignmentId: primary.id,
      rosterVersionId,
      entries: line({ [ids.own]: 1, [ids.a]: 1, [ids.b]: 1, [ids.ind]: 1 }),
    }, { headers: { Authorization: `Bearer ${otherToken}` } }).then(() => ({ status: 200 })).catch(errBody);
    record('Cross-party authorization is rejected', other.status === 403, JSON.stringify(other));

    const provisional = await axios.post(`${baseURL}/agents/results/candidate-votes`, {
      assignmentId: primary.id,
      votesReceived: 7,
      idempotencyKey: `calc-prov-${suffix}`,
    }, { headers });
    const confirmed = await axios.post(`${baseURL}/agents/results/station-result`, {
      assignmentId: primary.id,
      rosterVersionId,
      idempotencyKey: `calc-final-${suffix}`,
      entries: line({ [ids.own]: 50, [ids.a]: 20, [ids.b]: 10, [ids.ind]: 0 }),
      form45ValidVotes: 100,
      form45ExcludedVotes: 5,
      form45VotesPolled: 105,
    }, { headers });
    const finalVotes = await prisma.candidateVoteEntry.findMany({ where: { submissionId: confirmed.data.id } });
    const provisionalRow = await prisma.resultSubmission.findUnique({ where: { id: provisional.data.id }, include: { voteEntries: true } });
    record(
      'Provisional and final votes are not added together',
      provisionalRow?.voteEntries[0]?.votesReceived === 7 && finalVotes.find((row) => row.contestCandidateId === ids.own)?.votesReceived === 50 && confirmed.data.comparison.ownVotes === 50,
    );
    record(
      'Form-45 mismatch is flagged without changing entered votes',
      confirmed.data.discrepancyFlagged === true && confirmed.data.reportingStatuses.includes('Discrepancy Flagged') && confirmed.data.reportingStatuses.includes('Final Station Count Submitted') && confirmed.data.officialCertification === false && finalVotes.find((row) => row.contestCandidateId === ids.own)?.votesReceived === 50,
    );
    const duplicate = await axios.post(`${baseURL}/agents/results/station-result`, {
      assignmentId: primary.id,
      rosterVersionId,
      idempotencyKey: `calc-final-again-${suffix}`,
      entries: line({ [ids.own]: 1, [ids.a]: 1, [ids.b]: 1, [ids.ind]: 1 }),
    }, { headers }).then(() => ({ status: 200 })).catch(errBody);
    record('Duplicate final submission is rejected', duplicate.status === 409, JSON.stringify(duplicate));
    await axios.post(`${baseURL}/agents/results/candidate-votes/correct`, {
      assignmentId: primary.id,
      expectedVersion: provisional.data.version,
      votesReceived: 9,
      reason: 'Authorized provisional correction.',
      idempotencyKey: `calc-correct-${suffix}`,
    }, { headers }).catch(() => undefined);
    const finalAfterCorrection = await prisma.candidateVoteEntry.findMany({ where: { submissionId: confirmed.data.id } });
    record(
      'Accepted final counts stay unchanged',
      JSON.stringify(finalAfterCorrection.map((row) => [row.contestCandidateId, row.votesReceived]).sort()) ===
        JSON.stringify(finalVotes.map((row) => [row.contestCandidateId, row.votesReceived]).sort()),
    );

    const openedSecond = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${second.id}`, { headers });
    const concurrentBody = {
      assignmentId: second.id,
      rosterVersionId: openedSecond.data.rosterVersionId,
      entries: line({ [ids.own]: 3, [ids.a]: 2, [ids.b]: 1, [ids.ind]: 0 }),
    };
    const raced = await Promise.allSettled([
      axios.post(`${baseURL}/agents/results/station-result`, { ...concurrentBody, idempotencyKey: `race-a-${suffix}` }, { headers }),
      axios.post(`${baseURL}/agents/results/station-result`, { ...concurrentBody, idempotencyKey: `race-b-${suffix}` }, { headers }),
    ]);
    const statuses = raced.map((item) => (item.status === 'fulfilled' ? item.value.status : item.reason.response?.status));
    const stored = await prisma.resultSubmission.count({
      where: { pollingStationId: second.pollingStationId, reportKind: 'STATION_COMPLETE_RESULT', isLatestAccepted: true },
    });
    record('Concurrent finalizations leave one accepted snapshot', statuses.filter((status) => status === 201).length === 1 && statuses.includes(409) && stored === 1, JSON.stringify(statuses));

    const prior = await prisma.candidateVoteEntry.findMany({
      where: { id: { in: votesBefore.map((row) => row.id) } },
      select: { id: true, votesReceived: true, contestCandidateId: true },
    });
    record(
      'Historical results unchanged',
      JSON.stringify(prior.sort((a, b) => a.id.localeCompare(b.id))) === JSON.stringify([...votesBefore].sort((a, b) => a.id.localeCompare(b.id))),
    );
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

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
