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
async function postFile(url: string, token: string, file: { bytes: Buffer; name: string; type: string }) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
  return axios.post(url, form, { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true });
}

async function preservedFinals() {
  return prisma.resultSubmission.findMany({
    where: { reportKind: 'STATION_COMPLETE_RESULT', isLatestAccepted: true, pollingStation: { stationNumber: 'PS-001' } },
    select: { id: true, validBallots: true, voteEntries: { select: { id: true, votesReceived: true } } },
    orderBy: { id: 'asc' },
  });
}

async function main() {
  const beforePreserved = JSON.stringify(await preservedFinals());
  const port = '3027';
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
      data: { code: `CA-${suffix}`, name: `Addition Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const otherOrg = await prisma.organization.create({
      data: { code: `CB-${suffix}`, name: `Other Addition Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const admin = await prisma.user.create({
      data: {
        email: `add_admin_${suffix}@party.pk`,
        fullName: 'Addition Admin',
        passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.ACTIVE,
        organizationId: organization.id,
      },
    });
    const agent = await prisma.user.create({
      data: {
        email: `add_agent_${suffix}@party.pk`,
        fullName: 'Addition Agent',
        passwordHash: 'pending',
        role: UserRole.POLLING_AGENT,
        status: AccountStatus.ACTIVE,
        organizationId: organization.id,
      },
    });
    const otherAgent = await prisma.user.create({
      data: {
        email: `add_agent_b_${suffix}@party.pk`,
        fullName: 'Other Addition Agent',
        passwordHash: 'pending',
        role: UserRole.POLLING_AGENT,
        status: AccountStatus.ACTIVE,
        organizationId: otherOrg.id,
      },
    });
    const candidateUser = await prisma.user.create({
      data: {
        email: `add_candidate_${suffix}@party.pk`,
        fullName: 'Candidate A',
        passwordHash: 'pending',
        role: UserRole.CANDIDATE,
        status: AccountStatus.ACTIVE,
        organizationId: organization.id,
      },
    });
    for (const user of [admin, agent, otherAgent, candidateUser]) await forceActivateUser(prisma, user.id, 'Password123!Secure');
    const adminToken = await login(baseURL, admin.email, 'Password123!Secure');
    const agentToken = await login(baseURL, agent.email, 'Password123!Secure');
    const otherToken = await login(baseURL, otherAgent.email, 'Password123!Secure');
    const candidateToken = await login(baseURL, candidateUser.email, 'Password123!Secure');
    const headers = { Authorization: `Bearer ${agentToken}` };
    const election = await openElection(prisma, {
      data: {
        title: `Addition NA ${suffix}`,
        typeIds: [(await catalogType(prisma, 'National Assembly')).id],
        date: new Date('2026-11-27'),
        status: 'POLLING_ACTIVE',
        isSynthetic: true,
      },
    });
    const constituency = await openSeat(prisma, {
      data: {
        electionId: election.id,
        code: `NA-A${suffix}`,
        name: `Addition Halqa ${suffix}`,
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
        isSynthetic: true,
      },
    });
    const contest = await prisma.electionContest.create({
      data: { constituencyId: constituency.id, contestTitle: `Addition contest ${suffix}` },
    });
    const profile = await prisma.candidateProfile.create({
      data: { userId: candidateUser.id, organizationId: organization.id, assignedContestId: contest.id },
    });
    const names = ['Candidate A', 'Candidate B', 'Independent 1', 'Independent 2'];
    const rows = [];
    for (let index = 0; index < names.length; index += 1) {
      const independent = index >= 2;
      rows.push(
        await prisma.contestCandidate.create({
          data: {
            contestId: contest.id,
            candidateProfileId: index === 0 ? profile.id : null,
            managedByOrganizationId: organization.id,
            affiliation: index === 0 ? ContestantAffiliation.OWN_PARTY : independent ? ContestantAffiliation.INDEPENDENT : ContestantAffiliation.OPPOSING_PARTY,
            isIndependent: independent,
            rosterStatus: 'ACTIVE',
            candidateName: names[index],
            partyName: independent ? 'Independent' : index === 0 ? organization.name : 'Other Party',
            partySymbol: ['Arrow', 'Lamp', 'Book', 'Scale'][index],
            ballotNumber: index + 1,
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
        stationNumber: `AX${suffix.slice(-4)}`,
        name: `Addition Station ${suffix}`,
        province: 'Punjab',
        district: 'Lahore',
        area: 'Block',
        fullAddress: '1 Addition Road', registeredVoters: 10000,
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

    async function add(amounts: number[], key: string) {
      return axios.post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        {
          assignmentId: assignment.id,
          idempotencyKey: key,
          additions: rows.map((row, index) => ({ contestantId: row.id, votesAdded: amounts[index] })).filter((line) => line.votesAdded !== undefined),
        },
        { headers },
      );
    }
    async function latestVotes() {
      const status = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignment.id}`, { headers });
      const byName = new Map((status.data.contestants as { displayName: string; cumulativeVotes: number }[]).map((row) => [row.displayName, row.cumulativeVotes]));
      return { status: status.data, byName, total: status.data.totalReportedVotes as number };
    }

    const opened = await latestVotes();
    record(
      'Published roster loads every contestant as unreported',
      opened.status.contestants.length === 4 && opened.total === 0 && opened.byName.get('Candidate A') == null,
    );

    await add([30, 5, 10, 20], `r1-${suffix}`);
    await add([40, 10, 15, 30], `r2-${suffix}`);
    await add([50, 5, 15, 30], `r3-${suffix}`);
    const afterRounds = await latestVotes();
    record(
      'Three rounds keep independent cumulative totals',
      afterRounds.byName.get('Candidate A') === 120 &&
        afterRounds.byName.get('Candidate B') === 20 &&
        afterRounds.byName.get('Independent 1') === 40 &&
        afterRounds.byName.get('Independent 2') === 80 &&
        afterRounds.total === 260,
      JSON.stringify([...afterRounds.byName.entries()]),
    );

    const onlyOne = await axios.post(
      `${baseURL}/agents/results/candidate-votes/additions`,
      { assignmentId: assignment.id, idempotencyKey: `partial-${suffix}`, additions: [{ contestantId: rows[1].id, votesAdded: 7 }] },
      { headers },
    );
    const afterPartial = await latestVotes();
    record(
      'A round can update one contestant',
      onlyOne.status === 201 && afterPartial.byName.get('Candidate B') === 27 && afterPartial.byName.get('Candidate A') === 120 && afterPartial.total === 267,
    );

    const empty = await axios
      .post(`${baseURL}/agents/results/candidate-votes/additions`, { assignmentId: assignment.id, idempotencyKey: `empty-${suffix}`, additions: [] }, { headers })
      .then(() => ({ status: 200 }))
      .catch(errBody);
    const zeros = await axios
      .post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        { assignmentId: assignment.id, idempotencyKey: `zero-${suffix}`, additions: rows.map((row) => ({ contestantId: row.id, votesAdded: 0 })) },
        { headers },
      )
      .then(() => ({ status: 200 }))
      .catch(errBody);
    const negative = await axios
      .post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        { assignmentId: assignment.id, idempotencyKey: `neg-${suffix}`, additions: [{ contestantId: rows[0].id, votesAdded: -1 }] },
        { headers },
      )
      .then(() => ({ status: 200 }))
      .catch(errBody);
    const fraction = await axios
      .post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        { assignmentId: assignment.id, idempotencyKey: `frac-${suffix}`, additions: [{ contestantId: rows[0].id, votesAdded: 1.5 }] },
        { headers },
      )
      .then(() => ({ status: 200 }))
      .catch(errBody);
    record('Empty, zero, negative, and fractional submissions are rejected', empty.status === 400 && zeros.status === 400 && negative.status === 400 && fraction.status === 400, JSON.stringify({ empty, zeros, negative, fraction }));

    const repeatKey = `repeat-${suffix}`;
    const firstRepeat = await add([1, 1, 1, 1], repeatKey);
    const replay = await add([1, 1, 1, 1], repeatKey);
    const afterReplay = await latestVotes();
    const secondRepeat = await add([1, 1, 1, 1], `repeat-2-${suffix}`);
    const afterSecond = await latestVotes();
    record('A network retry with the same key does not count twice', replay.data.replayed === true && replay.data.id === firstRepeat.data.id && afterReplay.total === 271);
    record('A separately confirmed identical addition is accepted', secondRepeat.data.replayed === false && afterSecond.byName.get('Candidate A') === 122 && afterSecond.total === 275);

    const concurrent = await Promise.all([
      axios.post(`${baseURL}/agents/results/candidate-votes/additions`, { assignmentId: assignment.id, idempotencyKey: `c1-${suffix}`, additions: [{ contestantId: rows[0].id, votesAdded: 3 }] }, { headers, validateStatus: () => true }),
      axios.post(`${baseURL}/agents/results/candidate-votes/additions`, { assignmentId: assignment.id, idempotencyKey: `c2-${suffix}`, additions: [{ contestantId: rows[0].id, votesAdded: 4 }] }, { headers, validateStatus: () => true }),
    ]);
    const afterConcurrent = await latestVotes();
    record(
      'Concurrent additions are applied once each',
      concurrent.every((row) => row.status === 201) && afterConcurrent.byName.get('Candidate A') === 129 && afterConcurrent.total === 282,
      concurrent.map((row) => row.status).join(','),
    );

    const audits = await prisma.auditLog.count({
      where: { organizationId: organization.id, action: 'PARTY_REPORTED_CONTESTANT_ADDITIONS' },
    });
    const history = await axios.get(`${baseURL}/agents/results/my-submissions`, { headers });
    const stationHistory = (history.data as { id: string; pollingStationId?: string; contestId?: string }[]).filter(
      (row) => row.pollingStationId === station.id || (row as { pollingStation?: { id?: string } }).pollingStation?.id === station.id,
    );
    record('Each accepted addition keeps an audit record and submission history', audits >= 7 && stationHistory.length >= 7, `audits=${audits} history=${stationHistory.length}`);

    const candidateView = await axios.get(`${baseURL}/results/party-reported/candidate`, { headers: { Authorization: `Bearer ${candidateToken}` } });
    const candidateStation = (candidateView.data.stations as { pollingStationId: string; votes: number | null }[]).find((row) => row.pollingStationId === station.id);
    record('Candidate portal shows the provisional cumulative for the assigned station', candidateStation?.votes === 129, JSON.stringify(candidateStation));

    const beforeFinal = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const pendingStation = (beforeFinal.data.stations as { pollingStationId: string; reportingStatuses?: string[]; ownVotes?: number | null }[]).find((row) => row.pollingStationId === station.id);
    record('Provisional reporting is not treated as a complete station result', pendingStation?.reportingStatuses?.[0] === 'Pending' && pendingStation.ownVotes == null, JSON.stringify(pendingStation));

    const stranger = await axios
      .post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        { assignmentId: assignment.id, idempotencyKey: `stranger-${suffix}`, additions: [{ contestantId: rows[0].id, votesAdded: 1 }] },
        { headers: { Authorization: `Bearer ${otherToken}` } },
      )
      .then(() => ({ status: 200 }))
      .catch(errBody);
    const foreignContestant = await axios
      .post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        { assignmentId: assignment.id, idempotencyKey: `foreign-${suffix}`, additions: [{ contestantId: '11111111-1111-4111-8111-111111111111', votesAdded: 1 }] },
        { headers },
      )
      .then(() => ({ status: 200 }))
      .catch(errBody);
    record('Another party and an unpublished contestant are rejected', stranger.status === 403 && foreignContestant.status === 400, JSON.stringify({ stranger, foreignContestant }));

    const draft = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${assignment.id}`, { headers });
    const finalBody = {
      assignmentId: assignment.id,
      rosterVersionId: draft.data.rosterVersionId,
      idempotencyKey: `final-${suffix}`,
      entries: rows.map((row) => ({ contestantId: row.id, votes: afterConcurrent.byName.get(row.candidateName) })),
    };
    const confirmed = await axios.post(`${baseURL}/agents/results/station-result`, finalBody, { headers });
    const provisional = await prisma.resultSubmission.findFirst({
      where: { organizationId: organization.id, contestId: contest.id, pollingStationId: station.id, reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES', isLatestAccepted: true },
      include: { voteEntries: true },
    });
    const ownFinal = (confirmed.data.lines as { contestantId: string; votes: number }[] | undefined)?.find((row) => row.contestantId === rows[0].id)?.votes;
    const ownProvisional = provisional?.voteEntries.find((entry) => entry.contestCandidateId === rows[0].id)?.votesReceived;
    record(
      'The final snapshot is not added onto the provisional totals',
      confirmed.data.reportKind === 'STATION_COMPLETE_RESULT' && confirmed.data.totalValidCandidateVotes === 282 && ownFinal === 129 && ownProvisional === 129,
      `final=${confirmed.data.totalValidCandidateVotes} ownFinal=${ownFinal} ownProvisional=${ownProvisional}`,
    );
    const afterFinalView = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const reportedStation = (afterFinalView.data.stations as { pollingStationId: string; ownVotes?: number | null }[]).find((row) => row.pollingStationId === station.id);
    record('Party comparison uses the accepted final count once', reportedStation?.ownVotes === 129, JSON.stringify(reportedStation));

    const locked = await axios
      .post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        { assignmentId: assignment.id, idempotencyKey: `locked-${suffix}`, additions: [{ contestantId: rows[2].id, votesAdded: 5 }] },
        { headers },
      )
      .then(() => ({ status: 200 }))
      .catch(errBody);
    record('Finalization locks additions for every contestant', locked.status === 409, JSON.stringify(locked));

    const upload = await postFile(`${baseURL}/agents/results/${confirmed.data.id}/evidence`, agentToken, { bytes: jpegBytes(), name: 'form45.jpg', type: 'image/jpeg' });
    const afterEvidence = await prisma.candidateVoteEntry.findMany({ where: { submissionId: confirmed.data.id }, select: { votesReceived: true } });
    const provisionalAfter = await prisma.candidateVoteEntry.findMany({ where: { submissionId: provisional?.id }, select: { votesReceived: true } });
    record(
      'Form-45 upload after finalization does not change vote counts',
      upload.status < 300 &&
        afterEvidence.reduce((total, row) => total + row.votesReceived, 0) === 282 &&
        provisionalAfter.reduce((total, row) => total + row.votesReceived, 0) === 282,
      `status=${upload.status} body=${JSON.stringify(upload.data?.message || upload.data?.evidenceStatus || upload.data)}`,
    );

    const afterPreserved = JSON.stringify(await preservedFinals());
    record('Existing PS-001 accepted finals are unchanged', beforePreserved === afterPreserved);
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
