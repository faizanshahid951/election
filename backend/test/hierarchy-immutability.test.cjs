const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const fs = require('fs');

async function run() {
  const baseURL = 'http://localhost:3000';
  const prisma = new PrismaClient();
  const envContent = fs.readFileSync('.env', 'utf8');
  const match = envContent.match(/SUPER_ADMIN_PASSWORD="([^"]+)"/);
  const superAdminPassword = match ? match[1] : process.env.SUPER_ADMIN_PASSWORD;
  const suffix = Math.floor(Math.random() * 90000) + 10000;
  const sa = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: 'superadmin@electioncommand.internal',
    password: superAdminPassword,
  });
  const saToken = sa.data.accessToken;

  const req = await axios.post(baseURL + '/auth/register-party-admin', {
    fullName: 'Hierarchy Admin',
    email: `h_admin_${suffix}@party.pk`,
    phone: `0341${suffix}`,
    password: 'Password123!Secure',
    partyCode: `H${suffix}`,
    partyName: `Hierarchy Party ${suffix}`,
  });
  if (req.data.status !== 'PENDING') throw new Error('Expected PENDING party admin request');

  try {
    await axios.post(baseURL + '/auth/register-party-admin', {
      fullName: 'Hierarchy Admin',
      email: `h_admin_${suffix}@party.pk`,
      phone: `0341${suffix}`,
      password: 'Password123!Secure',
      partyCode: `H${suffix}`,
      partyName: `Hierarchy Party ${suffix}`,
    });
    throw new Error('Duplicate party admin request accepted');
  } catch (err) {
    if (err.response?.status !== 409) throw err;
  }

  const listed = await axios.get(baseURL + '/admin/party-admin-requests', {
    headers: { Authorization: 'Bearer ' + saToken },
  });
  if (!listed.data.find((row) => row.id === req.data.requestId)) throw new Error('Super Admin did not see request');

  await axios.post(
    baseURL + `/admin/party-admin-requests/${req.data.requestId}/approve`,
    {},
    { headers: { Authorization: 'Bearer ' + saToken } },
  );
  const pa = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: `h_admin_${suffix}@party.pk`,
    password: 'Password123!Secure',
  });
  const paToken = pa.data.accessToken;

  const rejectReq = await axios.post(baseURL + '/auth/register-party-admin', {
    fullName: 'Rejected Admin',
    email: `h_rej_${suffix}@party.pk`,
    phone: `0342${suffix}`,
    password: 'Password123!Secure',
    partyCode: `R${suffix}`,
    partyName: `Rejected Party ${suffix}`,
  });
  await axios.post(
    baseURL + `/admin/party-admin-requests/${rejectReq.data.requestId}/reject`,
    { rejectionReason: 'Incomplete party documentation.' },
    { headers: { Authorization: 'Bearer ' + saToken } },
  );

  const elections = await axios.get(baseURL + '/auth/registration-elections');
  const contests = await prisma.electionContest.findMany({
    where: { constituency: { electionId: elections.data[0].id } },
    include: { constituency: true },
  });
  const counts = {};
  for (const row of contests) {
    counts[row.constituency.code] = (counts[row.constituency.code] || 0) + 1;
  }
  const contest = contests.find((row) => counts[row.constituency.code] === 1);
  if (!contest) throw new Error('Eligible unique contest missing.');
  const candReq = await axios.post(baseURL + '/auth/register-candidate', {
    fullName: 'Hierarchy Candidate',
    email: `h_cand_${suffix}@party.pk`,
    phone: `0343${suffix}`,
    password: 'CandidatePass123!Secure',
    organizationId: pa.data.user.organizationId,
    requestedElectionId: contest.constituency.electionId,
    requestedConstituencyCode: contest.constituency.code,
  });
  try {
    await axios.post(baseURL + '/auth/login', {
      emailOrPhone: `h_cand_${suffix}@party.pk`,
      password: 'CandidatePass123!Secure',
    });
    throw new Error('Pending candidate logged in');
  } catch (err) {
    if (!err.response) throw err;
  }
  await axios.post(
    baseURL + '/party/candidates/' + candReq.data.requestId + '/approve',
    { contestId: contest.id },
    { headers: { Authorization: 'Bearer ' + paToken } },
  );
  const cand = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: `h_cand_${suffix}@party.pk`,
    password: 'CandidatePass123!Secure',
  });
  const candToken = cand.data.accessToken;

  try {
    await axios.post(baseURL + '/auth/register-candidate', {
      fullName: 'Hierarchy Candidate',
      email: `h_cand_${suffix}@party.pk`,
      phone: `0343${suffix}`,
      password: 'CandidatePass123!Secure',
      organizationId: pa.data.user.organizationId,
      requestedElectionId: contest.constituency.electionId,
      requestedConstituencyCode: contest.constituency.code,
    });
    throw new Error('Duplicate candidate request accepted');
  } catch (err) {
    if (err.response?.status !== 409 && err.response?.status !== 400) throw err;
  }

  const agentReq = await axios.post(baseURL + '/auth/register-agent', {
    fullName: 'Hierarchy Agent',
    email: `h_agent_${suffix}@poll.pk`,
    phone: `0345${suffix}`,
    password: 'AgentPass123!Secure',
    organizationId: pa.data.user.organizationId,
    contestId: contest.id,
  });
  const paAgents = await axios.get(baseURL + '/agents/requests', { headers: { Authorization: 'Bearer ' + paToken } });
  const candAgents = await axios.get(baseURL + '/agents/requests', { headers: { Authorization: 'Bearer ' + candToken } });
  if (!paAgents.data.find((r) => r.id === agentReq.data.requestId)) throw new Error('Party Admin missed agent request');
  if (!candAgents.data.find((r) => r.id === agentReq.data.requestId)) throw new Error('Candidate missed agent request');
  await axios.post(
    baseURL + '/agents/requests/' + agentReq.data.requestId + '/approve',
    {},
    { headers: { Authorization: 'Bearer ' + candToken } },
  );
  try {
    await axios.post(
      baseURL + '/agents/requests/' + agentReq.data.requestId + '/approve',
      {},
      { headers: { Authorization: 'Bearer ' + paToken } },
    );
    throw new Error('Duplicate agent approval accepted');
  } catch (err) {
    if (![409, 400].includes(err.response?.status)) throw err;
  }
  const agentLogin = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: `h_agent_${suffix}@poll.pk`,
    password: 'AgentPass123!Secure',
  });
  try {
    await axios.post(
      baseURL + '/agents/results/submit',
      {
        pollingStationId: (await prisma.pollingStation.findFirst()).id,
        contestId: contest.id,
        idempotencyKey: `unassigned-${suffix}`,
        totalBallotsCast: 1,
        validBallots: 1,
        rejectedBallots: 0,
        votes: [],
      },
      { headers: { Authorization: 'Bearer ' + agentLogin.data.accessToken } },
    );
    throw new Error('Unassigned agent submitted a result');
  } catch (err) {
    if (!err.response || err.response.status < 400) throw err;
    console.log(' -> Unassigned agent submit blocked:', err.response.status);
  }

  const saResults = await axios.get(baseURL + '/results/command-overview', {
    headers: { Authorization: 'Bearer ' + saToken },
  });
  if (!Array.isArray(saResults.data.contests)) throw new Error('Super Admin results missing contests');
  const paResults = await axios.get(baseURL + '/results/party/dashboard', {
    headers: { Authorization: 'Bearer ' + paToken },
  });
  const candResults = await axios.get(baseURL + '/results/candidate/dashboard', {
    headers: { Authorization: 'Bearer ' + candToken },
  });
  if (candResults.data.contestId && candResults.data.contestId !== contest.id) {
    throw new Error('Candidate saw a different contest');
  }

  const dummyId = '00000000-0000-0000-0000-000000000001';
  try {
    await axios.post(
      baseURL + `/agents/results/${dummyId}/correct`,
      {
        pollingStationId: dummyId,
        contestId: contest.id,
        idempotencyKey: `corr-${suffix}`,
        expectedVersion: 1,
        reason: 'should fail',
        totalBallotsCast: 1,
        validBallots: 1,
        rejectedBallots: 0,
        votes: [],
      },
      { headers: { Authorization: 'Bearer ' + saToken } },
    );
    throw new Error('Correction accepted for Super Admin');
  } catch (err) {
    if (![403, 400, 401, 404].includes(err.response?.status)) throw err;
    console.log(' -> Correction blocked:', err.response.status);
  }

  console.log('Party dashboard contests:', (paResults.data.contests || []).length);
  console.log('\n>>> HIERARCHY AND IMMUTABILITY CHECKS PASSED <<<');
  await prisma.$disconnect();
}

run().catch(async (err) => {
  console.error(err.response?.data || err.message);
  process.exit(1);
});
