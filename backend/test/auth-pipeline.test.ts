import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';

async function testAuthPipeline() {
  const baseURL = 'http://localhost:3000';
  const prisma = new PrismaClient();

  // Read rotated Super Admin password from .env
  const envContent = fs.readFileSync('.env', 'utf8');
  const match = envContent.match(/SUPER_ADMIN_PASSWORD="([^"]+)"/);
  const superAdminPassword = match ? match[1] : 'ChangeMeInProd123!Secure';

  console.log('[Test] 1. Logging in as Super Admin...');
  const saRes = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: 'superadmin@electioncommand.internal',
    password: superAdminPassword,
  });
  console.log(' -> Super Admin Logged In:', saRes.data.user.role, saRes.data.user.email);
  const saToken = saRes.data.accessToken;

  console.log('[Test] 2. Super Admin creating a Political Party and Party Admin...');
  const randomSuffix = Math.floor(Math.random() * 100000);
  const partyRes = await axios.post(
    baseURL + '/admin/parties',
    {
      code: 'TEST-' + randomSuffix,
      name: 'Test Justice Party ' + randomSuffix,
      adminFullName: 'Tariq Mehmood',
      adminEmail: 'tariq_' + randomSuffix + '@testparty.pk',
      adminPassword: 'Password123!Secure',
    },
    { headers: { Authorization: 'Bearer ' + saToken } },
  );
  console.log(' -> Party & Party Admin created:', partyRes.data.organization.code, partyRes.data.partyAdmin.email);
  const partyId = partyRes.data.organization.id;

  console.log('[Test] 3. Candidate submitting registration request...');
  const candRes = await axios.post(baseURL + '/auth/register-candidate', {
    fullName: 'Dr. Yasmin Rashid',
    email: 'yasmin_' + randomSuffix + '@test.pk',
    phone: '0300' + randomSuffix.toString().padStart(7, '0'),
    password: 'CandidatePass123!Secure',
    organizationId: partyId,
    requestedElectionId: 'any-election-id',
    requestedConstituencyCode: 'NA-118',
  });
  console.log(' -> Candidate registration status:', candRes.data.status, candRes.data.requestId);
  const requestId = candRes.data.requestId;

  console.log('[Test] 4. Party Admin logs in...');
  const paRes = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: 'tariq_' + randomSuffix + '@testparty.pk',
    password: 'Password123!Secure',
  });
  console.log(' -> Party Admin logged in:', paRes.data.user.role, paRes.data.user.organizationId);
  const paToken = paRes.data.accessToken;

  console.log('[Test] 5. Candidate tries to log in before approval (expect failure)...');
  try {
    await axios.post(baseURL + '/auth/login', {
      emailOrPhone: 'yasmin_' + randomSuffix + '@test.pk',
      password: 'CandidatePass123!Secure',
    });
    console.error(' -> ERROR: Unapproved candidate logged in!');
    process.exit(1);
  } catch (err: any) {
    console.log(' -> Correctly rejected unapproved login:', err.response?.data?.message || err.message);
  }

  console.log('[Test] 6. Party Admin fetches pending candidate requests...');
  const pendingRes = await axios.get(baseURL + '/party/candidates/pending', {
    headers: { Authorization: 'Bearer ' + paToken },
  });
  console.log(' -> Found pending requests:', pendingRes.data.length);

  const contest = await prisma.electionContest.findFirst({
    include: { constituency: true },
  });
  if (!contest) {
    throw new Error('No contest found in database.');
  }

  console.log('[Test] 7. Party Admin approves candidate...');
  const appRes = await axios.post(
    baseURL + '/party/candidates/' + requestId + '/approve',
    {
      contestId: contest.id,
      electoralSymbol: 'Bat',
    },
    { headers: { Authorization: 'Bearer ' + paToken } },
  );
  console.log(' -> Candidate approved successfully:', appRes.data.message);

  console.log('[Test] 8. Approved Candidate logs in...');
  const candLogin = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: 'yasmin_' + randomSuffix + '@test.pk',
    password: 'CandidatePass123!Secure',
  });
  console.log(' -> Candidate logged in successfully:', candLogin.data.user.role, candLogin.data.user.fullName);
  const candToken = candLogin.data.accessToken;

  console.log('[Test] 9. Candidate creates single-use Polling Agent invitation...');
  let station = await prisma.pollingStation.findFirst({
    where: { constituencyId: contest.constituencyId },
  });
  if (!station) {
    station = await prisma.pollingStation.create({
      data: {
        constituencyId: contest.constituencyId,
        stationNumber: '099',
        name: 'Govt Model High School',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Model Town',
        fullAddress: 'Civic Centre, Model Town',
        isSynthetic: true,
      },
    });
  }

  const inviteRes = await axios.post(
    baseURL + '/agents/invite',
    {
      emailOrPhone: 'agent_' + randomSuffix + '@polling.pk',
      pollingStationId: station.id,
      contestId: contest.id,
    },
    { headers: { Authorization: 'Bearer ' + candToken } },
  );
  console.log(' -> Agent invitation issued:', inviteRes.data.invitationToken);
  const token = inviteRes.data.invitationToken;

  console.log('[Test] 10. Polling Agent activates account with single-use token...');
  const actRes = await axios.post(baseURL + '/auth/activate-agent', {
    token: token,
    password: 'AgentPassword123!Secure',
  });
  console.log(' -> Agent activated:', actRes.data.message);

  console.log('[Test] 11. Trying to reuse single-use token (expect failure)...');
  try {
    await axios.post(baseURL + '/auth/activate-agent', {
      token: token,
      password: 'AgentPassword123!Secure',
    });
    console.error(' -> ERROR: Reused token accepted!');
    process.exit(1);
  } catch (err: any) {
    console.log(' -> Correctly rejected already-used token:', err.response?.data?.message || err.message);
  }

  console.log('[Test] 12. Polling Agent logs in...');
  const agentLogin = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: actRes.data.email,
    password: 'AgentPassword123!Secure',
  });
  console.log(' -> Agent logged in:', agentLogin.data.user.role, agentLogin.data.user.fullName);
  const agentToken = agentLogin.data.accessToken;

  console.log('[Test] 13. Polling Agent fetches assigned station...');
  const myStation = await axios.get(baseURL + '/agents/my-station', {
    headers: { Authorization: 'Bearer ' + agentToken },
  });
  console.log(
    ' -> Assigned station verified:',
    myStation.data.pollingStation.stationNumber,
    myStation.data.pollingStation.name,
  );

  console.log('\n>>> ALL 13 END-TO-END SECURITY AND LIFECYCLE TESTS PASSED! <<<');
  await prisma.$disconnect();
}

testAuthPipeline().catch((err) => {
  console.error('[Test Failed]:', err.response?.data || err.message);
  process.exit(1);
});
