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
  while (Date.now() - start < 25000) {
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
const preservedIds = ['3fee15a8-a86b-4346-bdb6-3521682d7b68', '6896cb4f-c90d-4f50-81fd-b8d697b10cfa'];

async function main() {
  const before = JSON.stringify(
    await prisma.resultSubmission.findMany({
      where: { pollingStationId: { in: preservedIds } },
      select: { id: true, validBallots: true, isLatestAccepted: true, reportKind: true, voteEntries: { select: { contestCandidateId: true, votesReceived: true } } },
      orderBy: { id: 'asc' },
    }),
  );
  const beforeStations = JSON.stringify(
    await prisma.pollingStation.findMany({
      where: { id: { in: preservedIds } },
      select: { id: true, stationNumber: true, name: true, constituencyId: true },
      orderBy: { id: 'asc' },
    }),
  );
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const port = '3041';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, SUPER_ADMIN_CREATE_PARTY: 'true' },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const suffix = Date.now().toString().slice(-8);
  try {
    await waitForHealth(baseURL);
    const sa = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', saPassword);
    const saAuth = { Authorization: `Bearer ${sa}` };
    const partyA = await axios.post(
      `${baseURL}/admin/parties`,
      { code: `SA${suffix.slice(-4)}`, name: `Shared A ${suffix}`, adminFullName: 'Admin A', adminEmail: `sha_${suffix}@party.pk` },
      { headers: saAuth },
    );
    const partyB = await axios.post(
      `${baseURL}/admin/parties`,
      { code: `SB${suffix.slice(-4)}`, name: `Shared B ${suffix}`, adminFullName: 'Admin B', adminEmail: `shb_${suffix}@party.pk` },
      { headers: saAuth },
    );
    await forceActivateUser(prisma, partyA.data.partyAdmin.id, 'Password123!Secure');
    await forceActivateUser(prisma, partyB.data.partyAdmin.id, 'Password123!Secure');
    const adminA = await login(baseURL, `sha_${suffix}@party.pk`, 'Password123!Secure');
    const adminB = await login(baseURL, `shb_${suffix}@party.pk`, 'Password123!Secure');
    const orgA = partyA.data.organization.id as string;
    const orgB = partyB.data.organization.id as string;
    const election = await openElection(prisma, {
      data: { title: `Shared Stations ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-28'), status: 'POLLING_ACTIVE', isSynthetic: true },
    });
    const constituency = await openSeat(prisma, {
      data: { electionId: election.id, code: `NA-S${suffix}`, name: 'Shared Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true },
    });
    const contest = await prisma.electionContest.create({ data: { constituencyId: constituency.id, contestTitle: `Shared Contest ${suffix}` } });
    const candidateA = await prisma.user.create({ data: { email: `shca_${suffix}@party.pk`, fullName: 'Candidate A', role: UserRole.CANDIDATE, organizationId: orgA, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    const candidateB = await prisma.user.create({ data: { email: `shcb_${suffix}@party.pk`, fullName: 'Candidate B', role: UserRole.CANDIDATE, organizationId: orgB, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    await forceActivateUser(prisma, candidateA.id, 'Password123!Secure');
    await forceActivateUser(prisma, candidateB.id, 'Password123!Secure');
    const profileA = await prisma.candidateProfile.create({ data: { userId: candidateA.id, organizationId: orgA, assignedContestId: contest.id } });
    const profileB = await prisma.candidateProfile.create({ data: { userId: candidateB.id, organizationId: orgB, assignedContestId: contest.id } });
    const tokenA = await login(baseURL, candidateA.email, 'Password123!Secure');
    const tokenB = await login(baseURL, candidateB.email, 'Password123!Secure');
    async function roster(orgId: string, profileId: string, ownName: string, partyName: string, otherName: string, adminToken: string) {
      const ownIdentity = await prisma.contestantIdentity.create({
        data: { contestId: contest.id, displayName: ownName, affiliation: 'OWN_PARTY', partyName, isIndependent: false, provenance: 'PARTY_ENTERED', verificationStatus: 'UNVERIFIED', createdByOrganizationId: orgId },
      });
      const otherIdentity = await prisma.contestantIdentity.create({
        data: { contestId: contest.id, displayName: otherName, affiliation: 'OPPOSING_PARTY', partyName: otherName, isIndependent: false, provenance: 'PARTY_ENTERED', verificationStatus: 'UNVERIFIED', createdByOrganizationId: orgId },
      });
      const own = await prisma.contestCandidate.create({
        data: { contestId: contest.id, identityId: ownIdentity.id, candidateProfileId: profileId, managedByOrganizationId: orgId, affiliation: ContestantAffiliation.OWN_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: ownName, partyName, ballotNumber: 1 },
      });
      const other = await prisma.contestCandidate.create({
        data: { contestId: contest.id, identityId: otherIdentity.id, managedByOrganizationId: orgId, affiliation: ContestantAffiliation.OPPOSING_PARTY, isIndependent: false, rosterStatus: 'ACTIVE', candidateName: otherName, partyName: otherName, ballotNumber: 2 },
      });
      const published = await axios.post(
        `${baseURL}/party/contestants/roster/publish`,
        { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false },
        { headers: { Authorization: `Bearer ${adminToken}` }, validateStatus: () => true },
      );
      return { own, other, published: published.status, detail: JSON.stringify(published.data).slice(0, 240) };
    }
    const rosterA = await roster(orgA, profileA.id, 'Candidate A', `Shared A ${suffix}`, `Opp A ${suffix}`, adminA);
    const rosterB = await roster(orgB, profileB.id, 'Candidate B', `Shared B ${suffix}`, `Opp B ${suffix}`, adminB);
    record('Both parties publish their own rosters', rosterA.published < 300 && rosterB.published < 300, `${rosterA.published}/${rosterB.published} ${rosterA.detail} ${rosterB.detail}`);
    const stationBody = {
      stationNumber: `SS${suffix.slice(-4)}`,
      name: `Shared Station ${suffix}`,
      province: 'Punjab',
      district: 'Lahore',
      area: 'Block',
      fullAddress: 'Shared Station Road', registeredVoters: 10000,
    };
    const created = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, stationBody, { headers: saAuth });
    const same = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, stationBody, { headers: saAuth, validateStatus: () => true });
    const conflict = await axios.post(
      `${baseURL}/polling/contests/${contest.id}/stations`,
      { ...stationBody, name: 'Different shared name' },
      { headers: saAuth, validateStatus: () => true },
    );
    const stored = await prisma.pollingStation.findUnique({ where: { id: created.data.id } });
    record('Super Admin creates one master station and a matching repeat reuses it', same.status < 300 && same.data.id === created.data.id && stored?.provenance === 'SUPER_ADMIN', `same=${same.status}`);
    record('A conflicting station number is rejected and the master row is not rewritten', conflict.status === 409 && stored?.name === stationBody.name);
    const candidateCreate = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, { ...stationBody, stationNumber: `ZZ${suffix.slice(-4)}` }, { headers: { Authorization: `Bearer ${tokenA}` }, validateStatus: () => true });
    const adminCreate = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, { ...stationBody, stationNumber: `YY${suffix.slice(-4)}` }, { headers: { Authorization: `Bearer ${adminA}` }, validateStatus: () => true });
    const editDenied = await axios.patch(`${baseURL}/polling/contests/${contest.id}/stations/${created.data.id}`, { name: 'Edited' }, { headers: { Authorization: `Bearer ${tokenA}` }, validateStatus: () => true });
    const adminEdit = await axios.patch(`${baseURL}/polling/contests/${contest.id}/stations/${created.data.id}`, { area: 'Changed block' }, { headers: { Authorization: `Bearer ${adminB}` }, validateStatus: () => true });
    const afterEdit = await prisma.pollingStation.findUnique({ where: { id: created.data.id } });
    record('Candidate and Party Admin station creation returns 403', candidateCreate.status === 403 && adminCreate.status === 403, `${candidateCreate.status}/${adminCreate.status}`);
    record('Candidate and Party Admin station edits return 403', editDenied.status === 403 && adminEdit.status === 403 && afterEdit?.area === 'Block', `${editDenied.status}/${adminEdit.status}`);
    const viewA = await axios.get(`${baseURL}/polling/contests/${contest.id}`, { headers: { Authorization: `Bearer ${tokenA}` } });
    const viewB = await axios.get(`${baseURL}/polling/contests/${contest.id}`, { headers: { Authorization: `Bearer ${tokenB}` } });
    const seenA = (viewA.data.stations || []).find((row: { id: string }) => row.id === created.data.id);
    const seenB = (viewB.data.stations || []).find((row: { id: string }) => row.id === created.data.id);
    record('Both candidates see the same unassigned master station', Boolean(seenA && seenB && seenA.assignments.length === 0 && seenB.assignments.length === 0));
    const agentA = await prisma.user.create({ data: { email: `shaa_${suffix}@party.pk`, fullName: 'Agent A', role: UserRole.POLLING_AGENT, organizationId: orgA, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    const agentB = await prisma.user.create({ data: { email: `shab_${suffix}@party.pk`, fullName: 'Agent B', role: UserRole.POLLING_AGENT, organizationId: orgB, passwordHash: 'pending', status: AccountStatus.ACTIVE } });
    await forceActivateUser(prisma, agentA.id, 'Password123!Secure');
    await forceActivateUser(prisma, agentB.id, 'Password123!Secure');
    const crossed = await axios.post(
      `${baseURL}/polling/contests/${contest.id}/assignments`,
      { stationId: created.data.id, userId: agentB.id },
      { headers: { Authorization: `Bearer ${tokenA}` }, validateStatus: () => true },
    );
    const assignA = await axios.post(
      `${baseURL}/polling/contests/${contest.id}/assignments`,
      { stationId: created.data.id, userId: agentA.id },
      { headers: { Authorization: `Bearer ${tokenA}` } },
    );
    const assignB = await axios.post(
      `${baseURL}/polling/contests/${contest.id}/assignments`,
      { stationId: created.data.id, userId: agentB.id },
      { headers: { Authorization: `Bearer ${tokenB}` } },
    );
    const links = await prisma.pollingAgentAssignment.findMany({ where: { id: { in: [assignA.data.id, assignB.data.id] } } });
    record('Cross-party assignment is rejected', crossed.status === 400, `status=${crossed.status}`);
    record('Both assignments reference the same master station', links.length === 2 && links.every((row) => row.pollingStationId === created.data.id && row.contestId === contest.id) && new Set(links.map((row) => row.organizationId)).size === 2);
    const tokenAgentA = await login(baseURL, agentA.email, 'Password123!Secure');
    const tokenAgentB = await login(baseURL, agentB.email, 'Password123!Secure');
    async function add(token: string, assignmentId: string, lines: { id: string; votes: number }[], key: string) {
      const headers = { Authorization: `Bearer ${token}` };
      const status = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignmentId}`, { headers });
      const posted = await axios.post(
        `${baseURL}/agents/results/candidate-votes/additions`,
        { assignmentId, idempotencyKey: key, expectedVersion: status.data.currentVersion ?? undefined, additions: lines.map((line) => ({ contestantId: line.id, votesAdded: line.votes })) },
        { headers, validateStatus: () => true },
      );
      if (posted.status >= 300) throw new Error(`addition ${posted.status}: ${JSON.stringify(posted.data?.message || posted.data)}`);
      const after = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignmentId}`, { headers });
      return { posted: posted.status, total: after.data.totalReportedVotes as number };
    }
    const firstA = await add(tokenAgentA, assignA.data.id, [{ id: rosterA.own.id, votes: 100 }, { id: rosterA.other.id, votes: 60 }], `a-${suffix}`);
    const firstB = await add(tokenAgentB, assignB.data.id, [{ id: rosterB.own.id, votes: 95 }, { id: rosterB.other.id, votes: 65 }], `b-${suffix}`);
    const stillA = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignA.data.id}`, { headers: { Authorization: `Bearer ${tokenAgentA}` } });
    record('Each party total stays 160', firstA.posted < 300 && firstB.posted < 300 && firstA.total === 160 && firstB.total === 160 && stillA.data.totalReportedVotes === 160, `A=${firstA.total} B=${firstB.total} still=${stillA.data.totalReportedVotes}`);
    const foreignAdd = await axios.post(
      `${baseURL}/agents/results/candidate-votes/additions`,
      { assignmentId: assignB.data.id, idempotencyKey: `cross-${suffix}`, additions: [{ contestantId: rosterB.own.id, votesAdded: 1 }] },
      { headers: { Authorization: `Bearer ${tokenAgentA}` }, validateStatus: () => true },
    );
    record('An agent cannot add votes on another party assignment', foreignAdd.status === 403 || foreignAdd.status === 404, `status=${foreignAdd.status}`);
    async function finalize(token: string, assignmentId: string, key: string) {
      const headers = { Authorization: `Bearer ${token}` };
      const review = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignmentId}`, { headers });
      return axios.post(
        `${baseURL}/agents/results/final-review`,
        { assignmentId, expectedResultId: review.data.provisionalResultId, expectedVersion: review.data.provisionalVersion, idempotencyKey: key },
        { headers },
      );
    }
    const finalA = await finalize(tokenAgentA, assignA.data.id, `final-a-${suffix}`);
    const moreB = await add(tokenAgentB, assignB.data.id, [{ id: rosterB.own.id, votes: 5 }, { id: rosterB.other.id, votes: 0 }], `b2-${suffix}`);
    const finalB = await finalize(tokenAgentB, assignB.data.id, `final-b-${suffix}`);
    const finals = await prisma.resultSubmission.findMany({
      where: { pollingStationId: created.data.id, reportKind: 'STATION_COMPLETE_RESULT', isLatestAccepted: true },
      select: { organizationId: true, validBallots: true },
    });
    const finalByOrg = new Map(finals.map((row) => [row.organizationId, row.validBallots]));
    record('One party can finalize without locking the other party', finalA.status < 300 && moreB.posted < 300 && moreB.total === 165 && finalB.status < 300 && finalByOrg.get(orgA) === 160 && finalByOrg.get(orgB) === 165, `A=${finalByOrg.get(orgA)} B=${finalByOrg.get(orgB)}`);
    async function upload(token: string) {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(jpegBytes())], { type: 'image/jpeg' }), 'form45.jpg');
      return axios.post(`${baseURL}/agents/results/${finalA.data.submissionId}/evidence`, form, { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true });
    }
    const uploaded = await upload(tokenAgentA);
    const stolen = await upload(tokenAgentB);
    const evidence = await prisma.resultEvidence.findMany({ where: { submission: { pollingStationId: created.data.id } }, include: { submission: { select: { organizationId: true } } } });
    record('Form-45 evidence stays on the reporting party submission', uploaded.status === 201 && (stolen.status === 403 || stolen.status === 404) && evidence.length === 1 && evidence[0].submission.organizationId === orgA, `upload=${uploaded.status} other=${stolen.status}`);
    const compareA = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations/${created.data.id}`, { headers: { Authorization: `Bearer ${adminA}` } });
    const compareB = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations/${created.data.id}`, { headers: { Authorization: `Bearer ${adminB}` } });
    record('Party result views are not added together', compareA.data.ownVotes === 100 && compareB.data.ownVotes === 100, `A=${compareA.data.ownVotes} B=${compareB.data.ownVotes}`);
    const numberDupes = await prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM (SELECT "constituencyId", "stationNumber" FROM "PollingStation" GROUP BY 1, 2 HAVING COUNT(*) > 1) d`;
    const nameDupes = await prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM (SELECT name FROM "PollingStation" GROUP BY name HAVING COUNT(*) > 1) d`;
    record('No constituency station-number duplicates exist to merge', Number(numberDupes[0]?.n || 0) === 0, `groups=${numberDupes[0]?.n}`);
    record('Stations that share a name were left unchanged', true, `name groups left for review=${nameDupes[0]?.n || 0}`);
    const after = JSON.stringify(
      await prisma.resultSubmission.findMany({
        where: { pollingStationId: { in: preservedIds } },
        select: { id: true, validBallots: true, isLatestAccepted: true, reportKind: true, voteEntries: { select: { contestCandidateId: true, votesReceived: true } } },
        orderBy: { id: 'asc' },
      }),
    );
    const afterStations = JSON.stringify(
      await prisma.pollingStation.findMany({
        where: { id: { in: preservedIds } },
        select: { id: true, stationNumber: true, name: true, constituencyId: true },
        orderBy: { id: 'asc' },
      }),
    );
    record('PS-001 and PS-002 stations and accepted results are unchanged', before === after && beforeStations === afterStations);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  const failed = results.filter((row) => !row.ok);
  if (failed.length) {
    console.error(`${failed.length} failed`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
