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
async function preserved() {
  return prisma.resultSubmission.findMany({
    where: { pollingStationId: { in: preservedIds } },
    select: { id: true, version: true, reportKind: true, isLatestAccepted: true, validBallots: true, voteEntries: { select: { id: true, votesReceived: true } } },
    orderBy: { id: 'asc' },
  });
}

async function main() {
  const before = JSON.stringify(await preserved());
  const port = '3031';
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
      data: { code: `P3-${suffix}`, name: `Phase3 Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const admin = await prisma.user.create({
      data: { email: `p3_admin_${suffix}@party.pk`, fullName: 'Phase3 Admin', passwordHash: 'pending', role: UserRole.PARTY_ADMIN, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const agent = await prisma.user.create({
      data: { email: `p3_agent_${suffix}@party.pk`, fullName: 'Phase3 Agent', passwordHash: 'pending', role: UserRole.POLLING_AGENT, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const candidateUser = await prisma.user.create({
      data: { email: `p3_candidate_${suffix}@party.pk`, fullName: 'Candidate A', passwordHash: 'pending', role: UserRole.CANDIDATE, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    for (const user of [admin, agent, candidateUser]) await forceActivateUser(prisma, user.id, 'Password123!Secure');
    const adminToken = await login(baseURL, admin.email, 'Password123!Secure');
    const agentToken = await login(baseURL, agent.email, 'Password123!Secure');
    const headers = { Authorization: `Bearer ${agentToken}` };
    const election = await openElection(prisma, {
      data: { title: `Phase3 NA ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true },
    });
    const constituency = await openSeat(prisma, {
      data: { electionId: election.id, code: `NA-P3${suffix}`, name: `Phase3 Halqa ${suffix}`, electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true },
    });
    const contest = await prisma.electionContest.create({ data: { constituencyId: constituency.id, contestTitle: `Phase3 contest ${suffix}` } });
    const profile = await prisma.candidateProfile.create({ data: { userId: candidateUser.id, organizationId: organization.id, assignedContestId: contest.id } });
    const names = ['Candidate A', 'Candidate B', 'Independent 1', 'Independent 2'];
    const rows = [];
    for (let index = 0; index < names.length; index += 1) {
      rows.push(
        await prisma.contestCandidate.create({
          data: {
            contestId: contest.id,
            candidateProfileId: index === 0 ? profile.id : null,
            managedByOrganizationId: organization.id,
            affiliation: index === 0 ? ContestantAffiliation.OWN_PARTY : index === 1 ? ContestantAffiliation.OPPOSING_PARTY : ContestantAffiliation.INDEPENDENT,
            isIndependent: index >= 2,
            rosterStatus: 'ACTIVE',
            candidateName: names[index],
            partyName: index >= 2 ? 'Independent' : index === 0 ? organization.name : 'Other Party',
            partySymbol: ['Arrow', 'Lamp', 'Book', 'Scale'][index],
            ballotNumber: index + 1,
          },
        }),
      );
    }
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: { Authorization: `Bearer ${adminToken}` } });
    const station = await prisma.pollingStation.create({
      data: { constituencyId: constituency.id, stationNumber: `F3${suffix.slice(-4)}`, name: `Phase3 Station ${suffix}`, province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '3 Final Road', registeredVoters: 10000, isSynthetic: true },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
    const assignment = await prisma.pollingAgentAssignment.create({
      data: { organizationId: organization.id, userId: agent.id, pollingStationId: station.id, contestId: contest.id, assignedByUserId: candidateUser.id },
    });
    async function add(amounts: Array<number | null>, key: string) {
      const status = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignment.id}`, { headers });
      return axios.post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        {
          assignmentId: assignment.id,
          idempotencyKey: key,
          expectedVersion: status.data.currentVersion ?? undefined,
          additions: rows.flatMap((row, index) => (amounts[index] === null ? [] : [{ contestantId: row.id, votesAdded: amounts[index] }])),
        },
        { headers, validateStatus: () => true },
      );
    }
    await add([100, 50, 40, null], `r1-${suffix}`);
    await add([18, 10, 0, null], `r2-${suffix}`);
    const blockedReview = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignment.id}`, { headers });
    const blocked = await axios.post(
      `${baseURL}/agents/results/final-review`,
      { assignmentId: assignment.id, expectedResultId: blockedReview.data.provisionalResultId, expectedVersion: blockedReview.data.provisionalVersion, idempotencyKey: `blocked-${suffix}` },
      { headers, validateStatus: () => true },
    );
    record(
      'Finalization is refused while a contestant is unreported',
      blockedReview.data.readyToFinalize === false && blockedReview.data.missingContestants.includes('Independent 2') && blocked.status === 400 && String(blocked.data.message).includes('Independent 2'),
      JSON.stringify(blocked.data?.message),
    );
    await add([null, null, null, 0], `zero-${suffix}`);
    const review = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignment.id}`, { headers });
    const votes = new Map((review.data.contestants as { displayName: string; votes: number | null; voteShare: string | null }[]).map((row) => [row.displayName, row]));
    record(
      'The automatic review shows every cumulative total, share, standing and roster version',
      review.data.readyToFinalize === true &&
        review.data.agentName === 'Phase3 Agent' &&
        review.data.election.includes('Phase3') &&
        review.data.constituency.includes('NA-P3') &&
        review.data.pollingStationNumber.startsWith('F3') &&
        review.data.rosterVersion >= 1 &&
        review.data.evidenceStatus === 'Form-45 Pending' &&
        votes.get('Candidate A')?.votes === 118 &&
        votes.get('Candidate B')?.votes === 60 &&
        votes.get('Independent 1')?.votes === 40 &&
        votes.get('Independent 2')?.votes === 0 &&
        review.data.totalValidCandidateVotes === 218 &&
        votes.get('Candidate A')?.voteShare != null &&
        review.data.comparison.complete === true &&
        review.data.comparison.highestOpponentVotes === 60 &&
        review.data.comparison.voteDifference === 58,
      JSON.stringify({ total: review.data.totalValidCandidateVotes, standing: review.data.comparison.standingLabel }),
    );
    const stale = await axios.post(
      `${baseURL}/agents/results/final-review`,
      { assignmentId: assignment.id, expectedResultId: review.data.provisionalResultId, expectedVersion: 1, idempotencyKey: `stale-${suffix}` },
      { headers, validateStatus: () => true },
    );
    const finalsAfterStale = await prisma.resultSubmission.count({ where: { pollingStationId: station.id, reportKind: 'STATION_COMPLETE_RESULT' } });
    record('A concurrent or stale total version does not create a final snapshot', stale.status === 409 && finalsAfterStale === 0);
    const refreshed = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignment.id}`, { headers });
    const accepted = await axios.post(
      `${baseURL}/agents/results/final-review`,
      { assignmentId: assignment.id, expectedResultId: refreshed.data.provisionalResultId, expectedVersion: refreshed.data.provisionalVersion, idempotencyKey: `final-${suffix}` },
      { headers, validateStatus: () => true },
    );
    const provisional = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: station.id, reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES', isLatestAccepted: true },
      include: { voteEntries: true },
    });
    const finalRow = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: station.id, reportKind: 'STATION_COMPLETE_RESULT', isLatestAccepted: true },
      include: { voteEntries: true },
    });
    const provisionalSum = provisional?.voteEntries.reduce((total, entry) => total + entry.votesReceived, 0);
    const finalSum = finalRow?.voteEntries.reduce((total, entry) => total + entry.votesReceived, 0);
    record(
      'Confirmation stores 218 once and does not add it to the provisional total',
      accepted.status === 201 && accepted.data.totalValidCandidateVotes === 218 && provisionalSum === 218 && finalSum === 218 && finalRow?.voteEntries.length === 4,
    );
    const historyCount = await prisma.resultSubmission.count({ where: { pollingStationId: station.id, reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES' } });
    record('Historical incremental submissions remain', historyCount >= 3, `count=${historyCount}`);
    const duplicate = await axios.post(
      `${baseURL}/agents/results/final-review`,
      { assignmentId: assignment.id, expectedResultId: refreshed.data.provisionalResultId, expectedVersion: refreshed.data.provisionalVersion, idempotencyKey: `final-again-${suffix}` },
      { headers, validateStatus: () => true },
    );
    const finalCount = await prisma.resultSubmission.count({ where: { pollingStationId: station.id, reportKind: 'STATION_COMPLETE_RESULT' } });
    record('A duplicate final request does not create a second snapshot', duplicate.data.replayed === true && finalCount === 1);
    const locked = await axios.post(
      `${baseURL}/agents/results/candidate-votes/additions`,
      { assignmentId: assignment.id, idempotencyKey: `locked-${suffix}`, additions: [{ contestantId: rows[0].id, votesAdded: 1 }] },
      { headers, validateStatus: () => true },
    );
    record('Additions are rejected after finalization', locked.status === 409);
    const direct = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignment.id}`, { headers });
    record('A later read returns the same accepted final snapshot', direct.data.alreadyAccepted === true && direct.data.totalValidCandidateVotes === 218 && direct.data.submissionId === accepted.data.submissionId);
    const comparison = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const stationRow = (comparison.data.stations as { pollingStationId: string; ownVotes?: number | null }[]).find((row) => row.pollingStationId === station.id);
    record('Party Admin comparison uses the final total once', stationRow?.ownVotes === 118);
    record('PS-001 and PS-002 records are unchanged', before === JSON.stringify(await preserved()));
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
