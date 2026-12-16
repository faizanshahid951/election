import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { io } from 'socket.io-client';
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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

const prisma = new PrismaClient();
const results: { name: string; pass: boolean; detail?: string }[] = [];

function record(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function waitForHealth(baseURL: string, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await axios.get(`${baseURL}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error(`API not ready at ${baseURL}`);
}

async function login(baseURL: string, emailOrPhone: string, password: string) {
  return (await axios.post(`${baseURL}/auth/login`, { emailOrPhone, password })).data;
}

async function startServer() {
  const port = '3020';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: port,
      CANDIDATE_CREATE_AGENT: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      SUPER_ADMIN_CREATE_PARTY: 'true',
    },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  await waitForHealth(baseURL);
  return { child, baseURL };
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
        /* gone */
      }
    }, 2000);
  });
}

async function makeStation(contest: { id: string; constituencyId: string }, number: string, name: string) {
  const station = await prisma.pollingStation.create({
    data: {
      constituencyId: contest.constituencyId,
      stationNumber: number,
      name,
      province: 'Punjab',
      district: 'Lahore',
      area: 'Test',
      fullAddress: 'Test', registeredVoters: 10000,
      isSynthetic: true,
    },
  });
  await prisma.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
  return station;
}

async function main() {
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-8);
  const { child, baseURL } = await startServer();
  try {
    const sa = await login(baseURL, saEmail, saPassword);
    const partyA = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `P5A${suffix.slice(-4)}`,
        name: `Phase5 Party A ${suffix}`,
        adminFullName: 'P5 Admin A',
        adminEmail: `p5a_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    const partyB = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `P5B${suffix.slice(-4)}`,
        name: `Phase5 Party B ${suffix}`,
        adminFullName: 'P5 Admin B',
        adminEmail: `p5b_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, partyA.data.partyAdmin.id, 'Password123!Secure');
    await forceActivateUser(prisma, partyB.data.partyAdmin.id, 'Password123!Secure');
    const paA = (await login(baseURL, `p5a_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
    const paB = (await login(baseURL, `p5b_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;

    const elections = await axios.get(`${baseURL}/auth/registration-elections`);
    const contests = await prisma.electionContest.findMany({
      where: { constituency: { electionId: elections.data[0].id } },
      include: { constituency: { include: { election: true } } },
      take: 2,
    });
    if (contests.length < 2) throw new Error('Need two contests');
    const [contestA, contestB] = contests;
    if (contestA.constituency.election.status !== 'POLLING_ACTIVE') {
      throw new Error('Expected POLLING_ACTIVE election; refusing to change election status.');
    }

    const stationA1 = await makeStation(contestA, `P5${suffix.slice(-3)}1`, 'P5 Station A1');
    const stationA2 = await makeStation(contestA, `P5${suffix.slice(-3)}2`, 'P5 Station A2');
    const stationB1 = await makeStation(contestB, `P5${suffix.slice(-3)}B`, 'P5 Station B1');

    const candA1 = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Phase5 Candidate A1',
        email: `p5ca1_${suffix}@party.pk`,
        electionId: contestA.constituency.electionId,
        contestId: contestA.id,
      },
      { headers: { Authorization: `Bearer ${paA}` } },
    );
    const candA2 = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Phase5 Candidate A2',
        email: `p5ca2_${suffix}@party.pk`,
        electionId: contestB.constituency.electionId,
        contestId: contestB.id,
      },
      { headers: { Authorization: `Bearer ${paA}` } },
    );
    const candB = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Phase5 Candidate B',
        email: `p5cb_${suffix}@party.pk`,
        electionId: contestA.constituency.electionId,
        contestId: contestA.id,
      },
      { headers: { Authorization: `Bearer ${paB}` } },
    );
    await forceActivateUser(prisma, candA1.data.candidate.userId, 'CandidatePass123!Secure');
    await forceActivateUser(prisma, candA2.data.candidate.userId, 'CandidatePass123!Secure');
    await forceActivateUser(prisma, candB.data.candidate.userId, 'CandidatePass123!Secure');
    const candA1Tok = (await login(baseURL, `p5ca1_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const candBTok = (await login(baseURL, `p5cb_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;

    async function addAgent(candToken: string, email: string, stationId: string) {
      const created = await axios.post(
        `${baseURL}/agents`,
        { fullName: email, email, phone: '03001234567', pollingStationId: stationId },
        { headers: { Authorization: `Bearer ${candToken}` } },
      );
      await forceActivateUser(prisma, created.data.agent.userId, 'AgentPass123!Secure');
      const token = (await login(baseURL, email, 'AgentPass123!Secure')).accessToken as string;
      const assignments = await axios.get(`${baseURL}/agents/results/assignments`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const assignment = assignments.data.find((row: { pollingStationId: string }) => row.pollingStationId === stationId);
      return { token, assignment, userId: created.data.agent.userId };
    }

    const agentA1 = await addAgent(candA1Tok, `p5aa1_${suffix}@party.pk`, stationA1.id);
    const agentPhone = `0300${suffix.slice(-7)}`;
    await prisma.user.update({ where: { id: agentA1.userId }, data: { phone: agentPhone } });
    const agentA1b = await addAgent(candA1Tok, `p5aa1b_${suffix}@party.pk`, stationA1.id);
    const agentA2 = await addAgent(candA1Tok, `p5aa2_${suffix}@party.pk`, stationA2.id);
    const agentB = await addAgent(candBTok, `p5ab_${suffix}@party.pk`, stationA1.id);
    const agentAHalqaB = await addAgent(
      (await login(baseURL, `p5ca2_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string,
      `p5aaB_${suffix}@party.pk`,
      stationB1.id,
    );

    const live = await new Promise<{ ok: boolean; detail?: string }>((resolve) => {
      const socket = io(baseURL, { auth: { token: candA1Tok }, reconnection: false });
      const timer = setTimeout(() => {
        socket.close();
        resolve({ ok: false, detail: 'timeout' });
      }, 12000);
      socket.on('connect', () => socket.emit('subscribe', { contestId: contestA.id }));
      socket.on('result.accepted', (payload: { contestId?: string }) => {
        if (payload?.contestId === contestA.id) {
          clearTimeout(timer);
          socket.close();
          resolve({ ok: true });
        }
      });
      socket.on('connect_error', (err) => {
        clearTimeout(timer);
        socket.close();
        resolve({ ok: false, detail: err.message });
      });
      setTimeout(async () => {
        await axios.post(
          `${baseURL}/agents/results/candidate-votes`,
          { assignmentId: agentA1.assignment.id, votesReceived: 30, idempotencyKey: `p5-live-${suffix}` },
          { headers: { Authorization: `Bearer ${agentA1.token}` } },
        );
      }, 400);
    });
    record('Correct real-time behavior', live.ok, live.detail);

    await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: agentA2.assignment.id, votesReceived: 12, idempotencyKey: `p5-a2-${suffix}` },
      { headers: { Authorization: `Bearer ${agentA2.token}` } },
    );
    const duplicate = await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: agentA1b.assignment.id, votesReceived: 99, idempotencyKey: `p5-dup-${suffix}` },
      { headers: { Authorization: `Bearer ${agentA1b.token}` }, validateStatus: () => true },
    );
    record('Duplicate prevention', duplicate.status === 409, `status=${duplicate.status}`);

    await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: agentB.assignment.id, votesReceived: 80, idempotencyKey: `p5-b-${suffix}` },
      { headers: { Authorization: `Bearer ${agentB.token}` } },
    );
    await axios.post(
      `${baseURL}/agents/results/candidate-votes`,
      { assignmentId: agentAHalqaB.assignment.id, votesReceived: 7, idempotencyKey: `p5-hb-${suffix}` },
      { headers: { Authorization: `Bearer ${agentAHalqaB.token}` } },
    );

    const incrementA1 = await axios.post(
      `${baseURL}/agents/results/candidate-votes/increment`,
      { assignmentId: agentA1.assignment.id, votesAdded: 8, idempotencyKey: `p5-inc-${suffix}` },
      { headers: { Authorization: `Bearer ${agentA1.token}` } },
    );
    record(
      'Isolated increment accepted for overview totals',
      incrementA1.status < 300 && incrementA1.data?.validBallots === 38,
      `status=${incrementA1.status} total=${incrementA1.data?.validBallots}`,
    );

    const candDash = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candA1Tok}` },
    });
    const recent = candDash.data.recentSubmissions || [];
    const incrementRow = recent.find((row: { votesAdded: number; stationTotal: number }) => row.votesAdded === 8 && row.stationTotal === 38);
    const expectedProgress = candDash.data.totalPollingStations
      ? Math.round((2 / candDash.data.totalPollingStations) * 100)
      : 0;
    record(
      'Candidate receives updated totals',
      candDash.data.label === 'Party-Reported Votes (Partial)' &&
        candDash.data.politicalParty === `Phase5 Party A ${suffix}` &&
        candDash.data.candidateName === 'Phase5 Candidate A1' &&
        candDash.data.election &&
        candDash.data.constituency?.code &&
        candDash.data.totalPartyReportedVotes === 50 &&
        candDash.data.stationsReported === 2 &&
        candDash.data.stationsPending === candDash.data.totalPollingStations - 2 &&
        candDash.data.reportingProgressPercent === expectedProgress &&
        candDash.data.lastReportedAt,
      `votes=${candDash.data.totalPartyReportedVotes} reported=${candDash.data.stationsReported} party=${candDash.data.politicalParty}`,
    );
    record(
      'Incremental additions counted once via latest accepted station totals',
      candDash.data.totalPartyReportedVotes === 50 &&
        !recent.some((row: { votesAdded: number }) => row.votesAdded === 30 + 8) &&
        Boolean(incrementRow),
      `votes=${candDash.data.totalPartyReportedVotes} incrementRow=${Boolean(incrementRow)}`,
    );
    record(
      'Recent submissions expose agent, station, added votes, total, time and status',
      recent.length >= 2 &&
        recent.every(
          (row: {
            agentName?: string;
            pollingStation?: string;
            votesAdded?: number;
            stationTotal?: number;
            submittedAt?: string;
            status?: string;
          }) =>
            Boolean(row.agentName && row.pollingStation && row.submittedAt && row.status) &&
            typeof row.votesAdded === 'number' &&
            typeof row.stationTotal === 'number',
        ),
      `recent=${recent.length}`,
    );
    const reportedRows = (candDash.data.stations || []).filter((row: { reportingStatus: string }) => row.reportingStatus === 'reported');
    const pendingRows = (candDash.data.stations || []).filter((row: { reportingStatus: string }) => row.reportingStatus === 'pending');
    record(
      'Station-wise breakdown',
      reportedRows.length === 2 &&
        pendingRows.every((row: { votes: number | null }) => row.votes === null) &&
        reportedRows.some((row: { votes: number }) => row.votes === 38) &&
        reportedRows.some((row: { votes: number }) => row.votes === 12) &&
        reportedRows.every((row: { agentName?: string; candidateName?: string; submissionStatus?: string }) =>
          Boolean(row.agentName && row.candidateName && row.submissionStatus === 'Accepted'),
        ),
    );

    const partyDash = await axios.get(`${baseURL}/results/party-reported/party`, {
      headers: { Authorization: `Bearer ${paA}` },
    });
    const rowA = partyDash.data.rows.find((row: { contestId: string }) => row.contestId === contestA.id);
    const rowB = partyDash.data.rows.find((row: { contestId: string }) => row.contestId === contestB.id);
    record(
      'Party Admin receives updated totals',
      partyDash.data.label === 'Party-Reported Votes (Partial)' && rowA?.reportedVotes === 50 && rowA.stationsReported === 2,
      `votes=${rowA?.reportedVotes}`,
    );
    record(
      'Halqa-wise aggregation',
      Boolean(rowA && rowB && rowA.reportedVotes === 50 && rowB.reportedVotes === 7 && rowA.halqa !== rowB.halqa),
    );

    const details = await axios.get(`${baseURL}/results/party-reported/contests/${contestA.id}/stations`, {
      headers: { Authorization: `Bearer ${paA}` },
    });
    record(
      'Party Admin station-wise details',
      details.data.totalPartyReportedVotes === 50 &&
        details.data.stations.filter((row: { reportingStatus: string }) => row.reportingStatus === 'reported').length === 2,
    );
    const ownStation = details.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === stationA1.id);
    record(
      'Party Admin sees the assigned agent phone',
      ownStation?.assignedAgentPhone === agentPhone,
      `phone=${ownStation?.assignedAgentPhone}`,
    );
    const stationWithoutPhone = details.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === stationA2.id);
    record(
      'A missing agent phone is left empty',
      Boolean(stationWithoutPhone?.assignedAgent) && stationWithoutPhone?.assignedAgentPhone === null,
      `phone=${stationWithoutPhone?.assignedAgentPhone}`,
    );
    const candidateStations = await axios.get(`${baseURL}/results/party-reported/contests/${contestA.id}/stations`, {
      headers: { Authorization: `Bearer ${candA1Tok}` },
    });
    const candidateStation = candidateStations.data.stations.find((row: { pollingStationId: string }) => row.pollingStationId === stationA1.id);
    record(
      'Candidate sees the assigned agent phone in their constituency',
      candidateStation?.assignedAgentPhone === agentPhone,
      `phone=${candidateStation?.assignedAgentPhone}`,
    );
    const agentStations = await axios.get(`${baseURL}/results/party-reported/contests/${contestA.id}/stations`, {
      headers: { Authorization: `Bearer ${agentA1.token}` },
      validateStatus: () => true,
    });
    record('Polling agent cannot read station contact details', agentStations.status === 403, `status=${agentStations.status}`);

    const partyBDash = await axios.get(`${baseURL}/results/party-reported/party`, {
      headers: { Authorization: `Bearer ${paB}` },
    });
    const rowBA = partyBDash.data.rows.find((row: { contestId: string }) => row.contestId === contestA.id);
    record('Correct party isolation', rowBA?.reportedVotes === 80 && !partyBDash.data.rows.some((row: { reportedVotes: number }) => row.reportedVotes === 50));

    const candBDash = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${candBTok}` },
    });
    record('Candidate isolation from other party', candBDash.data.totalPartyReportedVotes === 80);

    const otherContest = await axios.get(`${baseURL}/results/party-reported/contests/${contestB.id}/stations`, {
      headers: { Authorization: `Bearer ${candA1Tok}` },
      validateStatus: () => true,
    });
    record('Correct constituency isolation', otherContest.status === 404, `status=${otherContest.status}`);

    const leaked = await axios.get(`${baseURL}/results/party-reported/party`, {
      headers: { Authorization: `Bearer ${candA1Tok}` },
      validateStatus: () => true,
    });
    record('No unauthorized data exposure', leaked.status === 403 || leaked.status === 404, `status=${leaked.status}`);

    const form45 = await axios.get(`${baseURL}/results/candidate/dashboard`, {
      headers: { Authorization: `Bearer ${candA1Tok}` },
    });
    const form45Own = (form45.data.candidates || []).find(
      (row: { candidateProfileId?: string }) => row.candidateProfileId === candA1.data.candidate.profileId,
    );
    record(
      'Party-reported totals are not mixed into Form-45 dashboard',
      form45Own?.votes !== 50 && form45.data.label !== 'Party-Reported Votes (Partial)',
      `form45Votes=${form45Own?.votes}`,
    );

    const partyAsCandidate = await axios.get(`${baseURL}/results/party-reported/candidate`, {
      headers: { Authorization: `Bearer ${paA}` },
      validateStatus: () => true,
    });
    record(
      'Party Admin cannot open candidate overview API',
      partyAsCandidate.status === 403,
      `status=${partyAsCandidate.status}`,
    );
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }

  console.log('\n=== Phase 5 party-reported dashboards ===');
  for (const row of results) {
    console.log(`${row.pass ? 'PASS' : 'FAIL'}  ${row.name}${row.detail ? ` (${row.detail})` : ''}`);
  }
  if (results.some((row) => !row.pass)) {
    process.exitCode = 1;
    throw new Error(`${results.filter((row) => !row.pass).length} test(s) failed`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
