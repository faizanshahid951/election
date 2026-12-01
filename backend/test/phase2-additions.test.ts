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
  const port = '3029';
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
      data: { code: `P2-${suffix}`, name: `Phase2 Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const otherOrg = await prisma.organization.create({
      data: { code: `P2B-${suffix}`, name: `Phase2 Other ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const admin = await prisma.user.create({
      data: { email: `p2_admin_${suffix}@party.pk`, fullName: 'Phase2 Admin', passwordHash: 'pending', role: UserRole.PARTY_ADMIN, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const agent = await prisma.user.create({
      data: { email: `p2_agent_${suffix}@party.pk`, fullName: 'Phase2 Agent', passwordHash: 'pending', role: UserRole.POLLING_AGENT, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    const otherAgent = await prisma.user.create({
      data: { email: `p2_other_${suffix}@party.pk`, fullName: 'Phase2 Other Agent', passwordHash: 'pending', role: UserRole.POLLING_AGENT, status: AccountStatus.ACTIVE, organizationId: otherOrg.id },
    });
    const candidateUser = await prisma.user.create({
      data: { email: `p2_candidate_${suffix}@party.pk`, fullName: 'Candidate A', passwordHash: 'pending', role: UserRole.CANDIDATE, status: AccountStatus.ACTIVE, organizationId: organization.id },
    });
    for (const user of [admin, agent, otherAgent, candidateUser]) await forceActivateUser(prisma, user.id, 'Password123!Secure');
    const adminToken = await login(baseURL, admin.email, 'Password123!Secure');
    const agentToken = await login(baseURL, agent.email, 'Password123!Secure');
    const otherToken = await login(baseURL, otherAgent.email, 'Password123!Secure');
    const candidateToken = await login(baseURL, candidateUser.email, 'Password123!Secure');
    const headers = { Authorization: `Bearer ${agentToken}` };
    const election = await openElection(prisma, {
      data: { title: `Phase2 NA ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true },
    });
    const constituency = await openSeat(prisma, {
      data: { electionId: election.id, code: `NA-P${suffix}`, name: `Phase2 Halqa ${suffix}`, electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true },
    });
    const contest = await prisma.electionContest.create({ data: { constituencyId: constituency.id, contestTitle: `Phase2 contest ${suffix}` } });
    const profile = await prisma.candidateProfile.create({ data: { userId: candidateUser.id, organizationId: organization.id, assignedContestId: contest.id } });

    async function seat(count: number, tag: string) {
      const rows = [];
      for (let index = 0; index < count; index += 1) {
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
              candidateName: index === 0 ? 'Candidate A' : index === 1 ? 'Candidate B' : `Independent ${index - 1}`,
              partyName: independent ? 'Independent' : index === 0 ? organization.name : 'Other Party',
              partySymbol: index % 2 === 0 ? 'Arrow' : 'Lamp',
              ballotNumber: index + 1,
            },
          }),
        );
      }
      return rows;
    }

    const four = await seat(4, 'four');
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: { Authorization: `Bearer ${adminToken}` } });
    const station = await prisma.pollingStation.create({
      data: { constituencyId: constituency.id, stationNumber: `P2${suffix.slice(-4)}`, name: `Phase2 Station ${suffix}`, province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '2 Phase Road', registeredVoters: 10000, isSynthetic: true },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
    const assignment = await prisma.pollingAgentAssignment.create({
      data: { organizationId: organization.id, userId: agent.id, pollingStationId: station.id, contestId: contest.id, assignedByUserId: candidateUser.id },
    });
    async function status() {
      const res = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignment.id}`, { headers });
      const byName = new Map((res.data.contestants as { displayName: string; cumulativeVotes: number | null; reported: boolean }[]).map((row) => [row.displayName, row]));
      return { data: res.data, byName };
    }
    async function add(lines: { id: string; votes: number }[], key: string, version?: number | null) {
      return axios.post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        { assignmentId: assignment.id, idempotencyKey: key, expectedVersion: version ?? undefined, additions: lines.map((line) => ({ contestantId: line.id, votesAdded: line.votes })) },
        { headers, validateStatus: () => true },
      );
    }

    const opened = await status();
    record('Four published contestants load as unreported', opened.data.contestants.length === 4 && opened.byName.get('Candidate A')?.reported === false && opened.byName.get('Candidate A')?.cumulativeVotes === null);
    const round1 = await add(
      [
        { id: four[0].id, votes: 30 },
        { id: four[1].id, votes: 20 },
        { id: four[2].id, votes: 10 },
        { id: four[3].id, votes: 15 },
      ],
      `r1-${suffix}`,
      opened.data.currentVersion,
    );
    const after1 = await status();
    const round2 = await add(
      [
        { id: four[0].id, votes: 40 },
        { id: four[1].id, votes: 15 },
        { id: four[2].id, votes: 5 },
        { id: four[3].id, votes: 20 },
      ],
      `r2-${suffix}`,
      after1.data.currentVersion,
    );
    const after2 = await status();
    record(
      'Two rounds keep independent totals of 70, 35, 15 and 35',
      round1.status === 201 && round2.status === 201 && after2.byName.get('Candidate A')?.cumulativeVotes === 70 && after2.byName.get('Candidate B')?.cumulativeVotes === 35 && after2.byName.get('Independent 1')?.cumulativeVotes === 15 && after2.byName.get('Independent 2')?.cumulativeVotes === 35 && after2.data.totalReportedVotes === 155,
    );
    const partial = await add([{ id: four[0].id, votes: 5 }], `partial-${suffix}`, after2.data.currentVersion);
    const afterPartial = await status();
    record('A partial round updates only the entered contestant', partial.status === 201 && afterPartial.byName.get('Candidate A')?.cumulativeVotes === 75 && afterPartial.byName.get('Candidate B')?.cumulativeVotes === 35);
    const same = await add([{ id: four[1].id, votes: 10 }], `same-1-${suffix}`, afterPartial.data.currentVersion);
    const again = await add([{ id: four[1].id, votes: 10 }], `same-2-${suffix}`);
    const afterSame = await status();
    record('An intentional repeated amount is counted again', same.status === 201 && again.status === 201 && afterSame.byName.get('Candidate B')?.cumulativeVotes === 55);
    const retry = await add([{ id: four[1].id, votes: 10 }], `same-2-${suffix}`);
    record('The same request key does not count twice', retry.status === 201 && retry.data.replayed === true && (await status()).byName.get('Candidate B')?.cumulativeVotes === 55);
    const wideConstituency = await openSeat(prisma, {
      data: { electionId: election.id, code: `NA-W${suffix}`, name: `Wide Halqa ${suffix}`, electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true },
    });
    const wideContest = await prisma.electionContest.create({ data: { constituencyId: wideConstituency.id, contestTitle: `Wide contest ${suffix}` } });
    const wideRows = [];
    for (let index = 0; index < 12; index += 1) {
      wideRows.push(
        await prisma.contestCandidate.create({
          data: {
            contestId: wideContest.id,
            candidateProfileId: index === 0 ? profile.id : null,
            managedByOrganizationId: organization.id,
            affiliation: index === 0 ? ContestantAffiliation.OWN_PARTY : ContestantAffiliation.INDEPENDENT,
            isIndependent: index !== 0,
            rosterStatus: 'ACTIVE',
            candidateName: `Wide ${index + 1}`,
            partyName: index === 0 ? organization.name : 'Independent',
            partySymbol: 'Book',
            ballotNumber: index + 1,
          },
        }),
      );
    }
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: wideContest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: { Authorization: `Bearer ${adminToken}` } });
    const wide = await prisma.pollingStation.create({
      data: { constituencyId: wideConstituency.id, stationNumber: `W${suffix.slice(-4)}`, name: `Wide Station ${suffix}`, province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '3 Phase Road', registeredVoters: 10000, isSynthetic: true },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: wide.id, contestId: wideContest.id } });
    const wideAssignment = await prisma.pollingAgentAssignment.create({
      data: { organizationId: organization.id, userId: agent.id, pollingStationId: wide.id, contestId: wideContest.id, assignedByUserId: candidateUser.id },
    });
    const wideStatus = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${wideAssignment.id}`, { headers });
    const wideAdd = await axios.post(
      `${baseURL}/agents/results/candidate-votes/additions`,
      { assignmentId: wideAssignment.id, idempotencyKey: `wide-${suffix}`, additions: (wideStatus.data.contestants as { id: string }[]).map((row) => ({ contestantId: row.id, votesAdded: 1 })) },
      { headers, validateStatus: () => true },
    );
    const wideAfter = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${wideAssignment.id}`, { headers });
    record('Twelve contestants can each receive an addition', wideStatus.data.contestants.length === 12 && wideAdd.status === 201 && wideAfter.data.contestants.every((row: { cumulativeVotes: number | null }) => row.cumulativeVotes === 1) && wideAfter.data.totalReportedVotes === 12, `status=${wideAdd.status} count=${wideStatus.data.contestants.length} message=${JSON.stringify(wideAdd.data?.message)}`);
    const zeroStation = await prisma.pollingStation.create({
      data: { constituencyId: constituency.id, stationNumber: `Z${suffix.slice(-4)}`, name: `Zero Station ${suffix}`, province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '4 Phase Road', registeredVoters: 10000, isSynthetic: true },
    });
    await prisma.stationContestLink.create({ data: { pollingStationId: zeroStation.id, contestId: contest.id } });
    const zeroAssignment = await prisma.pollingAgentAssignment.create({
      data: { organizationId: organization.id, userId: agent.id, pollingStationId: zeroStation.id, contestId: contest.id, assignedByUserId: candidateUser.id },
    });
    const confirmedZero = await axios.post(
      `${baseURL}/agents/results/candidate-votes/additions`,
      { assignmentId: zeroAssignment.id, idempotencyKey: `zero-b-${suffix}`, additions: [{ contestantId: four[1].id, votesAdded: 0 }] },
      { headers, validateStatus: () => true },
    );
    const zeroStatus = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${zeroAssignment.id}`, { headers });
    const byName = new Map((zeroStatus.data.contestants as { displayName: string; cumulativeVotes: number | null; reported: boolean }[]).map((row) => [row.displayName, row]));
    const stored = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: zeroStation.id, reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES', isLatestAccepted: true },
      include: { voteEntries: true },
    });
    record(
      'An explicit zero is recorded and a missing contestant stays unreported',
      confirmedZero.status === 201 && byName.get('Candidate B')?.reported === true && byName.get('Candidate B')?.cumulativeVotes === 0 && byName.get('Candidate A')?.reported === false && stored?.voteEntries.length === 1,
    );
    const noChange = await axios.post(
      `${baseURL}/agents/results/candidate-votes/additions`,
      { assignmentId: zeroAssignment.id, idempotencyKey: `zero-again-${suffix}`, additions: [{ contestantId: four[1].id, votesAdded: 0 }] },
      { headers, validateStatus: () => true },
    );
    record('Zero does not reset or change a recorded total', noChange.status === 400);
    const stale = await add([{ id: four[0].id, votes: 2 }], `stale-${suffix}`, 1);
    record('A stale reviewed version is rejected', stale.status === 409, JSON.stringify(stale.data));
    const concurrent = await Promise.all([
      add([{ id: four[2].id, votes: 3 }], `c1-${suffix}`),
      add([{ id: four[2].id, votes: 4 }], `c2-${suffix}`),
    ]);
    const afterConcurrent = await status();
    record('Concurrent additions apply once each', concurrent.every((row) => row.status === 201) && afterConcurrent.byName.get('Independent 1')?.cumulativeVotes === 22, concurrent.map((row) => row.status).join(','));
    const stranger = await axios.post(
      `${baseURL}/agents/results/candidate-votes/additions`,
      { assignmentId: assignment.id, idempotencyKey: `stranger-${suffix}`, additions: [{ contestantId: four[0].id, votesAdded: 1 }] },
      { headers: { Authorization: `Bearer ${otherToken}` }, validateStatus: () => true },
    );
    record('Another party cannot add votes for this station', stranger.status === 403);
    const audits = await prisma.auditLog.count({ where: { organizationId: organization.id, action: 'PARTY_REPORTED_CONTESTANT_ADDITIONS' } });
    record('Accepted additions are stored in the audit history', audits >= 6, `audits=${audits}`);
    const candidateView = await axios.get(`${baseURL}/results/party-reported/candidate`, { headers: { Authorization: `Bearer ${candidateToken}` } });
    const candidateStation = (candidateView.data.stations as { pollingStationId: string; votes: number | null }[]).find((row) => row.pollingStationId === zeroStation.id);
    record('The candidate view does not treat the unreported candidate as zero', candidateStation?.votes == null, JSON.stringify(candidateStation));
    const partyView = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const pending = (partyView.data.stations as { pollingStationId: string; status: string }[]).find((row) => row.pollingStationId === station.id);
    record('Provisional additions stay out of the final halqa comparison', pending?.status === 'Pending');
    record('PS-001 and PS-002 accepted records are unchanged', before === JSON.stringify(await preserved()));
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
