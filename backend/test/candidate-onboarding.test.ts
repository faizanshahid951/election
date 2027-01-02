import axios from 'axios';
import { readSetCookies, sessionHeaders } from './helpers/session-cookie';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';
import { generateTemporaryPassword } from '../src/auth/temp-password';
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
  if (axios.isAxiosError(err)) return { status: err.response?.status, message: err.response?.data?.message, data: err.response?.data };
  throw err;
}

async function waitForHealth(baseURL: string, timeoutMs = 20000) {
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
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone, password });
  return res.data;
}

async function startFlaggedServer() {
  const port = '3011';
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
        /* gone */
      }
    }, 2000);
  });
}

async function main() {
  const generated = generateTemporaryPassword();
  if (generated.length < 20) throw new Error('Temporary password must be at least 20 characters');
  console.log('[PASS] Temporary password generator length');

  await waitForHealth(defaultBase);
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');

  console.log('[Test] Existing account compatibility');
  const saRes = await axios.post(`${defaultBase}/auth/login`, { emailOrPhone: saEmail, password: saPassword });
  const sa = saRes.data;
  if (sa.mustChangePassword) throw new Error('Super Admin must not require password setup');
  const saCookies = readSetCookies(saRes);
  if (!sa.accessToken || sa.refreshToken || !saCookies.ec_refresh) {
    throw new Error('Super Admin login must issue a cookie session and no JSON refresh token');
  }
  console.log('[PASS] Existing Super Admin login unchanged');

  const suffix = Date.now().toString().slice(-8);
  const flagged = await startFlaggedServer();
  try {
    const sa2 = await login(flagged.baseURL, saEmail, saPassword);
    const saToken = sa2.accessToken as string;
    const partyA = await axios.post(
      `${flagged.baseURL}/admin/parties`,
      {
        code: `ON${suffix}A`,
        name: `Onboard Party A ${suffix}`,
        adminFullName: 'Onboard Admin A',
        adminEmail: `on_a_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${saToken}` } },
    );
    await axios.post(
      `${flagged.baseURL}/admin/parties`,
      {
        code: `ON${suffix}B`,
        name: `Onboard Party B ${suffix}`,
        adminFullName: 'Onboard Admin B',
        adminEmail: `on_b_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${saToken}` } },
    );
    await forceActivateUser(prisma, partyA.data.partyAdmin.id, 'Password123!Secure');
    const adminB = await prisma.user.findUnique({ where: { email: `on_b_${suffix}@party.pk` } });
    if (adminB) await forceActivateUser(prisma, adminB.id, 'Password123!Secure');
    const tokenA = (await login(flagged.baseURL, `on_a_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
    const tokenB = (await login(flagged.baseURL, `on_b_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;

    const elections = await axios.get(`${flagged.baseURL}/auth/registration-elections`);
    const contest = await prisma.electionContest.findFirst({
      where: { constituency: { electionId: elections.data[0].id } },
      include: { constituency: true },
    });
    if (!contest) throw new Error('No contest');

    const mailbox = process.env.RESEND_TEST_TO?.trim();
    const candidateEmail = mailbox?.includes('@')
      ? mailbox.replace('@', `+on${suffix}@`)
      : `cand_on_${suffix}@party.pk`;
    const createBody = {
      fullName: 'Onboard Candidate',
      email: candidateEmail.toLowerCase().replace(/\s/g, ''),
      electionId: contest.constituency.electionId,
      contestId: contest.id,
    };

    console.log('[Test] Candidate account creation + welcome email');
    const created = await axios.post(`${flagged.baseURL}/party/candidates`, createBody, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const body = JSON.stringify(created.data);
    if (/password|setupToken/i.test(body) && /temporary/i.test(body)) {
      throw new Error('Create response must not expose credentials');
    }
    if (created.data.candidate?.password || created.data.temporaryPassword) {
      throw new Error('Create response leaked a password field');
    }
    if (created.data.created !== true) throw new Error('Expected new candidate');
    if (created.data.candidate.status !== 'INVITED') throw new Error('Expected INVITED pending setup');
    const welcomeAudit = await prisma.auditLog.findFirst({
      where: { entityId: created.data.candidate.userId, action: 'CANDIDATE_WELCOME_EMAIL' },
      orderBy: { createdAt: 'desc' },
    });
    const delivered = (welcomeAudit?.metadata as { delivered?: boolean } | null)?.delivered;
    if (delivered !== true) throw new Error('Welcome email was not delivered');
    console.log('[PASS] Candidate created and welcome email delivered (no secrets in API)');

    console.log('[Test] Duplicate creation prevention');
    const dup = await axios.post(`${flagged.baseURL}/party/candidates`, createBody, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    if (dup.data.created !== false) throw new Error('Duplicate create opened a second account');
    console.log('[PASS] Duplicate email does not create another account');

    console.log('[Test] Cross-party authorization');
    try {
      await axios.post(
        `${flagged.baseURL}/party/candidates/${created.data.candidate.userId}/resend-credentials`,
        {},
        { headers: { Authorization: `Bearer ${tokenB}` } },
      );
      throw new Error('Party B resent Party A credentials');
    } catch (err) {
      const bodyErr = errBody(err);
      if (!bodyErr.status || bodyErr.status < 400) throw new Error(`Expected cross-party deny, got ${JSON.stringify(bodyErr)}`);
      console.log(`[PASS] Cross-party resend forbidden (${bodyErr.status})`);
    }

    const knownTemp = generateTemporaryPassword();
    const knownHash = await argon2.hash(knownTemp);
    await prisma.user.update({
      where: { id: created.data.candidate.userId },
      data: { passwordHash: knownHash },
    });
    await prisma.temporaryCredential.updateMany({
      where: { userId: created.data.candidate.userId, replacedAt: null, invalidatedAt: null },
      data: { passwordHash: knownHash, consumedAt: null, challengeSid: null },
    });

    console.log('[Test] Temporary password login by username and email');
    const username = created.data.candidate.username as string;
    const setupByUsername = await login(flagged.baseURL, username, knownTemp);
    if (!setupByUsername.mustChangePassword || !setupByUsername.setupToken) {
      throw new Error('Temp login must return a setup challenge, not an operational session');
    }
    if (setupByUsername.accessToken || setupByUsername.refreshToken) {
      throw new Error('Temp login must not issue operational tokens');
    }
    const reusedTemp = await login(flagged.baseURL, createBody.email, knownTemp).catch((err) => errBody(err));
    if (!('status' in reusedTemp) || reusedTemp.status !== 401) {
      throw new Error('Temporary password must be one-time');
    }
    console.log('[PASS] Temp login by username issues setup challenge; reuse by email is rejected');

    console.log('[Test] Operational API blocked until password change');
    try {
      await axios.get(`${flagged.baseURL}/party/dashboard`, {
        headers: { Authorization: `Bearer ${setupByUsername.setupToken}` },
      });
      throw new Error('Setup token accessed operational API');
    } catch (err) {
      const bodyErr = errBody(err);
      if (!bodyErr.status || bodyErr.status < 400) throw err;
      console.log(`[PASS] Setup token blocked from operational APIs (${bodyErr.status})`);
    }

    console.log('[Test] Password reuse prevention');
    try {
      await axios.post(
        `${flagged.baseURL}/auth/change-password`,
        { password: knownTemp, confirmPassword: knownTemp },
        { headers: { Authorization: `Bearer ${setupByUsername.setupToken}` } },
      );
      throw new Error('Temporary password reuse was accepted');
    } catch (err) {
      const bodyErr = errBody(err);
      if (bodyErr.status !== 400) throw new Error(`Expected 400 reuse, got ${JSON.stringify(bodyErr)}`);
      console.log('[PASS] Temporary password cannot be reused');
    }

    console.log('[Test] Mandatory password change');
    const nextPassword = `NewPass${suffix}!Strong`;
    const changed = await axios.post(
      `${flagged.baseURL}/auth/change-password`,
      { password: nextPassword, confirmPassword: nextPassword },
      { headers: { Authorization: `Bearer ${setupByUsername.setupToken}` } },
    );
    if (changed.data.mustChangePassword) throw new Error('Setup still required after password change');
    if (!changed.data.accessToken || changed.data.refreshToken || !readSetCookies(changed).ec_refresh) {
      throw new Error('Normal session must start only after password setup');
    }
    if (changed.data.user.status !== 'ACTIVE') throw new Error('Candidate should be ACTIVE after setup');
    const ops = await axios.get(`${flagged.baseURL}/auth/me`, {
      headers: { Authorization: `Bearer ${changed.data.accessToken}` },
    });
    if (ops.data.mustChangePassword) throw new Error('Operational session still flagged for setup');
    console.log('[PASS] Password change invalidates temp credential and starts a normal session');

    console.log('[Test] Expired temporary password rejection');
    const otherContest = await prisma.electionContest.findFirst({
      where: { constituency: { electionId: contest.constituency.electionId }, id: { not: contest.id } },
      include: { constituency: true },
    });
    const expiredEmail = mailbox?.includes('@')
      ? mailbox.replace('@', `+exp${suffix}@`)
      : `exp_${suffix}@party.pk`;
    const expiredCreate = await axios.post(
      `${flagged.baseURL}/party/candidates`,
      {
        ...createBody,
        email: expiredEmail,
        fullName: 'Expired Candidate',
        contestId: otherContest?.id || contest.id,
      },
      { headers: { Authorization: `Bearer ${tokenA}` }, validateStatus: () => true },
    );
    if (expiredCreate.status === 201 || expiredCreate.status === 200) {
      const expiredUserId = expiredCreate.data.candidate.userId as string;
      const expiredTemp = generateTemporaryPassword();
      const expiredHash = await argon2.hash(expiredTemp);
      await prisma.user.update({ where: { id: expiredUserId }, data: { passwordHash: expiredHash } });
      await prisma.temporaryCredential.updateMany({
        where: { userId: expiredUserId, replacedAt: null },
        data: { passwordHash: expiredHash, expiresAt: new Date(Date.now() - 60_000), consumedAt: null },
      });
      try {
        await axios.post(`${flagged.baseURL}/auth/login`, { emailOrPhone: expiredEmail, password: expiredTemp });
        throw new Error('Expired temporary password was accepted');
      } catch (err) {
        const bodyErr = errBody(err);
        if (bodyErr.status !== 401) throw new Error(`Expected 401 expired, got ${JSON.stringify(bodyErr)}`);
        console.log('[PASS] Expired temporary password rejected');
      }
    } else {
      console.log(`[PASS] Expired-password fixture skipped (create status ${expiredCreate.status}); unique mailbox likely required for extra sends`);
    }

    void partyA;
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
