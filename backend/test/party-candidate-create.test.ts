import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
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

import { requireIsolatedApi } from './helpers/refuse-working';
const defaultBase = requireIsolatedApi();
const prisma = new PrismaClient();

function errBody(err: unknown) {
  if (axios.isAxiosError(err)) return { status: err.response?.status, message: err.response?.data?.message };
  throw err;
}

async function login(baseURL: string, emailOrPhone: string, password: string) {
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone, password });
  return res.data.accessToken as string;
}

async function waitForHealth(baseURL: string, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await axios.get(`${baseURL}/health/ready`, { timeout: 1000 });
      if (res.status === 200) return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error(`API not ready at ${baseURL}`);
}

async function startFlaggedServer() {
  const port = '3010';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: port,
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
        /* already gone */
      }
    }, 2000);
  });
}

async function main() {
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');

  await waitForHealth(defaultBase);

  const saToken = await login(defaultBase, saEmail, saPassword);
  const suffix = Date.now().toString().slice(-8);

  const partyA = await axios.post(
    `${defaultBase}/admin/parties`,
    {
      code: `CA-${suffix}`,
      name: `Create Party A ${suffix}`,
      adminFullName: 'Admin Alpha',
      adminEmail: `ca_admin_a_${suffix}@party.pk`,
    },
    { headers: { Authorization: `Bearer ${saToken}` } },
  );
  const partyB = await axios.post(
    `${defaultBase}/admin/parties`,
    {
      code: `CB-${suffix}`,
      name: `Create Party B ${suffix}`,
      adminFullName: 'Admin Beta',
      adminEmail: `ca_admin_b_${suffix}@party.pk`,
    },
    { headers: { Authorization: `Bearer ${saToken}` } },
  );
  await forceActivateUser(prisma, partyA.data.partyAdmin.id, 'Password123!Secure');
  await forceActivateUser(prisma, partyB.data.partyAdmin.id, 'Password123!Secure');
  const tokenA = await login(defaultBase, `ca_admin_a_${suffix}@party.pk`, 'Password123!Secure');
  const elections = await axios.get(`${defaultBase}/auth/registration-elections`);
  const contest =
    (await prisma.electionContest.findFirst({
      where: { constituency: { electionId: elections.data[0].id } },
      include: { constituency: true },
    })) || null;
  if (!contest) throw new Error('No eligible contest found.');

  const createBody = {
    fullName: 'Nadia Candidate',
    email: `nadia_${suffix}@party.pk`,
    phone: `0321${suffix.slice(0, 7)}`,
    electionId: contest.constituency.electionId,
    contestId: contest.id,
    constituencyId: contest.constituency.id,
  };

  console.log('[Test] Feature flag disabled: create must be forbidden');
  try {
    await axios.post(`${defaultBase}/party/candidates`, createBody, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    throw new Error('Create succeeded while feature flag is disabled');
  } catch (err) {
    const body = errBody(err);
    if (body.status !== 403) throw new Error(`Expected 403, got ${JSON.stringify(body)}`);
    console.log('[PASS] POST /party/candidates forbidden while PARTY_ADMIN_CREATE_CANDIDATE is not true');
  }

  const flagged = await startFlaggedServer();
  try {
    const tokenA2 = await login(flagged.baseURL, `ca_admin_a_${suffix}@party.pk`, 'Password123!Secure');
    const tokenB2 = await login(flagged.baseURL, `ca_admin_b_${suffix}@party.pk`, 'Password123!Secure');

    console.log('[Test] Party Admin creates candidate (pending INVITED, unique username)');
    const created = await axios.post(`${flagged.baseURL}/party/candidates`, createBody, {
      headers: { Authorization: `Bearer ${tokenA2}`, 'Idempotency-Key': `create-${suffix}` },
    });
    if (created.data.created !== true) throw new Error('Expected created=true');
    if (created.data.candidate.status !== 'INVITED') throw new Error('Expected INVITED status');
    if (!created.data.candidate.username) throw new Error('Expected generated username');
    if (JSON.stringify(created.data).toLowerCase().includes('password')) {
      throw new Error('Response must not mention passwords');
    }
    console.log('[PASS] Candidate created pending credential delivery with username');

    console.log('[Test] Idempotent replay of the same create request');
    const replay = await axios.post(`${flagged.baseURL}/party/candidates`, createBody, {
      headers: { Authorization: `Bearer ${tokenA2}`, 'Idempotency-Key': `create-${suffix}` },
    });
    if (replay.data.candidate.userId !== created.data.candidate.userId) {
      throw new Error('Idempotent replay created a different user');
    }
    console.log('[PASS] Idempotency-Key replay returned the same candidate');

    console.log('[Test] Duplicate email cannot create a second account');
    const second = await axios.post(
      `${flagged.baseURL}/party/candidates`,
      { ...createBody, fullName: 'Nadia Duplicate' },
      { headers: { Authorization: `Bearer ${tokenA2}` } },
    );
    if (second.data.created !== false) throw new Error('Duplicate create must not open a second account');
    if (second.data.candidate.userId !== created.data.candidate.userId) {
      throw new Error('Duplicate email mapped to a different user');
    }
    const count = await prisma.user.count({ where: { email: createBody.email } });
    if (count !== 1) throw new Error(`Expected 1 user for email, found ${count}`);
    console.log('[PASS] Duplicate email did not create another user');

    console.log('[Test] Pending candidate cannot log in');
    try {
      await axios.post(`${flagged.baseURL}/auth/login`, {
        emailOrPhone: createBody.email,
        password: 'Password123!Secure',
      });
      throw new Error('INVITED candidate was allowed to log in');
    } catch (err) {
      const body = errBody(err);
      if (body.status !== 401) throw new Error(`Expected 401 for pending login, got ${JSON.stringify(body)}`);
      console.log('[PASS] INVITED candidate blocked from login');
    }

    console.log('[Test] Tenant isolation: Party B cannot create with Party A organizationId');
    try {
      await axios.post(
        `${flagged.baseURL}/party/candidates`,
        { ...createBody, email: `other_${suffix}@party.pk`, organizationId: partyA.data.organization.id },
        { headers: { Authorization: `Bearer ${tokenB2}` } },
      );
      throw new Error('Cross-tenant organizationId was accepted');
    } catch (err) {
      const body = errBody(err);
      if (!body.status || body.status < 400) throw new Error(`Expected client error, got ${JSON.stringify(body)}`);
      console.log(`[PASS] Cross-tenant organizationId rejected (${body.status})`);
    }

    console.log('[Test] Tenant isolation: Party B cannot assign Party A candidate');
    try {
      await axios.post(
        `${flagged.baseURL}/party/candidates/assign`,
        { email: createBody.email, electionId: createBody.electionId, contestId: contest.id },
        { headers: { Authorization: `Bearer ${tokenB2}` } },
      );
      throw new Error('Party B assigned Party A candidate');
    } catch (err) {
      const body = errBody(err);
      if (!body.status || ![403, 404].includes(body.status)) {
        throw new Error(`Expected 403/404, got ${JSON.stringify(body)}`);
      }
      console.log(`[PASS] Cross-party assign forbidden (${body.status})`);
    }

    console.log('[Test] One-role rule: cannot create candidate for a Party Admin email');
    try {
      await axios.post(
        `${flagged.baseURL}/party/candidates`,
        { ...createBody, email: `ca_admin_a_${suffix}@party.pk`, phone: undefined },
        { headers: { Authorization: `Bearer ${tokenA2}` } },
      );
      throw new Error('Party Admin email was converted into a candidate');
    } catch (err) {
      const body = errBody(err);
      if (body.status !== 409) throw new Error(`Expected 409 one-role conflict, got ${JSON.stringify(body)}`);
      console.log('[PASS] Existing non-candidate role blocked');
    }

    console.log('[Test] Assign existing eligible candidate without duplicating');
    const assigned = await axios.post(
      `${flagged.baseURL}/party/candidates/assign`,
      { email: createBody.email, electionId: createBody.electionId, contestId: contest.id },
      { headers: { Authorization: `Bearer ${tokenA2}` } },
    );
    if (assigned.data.created !== false) throw new Error('Assign must not create an account');
    if (assigned.data.candidate.userId !== created.data.candidate.userId) {
      throw new Error('Assign created or selected a different user');
    }
    console.log('[PASS] Assign existing candidate is idempotent and does not duplicate');

    const audits = await prisma.auditLog.findMany({
      where: {
        entityId: created.data.candidate.userId,
        action: { in: ['CANDIDATE_ACCOUNT_CREATED'] },
      },
    });
    if (!audits.length) throw new Error('Missing CANDIDATE_ACCOUNT_CREATED audit');
    console.log('[PASS] Candidate creation recorded in audit log');
    void partyB;
  } finally {
    await stopServer(flagged.child);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
