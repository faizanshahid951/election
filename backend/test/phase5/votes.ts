import * as fs from 'fs';
import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import { loadPhase5Env, PHASE5_PASSWORD } from './env';

const { apiBase } = loadPhase5Env();
const prisma = new PrismaClient();
const outDir = process.env.PHASE5_OUT || '/tmp/ec-p5';

function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function login(email: string) {
  const res = await axios.post(`${apiBase}/auth/login`, { emailOrPhone: email, password: PHASE5_PASSWORD }, { validateStatus: () => true });
  if (res.status !== 200) throw new Error(`login ${email} ${res.status}`);
  return res.data.accessToken as string;
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const assignments = await prisma.pollingAgentAssignment.findMany({
    where: { organization: { code: 'P5A' } },
    include: { user: true, contest: { include: { candidates: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const reported = new Set(
    (await prisma.resultSubmission.findMany({
      where: { organization: { code: 'P5A' }, isLatestAccepted: true },
      select: { pollingStationId: true, contestId: true },
    })).map((row) => `${row.contestId}:${row.pollingStationId}`),
  );
  const open = assignments.filter((assignment) => !reported.has(`${assignment.contestId}:${assignment.pollingStationId}`));
  if (open.length < 8) throw new Error(`Need open stations, found ${open.length}`);

  const tokens = new Map<string, string>();
  for (const assignment of open.slice(0, 12)) {
    if (!tokens.has(assignment.user.email)) tokens.set(assignment.user.email, await login(assignment.user.email));
  }

  const latencies: number[] = [];
  const parallel = await Promise.all(open.slice(0, 8).map(async (assignment, index) => {
    const contestants = assignment.contest.candidates;
    const t0 = process.hrtime.bigint();
    const res = await axios.post(`${apiBase}/agents/results/candidate-votes/additions`, {
      assignmentId: assignment.id,
      additions: contestants.map((row, i) => ({ contestantId: row.id, votesAdded: 10 + i + index })),
      idempotencyKey: `phase5-parallel-${assignment.id}`,
    }, { headers: { Authorization: `Bearer ${tokens.get(assignment.user.email)}` }, validateStatus: () => true });
    latencies.push(Number(process.hrtime.bigint() - t0) / 1e6);
    return { status: res.status, station: assignment.pollingStationId, body: res.data };
  }));

  const same = open[8];
  const sameToken = tokens.get(same.user.email) || await login(same.user.email);
  const first = await axios.post(`${apiBase}/agents/results/candidate-votes/additions`, {
    assignmentId: same.id,
    additions: same.contest.candidates.map((row, i) => ({ contestantId: row.id, votesAdded: 5 + i })),
    idempotencyKey: `phase5-same-1-${same.id}`,
  }, { headers: { Authorization: `Bearer ${sameToken}` }, validateStatus: () => true });
  const additions = await Promise.all([1, 2, 3].map(async (n) => {
    const t0 = process.hrtime.bigint();
    const res = await axios.post(`${apiBase}/agents/results/candidate-votes/additions`, {
      assignmentId: same.id,
      additions: same.contest.candidates.map((row) => ({ contestantId: row.id, votesAdded: n })),
      expectedVersion: undefined,
      idempotencyKey: `phase5-same-add-${n}-${same.id}-${Date.now()}`,
    }, { headers: { Authorization: `Bearer ${sameToken}` }, validateStatus: () => true });
    latencies.push(Number(process.hrtime.bigint() - t0) / 1e6);
    return res.status;
  }));

  const dupKey = `phase5-dup-${same.id}`;
  const dup1 = await axios.post(`${apiBase}/agents/results/candidate-votes/additions`, {
    assignmentId: same.id,
    additions: same.contest.candidates.map((row) => ({ contestantId: row.id, votesAdded: 1 })),
    idempotencyKey: dupKey,
  }, { headers: { Authorization: `Bearer ${sameToken}` }, validateStatus: () => true });
  const beforeDup = await prisma.resultSubmission.count({ where: { pollingStationId: same.pollingStationId, organizationId: same.organizationId } });
  const dup2 = await axios.post(`${apiBase}/agents/results/candidate-votes/additions`, {
    assignmentId: same.id,
    additions: same.contest.candidates.map((row) => ({ contestantId: row.id, votesAdded: 1 })),
    idempotencyKey: dupKey,
  }, { headers: { Authorization: `Bearer ${sameToken}` }, validateStatus: () => true });
  const afterDup = await prisma.resultSubmission.count({ where: { pollingStationId: same.pollingStationId, organizationId: same.organizationId } });

  const completeTargets = open.slice(0, 4);
  for (const assignment of completeTargets) {
    const latest = await prisma.resultSubmission.findFirst({
      where: { organizationId: assignment.organizationId, contestId: assignment.contestId, pollingStationId: assignment.pollingStationId, isLatestAccepted: true },
    });
    if (!latest) continue;
    await axios.post(`${apiBase}/agents/results/counting-complete`, {
      assignmentId: assignment.id,
      expectedResultId: latest.id,
      expectedVersion: latest.version,
    }, { headers: { Authorization: `Bearer ${tokens.get(assignment.user.email) || await login(assignment.user.email)}` }, validateStatus: () => true });
  }
  const completeRace = await Promise.all(completeTargets.map(async (assignment) => {
    const latest = await prisma.resultSubmission.findFirst({
      where: { organizationId: assignment.organizationId, contestId: assignment.contestId, pollingStationId: assignment.pollingStationId, isLatestAccepted: true },
    });
    return axios.post(`${apiBase}/agents/results/counting-complete`, {
      assignmentId: assignment.id,
      expectedResultId: latest?.id,
      expectedVersion: latest?.version,
    }, { headers: { Authorization: `Bearer ${tokens.get(assignment.user.email)}` }, validateStatus: () => true });
  }));

  const latestRows = await prisma.resultSubmission.findMany({
    where: { organization: { code: 'P5A' }, isLatestAccepted: true, reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES' },
    include: { voteEntries: true },
  });
  const duplicateLatest = await prisma.$queryRaw<Array<{ c: bigint }>>`
    SELECT COUNT(*)::bigint AS c FROM (
      SELECT "organizationId", "contestId", "pollingStationId", "reportKind"
      FROM "ResultSubmission"
      WHERE "isLatestAccepted" = true
      GROUP BY 1,2,3,4
      HAVING COUNT(*) > 1
    ) d
  `;
  const mismatches = latestRows.filter((row) => row.totalBallotsCast !== row.voteEntries.reduce((sum, entry) => sum + entry.votesReceived, 0));

  const summary = {
    parallelStatuses: parallel.map((row) => row.status),
    parallelAccepted: parallel.filter((row) => row.status < 300).length,
    sameFirst: first.status,
    sameAdditionStatuses: additions,
    duplicateFirst: dup1.status,
    duplicateSecond: dup2.status,
    duplicateWrites: afterDup - beforeDup,
    countingRace: completeRace.map((row) => row.status),
    voteLatency: {
      avg: latencies.reduce((a, b) => a + b, 0) / latencies.length,
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
    },
    latestAccepted: latestRows.length,
    duplicateLatestGroups: Number(duplicateLatest[0]?.c || 0),
    totalMismatches: mismatches.length,
  };
  fs.writeFileSync(`${outDir}/votes.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

main()
  .catch((error) => {
    console.error(error.response?.data || error.message || error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
