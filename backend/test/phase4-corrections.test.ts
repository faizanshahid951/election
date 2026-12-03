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

async function main() {
  const before = JSON.stringify(
    await prisma.resultSubmission.findMany({
      where: { pollingStationId: { in: preservedIds } },
      select: { id: true, version: true, isLatestAccepted: true, validBallots: true, voteEntries: { select: { votesReceived: true } } },
      orderBy: { id: 'asc' },
    }),
  );
  const port = '3033';
  const child = spawn(process.execPath, ['dist/src/main.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: port }, stdio: 'ignore' });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const suffix = Date.now().toString().slice(-8);
    const organization = await prisma.organization.create({ data: { code: `P4-${suffix}`, name: `Phase4 Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true } });
    const otherOrg = await prisma.organization.create({ data: { code: `P4B-${suffix}`, name: `Phase4 Other ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true } });
    const users = {
      admin: { email: `p4_admin_${suffix}@party.pk`, fullName: 'Phase4 Admin', role: UserRole.PARTY_ADMIN, organizationId: organization.id },
      agent: { email: `p4_agent_${suffix}@party.pk`, fullName: 'Phase4 Agent', role: UserRole.POLLING_AGENT, organizationId: organization.id },
      other: { email: `p4_other_${suffix}@party.pk`, fullName: 'Phase4 Other', role: UserRole.POLLING_AGENT, organizationId: otherOrg.id },
      candidate: { email: `p4_candidate_${suffix}@party.pk`, fullName: 'Candidate A', role: UserRole.CANDIDATE, organizationId: organization.id },
    };
    const created: Record<string, { id: string; email: string }> = {};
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
    const election = await openElection(prisma, { data: { title: `Phase4 NA ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true } });
    const constituency = await openSeat(prisma, { data: { electionId: election.id, code: `NA-P4${suffix}`, name: `Phase4 Halqa`, electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true } });
    const contest = await prisma.electionContest.create({ data: { constituencyId: constituency.id, contestTitle: `Phase4 contest ${suffix}` } });
    const profile = await prisma.candidateProfile.create({ data: { userId: created.candidate.id, organizationId: organization.id, assignedContestId: contest.id } });
    const names = ['Candidate A', 'Candidate B'];
    const rows = [];
    for (let index = 0; index < names.length; index += 1) {
      rows.push(await prisma.contestCandidate.create({
        data: {
          contestId: contest.id,
          candidateProfileId: index === 0 ? profile.id : null,
          managedByOrganizationId: organization.id,
          affiliation: index === 0 ? ContestantAffiliation.OWN_PARTY : ContestantAffiliation.OPPOSING_PARTY,
          isIndependent: false,
          rosterStatus: 'ACTIVE',
          candidateName: names[index],
          partyName: index === 0 ? organization.name : 'Other Party',
          partySymbol: index === 0 ? 'Arrow' : 'Lamp',
          ballotNumber: index + 1,
        },
      }));
    }
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: { Authorization: `Bearer ${adminToken}` } });
    const station = await prisma.pollingStation.create({ data: { constituencyId: constituency.id, stationNumber: `C4${suffix.slice(-4)}`, name: `Phase4 Station`, province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '4 Correction Road', registeredVoters: 10000, isSynthetic: true } });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
    const assignment = await prisma.pollingAgentAssignment.create({ data: { organizationId: organization.id, userId: created.agent.id, pollingStationId: station.id, contestId: contest.id, assignedByUserId: created.candidate.id } });
    const status = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignment.id}`, { headers });
    await axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
      assignmentId: assignment.id,
      idempotencyKey: `add-${suffix}`,
      additions: [{ contestantId: rows[0].id, votesAdded: 40 }, { contestantId: rows[1].id, votesAdded: 10 }],
    }, { headers });
    const beforeCorrect = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignment.id}`, { headers });
    const corrected = await axios.post(`${baseURL}/agents/results/candidate-votes/correct-contestant`, {
      assignmentId: assignment.id,
      contestantId: rows[0].id,
      expectedVersion: beforeCorrect.data.currentVersion,
      correctedVotes: 25,
      reason: 'Recount found an overcount',
      idempotencyKey: `corr-${suffix}`,
    }, { headers });
    const after = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignment.id}`, { headers });
    const byName = new Map((after.data.contestants as { displayName: string; cumulativeVotes: number | null }[]).map((row) => [row.displayName, row.cumulativeVotes]));
    const versions = await prisma.resultSubmission.findMany({ where: { pollingStationId: station.id, reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES' }, orderBy: { version: 'asc' }, include: { voteEntries: true } });
    record('An overcount is corrected before finalization', corrected.status === 201 && byName.get('Candidate A') === 25);
    record('The other contestant is unchanged', byName.get('Candidate B') === 10);
    record('The original submission remains', versions.length === 2 && versions[0].isLatestAccepted === false && versions[0].voteEntries.find((entry) => entry.contestCandidateId === rows[0].id)?.votesReceived === 40 && versions[1].version === 2);
    const replay = await axios.post(`${baseURL}/agents/results/candidate-votes/correct-contestant`, {
      assignmentId: assignment.id,
      contestantId: rows[0].id,
      expectedVersion: beforeCorrect.data.currentVersion,
      correctedVotes: 25,
      reason: 'Recount found an overcount',
      idempotencyKey: `corr-${suffix}`,
    }, { headers, validateStatus: () => true });
    const still = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignment.id}`, { headers });
    record('Repeating the same correction does not apply it twice', replay.data.replayed === true && still.data.contestants.find((row: { displayName: string; cumulativeVotes: number | null }) => row.displayName === 'Candidate A').cumulativeVotes === 25);
    const stranger = await axios.post(`${baseURL}/agents/results/candidate-votes/correct-contestant`, {
      assignmentId: assignment.id, contestantId: rows[0].id, expectedVersion: still.data.currentVersion, correctedVotes: 1, reason: 'Not allowed', idempotencyKey: `bad-${suffix}`,
    }, { headers: { Authorization: `Bearer ${otherToken}` }, validateStatus: () => true });
    const candidateDenied = await axios.post(`${baseURL}/agents/results/candidate-votes/correct-contestant`, {
      assignmentId: assignment.id, contestantId: rows[0].id, expectedVersion: still.data.currentVersion, correctedVotes: 1, reason: 'Not allowed', idempotencyKey: `cand-${suffix}`,
    }, { headers: { Authorization: `Bearer ${candidateToken}` }, validateStatus: () => true });
    record('Another party and a candidate cannot correct the station', stranger.status === 403 && candidateDenied.status === 403, `${stranger.status}/${candidateDenied.status}`);
    const review = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignment.id}`, { headers });
    const finalized = await axios.post(`${baseURL}/agents/results/final-review`, {
      assignmentId: assignment.id, expectedResultId: review.data.provisionalResultId, expectedVersion: review.data.provisionalVersion, idempotencyKey: `final-${suffix}`,
    }, { headers });
    const applied = await axios.post(`${baseURL}/agents/results/final-corrections`, {
      assignmentId: assignment.id, contestantId: rows[0].id, correctedVotes: 22, reason: 'Final recount of one bundle', idempotencyKey: `freq-${suffix}`,
    }, { headers });
    const candidateApply = await axios.post(`${baseURL}/agents/results/final-corrections`, {
      assignmentId: assignment.id, contestantId: rows[0].id, correctedVotes: 1, reason: 'Not allowed', idempotencyKey: `cand-final-${suffix}`,
    }, { headers: { Authorization: `Bearer ${candidateToken}` }, validateStatus: () => true });
    const removedApproval = await axios.post(`${baseURL}/results/final-corrections/${applied.data.submissionId}/apply`, { idempotencyKey: `agent-apply-${suffix}` }, { headers: { Authorization: `Bearer ${adminToken}` }, validateStatus: () => true });
    record('A candidate cannot correct the final result and approval is no longer available', candidateApply.status === 403 && removedApproval.status === 404);
    const again = await axios.post(`${baseURL}/agents/results/final-corrections`, {
      assignmentId: assignment.id, contestantId: rows[0].id, correctedVotes: 22, reason: 'Final recount of one bundle', idempotencyKey: `freq-${suffix}`,
    }, { headers, validateStatus: () => true });
    const third = await axios.post(`${baseURL}/agents/results/final-corrections`, {
      assignmentId: assignment.id, contestantId: rows[0].id, correctedVotes: 21, reason: 'Another recount', idempotencyKey: `freq-${suffix}`,
    }, { headers, validateStatus: () => true });
    const finals = await prisma.resultSubmission.findMany({ where: { pollingStationId: station.id, reportKind: 'STATION_COMPLETE_RESULT' }, orderBy: { version: 'asc' }, include: { voteEntries: true } });
    const latestFinal = finals[finals.length - 1];
    const comparison = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const stationRow = (comparison.data.stations as { pollingStationId: string; ownVotes?: number | null; ownVoteShare?: string | null }[]).find((row) => row.pollingStationId === station.id);
    record('A direct correction creates a new final version and keeps the original', applied.status === 201 && applied.data.replayed === false && finals.length === 2 && finals[0].isLatestAccepted === false && latestFinal.version === 2 && latestFinal.voteEntries.find((entry) => entry.contestCandidateId === rows[1].id)?.votesReceived === 10);
    record('The corrected share is used once', stationRow?.ownVotes === 22 && stationRow.ownVoteShare === '68.75', JSON.stringify(stationRow));
    record('Applying the same correction again does not create another version', again.data.replayed === true && third.status === 409 && (await prisma.resultSubmission.count({ where: { pollingStationId: station.id, reportKind: 'STATION_COMPLETE_RESULT' } })) === 2);
    record('Finalization itself did not add the provisional total twice', finalized.data.totalValidCandidateVotes === 35);
    void status;
    record('PS-001 and PS-002 records are unchanged', before === JSON.stringify(await prisma.resultSubmission.findMany({
      where: { pollingStationId: { in: preservedIds } },
      select: { id: true, version: true, isLatestAccepted: true, validBallots: true, voteEntries: { select: { votesReceived: true } } },
      orderBy: { id: 'asc' },
    })));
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
