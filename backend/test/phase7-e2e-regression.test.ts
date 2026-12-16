import { catalogType } from './helpers/catalog';
import axios, { type AxiosResponse } from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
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
const results: { id: string; ok: boolean; detail: string }[] = [];
function record(id: string, ok: boolean, detail = '') {
  results.push({ id, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id}${detail ? ` — ${detail}` : ''}`);
}
async function call(config: Parameters<typeof axios.request>[0]) {
  return axios.request({ ...config, validateStatus: () => true });
}
function message(res: AxiosResponse) {
  const data = res.data as { message?: string | string[] };
  return Array.isArray(data?.message) ? data.message.join(' ') : data?.message || '';
}
async function login(baseURL: string, email: string, password: string) {
  const res = await call({ method: 'post', url: `${baseURL}/auth/login`, data: { emailOrPhone: email, password } });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status} ${message(res)}`);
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
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }, 2000);
  });
}
function jpeg() {
  const bytes = Buffer.alloc(24, 0);
  bytes[0] = 0xff; bytes[1] = 0xd8; bytes[2] = 0xff; bytes[3] = 0xe0; bytes[21] = 0xff; bytes[22] = 0xd9;
  return bytes;
}
async function historical() {
  const ps1 = await prisma.resultSubmission.findUnique({
    where: { id: 'd5b8ba4e-d92d-46d6-bee5-7a9f6d480de5' },
    select: { validBallots: true, voteEntries: { select: { votesReceived: true }, orderBy: { contestCandidateId: 'asc' } } },
  });
  const ps2 = await prisma.resultSubmission.findMany({
    where: { pollingStationId: '6896cb4f-c90d-4f50-81fd-b8d697b10cfa', reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES' },
    select: { id: true, validBallots: true, isLatestAccepted: true, numericalStatus: true, evidenceFiles: { select: { id: true } } },
    orderBy: { version: 'asc' },
  });
  const contests = await prisma.electionContest.findMany({
    where: { id: { in: ['4da5e004-e292-4572-8f21-ded9d21468d2', '45b69b25-3815-4f64-8672-ade618086a62'] } },
    select: { id: true, contestTitle: true },
    orderBy: { id: 'asc' },
  });
  return JSON.stringify({ ps1, ps2, contests });
}

async function main() {
  const unit = stationComparison({
    lines: [
      { contestantId: 'a', votes: 15 },
      { contestantId: 'b', votes: 7 },
      { contestantId: 'c', votes: 4 },
      { contestantId: 'd', votes: 5 },
    ],
    ownContestantId: 'a',
    rosterIds: ['a', 'b', 'c', 'd'],
  });
  record('unit vote share', unit.ownVotes === 15 && unit.shares.find((row) => row.contestantId === 'a')?.voteShare === '48.39', unit.shares.map((row) => row.voteShare).join(','));
  const before = await historical();
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const port = '3045';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, SUPER_ADMIN_CREATE_PARTY: 'true' },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const suffix = Date.now().toString().slice(-6);
  const known = 'Password123!Secure';
  try {
    await waitForHealth(baseURL);
    const sa = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const saHeaders = { Authorization: `Bearer ${sa}` };
    const party = await call({ method: 'post', url: `${baseURL}/admin/parties`, headers: saHeaders, data: { code: `E${suffix}`, name: `E2E ${suffix}`, adminFullName: 'E2E Admin', adminEmail: `e2e_${suffix}@party.pk` } });
    record('1 create party', party.status < 300, `${party.status}`);
    record('2 create party admin', Boolean(party.data?.partyAdmin?.id), party.data?.partyAdmin?.email || message(party));
    if (party.status >= 300) throw new Error(message(party));
    await forceActivateUser(prisma, party.data.partyAdmin.id, known);
    const adminToken = await login(baseURL, `e2e_${suffix}@party.pk`, known);
    const adminHeaders = { Authorization: `Bearer ${adminToken}` };
    const election = await call({ method: 'post', url: `${baseURL}/elections`, headers: saHeaders, data: { title: `E2E Election ${suffix}`, code: `ELE${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: '2026-11-28', isSynthetic: true } });
    record('3 create election', election.status < 300 && (await prisma.electionContest.count({ where: { constituency: { electionId: election.data.id } } })) === 0, `${election.status}`);
    await call({ method: 'patch', url: `${baseURL}/elections/${election.data.id}/status`, headers: saHeaders, data: { status: 'SCHEDULED' } });
    await call({ method: 'patch', url: `${baseURL}/elections/${election.data.id}/status`, headers: saHeaders, data: { status: 'POLLING_ACTIVE' } });
    const code = `NA-E${suffix}`;
    const seat = await call({ method: 'post', url: `${baseURL}/constituencies`, headers: saHeaders, data: { electionId: election.data.id, code, name: 'E2E Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 1000 } });
    const contest = await prisma.electionContest.findFirst({ where: { constituencyId: seat.data.id } });
    record('4 constituency linked', seat.status < 300 && seat.data.electionId === election.data.id, `${seat.status}`);
    record('5 automatic contest', contest?.contestTitle === `E2E Election ${suffix} - ${code}`, contest?.contestTitle || '');
    const repeat = await call({ method: 'post', url: `${baseURL}/constituencies`, headers: saHeaders, data: { electionId: election.data.id, code, name: 'E2E Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000 } });
    const contestCount = await prisma.electionContest.count({ where: { constituencyId: seat.data.id } });
    record('6 duplicate constituency does not add a contest', repeat.status === 409 && contestCount === 1, `${repeat.status} contests=${contestCount}`);
    const [left, right] = await Promise.all([
      call({ method: 'post', url: `${baseURL}/constituencies`, headers: saHeaders, data: { electionId: election.data.id, code: `NA-C${suffix}`, name: 'Concurrent', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000 } }),
      call({ method: 'post', url: `${baseURL}/constituencies`, headers: saHeaders, data: { electionId: election.data.id, code: `NA-C${suffix}`, name: 'Concurrent', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000 } }),
    ]);
    const concurrentSeat = await prisma.constituency.findFirst({ where: { electionId: election.data.id, code: `NA-C${suffix}` }, include: { contests: true } });
    record('42 concurrent constituency creates one contest', [left.status, right.status].sort().join(',') === '201,409' && concurrentSeat?.contests.length === 1, `${left.status},${right.status}`);
    const station = await call({ method: 'post', url: `${baseURL}/polling/contests/${contest!.id}/stations`, headers: saHeaders, data: { stationNumber: `E7${suffix}`, name: 'E2E Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'E2E Road', registeredVoters: 500 } });
    record('7 create polling station', station.status === 201, `${station.status}`);
    const deniedContest = await call({ method: 'post', url: `${baseURL}/contests`, headers: adminHeaders, data: { constituencyId: seat.data.id, contestTitle: `Manual ${suffix}` } });
    record('9 party admin login', Boolean(adminToken));
    const elections = await call({ method: 'get', url: `${baseURL}/elections`, headers: adminHeaders, params: { search: `E2E Election ${suffix}`, limit: 20 } });
    const seats = await call({ method: 'get', url: `${baseURL}/constituencies`, headers: adminHeaders, params: { search: code, limit: 20 } });
    const seatRow = (seats.data.items || []).find((row: { id: string }) => row.id === seat.data.id);
    record('10 select election and constituency', (elections.data.items || []).some((row: { id: string }) => row.id === election.data.id) && Boolean(seatRow));
    record('11 contest available on the constituency', seatRow?.contests?.[0]?.id === contest!.id && seatRow.contests[0].contestTitle === contest!.contestTitle);
    const candidate = await call({ method: 'post', url: `${baseURL}/party/candidates`, headers: adminHeaders, data: { fullName: `E2E Candidate ${suffix}`, email: `e2ec_${suffix}@party.pk`, electionId: election.data.id, constituencyId: seat.data.id } });
    record('12 create own candidate', candidate.status < 300 && candidate.data.candidate?.assignedContestId === contest!.id, `${candidate.status} ${message(candidate)}`);
    if (candidate.status >= 300) throw new Error(message(candidate));
    await forceActivateUser(prisma, candidate.data.candidate.userId, known);
    const opponent = await call({ method: 'post', url: `${baseURL}/party/contestants`, headers: adminHeaders, data: { contestId: contest!.id, displayName: `Opponent ${suffix}`, affiliation: 'OPPOSING_PARTY', partyName: `Other ${suffix}` } });
    const independentA = await call({ method: 'post', url: `${baseURL}/party/contestants`, headers: adminHeaders, data: { contestId: contest!.id, displayName: `Independent One ${suffix}`, affiliation: 'INDEPENDENT' } });
    const independentB = await call({ method: 'post', url: `${baseURL}/party/contestants`, headers: adminHeaders, data: { contestId: contest!.id, displayName: `Independent Two ${suffix}`, affiliation: 'INDEPENDENT' } });
    record('13 add opposing contestant', opponent.status < 300, `${opponent.status} ${message(opponent)}`);
    record('14 add multiple independents', independentA.status < 300 && independentB.status < 300 && independentA.data.id !== independentB.data.id, `${independentA.status}/${independentB.status}`);
    const published = await call({ method: 'post', url: `${baseURL}/party/contestants/roster/publish`, headers: adminHeaders, data: { contestId: contest!.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false } });
    record('15 publish roster', published.status < 300, `${published.status} ${message(published)}`);
    const candidateToken = await login(baseURL, `e2ec_${suffix}@party.pk`, known);
    const candidateHeaders = { Authorization: `Bearer ${candidateToken}` };
    record('16 candidate login', Boolean(candidateToken));
    const workspace = await call({ method: 'get', url: `${baseURL}/polling/contests/${contest!.id}`, headers: candidateHeaders });
    record('17 view master station', (workspace.data.stations || []).some((row: { id: string }) => row.id === station.data.id));
    const candidateStation = await call({ method: 'post', url: `${baseURL}/polling/contests/${contest!.id}/stations`, headers: candidateHeaders, data: { stationNumber: `C7${suffix}`, name: 'Denied', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'No', registeredVoters: 10000 } });
    const adminStation = await call({ method: 'post', url: `${baseURL}/polling/contests/${contest!.id}/stations`, headers: adminHeaders, data: { stationNumber: `A7${suffix}`, name: 'Denied', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'No', registeredVoters: 10000 } });
    record('8 and 18 and 38 station creation is super admin only', candidateStation.status === 403 && adminStation.status === 403, `${candidateStation.status}/${adminStation.status}`);
    const invited = await call({ method: 'post', url: `${baseURL}/agents`, headers: candidateHeaders, data: { fullName: `E2E Agent ${suffix}`, email: `e2ea_${suffix}@party.pk`, phone: '03001234567', pollingStationId: station.data.id } });
    record('19 create agent', invited.status < 300 && invited.data.agent?.assignmentId, `${invited.status} ${message(invited)}`);
    record('20 agent assigned to the existing station', invited.data.agent?.pollingStationId === station.data.id && invited.data.agent?.contestId === contest!.id, invited.data.agent?.stationNumber || '');
    if (invited.status >= 300) throw new Error(message(invited));
    await forceActivateUser(prisma, invited.data.agent.userId, known);
    const agentToken = await login(baseURL, `e2ea_${suffix}@party.pk`, known);
    const agentHeaders = { Authorization: `Bearer ${agentToken}` };
    record('21 agent login', Boolean(agentToken));
    const assignments = await call({ method: 'get', url: `${baseURL}/agents/results/assignments`, headers: agentHeaders });
    const assignment = (assignments.data || []).find((row: { id: string }) => row.id === invited.data.agent.assignmentId);
    record('22 assignment matches the station', assignment?.pollingStationId === station.data.id || assignment?.pollingStation?.id === station.data.id, assignment?.pollingStationId || assignment?.pollingStation?.id || message(assignments));
    const roster = await call({ method: 'get', url: `${baseURL}/agents/results/published-roster`, headers: agentHeaders, params: { contestId: contest!.id } });
    const contestants = roster.data.contestants || roster.data.rows || [];
    record('23 published roster', contestants.length === 4, `count=${contestants.length}`);
    const lines = await prisma.contestCandidate.findMany({ where: { contestId: contest!.id, managedByOrganizationId: party.data.organization.id }, orderBy: { ballotNumber: 'asc' } });
    async function add(votes: number[], key: string) {
      const status = await call({ method: 'get', url: `${baseURL}/agents/results/counting-status`, headers: agentHeaders, params: { assignmentId: invited.data.agent.assignmentId } });
      return call({
        method: 'post', url: `${baseURL}/agents/results/candidate-votes/additions`, headers: agentHeaders,
        data: { assignmentId: invited.data.agent.assignmentId, idempotencyKey: key, expectedVersion: status.data.currentVersion ?? undefined, additions: lines.map((row, index) => ({ contestantId: row.id, votesAdded: votes[index] || 0 })) },
      });
    }
    const first = await add([10, 6, 4, 2], `e1-${suffix}`);
    const second = await add([5, 1, 0, 3], `e2-${suffix}`);
    const own = (second.data.additions || []).find((row: { contestantId: string }) => row.contestantId === lines[0].id);
    record('24 repeated votes for every contestant', first.status < 300 && second.status < 300, `${first.status}/${second.status} ${message(first)} ${message(second)}`);
    record('25 previous new and updated totals', own?.previous === 10 && own?.added === 5 && own?.resulting === 15, JSON.stringify(own || {}));
    const history = await call({ method: 'get', url: `${baseURL}/agents/results/my-submissions`, headers: agentHeaders });
    const historyRows = Array.isArray(history.data) ? history.data : history.data.items || [];
    record('26 submission history', historyRows.filter((row: { pollingStationId: string }) => row.pollingStationId === station.data.id).length >= 2, `count=${historyRows.length}`);
    const review = await call({ method: 'get', url: `${baseURL}/agents/results/final-review`, headers: agentHeaders, params: { assignmentId: invited.data.agent.assignmentId } });
    const finalized = await call({ method: 'post', url: `${baseURL}/agents/results/final-review`, headers: agentHeaders, data: { assignmentId: invited.data.agent.assignmentId, expectedResultId: review.data.provisionalResultId, expectedVersion: review.data.provisionalVersion, idempotencyKey: `ef-${suffix}` } });
    record('27 mark counting complete', finalized.status < 300, `${finalized.status} ${message(finalized)}`);
    const snapshot = await prisma.resultSubmission.findUnique({ where: { id: finalized.data.submissionId }, select: { validBallots: true, reportKind: true, voteEntries: { select: { votesReceived: true } } } });
    const snapshotTotal = (snapshot?.voteEntries || []).reduce((sum, row) => sum + row.votesReceived, 0);
    record('28 final snapshot equals the cumulative total', snapshot?.reportKind === 'STATION_COMPLETE_RESULT' && snapshot.validBallots === 31 && snapshotTotal === 31, `ballots=${snapshot?.validBallots}`);
    const locked = await add([1, 0, 0, 0], `e3-${suffix}`);
    record('29 ordinary additions lock after the final', locked.status === 409, `${locked.status} ${message(locked)}`);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(jpeg())], { type: 'image/jpeg' }), 'form45.jpg');
    const uploaded = await call({ method: 'post', url: `${baseURL}/agents/results/${finalized.data.submissionId}/evidence`, headers: agentHeaders, data: form });
    record('30 form-45 upload', uploaded.status === 201, `${uploaded.status} ${message(uploaded)}`);
    const freshCandidate = { Authorization: `Bearer ${await login(baseURL, `e2ec_${suffix}@party.pk`, known)}` };
    const stationResults = await call({ method: 'get', url: `${baseURL}/results/comparison/contests/${contest!.id}/stations`, headers: freshCandidate });
    const stationRow = (stationResults.data.stations || []).find((row: { pollingStationId: string }) => row.pollingStationId === station.data.id);
    const byId = new Map<string, { votes: number; voteShare: string }>((stationRow?.contestants || []).map((row: { contestantId: string; votes: number; voteShare: string }) => [row.contestantId, row]));
    record('31 one station row', (stationResults.data.stations || []).length === 1 && stationRow?.ownVotes === 15, `rows=${stationResults.data.stations?.length} own=${stationRow?.ownVotes}`);
    const halqa = await call({ method: 'get', url: `${baseURL}/results/comparison/constituencies`, headers: adminHeaders });
    const halqaRows = (halqa.data.rows || []).filter((row: { contestId: string }) => row.contestId === contest!.id);
    record('32 one halqa row', halqaRows.length === 1 && halqaRows[0].ownVotes === 15 && halqaRows[0].stationsReported === 1, `rows=${halqaRows.length} own=${halqaRows[0]?.ownVotes}`);
    record('33 contestant counts', byId.get(lines[0].id)?.votes === 15 && byId.get(lines[1].id)?.votes === 7 && byId.get(lines[2].id)?.votes === 4 && byId.get(lines[3].id)?.votes === 5);
    record('34 vote percentages', byId.get(lines[0].id)?.voteShare === '48.39' && byId.get(lines[1].id)?.voteShare === '22.58' && byId.get(lines[2].id)?.voteShare === '12.90' && byId.get(lines[3].id)?.voteShare === '16.13', [...byId.values()].map((row) => row.voteShare).join(','));
    record('35 no double counting', stationRow?.ownVotes === 15 && snapshotTotal === 31 && halqaRows[0]?.ownVotes === 15);
    const otherParty = await call({ method: 'post', url: `${baseURL}/admin/parties`, headers: saHeaders, data: { code: `F${suffix}`, name: `E2E Other ${suffix}`, adminFullName: 'Other Admin', adminEmail: `e2ef_${suffix}@party.pk` } });
    await forceActivateUser(prisma, otherParty.data.partyAdmin.id, known);
    const otherAdmin = { Authorization: `Bearer ${await login(baseURL, `e2ef_${suffix}@party.pk`, known)}` };
    const otherCandidate = await call({ method: 'post', url: `${baseURL}/party/candidates`, headers: otherAdmin, data: { fullName: `Other Candidate ${suffix}`, email: `e2eo_${suffix}@party.pk`, electionId: election.data.id, constituencyId: seat.data.id } });
    await forceActivateUser(prisma, otherCandidate.data.candidate.userId, known);
    await call({ method: 'post', url: `${baseURL}/party/contestants`, headers: otherAdmin, data: { contestId: contest!.id, displayName: `Other Opponent ${suffix}`, affiliation: 'OPPOSING_PARTY', partyName: `Rival ${suffix}` } });
    await call({ method: 'post', url: `${baseURL}/party/contestants`, headers: otherAdmin, data: { contestId: contest!.id, displayName: `Other Independent ${suffix}`, affiliation: 'INDEPENDENT' } });
    await call({ method: 'post', url: `${baseURL}/party/contestants/roster/publish`, headers: otherAdmin, data: { contestId: contest!.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false } });
    const otherCandidateHeaders = { Authorization: `Bearer ${await login(baseURL, `e2eo_${suffix}@party.pk`, known)}` };
    const otherAgent = await call({ method: 'post', url: `${baseURL}/agents`, headers: otherCandidateHeaders, data: { fullName: `Other Agent ${suffix}`, email: `e2eg_${suffix}@party.pk`, phone: '03001234567', pollingStationId: station.data.id } });
    await forceActivateUser(prisma, otherAgent.data.agent.userId, known);
    const otherAgentHeaders = { Authorization: `Bearer ${await login(baseURL, `e2eg_${suffix}@party.pk`, known)}` };
    const otherLines = await prisma.contestCandidate.findMany({ where: { contestId: contest!.id, managedByOrganizationId: otherParty.data.organization.id }, orderBy: { ballotNumber: 'asc' } });
    const otherStatus = await call({ method: 'get', url: `${baseURL}/agents/results/counting-status`, headers: otherAgentHeaders, params: { assignmentId: otherAgent.data.agent.assignmentId } });
    const otherAdd = await call({ method: 'post', url: `${baseURL}/agents/results/candidate-votes/additions`, headers: otherAgentHeaders, data: { assignmentId: otherAgent.data.agent.assignmentId, idempotencyKey: `o1-${suffix}`, expectedVersion: otherStatus.data.currentVersion ?? undefined, additions: otherLines.map((row, index) => ({ contestantId: row.id, votesAdded: [4, 2, 1][index] || 0 })) } });
    const crossed = await call({ method: 'post', url: `${baseURL}/agents/results/candidate-votes/additions`, headers: agentHeaders, data: { assignmentId: otherAgent.data.agent.assignmentId, idempotencyKey: `cross-${suffix}`, additions: [{ contestantId: otherLines[0].id, votesAdded: 1 }] } });
    const stolen = await call({ method: 'get', url: `${baseURL}/agents/results/${finalized.data.submissionId}`, headers: otherAgentHeaders });
    const otherHalqa = await call({ method: 'get', url: `${baseURL}/results/comparison/constituencies`, headers: otherAdmin });
    const otherRow = (otherHalqa.data.rows || []).find((row: { contestId: string }) => row.contestId === contest!.id);
    const stillA = await call({ method: 'get', url: `${baseURL}/results/comparison/constituencies`, headers: adminHeaders });
    const stillRow = (stillA.data.rows || []).find((row: { contestId: string }) => row.contestId === contest!.id);
    record('36 party isolation', otherAdd.status < 300 && otherRow?.ownVotes === null && stillRow?.ownVotes === 15 && crossed.status === 403, `other=${otherRow?.ownVotes} same=${stillRow?.ownVotes} cross=${crossed.status}`);
    record('39 unauthorized contest creation', deniedContest.status === 403, `${deniedContest.status}`);
    record('40 unauthorized submission access', stolen.status === 403 || stolen.status === 404, `${stolen.status}`);
    const manual = await call({ method: 'post', url: `${baseURL}/contests`, headers: saHeaders, data: { constituencyId: seat.data.id, contestTitle: contest!.contestTitle } });
    const afterCount = await prisma.electionContest.count({ where: { constituencyId: seat.data.id } });
    record('41 duplicate contest title rejected', manual.status === 409 && afterCount === 1, `${manual.status} contests=${afterCount}`);
    const after = await historical();
    record('37 historical results unchanged', before === after);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.ok)) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
