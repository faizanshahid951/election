import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';
import { generateTemporaryPassword } from '../src/auth/temp-password';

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

async function startFlaggedServer(port: string, extra: Record<string, string>) {
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, ...extra },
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
  await waitForHealth(defaultBase);
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-8);
  const mailbox = process.env.RESEND_TEST_TO?.trim();

  console.log('[Test] Feature flag disabled: party create must be forbidden');
  const unflagged = await startFlaggedServer('3016', {
    SUPER_ADMIN_CREATE_PARTY: 'false',
    PARTY_ADMIN_CREATE_CANDIDATE: 'true',
  });
  try {
    const sa = await login(unflagged.baseURL, saEmail, saPassword);
    const denied = await axios.post(
      `${unflagged.baseURL}/admin/parties`,
      {
        code: `NF${suffix}`,
        name: `No Flag Party ${suffix}`,
        adminFullName: 'No Flag Admin',
        adminEmail: `nf_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` }, validateStatus: () => true },
    );
    if (denied.status !== 403) throw new Error(`Expected 403, got ${denied.status}`);
    console.log('[PASS] POST /admin/parties forbidden while SUPER_ADMIN_CREATE_PARTY is not true');
  } finally {
    await stopServer(unflagged.child);
  }

  const flagged = await startFlaggedServer('3017', {
    SUPER_ADMIN_CREATE_PARTY: 'true',
    PARTY_ADMIN_CREATE_CANDIDATE: 'true',
  });
  try {
    const sa = await login(flagged.baseURL, saEmail, saPassword);
    const adminEmail = mailbox?.includes('@') ? mailbox.replace('@', `+pa${suffix}@`) : `pa_on_${suffix}@party.pk`;
    console.log('[Test] Super Admin creates party + INVITED Party Admin');
    const created = await axios.post(
      `${flagged.baseURL}/admin/parties`,
      {
        code: `ONP${suffix}`,
        name: `Onboard Party ${suffix}`,
        adminFullName: 'Onboard Party Admin',
        adminEmail: adminEmail.toLowerCase(),
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    if (created.data.partyAdmin?.password || created.data.adminPassword || created.data.temporaryPassword) {
      throw new Error('Create response leaked a password');
    }
    if (JSON.stringify(created.data).toLowerCase().includes('temporaryPassword'.toLowerCase())) {
      throw new Error('Response mentioned temporary password');
    }
    if (created.data.partyAdmin.status !== 'INVITED') throw new Error('Expected INVITED admin');
    if (!created.data.partyAdmin.username) throw new Error('Expected username');
    const welcomeAudit = await prisma.auditLog.findFirst({
      where: { entityId: created.data.partyAdmin.id, action: 'PARTY_ADMIN_WELCOME_EMAIL' },
      orderBy: { createdAt: 'desc' },
    });
    const delivered = (welcomeAudit?.metadata as { delivered?: boolean } | null)?.delivered;
    if (delivered !== true) throw new Error('Welcome email was not delivered');
    console.log('[PASS] Party created, admin INVITED, welcome delivered');

    const listing = await axios.get(`${flagged.baseURL}/admin/parties`, {
      headers: { Authorization: `Bearer ${sa.accessToken}` },
    });
    const row = listing.data.find((p: { id: string }) => p.id === created.data.organization.id);
    if (!row?.partyAdmin?.username) throw new Error('GET /admin/parties missing partyAdmin');
    if (row.partyAdmin.status !== 'INVITED') throw new Error('Listing should show INVITED admin');
    console.log('[PASS] Parties listing includes admin setup status');

    const publicReg = await axios.post(
      `${flagged.baseURL}/auth/register-party-admin`,
      {
        fullName: 'Public PA',
        email: `pub_pa_${suffix}@example.com`,
        phone: `0333${suffix}`,
        password: 'PublicParty123!',
        partyCode: `PP${suffix}`,
        partyName: `Public Party ${suffix}`,
      },
      { validateStatus: () => true },
    );
    if (publicReg.status !== 410) throw new Error(`Expected 410, got ${publicReg.status}`);
    console.log('[PASS] Public Party Admin registration 410');

    const knownTemp = generateTemporaryPassword();
    const knownHash = await argon2.hash(knownTemp);
    await prisma.user.update({ where: { id: created.data.partyAdmin.id }, data: { passwordHash: knownHash } });
    await prisma.temporaryCredential.updateMany({
      where: { userId: created.data.partyAdmin.id, replacedAt: null, invalidatedAt: null },
      data: { passwordHash: knownHash, consumedAt: null, challengeSid: null },
    });
    const setup = await login(flagged.baseURL, created.data.partyAdmin.username, knownTemp);
    if (!setup.setupToken) throw new Error('Temp login must force setup');
    const nextPassword = `PaNew${suffix}!9x`;
    const changed = await axios.post(
      `${flagged.baseURL}/auth/change-password`,
      { password: nextPassword, confirmPassword: nextPassword },
      { headers: { Authorization: `Bearer ${setup.setupToken}` } },
    );
    if (changed.data.user.status !== 'ACTIVE') throw new Error('Admin should be ACTIVE after setup');
    const ops = await axios.get(`${flagged.baseURL}/party/dashboard`, {
      headers: { Authorization: `Bearer ${changed.data.accessToken}` },
    });
    if (!ops.data) throw new Error('Party Admin operational dashboard failed');
    console.log('[PASS] Party Admin first-login then operational dashboard');

    const dup = await axios.post(
      `${flagged.baseURL}/admin/parties`,
      {
        code: `ONP${suffix}`,
        name: `Onboard Party Dup ${suffix}`,
        adminFullName: 'Dup Admin',
        adminEmail: `dup_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` }, validateStatus: () => true },
    );
    if (dup.status !== 409) throw new Error(`Expected 409 duplicate party, got ${dup.status}`);
    console.log('[PASS] Duplicate party code rejected');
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
