import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import * as fs from 'fs';
import { forceActivateUser } from './helpers/force-activate';
import { readSetCookies, sessionHeaders } from './helpers/session-cookie';
import { requireIsolatedApi } from './helpers/refuse-working';

async function testAuthPipeline() {
  const baseURL = requireIsolatedApi();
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
  if (saRes.data.refreshToken) throw new Error('Refresh token leaked in the login response');
  const saCookies = readSetCookies(saRes);
  const refreshed = await axios.post(baseURL + '/auth/refresh', {}, { headers: sessionHeaders(saCookies) });
  if (!refreshed.data.accessToken || refreshed.data.refreshToken) {
    throw new Error('Cookie refresh must rotate the access token without returning the refresh token');
  }
  const saToken = refreshed.data.accessToken;

  console.log('[Test] 2. Super Admin creating a Political Party and Party Admin...');
  const randomSuffix = Math.floor(Math.random() * 100000);
  const partyRes = await axios.post(
    baseURL + '/admin/parties',
    {
      code: 'TEST-' + randomSuffix,
      name: 'Test Justice Party ' + randomSuffix,
      adminFullName: 'Tariq Mehmood',
      adminEmail: 'tariq_' + randomSuffix + '@testparty.pk',
    },
    { headers: { Authorization: 'Bearer ' + saToken } },
  );
  console.log(' -> Party & Party Admin created:', partyRes.data.organization.code, partyRes.data.partyAdmin.email);
  const partyId = partyRes.data.organization.id;
  await forceActivateUser(prisma, partyRes.data.partyAdmin.id, 'Password123!Secure');

  console.log('[Test] 3. Public candidate self-registration is closed...');
  const elections = await axios.get(baseURL + '/auth/registration-elections');
  const contest = await prisma.electionContest.findFirst({
    where: { constituency: { electionId: elections.data[0].id, code: 'NA-118' } },
    include: { constituency: true },
  }) || await prisma.electionContest.findFirst({
    where: { constituency: { electionId: elections.data[0].id } },
    include: { constituency: true },
  });
  if (!contest) {
    throw new Error('No contest found for the registration election.');
  }
  const publicReg = await axios.post(
    baseURL + '/auth/register-candidate',
    {
      fullName: 'Dr. Yasmin Rashid',
      email: 'yasmin_' + randomSuffix + '@test.pk',
      phone: '0300' + randomSuffix.toString().padStart(7, '0'),
      password: 'CandidatePass123!Secure',
      organizationId: partyId,
      requestedElectionId: contest.constituency.electionId,
      requestedConstituencyCode: contest.constituency.code,
    },
    { validateStatus: () => true },
  );
  if (publicReg.status !== 410) {
    throw new Error('Expected 410 Gone for public candidate registration, got ' + publicReg.status);
  }
  console.log(' -> Public candidate registration rejected:', publicReg.status);

  console.log('[Test] 4. Party Admin logs in...');
  const paRes = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: 'tariq_' + randomSuffix + '@testparty.pk',
    password: 'Password123!Secure',
  });
  console.log(' -> Party Admin logged in:', paRes.data.user.role, paRes.data.user.organizationId);
  const paToken = paRes.data.accessToken;

  console.log('[Test] 5-7. Party Admin creates candidate (official onboarding)...');
  const candEmail = 'yasmin_' + randomSuffix + '@test.pk';
  const created = await axios.post(
    baseURL + '/party/candidates',
    {
      fullName: 'Dr. Yasmin Rashid',
      email: candEmail,
      electionId: contest.constituency.electionId,
      contestId: contest.id,
    },
    { headers: { Authorization: 'Bearer ' + paToken }, validateStatus: () => true },
  );
  if (created.status >= 400) {
    throw new Error('Party Admin candidate create failed: ' + JSON.stringify(created.data));
  }
  const candidateUserId = created.data.candidate.userId as string;
  const knownPassword = 'CandidatePass123!Secure';
  await prisma.temporaryCredential.updateMany({
    where: { userId: candidateUserId, replacedAt: null, invalidatedAt: null },
    data: { replacedAt: new Date(), challengeSid: null },
  });
  await prisma.user.update({
    where: { id: candidateUserId },
    data: { passwordHash: await argon2.hash(knownPassword), status: 'ACTIVE', refreshTokenHash: null },
  });
  console.log(' -> Candidate created by Party Admin');

  console.log('[Test] 8. Candidate logs in...');
  const candLogin = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: candEmail,
    password: knownPassword,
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
        fullAddress: 'Civic Centre, Model Town', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
  }

  const inviteRes = await axios.post(
    baseURL + '/agents/invite',
    {
      emailOrPhone: 'agent_' + randomSuffix + '@polling.pk',
      phone: '03001234567',
      pollingStationId: station.id,
      contestId: contest.id,
    },
    { headers: { Authorization: 'Bearer ' + candToken } },
  );
  console.log(' -> Agent invitation issued.');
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
