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
  const port = '3018';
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
      data: { code: `SR-${suffix}`, name: `Station Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const otherOrg = await prisma.organization.create({
      data: { code: `SO-${suffix}`, name: `Other Station Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const admin = await prisma.user.create({
      data: {
        email: `station_admin_${suffix}@party.pk`,
        fullName: 'Station Admin',
        passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.ACTIVE,
        organizationId: organization.id,
      },
    });
    const agent = await prisma.user.create({
      data: {
        email: `station_agent_${suffix}@party.pk`,
        fullName: 'Station Agent',
        passwordHash: 'pending',
        role: UserRole.POLLING_AGENT,
        status: AccountStatus.ACTIVE,
        organizationId: organization.id,
      },
    });
    const otherAgent = await prisma.user.create({
      data: {
        email: `station_agent_b_${suffix}@party.pk`,
        fullName: 'Other Station Agent',
        passwordHash: 'pending',
        role: UserRole.POLLING_AGENT,
        status: AccountStatus.ACTIVE,
        organizationId: otherOrg.id,
      },
    });
    for (const user of [admin, agent, otherAgent]) await forceActivateUser(prisma, user.id, 'Password123!Secure');
    const adminToken = await login(baseURL, admin.email, 'Password123!Secure');
    const agentToken = await login(baseURL, agent.email, 'Password123!Secure');
    const otherToken = await login(baseURL, otherAgent.email, 'Password123!Secure');
    const election = await openElection(prisma, {
      data: {
        title: `Station NA ${suffix}`,
        typeIds: [(await catalogType(prisma, 'National Assembly')).id],
        date: new Date('2026-11-27'),
        status: 'POLLING_ACTIVE',
        isSynthetic: true,
      },
    });

    async function build(size: number) {
      const constituency = await openSeat(prisma, {
        data: {
          electionId: election.id,
          code: `NA-S${suffix}-${size}`,
          name: `Station Halqa ${size}`,
          electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
          province: 'Punjab',
          district: 'Lahore', registeredVoters: 500000,
          isSynthetic: true,
        },
      });
      const contest = await prisma.electionContest.create({
        data: { constituencyId: constituency.id, contestTitle: `Station contest ${size}` },
      });
      const candidateUser = await prisma.user.create({
        data: {
          email: `station_candidate_${size}_${suffix}@party.pk`,
          fullName: `Station Own ${size}`,
          passwordHash: 'pending',
          role: UserRole.CANDIDATE,
          status: AccountStatus.ACTIVE,
          organizationId: organization.id,
        },
      });
      await forceActivateUser(prisma, candidateUser.id, 'Password123!Secure');
      const profile = await prisma.candidateProfile.create({
        data: { userId: candidateUser.id, organizationId: organization.id, assignedContestId: contest.id },
      });
      const own = await prisma.contestCandidate.create({
        data: {
          contestId: contest.id,
          candidateProfileId: profile.id,
          managedByOrganizationId: organization.id,
          affiliation: ContestantAffiliation.OWN_PARTY,
          isIndependent: false,
          rosterStatus: 'ACTIVE',
          candidateName: candidateUser.fullName,
          partyName: organization.name,
          partySymbol: 'Arrow',
          ballotNumber: 1,
        },
      });
      const rows = [own];
      for (let index = 2; index <= size; index += 1) {
        const independent = size === 3 || index % 2 === 0;
        rows.push(
          await prisma.contestCandidate.create({
            data: {
              contestId: contest.id,
              managedByOrganizationId: organization.id,
              affiliation: independent ? ContestantAffiliation.INDEPENDENT : ContestantAffiliation.OPPOSING_PARTY,
              isIndependent: independent,
              rosterStatus: 'ACTIVE',
              candidateName: independent ? `Independent ${size}-${index}` : `Opponent ${size}-${index}`,
              partyName: independent ? 'Independent' : `Party ${index}`,
              partySymbol: independent ? 'Book' : 'Lamp',
              ballotNumber: index,
            },
          }),
        );
      }
      await axios.post(
        `${baseURL}/party/contestants/roster/publish`,
        { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false },
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      const station = await prisma.pollingStation.create({
        data: {
          constituencyId: constituency.id,
          stationNumber: `${size}${suffix.slice(-3)}`,
          name: `Station ${size}`,
          province: 'Punjab',
          district: 'Lahore',
          area: 'Block',
          fullAddress: '1 Result Road', registeredVoters: 10000,
          isSynthetic: true,
        },
      });
      await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
      const assignment = await prisma.pollingAgentAssignment.create({
        data: {
          organizationId: organization.id,
          userId: agent.id,
          pollingStationId: station.id,
          contestId: contest.id,
          assignedByUserId: candidateUser.id,
        },
      });
      return { contest, own, rows, assignment };
    }

    const small = await build(3);
    const loaded = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${small.assignment.id}`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    const independentIds = small.rows.filter((row) => row.isIndependent).map((row) => row.id);
    record(
      '3 contestants load from the published roster',
      loaded.data.contestants.length === 3 && loaded.data.ownContestantId === small.own.id,
      `own=${loaded.data.ownContestantId}`,
    );
    record(
      'Multiple independent contestants stay separate',
      independentIds.length === 2 && new Set(independentIds).size === 2 && new Set(loaded.data.contestants.map((row: { id: string }) => row.id)).size === 3,
    );
    record(
      'Own candidate is identified from the assignment',
      loaded.data.contestants.find((row: { id: string; affiliation: string }) => row.id === small.own.id)?.affiliation === 'OWN_PARTY',
    );

    const hidden = await axios
      .get(`${baseURL}/agents/results/station-result/draft?assignmentId=${small.assignment.id}`, {
        headers: { Authorization: `Bearer ${otherToken}` },
      })
      .then(() => ({ status: 200 }))
      .catch(errBody);
    record('Another party cannot read the roster draft', hidden.status === 403, JSON.stringify(hidden));

    const beforeDraft = await prisma.resultSubmission.count();
    const draftEntries = small.rows.map((row, index) => ({ contestantId: row.id, votes: index === 0 ? null : 0 }));
    const drafted = await axios.put(
      `${baseURL}/agents/results/station-result/draft`,
      { assignmentId: small.assignment.id, entries: draftEntries },
      { headers: { Authorization: `Bearer ${agentToken}` } },
    );
    const afterDraft = await prisma.resultSubmission.count();
    record('Blank draft does not alter accepted results', drafted.data.saved === true && afterDraft === beforeDraft);

    const blank = await axios
      .post(
        `${baseURL}/agents/results/station-result`,
        { assignmentId: small.assignment.id, rosterVersionId: loaded.data.rosterVersionId, idempotencyKey: `blank-${suffix}`, entries: draftEntries },
        { headers: { Authorization: `Bearer ${agentToken}` } },
      )
      .then(() => ({ status: 200, message: '' }))
      .catch(errBody);
    record('Blank is not accepted as zero', blank.status === 400 && String(blank.message).toLowerCase().includes('blank'), String(blank.message));

    const negative = await axios
      .post(
        `${baseURL}/agents/results/station-result`,
        {
          assignmentId: small.assignment.id,
          rosterVersionId: loaded.data.rosterVersionId,
          idempotencyKey: `neg-${suffix}`,
          entries: small.rows.map((row) => ({ contestantId: row.id, votes: row.id === small.own.id ? -1 : 1 })),
        },
        { headers: { Authorization: `Bearer ${agentToken}` } },
      )
      .then(() => ({ status: 200, message: '' }))
      .catch(errBody);
    record('Negative votes are rejected', negative.status === 400, String(negative.message));

    const duplicate = await axios
      .post(
        `${baseURL}/agents/results/station-result`,
        {
          assignmentId: small.assignment.id,
          rosterVersionId: loaded.data.rosterVersionId,
          idempotencyKey: `dup-${suffix}`,
          entries: [
            { contestantId: small.rows[0].id, votes: 1 },
            { contestantId: small.rows[0].id, votes: 2 },
            { contestantId: small.rows[1].id, votes: 0 },
          ],
        },
        { headers: { Authorization: `Bearer ${agentToken}` } },
      )
      .then(() => ({ status: 200, message: '' }))
      .catch(errBody);
    record('Duplicate contestant rows are rejected', duplicate.status === 400, String(duplicate.message));

    const provisional = await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: small.assignment.id, votesReceived: 4, idempotencyKey: `prov-${suffix}` },
      { headers: { Authorization: `Bearer ${agentToken}` } },
    );
    const finalEntries = small.rows.map((row) => ({ contestantId: row.id, votes: row.id === small.own.id ? 9 : 0 }));
    const confirmed = await axios.post(
      `${baseURL}/agents/results/station-result`,
      { assignmentId: small.assignment.id, rosterVersionId: loaded.data.rosterVersionId, idempotencyKey: `final-${suffix}`, entries: finalEntries },
      { headers: { Authorization: `Bearer ${agentToken}` } },
    );
    const provisionalRow = await prisma.resultSubmission.findUnique({
      where: { id: provisional.data.id },
      include: { voteEntries: true },
    });
    const finalRow = await prisma.resultSubmission.findUnique({
      where: { id: confirmed.data.id },
      include: { voteEntries: true },
    });
    record(
      'Review confirmation stores a separate snapshot',
      confirmed.data.reportKind === 'STATION_COMPLETE_RESULT' &&
        confirmed.data.totalValidCandidateVotes === 9 &&
        confirmed.data.contestantCount === 3 &&
        finalRow?.contestantRosterVersionId != null,
    );
    record(
      'Explicit zero is stored and is not added to the provisional total',
      provisionalRow?.voteEntries[0]?.votesReceived === 4 &&
        finalRow?.voteEntries.find((entry) => entry.contestCandidateId === small.own.id)?.votesReceived === 9 &&
        finalRow?.voteEntries.filter((entry) => entry.votesReceived === 0).length === 2,
    );
    const increment = await axios
      .post(
        `${baseURL}/agents/results/candidate-votes/increment`,
        { assignmentId: small.assignment.id, votesAdded: 1, idempotencyKey: `inc-${suffix}` },
        { headers: { Authorization: `Bearer ${agentToken}` } },
      )
      .then(() => ({ status: 200, message: '' }))
      .catch(errBody);
    record('Provisional additions lock after the final result', increment.status === 409, String(increment.message));

    for (const size of [10, 30]) {
      const built = await build(size);
      const opened = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${built.assignment.id}`, {
        headers: { Authorization: `Bearer ${agentToken}` },
      });
      const body = {
        assignmentId: built.assignment.id,
        rosterVersionId: opened.data.rosterVersionId,
        idempotencyKey: `size-${size}-${suffix}`,
        entries: built.rows.map((row, index) => ({ contestantId: row.id, votes: index + 1 })),
      };
      const saved = await axios.post(`${baseURL}/agents/results/station-result`, body, {
        headers: { Authorization: `Bearer ${agentToken}` },
      });
      record(
        `${size} contestants validate and confirm`,
        saved.data.contestantCount === size && saved.data.totalValidCandidateVotes === (size * (size + 1)) / 2,
        `count=${saved.data.contestantCount} total=${saved.data.totalValidCandidateVotes}`,
      );
    }

    const prior = await prisma.candidateVoteEntry.findMany({
      where: { id: { in: votesBefore.map((row) => row.id) } },
      select: { id: true, votesReceived: true, contestCandidateId: true },
    });
    const same =
      JSON.stringify(prior.sort((a, b) => a.id.localeCompare(b.id))) ===
      JSON.stringify([...votesBefore].sort((a, b) => a.id.localeCompare(b.id)));
    record('Existing accepted election results were not modified', same);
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
