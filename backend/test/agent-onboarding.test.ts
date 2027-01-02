import axios from 'axios';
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

async function startFlaggedServer(extra: Record<string, string>) {
  const port = extra.PORT || '3014';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, ...extra },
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

  const sa = await login(defaultBase, saEmail, saPassword);
  const party = await axios.post(
    `${defaultBase}/admin/parties`,
    {
      code: `AG${suffix}`,
      name: `Agent Party ${suffix}`,
      adminFullName: 'Agent Party Admin',
      adminEmail: `ag_pa_${suffix}@party.pk`,
    },
    { headers: { Authorization: `Bearer ${sa.accessToken}` } },
  );
  await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
  const paToken = (await login(defaultBase, `ag_pa_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
  const elections = await axios.get(`${defaultBase}/auth/registration-elections`);
  const contest = await prisma.electionContest.findFirst({
    where: { constituency: { electionId: elections.data[0].id } },
    include: { constituency: true },
  });
  if (!contest) throw new Error('No contest');
  let station = await prisma.pollingStation.findFirst({ where: { constituencyId: contest.constituencyId } });
  if (!station) {
    station = await prisma.pollingStation.create({
      data: {
        constituencyId: contest.constituencyId,
        stationNumber: `A${suffix.slice(-3)}`,
        name: 'Agent Test Station',
        province: 'Punjab',
        district: 'Lahore',
        area: 'Test',
        fullAddress: 'Test', registeredVoters: 10000,
        isSynthetic: true,
      },
    });
  }
  const candEmail = mailbox?.includes('@') ? mailbox.replace('@', `+agc${suffix}@`) : `agc_${suffix}@party.pk`;
  const cand = await axios.post(
    `${defaultBase}/party/candidates`,
    {
      fullName: 'Agent Owner Candidate',
      email: candEmail.toLowerCase(),
      electionId: contest.constituency.electionId,
      contestId: contest.id,
    },
    { headers: { Authorization: `Bearer ${paToken}` } },
  );
  await forceActivateUser(prisma, cand.data.candidate.userId, 'CandidatePass123!Secure');
  const candToken = (await login(defaultBase, candEmail.toLowerCase(), 'CandidatePass123!Secure')).accessToken as string;

  console.log('[Test] Feature flag disabled: agent create must be forbidden');
  const unflagged = await startFlaggedServer({
    PORT: '3015',
    CANDIDATE_CREATE_AGENT: 'false',
    PARTY_ADMIN_CREATE_CANDIDATE: 'true',
    SUPER_ADMIN_CREATE_PARTY: 'true',
  });
  try {
    const cand2 = await login(unflagged.baseURL, candEmail.toLowerCase(), 'CandidatePass123!Secure');
    const denied = await axios.post(
      `${unflagged.baseURL}/agents`,
      {
        fullName: 'Blocked Agent',
        email: `blocked_ag_${suffix}@party.pk`,
        phone: '03001234567',
        pollingStationId: station.id,
      },
      { headers: { Authorization: `Bearer ${cand2.accessToken}` }, validateStatus: () => true },
    );
    if (denied.status !== 403) throw new Error(`Expected 403, got ${denied.status}`);
    console.log('[PASS] POST /agents forbidden while CANDIDATE_CREATE_AGENT is not true');
  } finally {
    await stopServer(unflagged.child);
  }

  const flagged = await startFlaggedServer({
    PORT: '3014',
    CANDIDATE_CREATE_AGENT: 'true',
    PARTY_ADMIN_CREATE_CANDIDATE: 'true',
    SUPER_ADMIN_CREATE_PARTY: 'true',
  });
  try {
    const candTok = (await login(flagged.baseURL, candEmail.toLowerCase(), 'CandidatePass123!Secure')).accessToken as string;
    const agentEmail = mailbox?.includes('@') ? mailbox.replace('@', `+aga${suffix}@`) : `aga_${suffix}@party.pk`;
    console.log('[Test] Candidate creates agent (INVITED, no password in response)');
    const created = await axios.post(
      `${flagged.baseURL}/agents`,
      {
        fullName: 'Onboard Agent',
        email: agentEmail.toLowerCase(),
        phone: '03001234567',
        pollingStationId: station.id,
      },
      { headers: { Authorization: `Bearer ${candTok}` } },
    );
    const body = JSON.stringify(created.data);
    if (created.data.agent?.password || created.data.temporaryPassword || created.data.invitationToken) {
      throw new Error('Create response leaked credentials');
    }
    if (/temporaryPassword|invitationToken/i.test(body)) throw new Error('Response mentioned secrets');
    if (created.data.agent.status !== 'INVITED') throw new Error('Expected INVITED');
    if (!created.data.agent.username) throw new Error('Expected username');
    const welcomeAudit = await prisma.auditLog.findFirst({
      where: { entityId: created.data.agent.userId, action: 'POLLING_AGENT_WELCOME_EMAIL' },
      orderBy: { createdAt: 'desc' },
    });
    const delivered = (welcomeAudit?.metadata as { delivered?: boolean } | null)?.delivered;
    if (delivered !== true) throw new Error('Welcome email was not delivered');
    console.log('[PASS] Agent created and welcome email delivered');

    const dup = await axios.post(
      `${flagged.baseURL}/agents`,
      {
        fullName: 'Onboard Agent Dup',
        email: agentEmail.toLowerCase(),
        phone: '03009876543',
        pollingStationId: station.id,
      },
      { headers: { Authorization: `Bearer ${candTok}` }, validateStatus: () => true },
    );
    if (dup.status !== 409) throw new Error(`Expected 409 duplicate, got ${dup.status}`);
    console.log('[PASS] Duplicate email rejected');

    const publicReg = await axios.post(
      `${flagged.baseURL}/auth/register-agent`,
      {
        fullName: 'Public Agent',
        email: `pub_ag_${suffix}@example.com`,
        password: 'PublicAgent123!',
        organizationId: party.data.organization.id,
        contestId: contest.id,
      },
      { validateStatus: () => true },
    );
    if (publicReg.status !== 410) throw new Error(`Expected 410, got ${publicReg.status}`);
    console.log('[PASS] Public agent registration 410');

    const knownTemp = generateTemporaryPassword();
    const knownHash = await argon2.hash(knownTemp);
    await prisma.user.update({ where: { id: created.data.agent.userId }, data: { passwordHash: knownHash } });
    await prisma.temporaryCredential.updateMany({
      where: { userId: created.data.agent.userId, replacedAt: null, invalidatedAt: null },
      data: { passwordHash: knownHash, consumedAt: null, challengeSid: null },
    });
    const setup = await login(flagged.baseURL, created.data.agent.username, knownTemp);
    if (!setup.mustChangePassword || !setup.setupToken) throw new Error('Temp login must force setup');
    const blocked = await axios.get(`${flagged.baseURL}/agents/my-station`, {
      headers: { Authorization: `Bearer ${setup.setupToken}` },
      validateStatus: () => true,
    });
    if (blocked.status < 400) throw new Error('Setup token used operational API');
    console.log('[PASS] Setup token blocked from /agents/my-station');

    const nextPassword = `AgentNew${suffix}!9`;
    const changed = await axios.post(
      `${flagged.baseURL}/auth/change-password`,
      { password: nextPassword, confirmPassword: nextPassword },
      { headers: { Authorization: `Bearer ${setup.setupToken}` } },
    );
    if (!changed.data.accessToken) throw new Error('Expected operational session');
    const mine = await axios.get(`${flagged.baseURL}/agents/my-station`, {
      headers: { Authorization: `Bearer ${changed.data.accessToken}` },
    });
    if (!mine.data.pollingStation) throw new Error('Assigned station missing after setup');
    console.log('[PASS] Agent first-login and my-station after setup');

    void candToken;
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
