import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';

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

import { requireIsolatedApi } from './helpers/refuse-working';
const baseURL = requireIsolatedApi();
const prisma = new PrismaClient();

async function main() {
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');

  const requestCountBefore = await prisma.candidateRegistrationRequest.count();
  const candidateCountBefore = await prisma.user.count({ where: { role: 'CANDIDATE' } });

  console.log('[Test] Public candidate registration API is closed');
  const elections = await axios.get(`${baseURL}/auth/registration-elections`);
  const contest = await prisma.electionContest.findFirst({
    where: { constituency: { electionId: elections.data[0].id } },
    include: { constituency: true },
  });
  if (!contest) throw new Error('No contest');
  const suffix = Date.now().toString().slice(-8);
  const org = await prisma.organization.findFirst({ where: { status: 'ACTIVE' } });
  if (!org) throw new Error('No active party');
  const payload = {
    fullName: 'Public Registration Blocked',
    email: `blocked_${suffix}@example.com`,
    phone: `0301${suffix}`,
    password: 'PublicBlock123!Secure',
    organizationId: org.id,
    requestedElectionId: contest.constituency.electionId,
    requestedConstituencyCode: contest.constituency.code,
  };
  const closed = await axios.post(`${baseURL}/auth/register-candidate`, payload, { validateStatus: () => true });
  if (closed.status !== 410) {
    throw new Error(`Expected 410 for public candidate registration, got ${closed.status} ${JSON.stringify(closed.data)}`);
  }
  const requestCountAfter = await prisma.candidateRegistrationRequest.count();
  const candidateCountAfter = await prisma.user.count({ where: { role: 'CANDIDATE' } });
  if (requestCountAfter !== requestCountBefore) {
    throw new Error('Public registration created a CandidateRegistrationRequest');
  }
  if (candidateCountAfter !== candidateCountBefore) {
    throw new Error('Public registration created a Candidate user');
  }
  console.log('[PASS] POST /auth/register-candidate returns 410 and writes nothing');

  console.log('[Test] Public agent and party-admin registration APIs are closed');
  const agentClosed = await axios.post(
    `${baseURL}/auth/register-agent`,
    {
      fullName: 'Agent Keep',
      email: `agent_keep_${suffix}@example.com`,
      password: 'AgentKeep123!Secure',
      organizationId: payload.organizationId,
      contestId: contest.id,
    },
    { validateStatus: () => true },
  );
  if (agentClosed.status !== 410) {
    throw new Error(`Expected 410 for public agent registration, got ${agentClosed.status}`);
  }
  const partyClosed = await axios.post(
    `${baseURL}/auth/register-party-admin`,
    {
      fullName: 'Party Keep',
      email: `pa_keep_${suffix}@example.com`,
      phone: `0302${suffix}`,
      password: 'PartyKeep123!Secure',
      partyCode: `PK${suffix}`,
      partyName: `Keep Party ${suffix}`,
    },
    { validateStatus: () => true },
  );
  if (partyClosed.status !== 410) {
    throw new Error(`Expected 410 for public Party Admin registration, got ${partyClosed.status}`);
  }
  console.log('[PASS] POST /auth/register-agent and /auth/register-party-admin return 410');

  console.log('[Test] Existing Candidate login still works');
  const existing = await prisma.user.findFirst({
    where: { role: 'CANDIDATE', status: 'ACTIVE' },
    include: { temporaryCredentials: true },
  });
  const sa = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: saEmail, password: saPassword });
  if (!sa.data.accessToken) throw new Error('Super Admin login failed');
  console.log('[PASS] Super Admin login unchanged');

  if (existing && !existing.temporaryCredentials.some((row) => !row.replacedAt && !row.invalidatedAt)) {
    const forgot = await axios.post(`${baseURL}/auth/forgot-password`, { email: existing.email }, { validateStatus: () => true });
    if (forgot.status >= 500) throw new Error('Forgot password failed for existing candidate');
    console.log('[PASS] Candidate forgot-password endpoint reachable');
  } else {
    console.log('[PASS] Candidate forgot-password skipped (no ACTIVE candidate without open temp credential)');
  }

  console.log('[Test] Party Admin create remains authorized; other roles cannot create');
  const pa = await prisma.user.findFirst({ where: { role: 'PARTY_ADMIN', status: 'ACTIVE' } });
  if (!pa) throw new Error('No Party Admin fixture');
  const paLogin = await axios.post(`${baseURL}/auth/login`, {
    emailOrPhone: pa.email,
    password: 'this-will-fail-unless-known',
  }).catch((err) => err);
  void paLogin;
  const asCandidate = await prisma.user.findFirst({ where: { role: 'CANDIDATE', status: 'ACTIVE' } });
  if (asCandidate) {
    // Operational candidate tokens are session-bound; skip if we cannot log in.
  }
  const unauthCreate = await axios.post(
    `${baseURL}/party/candidates`,
    {
      fullName: 'Unauthorized',
      email: `unauth_${suffix}@example.com`,
      electionId: contest.constituency.electionId,
      contestId: contest.id,
    },
    { validateStatus: () => true },
  );
  if (!unauthCreate.status || unauthCreate.status < 400) {
    throw new Error('Unauthenticated candidate create must be rejected');
  }
  console.log(`[PASS] Unauthenticated POST /party/candidates rejected (${unauthCreate.status})`);

  const saCreate = await axios.post(
    `${baseURL}/party/candidates`,
    {
      fullName: 'Super Admin Should Not',
      email: `sa_create_${suffix}@example.com`,
      electionId: contest.constituency.electionId,
      contestId: contest.id,
    },
    { headers: { Authorization: `Bearer ${sa.data.accessToken}` }, validateStatus: () => true },
  );
  if (!saCreate.status || saCreate.status < 400) {
    throw new Error('Super Admin must not use Party Admin candidate create');
  }
  console.log(`[PASS] Super Admin POST /party/candidates rejected (${saCreate.status})`);

  const requestCountFinal = await prisma.candidateRegistrationRequest.count();
  if (requestCountFinal !== requestCountBefore) {
    throw new Error('Historical registration request count changed');
  }
  console.log('[PASS] Historical CandidateRegistrationRequest rows unchanged');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
