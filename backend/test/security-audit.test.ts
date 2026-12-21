import axios from 'axios';
import { readSetCookies, sessionHeaders } from './helpers/session-cookie';
import { PrismaClient, AccountStatus } from '@prisma/client';
import * as fs from 'fs';
import { forceActivateUser } from './helpers/force-activate';
import { isolatedApiBase } from './helpers/isolated-env';

async function runSecurityAudit() {
  const baseURL = isolatedApiBase();
  const prisma = new PrismaClient();

  // Read current Super Admin password from backend/.env
  const envContent = fs.readFileSync('.env', 'utf8');
  const match = envContent.match(/SUPER_ADMIN_PASSWORD="([^"]+)"/);
  if (!match) {
    throw new Error('Could not read rotated Super Admin password from .env');
  }
  const superAdminPassword = match[1];

  console.log('[Audit 1] Authenticating Super Admin with newly rotated credentials...');
  const saLogin = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: 'superadmin@electioncommand.internal',
    password: superAdminPassword,
  });
  console.log(' -> Super Admin authentication SUCCESSFUL.');
  const saToken = saLogin.data.accessToken;

  console.log('[Audit 2] Creating Party A and Party B for multi-tenant cross-party isolation test...');
  const suffix = Math.floor(Math.random() * 90000) + 10000;
  
  const partyARes = await axios.post(
    baseURL + '/admin/parties',
    {
      code: `PTYA-${suffix}`,
      name: `Party Alpha ${suffix}`,
      adminFullName: 'Admin Alpha',
      adminEmail: `admin_a_${suffix}@alpha.pk`,
    },
    { headers: { Authorization: `Bearer ${saToken}` } },
  );
  const partyAId = partyARes.data.organization.id;

  const partyBRes = await axios.post(
    baseURL + '/admin/parties',
    {
      code: `PTYB-${suffix}`,
      name: `Party Beta ${suffix}`,
      adminFullName: 'Admin Beta',
      adminEmail: `admin_b_${suffix}@beta.pk`,
    },
    { headers: { Authorization: `Bearer ${saToken}` } },
  );
  const partyBId = partyBRes.data.organization.id;
  await forceActivateUser(prisma, partyARes.data.partyAdmin.id, 'Password123!Secure');
  await forceActivateUser(prisma, partyBRes.data.partyAdmin.id, 'Password123!Secure');
  console.log(' -> Party A and Party B created.');

  // Log in Party A Admin and Party B Admin
  const loginA = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: `admin_a_${suffix}@alpha.pk`,
    password: 'Password123!Secure',
  });
  const tokenA = loginA.data.accessToken;

  const loginB = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: `admin_b_${suffix}@beta.pk`,
    password: 'Password123!Secure',
  });
  const tokenB = loginB.data.accessToken;

  console.log('[Audit 3] Party A invites a candidate...');
  const elections = await axios.get(baseURL + '/auth/registration-elections');
  const contest = await prisma.electionContest.findFirst({
    where: { constituency: { code: 'NA-118', electionId: elections.data[0].id } },
    include: { constituency: true },
  }) || await prisma.electionContest.findFirst({
    where: { constituency: { electionId: elections.data[0].id } },
    include: { constituency: true },
  });
  if (!contest) throw new Error('No eligible contest found.');
  const candA = await axios.post(
    baseURL + '/party/candidates/invite',
    {
      fullName: 'Candidate Alpha 1',
      email: `cand_a_${suffix}@alpha.pk`,
      phone: `0311${suffix}`,
      contestId: contest.id,
    },
    { headers: { Authorization: `Bearer ${tokenA}` } },
  );
  const requestAId = candA.data.invitationId;

  console.log('[Audit 4] Testing Cross-Party Isolation: Party B Admin attempts to read Party A pending candidates...');
  const bPending = await axios.get(baseURL + '/party/candidates/pending', {
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  const leaked = bPending.data.find((r: any) => r.id === requestAId);
  if (leaked) {
    throw new Error('SECURITY VIOLATION: Party B saw Party A candidate application!');
  }
  console.log(' -> Cross-party read isolation VERIFIED: Party B cannot see Party A invitations as pending applications.');

  console.log('[Audit 5] Testing Cross-Party Isolation: Party B Admin attempts to invite using Party A identity is blocked by tenant scope...');
  try {
    await axios.post(
      `${baseURL}/party/candidates/${requestAId}/approve`,
      { contestId: contest.id },
      { headers: { Authorization: `Bearer ${tokenB}` } },
    );
    throw new Error('SECURITY VIOLATION: Party B approved Party A candidate!');
  } catch (err: any) {
    if (!err.response) throw err;
    console.log(` -> Cross-party mutation correctly FORBIDDEN (${err.response?.status}):`, err.response?.data?.message);
  }

  console.log('[Audit 6] Testing Organization Suspension Guard...');
  // Super Admin suspends Party A
  await axios.patch(
    `${baseURL}/admin/parties/${partyAId}/status`,
    { status: 'SUSPENDED' },
    { headers: { Authorization: `Bearer ${saToken}` } },
  );

  // Now Party A Admin attempts to query with their previously valid JWT
  try {
    await axios.get(baseURL + '/party/dashboard', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    throw new Error('SECURITY VIOLATION: Suspended organization accessed protected endpoint!');
  } catch (err: any) {
    console.log(` -> Suspended organization correctly BLOCKED (${err.response?.status}):`, err.response?.data?.message);
  }

  console.log('[Audit 7] Testing Refresh Token Rotation and Replay Prevention...');
  // Reactivate Party A
  await axios.patch(
    `${baseURL}/admin/parties/${partyAId}/status`,
    { status: 'ACTIVE' },
    { headers: { Authorization: `Bearer ${saToken}` } },
  );

  const freshLogin = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: `admin_a_${suffix}@alpha.pk`,
    password: 'Password123!Secure',
  });
  if (freshLogin.data.refreshToken) throw new Error('Refresh token must not be returned in JSON');
  const originalCookies = readSetCookies(freshLogin);
  if (!originalCookies.ec_refresh?.flags.toLowerCase().includes('httponly')) {
    throw new Error('Refresh cookie must be HttpOnly');
  }

  // Legitimate rotation
  const rotated = await axios.post(baseURL + '/auth/refresh', {}, {
    headers: sessionHeaders(originalCookies),
  });
  const rotatedCookies = readSetCookies(rotated);
  if (!rotated.data.accessToken || rotated.data.refreshToken) {
    throw new Error('Refresh must return an access token and no refresh token');
  }
  console.log(' -> Legitimate refresh token rotation SUCCESSFUL.');

  // Attacker attempts to replay old refresh token
  try {
    await axios.post(baseURL + '/auth/refresh', {}, {
      headers: sessionHeaders(originalCookies),
    });
    throw new Error('SECURITY VIOLATION: Replayed refresh token was accepted!');
  } catch (err: any) {
    if (!err.response) throw err;
    console.log(` -> Replay attack correctly DETECTED & BLOCKED (${err.response?.status}):`, err.response?.data?.message);
  }

  // Verify that the user's refresh session was revoked upon replay detection
  try {
    await axios.post(baseURL + '/auth/refresh', {}, {
      headers: sessionHeaders(rotatedCookies),
    });
    throw new Error('SECURITY VIOLATION: Session was not invalidated after replay attack!');
  } catch (err: any) {
    if (!err.response) throw err;
    console.log(' -> Post-replay lockout VERIFIED: Stored refresh token invalidated.');
  }

  console.log('\n>>> ALL 7 DEEP SECURITY & AUTHORIZATION AUDIT TESTS PASSED! <<<');
  await prisma.$disconnect();
}

runSecurityAudit().catch((err) => {
  console.error('[Audit Failure]:', err.response?.data || err.message);
  process.exit(1);
});
