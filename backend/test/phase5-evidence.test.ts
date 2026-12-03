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
const preservedIds = ['3fee15a8-a86b-4346-bdb6-3521682d7b68', '6896cb4f-c90d-4f50-81fd-b8d697b10cfa'];

async function main() {
  const before = JSON.stringify(
    await prisma.resultSubmission.findMany({
      where: { pollingStationId: { in: preservedIds } },
      select: { id: true, version: true, validBallots: true, evidenceStatus: true, voteEntries: { select: { votesReceived: true } } },
      orderBy: { id: 'asc' },
    }),
  );
  const port = '3034';
  const child = spawn(process.execPath, ['dist/src/main.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: port }, stdio: 'ignore' });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const suffix = Date.now().toString().slice(-8);
    const organization = await prisma.organization.create({ data: { code: `P5-${suffix}`, name: `Phase5 Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true } });
    const otherOrg = await prisma.organization.create({ data: { code: `P5B-${suffix}`, name: `Phase5 Other ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true } });
    const users = {
      admin: { email: `p5_admin_${suffix}@party.pk`, fullName: 'Phase5 Admin', role: UserRole.PARTY_ADMIN, organizationId: organization.id },
      agent: { email: `p5_agent_${suffix}@party.pk`, fullName: 'Phase5 Agent', role: UserRole.POLLING_AGENT, organizationId: organization.id },
      other: { email: `p5_other_${suffix}@party.pk`, fullName: 'Phase5 Other', role: UserRole.POLLING_AGENT, organizationId: otherOrg.id },
      candidate: { email: `p5_candidate_${suffix}@party.pk`, fullName: 'Candidate A', role: UserRole.CANDIDATE, organizationId: organization.id },
    };
    const created: Record<string, { id: string }> = {};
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
    const election = await openElection(prisma, { data: { title: `Phase5 NA ${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: new Date('2026-11-27'), status: 'POLLING_ACTIVE', isSynthetic: true } });
    const constituency = await openSeat(prisma, { data: { electionId: election.id, code: `NA-P5${suffix}`, name: 'Phase5 Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000, isSynthetic: true } });
    const contest = await prisma.electionContest.create({ data: { constituencyId: constituency.id, contestTitle: `Phase5 contest ${suffix}` } });
    const profile = await prisma.candidateProfile.create({ data: { userId: created.candidate.id, organizationId: organization.id, assignedContestId: contest.id } });
    const rows = [];
    for (const [index, name] of ['Candidate A', 'Candidate B'].entries()) {
      rows.push(await prisma.contestCandidate.create({
        data: {
          contestId: contest.id,
          candidateProfileId: index === 0 ? profile.id : null,
          managedByOrganizationId: organization.id,
          affiliation: index === 0 ? ContestantAffiliation.OWN_PARTY : ContestantAffiliation.OPPOSING_PARTY,
          isIndependent: false,
          rosterStatus: 'ACTIVE',
          candidateName: name,
          partyName: index === 0 ? organization.name : 'Other Party',
          ballotNumber: index + 1,
        },
      }));
    }
    await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false }, { headers: { Authorization: `Bearer ${adminToken}` } });
    const station = await prisma.pollingStation.create({ data: { constituencyId: constituency.id, stationNumber: `E5${suffix.slice(-4)}`, name: 'Phase5 Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '5 Evidence Road', registeredVoters: 10000, isSynthetic: true } });
    const directStation = await prisma.pollingStation.create({ data: { constituencyId: constituency.id, stationNumber: `D5${suffix.slice(-4)}`, name: 'Phase5 Direct Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: '5 Direct Road', registeredVoters: 10000, isSynthetic: true } });
    await prisma.stationContestLink.createMany({ data: [{ pollingStationId: station.id, contestId: contest.id }, { pollingStationId: directStation.id, contestId: contest.id }] });
    const assignment = await prisma.pollingAgentAssignment.create({ data: { organizationId: organization.id, userId: created.agent.id, pollingStationId: station.id, contestId: contest.id, assignedByUserId: created.candidate.id } });
    const directAssignment = await prisma.pollingAgentAssignment.create({ data: { organizationId: organization.id, userId: created.agent.id, pollingStationId: directStation.id, contestId: contest.id, assignedByUserId: created.candidate.id } });
    await axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
      assignmentId: assignment.id,
      idempotencyKey: `add-${suffix}`,
      additions: [{ contestantId: rows[0].id, votesAdded: 30 }, { contestantId: rows[1].id, votesAdded: 10 }],
    }, { headers });
    const review = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignment.id}`, { headers });
    const finalized = await axios.post(`${baseURL}/agents/results/final-review`, {
      assignmentId: assignment.id,
      expectedResultId: review.data.provisionalResultId,
      expectedVersion: review.data.provisionalVersion,
      idempotencyKey: `final-${suffix}`,
    }, { headers });
    const finalId = finalized.data.submissionId as string;
    const votesBeforeUpload = await prisma.candidateVoteEntry.findMany({ where: { submissionId: finalId }, select: { votesReceived: true } });
    const uploaded = await postFile(`${baseURL}/agents/results/${finalId}/evidence`, agentToken, { bytes: jpegBytes(), name: 'form45.jpg', type: 'image/jpeg' });
    const second = await postFile(`${baseURL}/agents/results/${finalId}/evidence`, agentToken, { bytes: jpegBytes(), name: 'form45-again.jpg', type: 'image/jpeg' });
    const invalid = await postFile(`${baseURL}/agents/results/${finalId}/evidence`, agentToken, { bytes: Buffer.from('not-an-image'), name: 'notes.txt', type: 'text/plain' });
    const oversized = await postFile(`${baseURL}/agents/results/${finalId}/evidence`, agentToken, { bytes: Buffer.alloc(8 * 1024 * 1024 + 1, 1), name: 'big.jpg', type: 'image/jpeg' });
    const stranger = await postFile(`${baseURL}/agents/results/${finalId}/evidence`, otherToken, { bytes: jpegBytes(), name: 'x.jpg', type: 'image/jpeg' });
    const candidateUpload = await postFile(`${baseURL}/agents/results/${finalId}/evidence`, candidateToken, { bytes: jpegBytes(), name: 'x.jpg', type: 'image/jpeg' });
    const votesAfter = await prisma.candidateVoteEntry.findMany({ where: { submissionId: finalId }, select: { votesReceived: true } });
    const files = await prisma.resultEvidence.findMany({ where: { submissionId: finalId }, orderBy: { createdAt: 'asc' } });
    const provisionalFiles = await prisma.resultEvidence.count({ where: { submissionId: review.data.provisionalResultId } });
    const reloaded = await axios.get(`${baseURL}/agents/results/${finalId}`, { headers });
    record('A valid photo uploads after finalization and is not verified', uploaded.status === 201 && uploaded.data.evidenceReviewStatus === 'Attached' && uploaded.data.verificationStatus === 'PENDING_REVIEW');
    record('An earlier photo is kept when another photo is added', second.status === 201 && second.data.previousEvidencePreserved === true && files.length === 2 && files[0].fileKey !== files[1].fileKey);
    record('An invalid file is rejected', invalid.status === 400);
    record('An oversized file is rejected', oversized.status === 400 || oversized.status === 413);
    record('Another party and a candidate cannot upload', (stranger.status === 403 || stranger.status === 404) && candidateUpload.status === 403);
    record('The upload does not change vote counts', votesBeforeUpload.map((row) => row.votesReceived).join() === votesAfter.map((row) => row.votesReceived).join() && votesAfter.reduce((total, row) => total + row.votesReceived, 0) === 40);
    record('The photo stays on the final result after refresh', reloaded.data.evidenceFiles.length === 2 && provisionalFiles === 0);
    const draft = await axios.get(`${baseURL}/agents/results/station-result/draft?assignmentId=${directAssignment.id}`, { headers });
    const directFinal = await axios.post(`${baseURL}/agents/results/station-result`, {
      assignmentId: directAssignment.id,
      rosterVersionId: draft.data.rosterVersionId,
      idempotencyKey: `direct-${suffix}`,
      entries: rows.map((row, index) => ({ contestantId: row.id, votes: index === 0 ? 12 : 8 })),
    }, { headers });
    const directUpload = await postFile(`${baseURL}/agents/results/${directFinal.data.id}/evidence`, agentToken, { bytes: jpegBytes(), name: 'direct.jpg', type: 'image/jpeg' });
    const directProvisional = await prisma.resultSubmission.count({ where: { pollingStationId: directStation.id, reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES' } });
    record('Evidence can be attached to a final result that had no provisional rounds', directUpload.status === 201 && directProvisional === 0);
    const figures = await axios.post(`${baseURL}/agents/results/${finalId}/form45-figures`, { validVotes: 35, excludedVotes: 2, votesPolled: 37 }, { headers });
    const matched = await axios.post(`${baseURL}/agents/results/${directFinal.data.id}/form45-figures`, { validVotes: 20, excludedVotes: 1, votesPolled: 21 }, { headers });
    const verifyBlocked = await axios.post(`${baseURL}/agents/results/${finalId}/review`, { status: 'VERIFIED' }, { headers: { Authorization: `Bearer ${adminToken}` }, validateStatus: () => true });
    const verified = await axios.post(`${baseURL}/agents/results/${directFinal.data.id}/review`, { status: 'VERIFIED' }, { headers: { Authorization: `Bearer ${adminToken}` } });
    const comparison = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations/${station.id}`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const candidateView = await axios.get(`${baseURL}/results/comparison/contests/${contest.id}/stations/${directStation.id}`, { headers: { Authorization: `Bearer ${candidateToken}` } });
    const votesAfterFigures = await prisma.candidateVoteEntry.findMany({ where: { submissionId: finalId }, select: { votesReceived: true } });
    record('A mismatch stays recorded and verification can still be saved without changing votes', figures.data.discrepancy === true && figures.data.evidenceReviewStatus !== 'Reconciliation Required' && verifyBlocked.status < 300 && votesAfterFigures.reduce((total, row) => total + row.votesReceived, 0) === 40);
    record('Matching figures can be verified and remain visible', matched.data.discrepancy === false && verified.data.evidenceReviewStatus === 'Verified' && candidateView.data.evidenceStatus === 'Verified' && comparison.data.mismatch === true && Boolean(comparison.data.evidenceUploadedAt));
    const after = JSON.stringify(await prisma.resultSubmission.findMany({
      where: { pollingStationId: { in: preservedIds } },
      select: { id: true, version: true, validBallots: true, evidenceStatus: true, voteEntries: { select: { votesReceived: true } } },
      orderBy: { id: 'asc' },
    }));
    record('PS-001 and PS-002 records are unchanged', before === after);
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
