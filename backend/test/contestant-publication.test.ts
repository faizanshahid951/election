import { catalogType, openElection, openSeat } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AccountStatus, PrismaClient, UserRole } from '@prisma/client';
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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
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
  const submissionsBefore = await prisma.resultSubmission.findMany({ select: { id: true, contestantRosterVersionId: true } });
  const port = '3016';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const suffix = Date.now().toString().slice(-8);
    const organizationA = await prisma.organization.create({
      data: { code: `PA-${suffix}`, name: `Publish Party A ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const organizationB = await prisma.organization.create({
      data: { code: `PB-${suffix}`, name: `Publish Party B ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const adminA = await prisma.user.create({
      data: {
        email: `publish_a_${suffix}@party.pk`,
        fullName: 'Publish Admin A',
        passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.ACTIVE,
        organizationId: organizationA.id,
      },
    });
    const candidateUser = await prisma.user.create({
      data: {
        email: `publish_c_${suffix}@party.pk`,
        fullName: 'Own Candidate A',
        passwordHash: 'pending',
        role: UserRole.CANDIDATE,
        status: AccountStatus.ACTIVE,
        organizationId: organizationA.id,
      },
    });
    const agentA = await prisma.user.create({
      data: {
        email: `publish_agent_a_${suffix}@party.pk`,
        fullName: 'Agent A',
        passwordHash: 'pending',
        role: UserRole.POLLING_AGENT,
        status: AccountStatus.ACTIVE,
        organizationId: organizationA.id,
      },
    });
    const agentB = await prisma.user.create({
      data: {
        email: `publish_agent_b_${suffix}@party.pk`,
        fullName: 'Agent B',
        passwordHash: 'pending',
        role: UserRole.POLLING_AGENT,
        status: AccountStatus.ACTIVE,
        organizationId: organizationB.id,
      },
    });
    for (const user of [adminA, candidateUser, agentA, agentB]) {
      await forceActivateUser(prisma, user.id, 'Password123!Secure');
    }
    const tokenA = await login(baseURL, adminA.email, 'Password123!Secure');
    const tokenAgentA = await login(baseURL, agentA.email, 'Password123!Secure');
    const tokenAgentB = await login(baseURL, agentB.email, 'Password123!Secure');
    const headersA = { Authorization: `Bearer ${tokenA}` };
    const election = await openElection(prisma, {
      data: {
        title: `Publish NA ${suffix}`,
        typeIds: [(await catalogType(prisma, 'National Assembly')).id],
        date: new Date('2026-11-27'),
        status: 'POLLING_ACTIVE',
        isSynthetic: true,
      },
    });
    const constituency = await openSeat(prisma, {
      data: {
        electionId: election.id,
        code: `NA-P${suffix}`,
        name: 'Publish Halqa',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
        isSynthetic: true,
      },
    });
    const contest = await prisma.electionContest.create({
      data: { constituencyId: constituency.id, contestTitle: 'National Assembly' },
    });
    const profile = await prisma.candidateProfile.create({
      data: { userId: candidateUser.id, organizationId: organizationA.id, assignedContestId: contest.id },
    });
    await prisma.candidateContestRegistration.create({
      data: { candidateProfileId: profile.id, contestId: contest.id },
    });
    const station = await prisma.pollingStation.create({
      data: {
        constituencyId: constituency.id,
        stationNumber: `P${suffix.slice(-4)}`,
        name: 'Publish Station',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Block 1',
        fullAddress: '1 Test Road', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
    const assignmentA = await prisma.pollingAgentAssignment.create({
      data: {
        organizationId: organizationA.id,
        userId: agentA.id,
        pollingStationId: station.id,
        contestId: contest.id,
        assignedByUserId: candidateUser.id,
      },
    });
    await prisma.pollingAgentAssignment.create({
      data: {
        organizationId: organizationB.id,
        userId: agentB.id,
        pollingStationId: station.id,
        contestId: contest.id,
        assignedByUserId: adminA.id,
      },
    });

    const independentOne = await axios.post(
      `${baseURL}/party/contestants`,
      { contestId: contest.id, displayName: 'Independent One', affiliation: 'INDEPENDENT', symbol: 'Book', ballotNumber: 2 },
      { headers: headersA },
    );
    const independentTwo = await axios.post(
      `${baseURL}/party/contestants`,
      { contestId: contest.id, displayName: 'Independent Two', affiliation: 'INDEPENDENT', symbol: 'Lamp', ballotNumber: 3 },
      { headers: headersA },
    );
    record(
      'Independents stay separate records',
      independentOne.data.id !== independentTwo.data.id && independentOne.data.isIndependent && independentTwo.data.isIndependent,
    );

    const incomplete = await axios.get(`${baseURL}/party/contestants/roster?contestId=${contest.id}`, { headers: headersA });
    const rejected = await axios
      .post(
        `${baseURL}/party/contestants/roster/publish`,
        { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false },
        { headers: headersA },
      )
      .then(() => ({ status: 200, message: '' }))
      .catch(errBody);
    record(
      'Reject incomplete roster',
      incomplete.data.issues.length > 0 && rejected.status === 400,
      JSON.stringify(rejected.message || incomplete.data.issues),
    );

    const own = await axios.post(
      `${baseURL}/party/contestants`,
      {
        contestId: contest.id,
        displayName: 'Own Candidate A',
        affiliation: 'OWN_PARTY',
        candidateProfileId: profile.id,
        symbol: 'Arrow',
        ballotNumber: 1,
      },
      { headers: headersA },
    );
    const reviewed = await axios.get(`${baseURL}/party/contestants/roster?contestId=${contest.id}`, { headers: headersA });
    record('Review finds a complete roster', reviewed.data.issues.length === 0 && reviewed.data.total === 3, JSON.stringify(reviewed.data.issues));

    const unconfirmed = await axios
      .post(
        `${baseURL}/party/contestants/roster/publish`,
        { contestId: contest.id, confirmed: false, sourceKind: 'NONE', completenessAcknowledged: false },
        { headers: headersA },
      )
      .then(() => ({ status: 200 }))
      .catch(errBody);
    record('Publish requires confirmation', unconfirmed.status === 400);

    const draftSubmit = await axios
      .post(
        `${baseURL}/agents/results/candidate-votes`,
        { assignmentId: assignmentA.id, votesReceived: 4, idempotencyKey: `draft-${suffix}` },
        { headers: { Authorization: `Bearer ${tokenAgentA}` } },
      )
      .then(() => ({ status: 200, message: '' }))
      .catch(errBody);
    record('Draft roster cannot be used for result entry', draftSubmit.status === 400, String(draftSubmit.message));

    const published = await axios.post(
      `${baseURL}/party/contestants/roster/publish`,
      { contestId: contest.id, confirmed: true, sourceKind: 'FORM_33', sourceReference: `F33-${suffix}`, completenessAcknowledged: true },
      { headers: headersA },
    );
    record(
      'Publish complete roster',
      published.data.status === 'PUBLISHED' && published.data.officiallyVerified === false && published.data.version === 1,
      JSON.stringify({ status: published.data.status, verified: published.data.officiallyVerified }),
    );
    const audit = await prisma.auditLog.findFirst({
      where: { organizationId: organizationA.id, action: 'CONTESTANT_ROSTER_PUBLISHED' },
    });
    record('Publication stores publisher, version, and audit', Boolean(audit && published.data.publisher && published.data.publishedAt));

    const agentView = await axios.get(`${baseURL}/agents/results/published-roster?contestId=${contest.id}`, {
      headers: { Authorization: `Bearer ${tokenAgentA}` },
    });
    const names = (agentView.data.contestants as { id: string; displayName: string }[]).map((row) => row.displayName);
    record(
      'Agent reads published roster',
      names.includes('Own Candidate A') && names.includes('Independent One') && names.includes('Independent Two'),
      names.join(', '),
    );
    const other = await axios
      .get(`${baseURL}/agents/results/published-roster?contestId=${contest.id}`, {
        headers: { Authorization: `Bearer ${tokenAgentB}` },
      })
      .then((res) => ({ status: res.status, body: JSON.stringify(res.data) }))
      .catch(errBody);
    record(
      'Agent cannot read another party roster',
      other.status === 403 && !JSON.stringify(other).includes('Independent One'),
      JSON.stringify(other),
    );

    const submitted = await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: assignmentA.id, votesReceived: 11, idempotencyKey: `pub-${suffix}` },
      { headers: { Authorization: `Bearer ${tokenAgentA}` } },
    );
    const submission = await prisma.resultSubmission.findUnique({ where: { id: submitted.data.id } });
    const locked = await prisma.contestantRoster.findUnique({
      where: { organizationId_contestId: { organizationId: organizationA.id, contestId: contest.id } },
    });
    record(
      'Accepted result locks the published version',
      Boolean(submission?.contestantRosterVersionId) && locked?.status === 'LOCKED',
      `status=${locked?.status}`,
    );

    const renamed = await axios
      .patch(
        `${baseURL}/party/contestants/${own.data.id}`,
        { displayName: 'Renamed Candidate' },
        { headers: headersA },
      )
      .then(() => ({ status: 200 }))
      .catch(errBody);
    const removed = await axios
      .delete(`${baseURL}/party/contestants/${independentOne.data.id}`, { headers: headersA })
      .then(() => ({ status: 200 }))
      .catch(errBody);
    record('Invalid edits after result submission are rejected', renamed.status === 409 && removed.status === 409);

    const correction = await axios.post(
      `${baseURL}/party/contestants/${own.data.id}/correction-request`,
      { reason: 'Wrong spelling on the published list.', changes: { displayName: 'Renamed Candidate' } },
      { headers: headersA },
    );
    const still = await prisma.contestCandidate.findUnique({ where: { id: own.data.id } });
    const votes = await prisma.candidateVoteEntry.findMany({
      where: { contestCandidateId: own.data.id },
      select: { votesReceived: true },
    });
    record(
      'Historical results retain contestant identity',
      correction.data.applied === false &&
        still?.candidateName === 'Own Candidate A' &&
        votes.some((row) => row.votesReceived === 11) &&
        submission?.contestantRosterVersionId != null,
      JSON.stringify({ name: still?.candidateName, votes, applied: correction.data.applied }),
    );

    const priorVotes = await prisma.candidateVoteEntry.findMany({
      where: { id: { in: votesBefore.map((row) => row.id) } },
      select: { id: true, votesReceived: true, contestCandidateId: true },
    });
    const priorSubs = await prisma.resultSubmission.findMany({
      where: { id: { in: submissionsBefore.map((row) => row.id) } },
      select: { id: true, contestantRosterVersionId: true },
    });
    const votesSame = JSON.stringify(priorVotes.sort((a, b) => a.id.localeCompare(b.id))) ===
      JSON.stringify([...votesBefore].sort((a, b) => a.id.localeCompare(b.id)));
    const subsSame = JSON.stringify(priorSubs.sort((a, b) => a.id.localeCompare(b.id))) ===
      JSON.stringify([...submissionsBefore].sort((a, b) => a.id.localeCompare(b.id)));
    record('Existing election results were not modified', votesSame && subsSame);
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
