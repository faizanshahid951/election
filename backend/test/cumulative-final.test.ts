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
function jpegBytes() {
  const bytes = Buffer.alloc(24, 0);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  bytes[21] = 0xff;
  bytes[22] = 0xd9;
  return bytes;
}

async function main() {
  const beforePreserved = JSON.stringify(
    await prisma.resultSubmission.findMany({
      where: { reportKind: 'STATION_COMPLETE_RESULT', isLatestAccepted: true, pollingStation: { stationNumber: 'PS-001' } },
      select: { id: true, validBallots: true, voteEntries: { select: { id: true, votesReceived: true } } },
      orderBy: { id: 'asc' },
    }),
  );
  const port = '3028';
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
      data: { code: `CF-${suffix}`, name: `Final Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const admin = await prisma.user.create({
      data: { email: `fin_admin_${suffix}@party.pk`, fullName: 'Final Admin', passwordHash: 'pending', role: UserRole.PARTY_ADMIN, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const agent = await prisma.user.create({
      data: { email: `fin_agent_${suffix}@party.pk`, fullName: 'Final Agent', passwordHash: 'pending', role: UserRole.POLLING_AGENT, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const candidateUser = await prisma.user.create({
      data: { email: `fin_candidate_${suffix}@party.pk`, fullName: 'Candidate A', passwordHash: 'pending', role: UserRole.CANDIDATE, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    for (const user of [admin, agent, candidateUser]) await forceActivateUser(prisma, user.id, 'Password123!Secure');
    const adminToken = await login(baseURL, admin.email, 'Password123!Secure');
    const agentToken = await login(baseURL, agent.email, 'Password123!Secure');
    const candidateToken = await login(baseURL, candidateUser.email, 'Password123!Secure');
    const headers = { Authorization: `Bearer ${agentToken}` };
    const election = await openElection(prisma, {
      data: { title: `Final NA ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true },
    });
    const constituency = await openSeat(prisma, {
      data: { electionId: election.id, code: `NA-F${suffix}`, name: `Final Halqa ${suffix}`, electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true },
    });
    const contest = await prisma.electionContest.create({ data: { constituencyId: constituency.id, contestTitle: `Final contest ${suffix}` } });
    const profile = await prisma.candidateProfile.create({ data: { userId: candidateUser.id, organizationId: organization.id, assignedContestId: contest.id } });
    await prisma.candidateContestRegistration.create({ data: { candidateProfileId: profile.id, contestId: contest.id } });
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
      data: { constituencyId: constituency.id, stationNumber: `FY${suffix.slice(-4)}`, name: `Final Station ${suffix}`, province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '1 Final Road', registeredVoters: 10000, isSynthetic: true },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
    const assignment = await prisma.pollingAgentAssignment.create({
      data: { organizationId: organization.id, userId: agent.id, pollingStationId: station.id, contestId: contest.id, assignedByUserId: candidateUser.id },
    });
    await axios.post(
      `${baseURL}/agents/results/candidate-votes/additions`,
      { assignmentId: assignment.id, idempotencyKey: `add-${suffix}`, additions: rows.map((row, index) => ({ contestantId: row.id, votesAdded: [120, 20, 40, 80][index] })) },
      { headers },
    );
    const provisionalBefore = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: station.id, reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES', isLatestAccepted: true },
      include: { voteEntries: true },
    });
    const review = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignment.id}`, { headers });
    record(
      'Final review lists every contestant from cumulative totals',
      review.data.contestants.length === 4 && review.data.totalValidCandidateVotes === 260 && review.data.comparison.complete === true && review.data.alreadyAccepted === false,
    );
    const draft = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${assignment.id}`, { headers, validateStatus: () => true });
    record('Existing final-result draft API remains available', draft.status === 200 && draft.data.contestants.length === 4);
    const accepted = await axios.post(
      `${baseURL}/agents/results/final-review`,
      { assignmentId: assignment.id, expectedResultId: review.data.provisionalResultId, expectedVersion: review.data.provisionalVersion, idempotencyKey: `final-${suffix}` },
      { headers },
    );
    const provisionalAfter = await prisma.candidateVoteEntry.findMany({ where: { submissionId: provisionalBefore!.id }, select: { votesReceived: true } });
    record(
      'Confirmation copies cumulative totals and does not add them again',
      accepted.data.alreadyAccepted === true &&
        accepted.data.totalValidCandidateVotes === 260 &&
        accepted.data.contestants.find((row: { displayName: string; votes: number }) => row.displayName === 'Candidate A')?.votes === 120 &&
        provisionalAfter.reduce((total, row) => total + row.votesReceived, 0) === 260,
    );
    const replay = await axios.post(
      `${baseURL}/agents/results/final-review`,
      { assignmentId: assignment.id, expectedResultId: review.data.provisionalResultId, expectedVersion: review.data.provisionalVersion, idempotencyKey: `final-again-${suffix}` },
      { headers },
    );
    const finals = await prisma.resultSubmission.count({ where: { pollingStationId: station.id, reportKind: 'STATION_COMPLETE_RESULT' } });
    record('A second confirmation does not create another final result', replay.data.replayed === true && finals === 1);
    const locked = await axios.post(`${baseURL}/agents/results/candidate-votes/additions`, { assignmentId: assignment.id, idempotencyKey: `locked-${suffix}`, additions: [{ contestantId: rows[0].id, votesAdded: 1 }] }, { headers, validateStatus: () => true });
    record('Final confirmation locks further additions', locked.status === 409);
    const manual = await axios.post(
      `${baseURL}/agents/results/station-result`,
      { assignmentId: assignment.id, rosterVersionId: draft.data.rosterVersionId, idempotencyKey: `manual-${suffix}`, entries: rows.map((row) => ({ contestantId: row.id, votes: 1 })) },
      { headers, validateStatus: () => true },
    );
    record('The existing manual final-result API still rejects a duplicate final', manual.status === 409);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(jpegBytes())], { type: 'image/jpeg' }), 'form45.jpg');
    const upload = await axios.post(`${baseURL}/agents/results/${accepted.data.submissionId}/evidence`, form, { headers, validateStatus: () => true });
    const finalVotes = await prisma.candidateVoteEntry.findMany({ where: { submissionId: accepted.data.submissionId }, select: { votesReceived: true } });
    record('Form-45 upload after finalization does not change votes', upload.status < 300 && finalVotes.reduce((total, row) => total + row.votesReceived, 0) === 260);
    const comparison = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const stationRow = comparison.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
    const candidateView = await axios.get(`${baseURL}/results/party-reported/candidate`, { headers: { Authorization: `Bearer ${candidateToken}` } });
    const candidateStation = candidateView.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
    record('Party Admin and Candidate views use the accepted final and provisional totals once', stationRow?.ownVotes === 120 && candidateStation?.votes === 120);
    const afterPreserved = JSON.stringify(
      await prisma.resultSubmission.findMany({
        where: { reportKind: 'STATION_COMPLETE_RESULT', isLatestAccepted: true, pollingStation: { stationNumber: 'PS-001' } },
        select: { id: true, validBallots: true, voteEntries: { select: { id: true, votesReceived: true } } },
        orderBy: { id: 'asc' },
      }),
    );
    record('Existing PS-001 accepted finals are unchanged', beforePreserved === afterPreserved);
    const other = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignment.id}`, { headers: { Authorization: `Bearer ${adminToken}` }, validateStatus: () => true }).catch(errBody);
    record('A party admin cannot use the agent final-review route', (other as { status?: number }).status === 403);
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
