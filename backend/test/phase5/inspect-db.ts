import * as fs from 'fs';
import { PrismaClient } from '@prisma/client';
import { loadPhase5Env } from './env';

loadPhase5Env();
const prisma = new PrismaClient();
const outDir = process.env.PHASE5_OUT || '/tmp/ec-p5';

async function explain(sql: string) {
  return prisma.$queryRawUnsafe(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const counts = {
    users: await prisma.user.count(),
    constituencies: await prisma.constituency.count(),
    stations: await prisma.pollingStation.count(),
    contests: await prisma.electionContest.count(),
    submissions: await prisma.resultSubmission.count(),
    votes: await prisma.candidateVoteEntry.count(),
    assignments: await prisma.pollingAgentAssignment.count(),
    audit: await prisma.auditLog.count(),
  };
  const indexes = await prisma.$queryRaw<Array<{ tablename: string; indexname: string; indexdef: string }>>`
    SELECT tablename, indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = 'public'
    ORDER BY tablename, indexname
  `;
  const connections = await prisma.$queryRaw<Array<{ state: string; count: bigint }>>`
    SELECT state, COUNT(*)::bigint AS count
    FROM pg_stat_activity
    WHERE datname = current_database()
    GROUP BY state
  `;
  const unused = await prisma.$queryRaw<Array<{ relname: string; idx_scan: bigint; seq_scan: bigint }>>`
    SELECT relname, idx_scan, seq_scan
    FROM pg_stat_user_tables
    ORDER BY seq_scan DESC, relname
  `;
  const locks = await prisma.$queryRaw<Array<{ mode: string; count: bigint }>>`
    SELECT mode, COUNT(*)::bigint AS count
    FROM pg_locks
    GROUP BY mode
  `;
  const openTx = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(*)::bigint AS count
    FROM pg_stat_activity
    WHERE datname = current_database() AND xact_start IS NOT NULL AND state <> 'idle'
  `;

  const latest = await prisma.resultSubmission.findFirst({ where: { isLatestAccepted: true } });
  const plans: Record<string, unknown> = {};
  if (latest) {
    plans.latestByContest = await explain(`
      SELECT * FROM "ResultSubmission"
      WHERE "contestId" = '${latest.contestId}' AND "isLatestAccepted" = true
    `);
    plans.latestByOrgContestStation = await explain(`
      SELECT * FROM "ResultSubmission"
      WHERE "organizationId" = '${latest.organizationId}'
        AND "contestId" = '${latest.contestId}'
        AND "pollingStationId" = '${latest.pollingStationId}'
    `);
    plans.partyDashboardSubmissions = await explain(`
      SELECT * FROM "ResultSubmission"
      WHERE "organizationId" = '${latest.organizationId}'
        AND "reportKind" = 'PARTY_REPORTED_CANDIDATE_VOTES'
    `);
    plans.auditRecent = await explain(`
      SELECT * FROM "AuditLog" ORDER BY "createdAt" DESC LIMIT 50
    `);
    plans.stationsByContest = await explain(`
      SELECT l.* FROM "StationContestLink" l
      WHERE l."contestId" = '${latest.contestId}'
    `);
  }

  const summary = {
    counts,
    connections: connections.map((row) => ({ state: row.state, count: Number(row.count) })),
    tableScans: unused.map((row) => ({ table: row.relname, idxScan: Number(row.idx_scan), seqScan: Number(row.seq_scan) })),
    locks: locks.map((row) => ({ mode: row.mode, count: Number(row.count) })),
    openTransactions: Number(openTx[0]?.count || 0),
    indexCount: indexes.length,
    plans,
  };
  fs.writeFileSync(`${outDir}/db-inspect.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ counts, connections: summary.connections, openTransactions: summary.openTransactions, indexCount: indexes.length }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
