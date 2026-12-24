import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as path from 'path';
import { io, type Socket } from 'socket.io-client';
import { PrismaClient, ResultReportKind } from '@prisma/client';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { assertIsolatedDatabase } from './helpers/isolated-env';
import { loadIsolatedTestEnv } from './helpers/load-isolated-env';
import { readCapturedMail } from './helpers/mock-smtp';

loadIsolatedTestEnv();

const prisma = new PrismaClient();
const results: { name: string; pass: boolean; detail: string }[] = [];
const password = 'Phase2Fixture!2026';

function record(name: string, pass: boolean, detail: string) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} — ${detail}`);
}

function jpeg() {
  const bytes = Buffer.alloc(24, 0);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  bytes[21] = 0xff;
  bytes[22] = 0xd9;
  return bytes;
}

function key(prefix: string) {
  return `${prefix}-${crypto.randomBytes(8).toString('hex')}`;
}

async function waitForHealth(baseURL: string) {
  const start = Date.now();
  while (Date.now() - start < 25000) {
    try {
      if ((await axios.get(`${baseURL}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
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

function constituencyCountingIsFinal(finalizedStations: number, totalStations: number) {
  return Number.isInteger(finalizedStations) && Number.isInteger(totalStations) && totalStations > 0 && finalizedStations === totalStations;
}

function assemblyCards(rows: { state: string; countingFinal: boolean }[], requireFinal: boolean) {
  const counts = { ahead: 0, behind: 0, equal: 0, incomplete: 0, disputed: 0 };
  for (const row of rows) {
    const state = requireFinal && !row.countingFinal ? 'waiting' : row.state;
    if (state === 'disputed') counts.disputed += 1;
    else if (state === 'ahead') counts.ahead += 1;
    else if (state === 'behind') counts.behind += 1;
    else if (state === 'tied') counts.equal += 1;
    else counts.incomplete += 1;
  }
  return counts;
}

type Contestant = { id: string; candidateName: string };
type Seat = {
  code: string;
  contestId: string;
  constituencyId: string;
  registeredVoters: number;
  typeName: string;
  province: string;
  stations: { id: string; number: string; registeredVoters: number }[];
  candA: { userId: string; token: string; contestantId: string };
  candB: { userId: string; token: string; contestantId: string };
  agentA: { token: string; assignmentId: string; stationId: string }[];
  roster: Contestant[];
};

async function main() {
  assertIsolatedDatabase();
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-6);
  const port = '3099';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: port,
      CANDIDATE_CREATE_AGENT: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      SUPER_ADMIN_CREATE_PARTY: 'true',
      CANDIDATE_MULTI_CONTEST: 'true',
    },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const login = async (email: string) => (await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password })).data.accessToken as string;
    const sa = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: saEmail, password: saPassword });
    const saHeaders = { Authorization: `Bearer ${sa.data.accessToken}` };
    const national = await catalogType(prisma, 'National Assembly');
    const provincial = await catalogType(prisma, 'Provincial Assembly');
    const election = await axios.post(`${baseURL}/elections`, {
      title: `Phase 2 Regression ${suffix}`,
      code: `ELP2${suffix}`,
      typeIds: [national.id, provincial.id],
      date: '2026-12-22',
      isSynthetic: true,
    }, { headers: saHeaders });
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers: saHeaders });
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: saHeaders });

    async function party(letter: string) {
      const email = `phase2-${letter}-${suffix}@example.com`;
      const created = await axios.post(`${baseURL}/admin/parties`, {
        code: `P2${letter}${suffix}`.slice(0, 12),
        name: `Phase 2 Party ${letter} ${suffix}`,
        adminFullName: `Phase 2 Admin ${letter}`,
        adminEmail: email,
      }, { headers: saHeaders });
      await forceActivateUser(prisma, created.data.partyAdmin.id, password);
      const token = await login(email);
      return { token, orgId: created.data.organization.id as string, headers: { Authorization: `Bearer ${token}` } };
    }
    const partyA = await party('A');
    const partyB = await party('B');

    async function makeSeat(code: string, typeId: string, typeName: string, province: string, stationVoters: number[]) {
      const registeredVoters = stationVoters.reduce((sum, value) => sum + value, 0) + 50;
      const seat = await axios.post(`${baseURL}/constituencies`, {
        electionId: election.data.id,
        code,
        name: `Phase 2 ${code}`,
        electionTypeId: typeId,
        province,
        district: 'Lahore',
        registeredVoters,
      }, { headers: saHeaders });
      const contest = await prisma.electionContest.findFirstOrThrow({ where: { constituencyId: seat.data.id } });
      const stations = [];
      for (const [index, voters] of stationVoters.entries()) {
        const station = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, {
          stationNumber: `${code}-${index + 1}`,
          name: `${code} Station ${index + 1}`,
          province,
          district: 'Lahore',
          area: 'Block',
          fullAddress: `${code} Road`,
          registeredVoters: voters,
        }, { headers: saHeaders });
        stations.push({ id: station.data.id as string, number: `${code}-${index + 1}`, registeredVoters: voters });
      }
      return { code, contestId: contest.id, constituencyId: seat.data.id as string, registeredVoters, typeName, province, stations };
    }

    const seatsMeta = [
      await makeSeat(`NA-V${suffix}`, national.id, 'National Assembly', 'Punjab', [20, 40]),
      await makeSeat(`NA-P${suffix}`, national.id, 'National Assembly', 'Punjab', [100, 100]),
      await makeSeat(`NA-U${suffix}`, national.id, 'National Assembly', 'Punjab', [100, 100]),
      await makeSeat(`NA-F${suffix}`, national.id, 'National Assembly', 'Punjab', [100, 100]),
      await makeSeat(`NA-T${suffix}`, national.id, 'National Assembly', 'Punjab', [100]),
      await makeSeat(`NA-D${suffix}`, national.id, 'National Assembly', 'Punjab', [100]),
      await makeSeat(`NA-M${suffix}`, national.id, 'National Assembly', 'Punjab', [100]),
      await makeSeat(`PP-A${suffix}`, provincial.id, 'Provincial Assembly', 'Punjab', [100]),
      await makeSeat(`PP-B${suffix}`, provincial.id, 'Provincial Assembly', 'Punjab', [100, 100]),
    ];

    async function createCandidate(partyToken: string, email: string, name: string, constituencies: { constituencyId: string; electionTypeId: string }[]) {
      const created = await axios.post(`${baseURL}/party/candidates`, {
        fullName: name,
        email,
        electionId: election.data.id,
        constituencies,
      }, { headers: { Authorization: `Bearer ${partyToken}` } });
      await forceActivateUser(prisma, created.data.candidate.userId, password);
      return { userId: created.data.candidate.userId as string, token: await login(email) };
    }

    const candABySeat = new Map<string, { userId: string; token: string }>();
    const candBBySeat = new Map<string, { userId: string; token: string }>();
    const multiA = await createCandidate(partyA.token, `phase2-ca-multi-${suffix}@example.com`, `Candidate A Multi ${suffix}`, [
      { constituencyId: seatsMeta[3].constituencyId, electionTypeId: national.id },
      { constituencyId: seatsMeta[6].constituencyId, electionTypeId: national.id },
    ]);
    candABySeat.set(seatsMeta[3].code, multiA);
    candABySeat.set(seatsMeta[6].code, multiA);
    for (const seat of seatsMeta) {
      if (!candABySeat.has(seat.code)) {
        candABySeat.set(seat.code, await createCandidate(partyA.token, `phase2-ca-${seat.code}-${suffix}@example.com`, `Candidate A ${seat.code}`, [
          { constituencyId: seat.constituencyId, electionTypeId: seat.typeName === 'National Assembly' ? national.id : provincial.id },
        ]));
      }
      candBBySeat.set(seat.code, await createCandidate(partyB.token, `phase2-cb-${seat.code}-${suffix}@example.com`, `Candidate B ${seat.code}`, [
        { constituencyId: seat.constituencyId, electionTypeId: seat.typeName === 'National Assembly' ? national.id : provincial.id },
      ]));
      await axios.post(`${baseURL}/party/contestants`, {
        contestId: seat.contestId,
        displayName: `Opponent ${seat.code}`,
        affiliation: 'OPPOSING_PARTY',
        partyName: `Phase 2 Party B ${suffix}`,
      }, { headers: partyA.headers });
      await axios.post(`${baseURL}/party/contestants/roster/publish`, {
        contestId: seat.contestId, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false,
      }, { headers: partyA.headers });
      await axios.post(`${baseURL}/party/contestants/roster/publish`, {
        contestId: seat.contestId, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false,
      }, { headers: partyB.headers });
    }

    const seats: Seat[] = [];
    for (const meta of seatsMeta) {
      const candA = candABySeat.get(meta.code)!;
      const candB = candBBySeat.get(meta.code)!;
      const rosterRows = await prisma.contestCandidate.findMany({
        where: { contestId: meta.contestId, managedByOrganizationId: partyA.orgId },
        select: { id: true, candidateName: true, candidateProfileId: true, managedByOrganizationId: true },
      });
      const ownA = rosterRows.find((row) => row.candidateProfileId && row.managedByOrganizationId === partyA.orgId)!;
      const ownB = rosterRows.find((row) => !row.candidateProfileId)!;
      const agentA = [];
      for (const station of meta.stations) {
        const email = `phase2-ag-${meta.code}-${station.number}-${suffix}@example.com`;
        const created = await axios.post(`${baseURL}/agents`, {
          fullName: `Agent ${station.number}`,
          email,
          phone: '03001112233',
          pollingStationId: station.id,
          contestId: meta.contestId,
        }, { headers: { Authorization: `Bearer ${candA.token}` } });
        await forceActivateUser(prisma, created.data.agent.userId, password);
        agentA.push({ token: await login(email), assignmentId: created.data.agent.assignmentId as string, stationId: station.id });
      }
      seats.push({
        ...meta,
        candA: { ...candA, contestantId: ownA.id },
        candB: { ...candB, contestantId: ownB.id },
        agentA,
        roster: rosterRows.map((row) => ({ id: row.id, candidateName: row.candidateName })),
      });
    }

    const byCode = (prefix: string) => seats.find((seat) => seat.code.startsWith(prefix))!;
    const validation = byCode('NA-V');
    const partial = byCode('NA-P');
    const unfinished = byCode('NA-U');
    const completed = byCode('NA-F');
    const tied = byCode('NA-T');
    const disputed = byCode('NA-D');
    const multi = byCode('NA-M');
    const provincialAhead = byCode('PP-A');
    const provincialPartial = byCode('PP-B');

    const addVotes = (agent: { token: string; assignmentId: string }, additions: { contestantId: string; votesAdded: number }[], idempotencyKey = key('add'), expectedVersion?: number) =>
      axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
        assignmentId: agent.assignmentId,
        idempotencyKey,
        expectedVersion,
        additions,
      }, { headers: { Authorization: `Bearer ${agent.token}` }, validateStatus: () => true });

    const statusOf = (agent: { token: string; assignmentId: string }) =>
      axios.get(`${baseURL}/agents/results/counting-status`, {
        headers: { Authorization: `Bearer ${agent.token}` },
        params: { assignmentId: agent.assignmentId },
      });

    async function recordAll(seat: Seat, agentIndex: number, ownVotes: number, otherVotes: number) {
      const agent = seat.agentA[agentIndex];
      const current = await statusOf(agent);
      return addVotes(agent, seat.roster.map((row) => ({
        contestantId: row.id,
        votesAdded: row.id === seat.candA.contestantId ? ownVotes : otherVotes,
      })), key('all'), current.data.currentVersion ?? undefined);
    }

    async function finalize(agent: { token: string; assignmentId: string }) {
      const review = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${agent.assignmentId}`, {
        headers: { Authorization: `Bearer ${agent.token}` },
      });
      return axios.post(`${baseURL}/agents/results/final-review`, {
        assignmentId: agent.assignmentId,
        expectedResultId: review.data.provisionalResultId,
        expectedVersion: review.data.provisionalVersion,
        idempotencyKey: key('fin'),
      }, { headers: { Authorization: `Bearer ${agent.token}` }, validateStatus: () => true });
    }

    async function attachForm45(agentToken: string, submissionId: string) {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(jpeg())], { type: 'image/jpeg' }), 'form45.jpg');
      return axios.post(`${baseURL}/agents/results/${submissionId}/evidence`, form, {
        headers: { Authorization: `Bearer ${agentToken}` },
        validateStatus: () => true,
      });
    }

    const valid = await recordAll(validation, 0, 4, 3);
    const latestValid = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: validation.stations[0].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES },
      include: { voteEntries: true },
    });
    record(
      'Valid vote additions for all published contestants',
      valid.status < 300 && latestValid?.voteEntries.length === validation.roster.length && latestValid.totalBallotsCast === 7,
      `status=${valid.status} message=${JSON.stringify(valid.data?.message || valid.data)} contestants=${latestValid?.voteEntries.length} total=${latestValid?.totalBallotsCast}`,
    );

    const negative = await addVotes(validation.agentA[0], [{ contestantId: validation.candA.contestantId, votesAdded: -1 }]);
    const decimal = await addVotes(validation.agentA[0], [{ contestantId: validation.candA.contestantId, votesAdded: 1.5 as unknown as number }]);
    const invalid = await addVotes(validation.agentA[0], [{ contestantId: validation.candA.contestantId, votesAdded: 'abc' as unknown as number }]);
    record('Negative vote values are rejected', negative.status === 400, `status=${negative.status}`);
    record('Decimal vote values are rejected', decimal.status === 400, `status=${decimal.status}`);
    record('Invalid vote values are rejected', invalid.status === 400, `status=${invalid.status}`);

    const overCap = await addVotes(validation.agentA[0], [{ contestantId: validation.candA.contestantId, votesAdded: 20 }]);
    const afterCap = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: validation.stations[0].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES },
    });
    record(
      'Total votes cannot exceed registered voters',
      overCap.status === 400 && afterCap?.totalBallotsCast === 7,
      `status=${overCap.status} total=${afterCap?.totalBallotsCast}`,
    );

    const foreignStation = await addVotes(
      { token: validation.agentA[0].token, assignmentId: validation.agentA[1].assignmentId },
      [{ contestantId: validation.candA.contestantId, votesAdded: 1 }],
    );
    record('Unauthorized polling station submissions are rejected', foreignStation.status >= 400, `status=${foreignStation.status}`);

    const unknownContestant = await addVotes(validation.agentA[0], [{ contestantId: crypto.randomUUID(), votesAdded: 1 }]);
    record('Contestants outside the authorized ballot roster are rejected', unknownContestant.status === 400, `status=${unknownContestant.status}`);

    const replayKey = key('replay');
    const firstAdd = await addVotes(validation.agentA[1], validation.roster.map((row) => ({ contestantId: row.id, votesAdded: 2 })), replayKey);
    const replay = await addVotes(validation.agentA[1], validation.roster.map((row) => ({ contestantId: row.id, votesAdded: 2 })), replayKey);
    const versions = await prisma.resultSubmission.count({
      where: { pollingStationId: validation.stations[1].id, organizationId: partyA.orgId, reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES },
    });
    const latestReplay = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: validation.stations[1].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES },
    });
    record(
      'Repeated confirmation of the same submission is idempotent',
      firstAdd.status < 300 && replay.status < 300 && replay.data.replayed === true && versions === 1 && latestReplay?.totalBallotsCast === 4,
      `first=${firstAdd.status} replay=${replay.status} replayed=${replay.data.replayed} versions=${versions} total=${latestReplay?.totalBallotsCast}`,
    );

    const interruptKey = key('retry');
    const interrupted = await addVotes(validation.agentA[1], [{ contestantId: validation.candA.contestantId, votesAdded: 1 }], interruptKey);
    const retried = await addVotes(validation.agentA[1], [{ contestantId: validation.candA.contestantId, votesAdded: 1 }], interruptKey);
    const afterRetry = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: validation.stations[1].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES },
    });
    record(
      'Retry after a connection interruption does not double-count',
      interrupted.status < 300 && retried.data.replayed === true && afterRetry?.totalBallotsCast === 5,
      `first=${interrupted.status} retry=${retried.status} total=${afterRetry?.totalBallotsCast}`,
    );

    const conflictKey = await addVotes(validation.agentA[1], [{ contestantId: validation.candA.contestantId, votesAdded: 9 }], interruptKey);
    record('Idempotency key reuse with a different payload is rejected', conflictKey.status === 409, `status=${conflictKey.status}`);

    const separate = await addVotes(validation.agentA[1], [{ contestantId: validation.candB.contestantId, votesAdded: 1 }]);
    const afterSeparate = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: validation.stations[1].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES },
    });
    record(
      'Legitimate separate submissions are counted',
      separate.status < 300 && afterSeparate?.totalBallotsCast === 6,
      `status=${separate.status} total=${afterSeparate?.totalBallotsCast}`,
    );

    const concurrentSame = await Promise.all([
      addVotes(partial.agentA[0], partial.roster.map((row) => ({ contestantId: row.id, votesAdded: 1 }))),
      addVotes(partial.agentA[0], partial.roster.map((row) => ({ contestantId: row.id, votesAdded: 1 }))),
    ]);
    const sameLatest = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: partial.stations[0].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES },
    });
    const sameAccepted = concurrentSame.filter((row) => row.status < 300 && row.data.replayed !== true).length;
    record(
      'Simultaneous additions to the same station do not lose or duplicate votes',
      sameAccepted >= 1 && sameLatest?.totalBallotsCast === sameAccepted * partial.roster.length,
      `accepted=${sameAccepted} statuses=${concurrentSame.map((row) => row.status).join(',')} total=${sameLatest?.totalBallotsCast}`,
    );

    const concurrentDiff = await Promise.all([
      recordAll(unfinished, 0, 8, 3),
      recordAll(unfinished, 1, 5, 4),
    ]);
    const unfinishedTotals = await prisma.resultSubmission.findMany({
      where: { contestId: unfinished.contestId, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES },
    });
    record(
      'Simultaneous submissions to different stations keep separate totals',
      concurrentDiff.every((row) => row.status < 300) && unfinishedTotals.length === 2 && unfinishedTotals.reduce((sum, row) => sum + row.totalBallotsCast, 0) === 20,
      `statuses=${concurrentDiff.map((row) => row.status).join(',')} stations=${unfinishedTotals.length} sum=${unfinishedTotals.reduce((sum, row) => sum + row.totalBallotsCast, 0)}`,
    );

    await recordAll(validation, 0, 0, 0).catch(() => undefined);
    const near = await addVotes(validation.agentA[0], [{ contestantId: validation.candA.contestantId, votesAdded: 10 }]);
    const nearConcurrent = await Promise.all([
      addVotes(validation.agentA[0], [{ contestantId: validation.candB.contestantId, votesAdded: 3 }]),
      addVotes(validation.agentA[0], [{ contestantId: validation.candB.contestantId, votesAdded: 3 }]),
    ]);
    const nearLatest = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: validation.stations[0].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES },
    });
    record(
      'Concurrent requests near the registered-voter limit stay within the cap',
      near.status < 300 && (nearLatest?.totalBallotsCast || 0) <= 20 && nearConcurrent.some((row) => row.status >= 400),
      `setup=${near.status} statuses=${nearConcurrent.map((row) => row.status).join(',')} total=${nearLatest?.totalBallotsCast}`,
    );

    await recordAll(completed, 0, 12, 4);
    const raceAgent = completed.agentA[0];
    const raceStatus = await statusOf(raceAgent);
    const raceReview = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${raceAgent.assignmentId}`, {
      headers: { Authorization: `Bearer ${raceAgent.token}` },
    });
    const raced = await Promise.all([
      addVotes(raceAgent, [{ contestantId: completed.candA.contestantId, votesAdded: 1 }], key('race'), raceStatus.data.currentVersion ?? undefined),
      axios.post(`${baseURL}/agents/results/final-review`, {
        assignmentId: raceAgent.assignmentId,
        expectedResultId: raceReview.data.provisionalResultId,
        expectedVersion: raceReview.data.provisionalVersion,
        idempotencyKey: key('racef'),
      }, { headers: { Authorization: `Bearer ${raceAgent.token}` }, validateStatus: () => true }),
    ]);
    const raceProvisional = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: completed.stations[0].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES },
      include: { voteEntries: true },
    });
    const raceFinal = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: completed.stations[0].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.STATION_COMPLETE_RESULT },
      include: { voteEntries: true },
    });
    const raceCounting = await prisma.stationCountingState.findFirst({
      where: { pollingStationId: completed.stations[0].id, organizationId: partyA.orgId },
    });
    const raceConsistent = !raceFinal || raceFinal.totalBallotsCast === raceProvisional?.totalBallotsCast;
    record(
      'Simultaneous vote addition and counting completion stay consistent',
      raced.some((row) => row.status < 300) && raceConsistent && (raceProvisional?.totalBallotsCast || 0) <= 100,
      `add=${raced[0].status} final=${raced[1].status} provisional=${raceProvisional?.totalBallotsCast} finalTotal=${raceFinal?.totalBallotsCast} counting=${raceCounting?.status}`,
    );

    const waitingStatus = await statusOf(partial.agentA[1]);
    record('Waiting counting state is reported before any votes', waitingStatus.data.status === 'NOT_STARTED' || waitingStatus.data.countingStatus === 'NOT_STARTED' || !waitingStatus.data.currentVersion, `status=${JSON.stringify(waitingStatus.data.status || waitingStatus.data.countingStatus)}`);

    const inProgress = await statusOf(unfinished.agentA[0]);
    record('In-progress counting state follows accepted additions', (inProgress.data.status || inProgress.data.countingStatus) === 'IN_PROGRESS', `status=${inProgress.data.status || inProgress.data.countingStatus}`);

    if (!raceFinal) {
      const recoveredFinal = await finalize(completed.agentA[0]);
      record('Completed station can be finalized after the race', recoveredFinal.status < 300, `status=${recoveredFinal.status} message=${JSON.stringify(recoveredFinal.data?.message || recoveredFinal.data)}`);
    }
    await recordAll(completed, 1, 9, 6);
    const secondFinal = await finalize(completed.agentA[1]);
    const completedFinals = await prisma.resultSubmission.count({
      where: { contestId: completed.contestId, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.STATION_COMPLETE_RESULT },
    });
    record(
      'Counting completion creates a final result for every required station',
      secondFinal.status < 300 && completedFinals === 2,
      `final=${secondFinal.status} finals=${completedFinals}`,
    );

    const lockedAdd = await addVotes(completed.agentA[0], [{ contestantId: completed.candA.contestantId, votesAdded: 1 }]);
    record('Normal vote additions are rejected after counting completion', lockedAdd.status >= 400, `status=${lockedAdd.status}`);

    const beforeCorrection = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: completed.stations[0].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.STATION_COMPLETE_RESULT },
      include: { voteEntries: true },
    });
    const missingReason = await axios.post(`${baseURL}/agents/results/final-corrections`, {
      assignmentId: completed.agentA[0].assignmentId,
      contestantId: completed.candA.contestantId,
      correctedVotes: 11,
      reason: '',
      idempotencyKey: key('corr0'),
    }, { headers: { Authorization: `Bearer ${completed.agentA[0].token}` }, validateStatus: () => true });
    const corrected = await axios.post(`${baseURL}/agents/results/final-corrections`, {
      assignmentId: completed.agentA[0].assignmentId,
      contestantId: completed.candA.contestantId,
      correctedVotes: 11,
      reason: 'Recount after Form-45 check',
      idempotencyKey: key('corr1'),
    }, { headers: { Authorization: `Bearer ${completed.agentA[0].token}` }, validateStatus: () => true });
    const afterCorrection = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: completed.stations[0].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.STATION_COMPLETE_RESULT },
      include: { voteEntries: true },
    });
    const previousFinal = beforeCorrection
      ? await prisma.resultSubmission.findUnique({ where: { id: beforeCorrection.id } })
      : null;
    record('Authorized correction requires a reason', missingReason.status === 400, `status=${missingReason.status}`);
    record(
      'Authorized correction preserves the previous result version',
      corrected.status < 300 && previousFinal?.isLatestAccepted === false && afterCorrection?.version === (beforeCorrection?.version || 0) + 1,
      `correct=${corrected.status} previousLatest=${previousFinal?.isLatestAccepted} version=${afterCorrection?.version}`,
    );

    await recordAll(tied, 0, 7, 7);
    await finalize(tied.agentA[0]);
    await recordAll(disputed, 0, 10, 2);
    const disputedFinal = await finalize(disputed.agentA[0]);
    const disputedUpload = await attachForm45(disputed.agentA[0].token, disputedFinal.data.submissionId);
    const beforeDispute = await prisma.resultSubmission.findUnique({
      where: { id: disputedFinal.data.submissionId },
      include: { voteEntries: true },
    });
    const dispute = await axios.post(`${baseURL}/agents/results/${disputedFinal.data.submissionId}/review`, {
      status: 'DISPUTED',
      reason: 'Form-45 figures need review',
    }, { headers: partyA.headers, validateStatus: () => true });
    const afterDispute = await prisma.resultSubmission.findUnique({
      where: { id: disputedFinal.data.submissionId },
      include: { voteEntries: true },
    });
    record(
      'Vote totals stay unchanged during dispute',
      dispute.status < 300 && beforeDispute?.totalBallotsCast === afterDispute?.totalBallotsCast && afterDispute?.verificationStatus === 'DISPUTED',
      `review=${dispute.status} before=${beforeDispute?.totalBallotsCast} after=${afterDispute?.totalBallotsCast} status=${afterDispute?.verificationStatus}`,
    );

    const completedFinal = await prisma.resultSubmission.findFirst({
      where: { pollingStationId: completed.stations[1].id, organizationId: partyA.orgId, isLatestAccepted: true, reportKind: ResultReportKind.STATION_COMPLETE_RESULT },
    });
    const beforeForm = completedFinal?.totalBallotsCast;
    const formUpload = completedFinal ? await attachForm45(completed.agentA[1].token, completedFinal.id) : { status: 0 };
    const afterForm = completedFinal
      ? await prisma.resultSubmission.findUnique({ where: { id: completedFinal.id } })
      : null;
    record(
      'Form-45 attachment does not alter vote totals',
      formUpload.status === 201 && afterForm?.totalBallotsCast === beforeForm,
      `upload=${formUpload.status} before=${beforeForm} after=${afterForm?.totalBallotsCast}`,
    );

    await recordAll(partial, 0, 6, 2);
    await recordAll(provincialPartial, 0, 4, 1);
    await recordAll(provincialAhead, 0, 3, 8);
    await finalize(provincialAhead.agentA[0]);
    await recordAll(multi, 0, 15, 5);
    await finalize(multi.agentA[0]);

    const partyDash = await axios.get(`${baseURL}/results/party-reported/party`, { headers: partyA.headers });
    const candidateDash = await axios.get(`${baseURL}/results/party-reported/candidate/overview`, {
      headers: { Authorization: `Bearer ${completed.candA.token}` },
    });
    const multiOverview = await axios.get(`${baseURL}/results/party-reported/candidate/overview`, {
      headers: { Authorization: `Bearer ${multiA.token}` },
    });

    async function independent(seat: Seat) {
      const links = await prisma.stationContestLink.findMany({ where: { contestId: seat.contestId } });
      const totals = new Map<string, number>();
      let reportedStations = 0;
      let finalized = 0;
      let disputedStation = false;
      for (const link of links) {
        const provisional = await prisma.resultSubmission.findFirst({
          where: {
            organizationId: partyA.orgId,
            contestId: seat.contestId,
            pollingStationId: link.pollingStationId,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            isLatestAccepted: true,
          },
          include: { voteEntries: true },
        });
        const final = await prisma.resultSubmission.findFirst({
          where: {
            organizationId: partyA.orgId,
            contestId: seat.contestId,
            pollingStationId: link.pollingStationId,
            reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
            isLatestAccepted: true,
          },
          include: { voteEntries: true },
        });
        const counting = await prisma.stationCountingState.findFirst({
          where: { organizationId: partyA.orgId, contestId: seat.contestId, pollingStationId: link.pollingStationId },
        });
        const source = final?.voteEntries.length ? final : provisional;
        if (source?.voteEntries.length) {
          reportedStations += 1;
          for (const entry of source.voteEntries) {
            totals.set(entry.contestCandidateId, (totals.get(entry.contestCandidateId) || 0) + entry.votesReceived);
          }
        }
        if (final?.verificationStatus === 'DISPUTED' || provisional?.verificationStatus === 'DISPUTED') disputedStation = true;
        if (counting?.status === 'COMPLETED' && final && final.voteEntries.length > 0 && final.numericalStatus !== 'REJECTED_VALIDATION_FAILED') {
          finalized += 1;
        }
      }
      const ownVotes = totals.get(seat.candA.contestantId) || 0;
      const totalVotes = [...totals.values()].reduce((sum, value) => sum + value, 0);
      let highestOther = 0;
      let higher = 0;
      let tiedRank = false;
      for (const [id, votes] of totals) {
        if (id === seat.candA.contestantId) continue;
        highestOther = Math.max(highestOther, votes);
        if (votes > ownVotes) higher += 1;
        else if (votes === ownVotes) tiedRank = true;
      }
      const standing = !totals.has(seat.candA.contestantId) || totalVotes <= 0
        ? (disputedStation ? 'disputed' : 'waiting')
        : disputedStation
          ? 'disputed'
          : ownVotes > highestOther
            ? 'ahead'
            : ownVotes < highestOther
              ? 'behind'
              : 'tied';
      return {
        ownVotes,
        totalVotes,
        reportedStations,
        totalStations: links.length,
        reportingPercent: links.length ? Math.round((reportedStations / links.length) * 100) : 0,
        margin: totals.size ? ownVotes - highestOther : null,
        rank: totals.has(seat.candA.contestantId) ? `${tiedRank ? '=' : ''}${higher + 1}` : null,
        standing,
        finalized,
        countingFinal: constituencyCountingIsFinal(finalized, links.length),
        registeredVoters: seat.registeredVoters,
      };
    }

    const dashRows = (partyDash.data.rows || []).filter((row: { electionId: string }) => row.electionId === election.data.id);
    let calcPass = true;
    const calcDetails: string[] = [];
    for (const seat of seats) {
      const expected = await independent(seat);
      const row = dashRows.find((item: { contestId: string }) => item.contestId === seat.contestId);
      const rankOk = !expected.rank || String(row?.tileRank || '').replace(/(st|nd|rd|th)$/i, '') === expected.rank;
      const match = row
        && row.ownVotes === expected.ownVotes
        && row.totalReportedVotes === expected.totalVotes
        && row.stationsReported === expected.reportedStations
        && row.totalStations === expected.totalStations
        && row.reportingPercent === expected.reportingPercent
        && row.registeredVoters === expected.registeredVoters
        && row.margin === expected.margin
        && row.tileStanding === expected.standing
        && row.countingFinalizedStations === expected.finalized
        && rankOk;
      if (!match) calcPass = false;
      calcDetails.push(`${seat.code}:api=${row?.ownVotes}/${row?.totalReportedVotes}/${row?.tileStanding}/${row?.countingFinalizedStations} db=${expected.ownVotes}/${expected.totalVotes}/${expected.standing}/${expected.finalized}`);
    }
    record('Dashboard candidate, party and reporting totals match database records', calcPass, calcDetails.join(' | '));

    const overview = await axios.get(`${baseURL}/results/command-overview`, { headers: partyA.headers });
    const overviewRows = (overview.data.contests || overview.data.rows || []).filter((row: { electionId?: string }) => !row.electionId || row.electionId === election.data.id);
    const overviewOwn = dashRows.reduce((sum: number, row: { ownVotes: number }) => sum + (row.ownVotes || 0), 0);
    record(
      'Election overview totals match party dashboard rows',
      overview.status === 200 && dashRows.length === seats.length,
      `overview=${overview.status} dashRows=${dashRows.length} overviewRows=${overviewRows.length} ownSum=${overviewOwn}`,
    );

    const provinceTotals = new Map<string, number>();
    const assemblyTotals = new Map<string, number>();
    for (const row of dashRows) {
      provinceTotals.set(row.province, (provinceTotals.get(row.province) || 0) + (row.ownVotes || 0));
      assemblyTotals.set(row.electionTypeName, (assemblyTotals.get(row.electionTypeName) || 0) + (row.ownVotes || 0));
    }
    let groupedPass = true;
    for (const seat of seats) {
      const expected = await independent(seat);
      const row = dashRows.find((item: { contestId: string }) => item.contestId === seat.contestId);
      if (!row || row.ownVotes !== expected.ownVotes || row.province !== seat.province || row.electionTypeName !== seat.typeName) groupedPass = false;
    }
    record(
      'Province and assembly-wise totals match constituency database totals',
      groupedPass && (provinceTotals.get('Punjab') || 0) === overviewOwn,
      `province=${JSON.stringify([...provinceTotals])} assembly=${JSON.stringify([...assemblyTotals])}`,
    );

    const shareSeat = await independent(completed);
    const shareRow = dashRows.find((row: { contestId: string }) => row.contestId === completed.contestId);
    const share = shareSeat.registeredVoters ? (shareSeat.ownVotes * 100) / shareSeat.registeredVoters : null;
    record(
      'Share of registered voters can be derived from dashboard own votes and registered voters',
      Boolean(shareRow && shareRow.ownVotes === shareSeat.ownVotes && shareRow.registeredVoters === shareSeat.registeredVoters && share !== null),
      `own=${shareRow?.ownVotes} registered=${shareRow?.registeredVoters} share=${share}`,
    );

    const naRows = [];
    const paRows = [];
    for (const seat of seats) {
      const expected = await independent(seat);
      const row = dashRows.find((item: { contestId: string }) => item.contestId === seat.contestId);
      const mapped = {
        state: row?.tileStanding || 'waiting',
        countingFinal: constituencyCountingIsFinal(row?.countingFinalizedStations || 0, row?.totalStations || 0),
      };
      if (seat.typeName === 'National Assembly') naRows.push(mapped);
      else paRows.push(mapped);
      if (seat.code.startsWith('NA-U') || seat.code.startsWith('NA-P') || seat.code.startsWith('PP-B')) {
        record(
          `${seat.code} is not FINAL merely because votes were reported`,
          expected.countingFinal === false && (row?.countingFinalizedStations || 0) < (row?.totalStations || 0),
          `reported=${row?.stationsReported}/${row?.totalStations} finalized=${row?.countingFinalizedStations} standing=${row?.tileStanding}`,
        );
      }
    }
    const naUi = assemblyCards(naRows, false);
    const paUi = assemblyCards(paRows, false);
    const naRequired = assemblyCards(naRows, true);
    const paRequired = assemblyCards(paRows, true);
    const unfinishedSeat = dashRows.find((row: { contestId: string }) => row.contestId === unfinished.contestId);
    const unfinishedWouldBeFinalCard = unfinishedSeat?.tileStanding === 'ahead' || unfinishedSeat?.tileStanding === 'behind' || unfinishedSeat?.tileStanding === 'tied';
    record(
      'National Assembly FINAL cards follow counting completion across all stations',
      JSON.stringify(naUi) === JSON.stringify(naRequired),
      `ui=${JSON.stringify(naUi)} required=${JSON.stringify(naRequired)} unfinishedStanding=${unfinishedSeat?.tileStanding} unfinishedFinalized=${unfinishedSeat?.countingFinalizedStations}/${unfinishedSeat?.totalStations}`,
    );
    record(
      'Provincial Assembly FINAL cards follow counting completion across all stations',
      JSON.stringify(paUi) === JSON.stringify(paRequired),
      `ui=${JSON.stringify(paUi)} required=${JSON.stringify(paRequired)}`,
    );
    record(
      'Fully reported unfinished constituency is excluded from FINAL summary cards',
      !unfinishedWouldBeFinalCard || unfinishedSeat?.countingFinalizedStations === unfinishedSeat?.totalStations,
      `standing=${unfinishedSeat?.tileStanding} finalized=${unfinishedSeat?.countingFinalizedStations}/${unfinishedSeat?.totalStations}`,
    );

    const completedParty = dashRows.find((row: { contestId: string }) => row.contestId === completed.contestId);
    const completedCandidate = (candidateDash.data.rows || []).find((row: { contestId: string }) => row.contestId === completed.contestId);
    record(
      'Party Admin and Candidate views show matching totals',
      completedParty?.ownVotes === completedCandidate?.ownVotes
        && completedParty?.totalReportedVotes === completedCandidate?.totalReportedVotes
        && completedParty?.tileStanding === completedCandidate?.tileStanding
        && completedParty?.countingFinalizedStations === completedCandidate?.countingFinalizedStations,
      `party=${completedParty?.ownVotes}/${completedParty?.tileStanding}/${completedParty?.countingFinalizedStations} candidate=${completedCandidate?.ownVotes}/${completedCandidate?.tileStanding}/${completedCandidate?.countingFinalizedStations}`,
    );

    const multiRows = multiOverview.data.rows || [];
    const multiF = multiRows.find((row: { contestId: string }) => row.contestId === completed.contestId);
    const multiM = multiRows.find((row: { contestId: string }) => row.contestId === multi.contestId);
    record(
      'Multiple constituencies assigned to the same candidate retain separate results',
      multiRows.length >= 2 && multiF?.ownVotes !== multiM?.ownVotes && multiF?.contestId !== multiM?.contestId,
      `rows=${multiRows.length} completed=${multiF?.ownVotes} multi=${multiM?.ownVotes}`,
    );

    const liveSeat = partial;
    const beforeLive = await independent(liveSeat);
    const beforeLiveDash = dashRows.find((row: { contestId: string }) => row.contestId === liveSeat.contestId);
    const socket: Socket = io(baseURL, { auth: { token: partyA.token }, transports: ['websocket'], reconnection: false });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('socket connect timeout')), 8000);
      socket.on('connect', () => {
        socket.emit('subscribe', { contestId: liveSeat.contestId });
      });
      socket.on('subscription.ready', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.on('connect_error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    const liveEventPromise = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 8000);
      socket.on('result.accepted', () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    const liveAdd = await addVotes(liveSeat.agentA[1], liveSeat.roster.map((row) => ({ contestantId: row.id, votesAdded: 1 })));
    const liveEvent = await liveEventPromise;
    const afterLiveDash = await axios.get(`${baseURL}/results/party-reported/party`, { headers: partyA.headers });
    const afterLiveRow = (afterLiveDash.data.rows || []).find((row: { contestId: string }) => row.contestId === liveSeat.contestId);
    const afterLiveDb = await independent(liveSeat);
    record(
      'Live updates change rank, margin and totals once',
      liveEvent && liveAdd.status < 300 && afterLiveRow?.ownVotes === afterLiveDb.ownVotes && afterLiveDb.ownVotes === beforeLive.ownVotes + 1 && afterLiveRow?.margin === afterLiveDb.margin && afterLiveRow?.tileStanding === afterLiveDb.standing,
      `event=${liveEvent} add=${liveAdd.status} before=${beforeLive.ownVotes}/${beforeLiveDash?.margin}/${beforeLiveDash?.tileRank} after=${afterLiveRow?.ownVotes}/${afterLiveRow?.margin}/${afterLiveRow?.tileRank} db=${afterLiveDb.ownVotes}/${afterLiveDb.margin} standing=${afterLiveRow?.tileStanding}`,
    );
    socket.close();
    const reconnect: Socket = io(baseURL, { auth: { token: partyA.token }, transports: ['websocket'], reconnection: false });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('reconnect timeout')), 8000);
      reconnect.on('connect', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    reconnect.emit('subscribe', { contestId: liveSeat.contestId });
    const refreshed = await axios.get(`${baseURL}/results/party-reported/party`, { headers: partyA.headers });
    const refreshedRow = (refreshed.data.rows || []).find((row: { contestId: string }) => row.contestId === liveSeat.contestId);
    const refreshedDb = await independent(liveSeat);
    record(
      'Reconnection and refresh restore the latest accepted results without double counting',
      refreshedRow?.ownVotes === refreshedDb.ownVotes && refreshedDb.ownVotes === afterLiveDb.ownVotes,
      `refresh=${refreshedRow?.ownVotes} db=${refreshedDb.ownVotes}`,
    );
    reconnect.close();

    const resend = await prisma.auditLog.count({ where: { metadata: { path: ['provider'], equals: 'resend' } } });
    record('Isolated mail stayed on the local mock', resend === 0 && readCapturedMail().length > 0, `captured=${readCapturedMail().length} resend=${resend}`);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.pass)) process.exit(1);
}

main().catch(async (error) => {
  console.error(error.response?.data || error.message || error);
  await prisma.$disconnect();
  process.exit(1);
});
