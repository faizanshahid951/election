import { catalogType } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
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
  return (await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password })).data.accessToken as string;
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
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }, 2000);
  });
}
function jpeg() {
  const bytes = Buffer.alloc(24, 0);
  bytes[0] = 0xff; bytes[1] = 0xd8; bytes[2] = 0xff; bytes[3] = 0xe0; bytes[21] = 0xff; bytes[22] = 0xd9;
  return bytes;
}
const preserved = 'd5b8ba4e-d92d-46d6-bee5-7a9f6d480de5';

async function main() {
  const before = JSON.stringify(await prisma.resultSubmission.findUnique({
    where: { id: preserved },
    select: { validBallots: true, voteEntries: { select: { votesReceived: true }, orderBy: { contestCandidateId: 'asc' } } },
  }));
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const port = '3044';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, SUPER_ADMIN_CREATE_PARTY: 'true' },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const suffix = Date.now().toString().slice(-6);
  try {
    await waitForHealth(baseURL);
    const sa = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const saHeaders = { Authorization: `Bearer ${sa}` };
    const election = await axios.post(`${baseURL}/elections`, {
      title: `Role Election ${suffix}`, code: `ELR${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: '2026-11-28', isSynthetic: true,
    }, { headers: saHeaders });
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers: saHeaders });
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: saHeaders });
    const code = `NA-R${suffix}`;
    const seat = await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id, code, name: 'Role Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers: saHeaders });
    const contest = await prisma.electionContest.findFirstOrThrow({ where: { constituencyId: seat.data.id } });
    const station = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, {
      stationNumber: `R5${suffix}`, name: 'Role Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'Role Road', registeredVoters: 500,
    }, { headers: saHeaders });
    async function party(letter: string) {
      const created = await axios.post(`${baseURL}/admin/parties`, {
        code: `${letter}${suffix}`, name: `Role ${letter} ${suffix}`, adminFullName: `Admin ${letter}`, adminEmail: `r5${letter}_${suffix}@party.pk`,
      }, { headers: saHeaders });
      await forceActivateUser(prisma, created.data.partyAdmin.id, 'Password123!Secure');
      const token = await login(baseURL, `r5${letter}_${suffix}@party.pk`, 'Password123!Secure');
      return { token, orgId: created.data.organization.id as string, headers: { Authorization: `Bearer ${token}` } };
    }
    const partyA = await party('a');
    const partyB = await party('b');
    const deniedContest = await axios.post(`${baseURL}/contests`, { constituencyId: seat.data.id, contestTitle: `Extra ${suffix}` }, { headers: partyA.headers, validateStatus: () => true });
    const deniedStation = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, {
      stationNumber: `X5${suffix}`, name: 'Denied', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'No', registeredVoters: 10000,
    }, { headers: partyA.headers, validateStatus: () => true });
    record('Party Admin cannot create a contest or a master station', deniedContest.status === 403 && deniedStation.status === 403, `${deniedContest.status}/${deniedStation.status}`);
    async function candidate(partyToken: string, name: string, email: string) {
      const created = await axios.post(`${baseURL}/party/candidates`, {
        fullName: name, email, electionId: election.data.id, constituencyId: seat.data.id,
      }, { headers: { Authorization: `Bearer ${partyToken}` } });
      record(`Candidate resolves the automatic contest for ${name}`, created.data.candidate.assignedContestId === contest.id && created.data.candidate.constituencyCode === code);
      await forceActivateUser(prisma, created.data.candidate.userId, 'Password123!Secure');
      return created.data.candidate as { userId: string; profileId: string };
    }
    const candidateA = await candidate(partyA.token, `Candidate A ${suffix}`, `r5ca_${suffix}@party.pk`);
    const candidateB = await candidate(partyB.token, `Candidate B ${suffix}`, `r5cb_${suffix}@party.pk`);
    async function roster(headers: { Authorization: string }, ownId: string, ownName: string, tag: string) {
      await axios.post(`${baseURL}/party/contestants`, {
        contestId: contest.id, displayName: `Opponent ${tag}`, affiliation: 'OPPOSING_PARTY', partyName: `Other ${tag}`,
      }, { headers });
      await axios.post(`${baseURL}/party/contestants`, {
        contestId: contest.id, displayName: `Independent ${tag}`, affiliation: 'INDEPENDENT',
      }, { headers });
      const published = await axios.post(`${baseURL}/party/contestants/roster/publish`, {
        contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false,
      }, { headers });
      return { published: published.status, ownId };
    }
    const rosterA = await roster(partyA.headers, candidateA.profileId, `Candidate A ${suffix}`, 'A');
    const rosterB = await roster(partyB.headers, candidateB.profileId, `Candidate B ${suffix}`, 'B');
    record('Each party publishes its own roster', rosterA.published < 300 && rosterB.published < 300);
    const tokenCandidateA = await login(baseURL, `r5ca_${suffix}@party.pk`, 'Password123!Secure');
    const candidateHeaders = { Authorization: `Bearer ${tokenCandidateA}` };
    const workspace = await axios.get(`${baseURL}/polling/contests/${contest.id}`, { headers: candidateHeaders });
    const visible = (workspace.data.stations || []).some((row: { id: string }) => row.id === station.data.id);
    const candidateCreate = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, {
      stationNumber: `C5${suffix}`, name: 'Candidate station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'No', registeredVoters: 10000,
    }, { headers: candidateHeaders, validateStatus: () => true });
    record('Candidate sees the master station and cannot create one', visible && candidateCreate.status === 403, `create=${candidateCreate.status}`);
    async function agent(orgId: string, email: string, assignedBy: string) {
      const user = await prisma.user.create({ data: { email, fullName: email, role: 'POLLING_AGENT', organizationId: orgId, passwordHash: 'pending', status: 'ACTIVE' } });
      await forceActivateUser(prisma, user.id, 'Password123!Secure');
      const assigned = await axios.post(`${baseURL}/polling/contests/${contest.id}/assignments`, { stationId: station.data.id, userId: user.id }, { headers: { Authorization: `Bearer ${await login(baseURL, assignedBy, 'Password123!Secure')}` } });
      return { userId: user.id, assignmentId: assigned.data.id as string, token: await login(baseURL, email, 'Password123!Secure') };
    }
    const agentA = await agent(partyA.orgId, `r5aa_${suffix}@party.pk`, `r5ca_${suffix}@party.pk`);
    const agentB = await agent(partyB.orgId, `r5ab_${suffix}@party.pk`, `r5cb_${suffix}@party.pk`);
    record('Both parties assign an agent to the same station', agentA.assignmentId !== agentB.assignmentId);
    const lines = async (orgId: string) => prisma.contestCandidate.findMany({ where: { contestId: contest.id, managedByOrganizationId: orgId }, orderBy: { ballotNumber: 'asc' } });
    async function add(token: string, assignmentId: string, orgId: string, votes: number[], key: string) {
      const headers = { Authorization: `Bearer ${token}` };
      const rows = await lines(orgId);
      const status = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignmentId}`, { headers });
      const posted = await axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
        assignmentId, idempotencyKey: key, expectedVersion: status.data.currentVersion ?? undefined,
        additions: rows.map((row, index) => ({ contestantId: row.id, votesAdded: votes[index] || 0 })),
      }, { headers, validateStatus: () => true });
      const after = await axios.get(`${baseURL}/agents/results/counting-status?assignmentId=${assignmentId}`, { headers });
      return { status: posted.status, total: after.data.totalReportedVotes as number, message: posted.data?.message };
    }
    const first = await add(agentA.token, agentA.assignmentId, partyA.orgId, [10, 8, 4], `a1-${suffix}`);
    const second = await add(agentA.token, agentA.assignmentId, partyA.orgId, [5, 2, 1], `a2-${suffix}`);
    const other = await add(agentB.token, agentB.assignmentId, partyB.orgId, [7, 3, 2], `b1-${suffix}`);
    const foreignContestant = (await lines(partyB.orgId))[0];
    const crossed = await axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
      assignmentId: agentB.assignmentId, idempotencyKey: `cross-${suffix}`, additions: [{ contestantId: foreignContestant.id, votesAdded: 1 }],
    }, { headers: { Authorization: `Bearer ${agentA.token}` }, validateStatus: () => true });
    record('Repeated additions stay inside each party', first.status < 300 && second.total === 30 && other.total === 12 && (crossed.status === 403 || crossed.status === 404), `A=${second.total} B=${other.total} cross=${crossed.status}`);
    async function finalize(token: string, assignmentId: string, key: string) {
      const headers = { Authorization: `Bearer ${token}` };
      const review = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignmentId}`, { headers });
      return axios.post(`${baseURL}/agents/results/final-review`, {
        assignmentId, expectedResultId: review.data.provisionalResultId, expectedVersion: review.data.provisionalVersion, idempotencyKey: key,
      }, { headers });
    }
    const finalA = await finalize(agentA.token, agentA.assignmentId, `fa-${suffix}`);
    const stillB = await add(agentB.token, agentB.assignmentId, partyB.orgId, [1, 0, 0], `b2-${suffix}`);
    const finalB = await finalize(agentB.token, agentB.assignmentId, `fb-${suffix}`);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(jpeg())], { type: 'image/jpeg' }), 'form45.jpg');
    const uploaded = await axios.post(`${baseURL}/agents/results/${finalA.data.submissionId}/evidence`, form, { headers: { Authorization: `Bearer ${agentA.token}` }, validateStatus: () => true });
    const stolen = await axios.post(`${baseURL}/agents/results/${finalA.data.submissionId}/evidence`, form, { headers: { Authorization: `Bearer ${agentB.token}` }, validateStatus: () => true });
    record('Each party finalizes independently and Form-45 stays with the reporting party', finalA.status < 300 && stillB.status < 300 && stillB.total === 13 && finalB.status < 300 && uploaded.status === 201 && (stolen.status === 403 || stolen.status === 404), `B=${stillB.total} upload=${uploaded.status}`);
    const halqaA = await axios.get(`${baseURL}/results/comparison/constituencies`, { headers: partyA.headers });
    const halqaB = await axios.get(`${baseURL}/results/comparison/constituencies`, { headers: partyB.headers });
    const rowA = (halqaA.data.rows || []).find((row: { contestId?: string }) => row.contestId === contest.id);
    const rowB = (halqaB.data.rows || []).find((row: { contestId?: string }) => row.contestId === contest.id);
    const freshCandidate = { Authorization: `Bearer ${await login(baseURL, `r5ca_${suffix}@party.pk`, 'Password123!Secure')}` };
    const stationsA = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations`, { headers: freshCandidate });
    const stationRow = (stationsA.data.stations || []).find((row: { pollingStationId: string }) => row.pollingStationId === station.data.id);
    record('Halqa and station results stay party-scoped', rowA?.ownVotes === 15 && rowB?.ownVotes === 8 && stationRow?.ownVotes === 15, `A=${rowA?.ownVotes} B=${rowB?.ownVotes} station=${stationRow?.ownVotes}`);
    const after = JSON.stringify(await prisma.resultSubmission.findUnique({
      where: { id: preserved },
      select: { validBallots: true, voteEntries: { select: { votesReceived: true }, orderBy: { contestCandidateId: 'asc' } } },
    }));
    record('PS-001 remains unchanged', before === after);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.ok)) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
