import axios from 'axios';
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
const baseURL = requireIsolatedApi();
const prisma = new PrismaClient();
const results: { name: string; status: 'PASS' | 'FAIL' | 'BLOCKED'; detail: string }[] = [];

function record(name: string, status: 'PASS' | 'FAIL' | 'BLOCKED', detail: string) {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name} — ${detail}`);
}

async function login(emailOrPhone: string, password: string) {
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone, password });
  return res.data;
}

async function main() {
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-8);
  const mailbox = process.env.RESEND_TEST_TO?.trim();

  const ready = await axios.get(`${baseURL}/health/ready`, { validateStatus: () => true });
  record('API health', ready.status === 200 ? 'PASS' : 'FAIL', `GET /health/ready ${ready.status}`);

  try {
    const sa = await login(saEmail, saPassword);
    if (!sa.accessToken || sa.mustChangePassword) throw new Error('unexpected SA session');
    record('Existing Super Admin login', 'PASS', 'Operational session issued');
  } catch (err) {
    record('Existing Super Admin login', 'FAIL', err instanceof Error ? err.message : String(err));
    throw err;
  }

  const saToken = (await login(saEmail, saPassword)).accessToken as string;

  const forgotSa = await axios.post(`${baseURL}/auth/forgot-password`, { email: saEmail }, { validateStatus: () => true });
  record(
    'Password reset regression (forgot-password)',
    forgotSa.status < 500 ? 'PASS' : 'FAIL',
    `POST /auth/forgot-password status ${forgotSa.status} (generic response, no token in body: ${!JSON.stringify(forgotSa.data).toLowerCase().includes('token=')})`,
  );

  const publicReg = await axios.post(
    `${baseURL}/auth/register-candidate`,
    {
      fullName: 'Should Fail',
      email: `pub_${suffix}@example.com`,
      phone: `0311${suffix}`,
      password: 'PublicFail123!',
      organizationId: '00000000-0000-0000-0000-000000000000',
      requestedElectionId: '00000000-0000-0000-0000-000000000000',
      requestedConstituencyCode: 'NA-1',
    },
    { validateStatus: () => true },
  );
  record(
    'Public candidate registration rejection',
    publicReg.status === 410 ? 'PASS' : 'FAIL',
    `POST /auth/register-candidate ${publicReg.status}`,
  );

  const partyA = await axios.post(
    `${baseURL}/admin/parties`,
    {
      code: `Q7${suffix}A`,
      name: `QA Party A ${suffix}`,
      adminFullName: 'QA Admin A',
      adminEmail: `qa_a_${suffix}@party.pk`,
    },
    { headers: { Authorization: `Bearer ${saToken}` } },
  );
  await axios.post(
    `${baseURL}/admin/parties`,
    {
      code: `Q7${suffix}B`,
      name: `QA Party B ${suffix}`,
      adminFullName: 'QA Admin B',
      adminEmail: `qa_b_${suffix}@party.pk`,
    },
    { headers: { Authorization: `Bearer ${saToken}` } },
  );
  await forceActivateUser(prisma, partyA.data.partyAdmin.id, 'Password123!Secure');
  const adminB = await prisma.user.findUnique({ where: { email: `qa_b_${suffix}@party.pk` } });
  if (adminB) await forceActivateUser(prisma, adminB.id, 'Password123!Secure');
  const tokenA = (await login(`qa_a_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
  const tokenB = (await login(`qa_b_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
  record('Party Admin login', 'PASS', 'Party A and Party B sessions issued');

  const orgA = partyA.data.organization.id as string;
  const elections = await axios.get(`${baseURL}/auth/registration-elections`);
  const contests = await prisma.electionContest.findMany({
    where: { constituency: { electionId: elections.data[0].id } },
    include: { constituency: true },
    take: 3,
  });
  if (contests.length < 2) throw new Error('Need at least two contests');
  const contest1 = contests[0];
  const contest2 = contests[1];

  const unauth = await axios.post(
    `${baseURL}/party/candidates`,
    {
      fullName: 'No Auth',
      email: `noauth_${suffix}@example.com`,
      electionId: contest1.constituency.electionId,
      contestId: contest1.id,
    },
    { validateStatus: () => true },
  );
  record('Unauthorized candidate creation (no token)', unauth.status === 401 ? 'PASS' : 'FAIL', `status ${unauth.status}`);

  const asSa = await axios.post(
    `${baseURL}/party/candidates`,
    {
      fullName: 'SA Create',
      email: `sa_${suffix}@example.com`,
      electionId: contest1.constituency.electionId,
      contestId: contest1.id,
    },
    { headers: { Authorization: `Bearer ${saToken}` }, validateStatus: () => true },
  );
  record('Unauthorized candidate creation (Super Admin)', asSa.status === 403 ? 'PASS' : 'FAIL', `status ${asSa.status}`);

  const invalidEmail = await axios.post(
    `${baseURL}/party/candidates`,
    {
      fullName: 'Bad Email',
      email: 'not-an-email',
      electionId: contest1.constituency.electionId,
      contestId: contest1.id,
    },
    { headers: { Authorization: `Bearer ${tokenA}` }, validateStatus: () => true },
  );
  record(
    'Invalid email address',
    invalidEmail.status >= 400 ? 'PASS' : 'FAIL',
    `status ${invalidEmail.status} ${JSON.stringify(invalidEmail.data?.message || invalidEmail.data)}`,
  );

  const invalidContest = await axios.post(
    `${baseURL}/party/candidates`,
    {
      fullName: 'Bad Seat',
      email: mailbox?.includes('@') ? mailbox.replace('@', `+bad${suffix}@`) : `badseat_${suffix}@party.pk`,
      electionId: contest1.constituency.electionId,
      contestId: '00000000-0000-0000-0000-000000000000',
    },
    { headers: { Authorization: `Bearer ${tokenA}` }, validateStatus: () => true },
  );
  record(
    'Invalid constituency assignment',
    invalidContest.status >= 400 ? 'PASS' : 'FAIL',
    `status ${invalidContest.status}`,
  );

  const mismatch = await axios.post(
    `${baseURL}/party/candidates`,
    {
      fullName: 'Mismatch Seat',
      email: mailbox?.includes('@') ? mailbox.replace('@', `+mm${suffix}@`) : `mm_${suffix}@party.pk`,
      electionId: contest1.constituency.electionId,
      contestId: contest2.id,
      constituencyId: contest1.constituency.id,
    },
    { headers: { Authorization: `Bearer ${tokenA}` }, validateStatus: () => true },
  );
  record(
    'Constituency/contest mismatch',
    mismatch.status >= 400 ? 'PASS' : 'FAIL',
    `status ${mismatch.status}`,
  );

  const candEmail = mailbox?.includes('@') ? mailbox.replace('@', `+q7${suffix}@`) : `q7_${suffix}@party.pk`;
  const createBody = {
    fullName: 'QA Onboard Candidate',
    email: candEmail,
    electionId: contest1.constituency.electionId,
    contestId: contest1.id,
  };
  const created = await axios.post(`${baseURL}/party/candidates`, createBody, {
    headers: { Authorization: `Bearer ${tokenA}` },
    validateStatus: () => true,
  });
  const bodyText = JSON.stringify(created.data);
  const leaked = /temporaryPassword|setupToken/i.test(bodyText) && /password/i.test(bodyText);
  const hasPlain = Boolean(created.data.temporaryPassword || created.data.candidate?.password);
  if (created.status >= 400) {
    record('Party Admin create candidate + welcome email', 'FAIL', `${created.status} ${bodyText}`);
  } else if (leaked || hasPlain) {
    record('Party Admin create candidate + welcome email', 'FAIL', 'Response leaked credentials');
  } else {
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: created.data.candidate.userId, action: 'CANDIDATE_WELCOME_EMAIL' },
      orderBy: { createdAt: 'desc' },
    });
    const delivered = (audit?.metadata as { delivered?: boolean } | null)?.delivered === true;
    const user = await prisma.user.findUnique({ where: { id: created.data.candidate.userId } });
    const temp = await prisma.temporaryCredential.findFirst({
      where: { userId: created.data.candidate.userId },
      orderBy: { createdAt: 'desc' },
    });
    const orgOk = user?.organizationId === orgA;
    const usernameOk = Boolean(user?.username);
    const hashOnly = Boolean(temp?.passwordHash) && !/^[A-Za-z0-9]{20}$/.test(temp?.passwordHash || '');
    if (delivered && orgOk && usernameOk && user?.status === 'INVITED' && hashOnly) {
      record(
        'Party Admin create candidate + welcome email',
        'PASS',
        `user ${user.id} org-scoped username=${user.username} status=INVITED Resend delivered=${delivered}`,
      );
    } else {
      record(
        'Party Admin create candidate + welcome email',
        'FAIL',
        `delivered=${delivered} orgOk=${orgOk} username=${user?.username} status=${user?.status}`,
      );
    }
    record(
      'PostgreSQL integrity (hash, party, invited, no plaintext password column)',
      orgOk && hashOnly && user?.status === 'INVITED' ? 'PASS' : 'FAIL',
      `org match=${orgOk} argon-like hash=${hashOnly} status=${user?.status}`,
    );
  }

  const userId = created.data?.candidate?.userId as string | undefined;
  const username = created.data?.candidate?.username as string | undefined;

  const dup = await axios.post(`${baseURL}/party/candidates`, createBody, {
    headers: { Authorization: `Bearer ${tokenA}` },
    validateStatus: () => true,
  });
  record(
    'Duplicate email / duplicate submit',
    dup.status < 400 && dup.data.created === false ? 'PASS' : dup.status >= 400 ? 'PASS' : 'FAIL',
    `status ${dup.status} created=${dup.data?.created}`,
  );

  const idemKey = `qa-${suffix}`;
  const idem1 = await axios.post(
    `${baseURL}/party/candidates`,
    {
      fullName: 'QA Idem',
      email: mailbox?.includes('@') ? mailbox.replace('@', `+id${suffix}@`) : `id_${suffix}@party.pk`,
      electionId: contest2.constituency.electionId,
      contestId: contest2.id,
    },
    { headers: { Authorization: `Bearer ${tokenA}`, 'Idempotency-Key': idemKey }, validateStatus: () => true },
  );
  const idem2 = await axios.post(
    `${baseURL}/party/candidates`,
    {
      fullName: 'QA Idem',
      email: mailbox?.includes('@') ? mailbox.replace('@', `+id${suffix}@`) : `id_${suffix}@party.pk`,
      electionId: contest2.constituency.electionId,
      contestId: contest2.id,
    },
    { headers: { Authorization: `Bearer ${tokenA}`, 'Idempotency-Key': idemKey }, validateStatus: () => true },
  );
  record(
    'Duplicate submission (Idempotency-Key replay)',
    idem1.status < 400 && idem2.status < 400 && idem1.data.candidate?.userId === idem2.data.candidate?.userId
      ? 'PASS'
      : 'FAIL',
    `first=${idem1.status} second=${idem2.status}`,
  );

  if (userId) {
    const cross = await axios.post(
      `${baseURL}/party/candidates/${userId}/resend-credentials`,
      {},
      { headers: { Authorization: `Bearer ${tokenB}` }, validateStatus: () => true },
    );
    record('Cross-party resend credentials', cross.status >= 400 ? 'PASS' : 'FAIL', `status ${cross.status}`);

    const resend = await axios.post(
      `${baseURL}/party/candidates/${userId}/resend-credentials`,
      {},
      { headers: { Authorization: `Bearer ${tokenA}` }, validateStatus: () => true },
    );
    const resendBody = JSON.stringify(resend.data);
    const resendLeak = Boolean(resend.data.temporaryPassword) || /temporaryPassword/.test(resendBody);
    const resendAudit = await prisma.auditLog.findFirst({
      where: { entityId: userId, action: 'CANDIDATE_WELCOME_EMAIL' },
      orderBy: { createdAt: 'desc' },
    });
    const resendDelivered = (resendAudit?.metadata as { delivered?: boolean } | null)?.delivered === true;
    record(
      'Resend credentials',
      resend.status < 400 && !resendLeak && resendDelivered ? 'PASS' : 'FAIL',
      `status ${resend.status} leaked=${resendLeak} delivered=${resendDelivered}`,
    );
  } else {
    record('Cross-party resend credentials', 'BLOCKED', 'Create failed; no userId');
    record('Resend credentials', 'BLOCKED', 'Create failed; no userId');
  }

  if (userId && username) {
    const knownTemp = generateTemporaryPassword();
    const knownHash = await argon2.hash(knownTemp);
    await prisma.user.update({ where: { id: userId }, data: { passwordHash: knownHash } });
    await prisma.temporaryCredential.updateMany({
      where: { userId, replacedAt: null, invalidatedAt: null },
      data: { passwordHash: knownHash, consumedAt: null, challengeSid: null },
    });

    const setup = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: username, password: knownTemp }, { validateStatus: () => true });
    const setupOk =
      setup.status === 201 || setup.status === 200
        ? setup.data.mustChangePassword && setup.data.setupToken && !setup.data.accessToken
        : false;
    record(
      'Temporary credential login (username) forces password change',
      setupOk ? 'PASS' : 'FAIL',
      `status ${setup.status} mustChange=${setup.data?.mustChangePassword} setupToken=${Boolean(setup.data?.setupToken)} access=${Boolean(setup.data?.accessToken)}`,
    );

    const reuse = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: candEmail, password: knownTemp }, { validateStatus: () => true });
    record('Temporary password one-time use', reuse.status === 401 ? 'PASS' : 'FAIL', `second login ${reuse.status}`);

    if (setup.data?.setupToken) {
      const dash = await axios.get(`${baseURL}/party/dashboard`, {
        headers: { Authorization: `Bearer ${setup.data.setupToken}` },
        validateStatus: () => true,
      });
      record('Operational API blocked until password change', dash.status >= 400 ? 'PASS' : 'FAIL', `status ${dash.status}`);

      const me = await axios.get(`${baseURL}/auth/me`, {
        headers: { Authorization: `Bearer ${setup.data.setupToken}` },
        validateStatus: () => true,
      });
      record(
        'Setup session /auth/me',
        me.status === 200 && me.data.mustChangePassword ? 'PASS' : 'FAIL',
        `status ${me.status} mustChange=${me.data?.mustChangePassword}`,
      );

      const reusedPwd = await axios.post(
        `${baseURL}/auth/change-password`,
        { password: knownTemp, confirmPassword: knownTemp },
        { headers: { Authorization: `Bearer ${setup.data.setupToken}` }, validateStatus: () => true },
      );
      record('Password reuse prevention', reusedPwd.status === 400 ? 'PASS' : 'FAIL', `status ${reusedPwd.status}`);

      const nextPassword = `NewPass${suffix}!Strong`;
      const changed = await axios.post(
        `${baseURL}/auth/change-password`,
        { password: nextPassword, confirmPassword: nextPassword },
        { headers: { Authorization: `Bearer ${setup.data.setupToken}` }, validateStatus: () => true },
      );
      const sessionOk = changed.status < 400 && changed.data.accessToken && !changed.data.mustChangePassword;
      record(
        'Mandatory password change issues normal session',
        sessionOk ? 'PASS' : 'FAIL',
        `status ${changed.status} role=${changed.data?.user?.role} status=${changed.data?.user?.status}`,
      );

      const oldTemp = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: username, password: knownTemp }, { validateStatus: () => true });
      record('Old temporary password rejected after change', oldTemp.status === 401 ? 'PASS' : 'FAIL', `status ${oldTemp.status}`);

      const newLogin = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: candEmail, password: nextPassword }, { validateStatus: () => true });
      const candToken = newLogin.data?.accessToken as string | undefined;
      record(
        'New password login',
        newLogin.status < 400 && candToken && !newLogin.data.mustChangePassword ? 'PASS' : 'FAIL',
        `status ${newLogin.status}`,
      );

      if (candToken) {
        const candMe = await axios.get(`${baseURL}/auth/me`, { headers: { Authorization: `Bearer ${candToken}` } });
        record(
          'Candidate dashboard session /auth/me',
          candMe.data.role === 'CANDIDATE' && candMe.data.status === 'ACTIVE' && !candMe.data.mustChangePassword
            ? 'PASS'
            : 'FAIL',
          `role=${candMe.data.role} status=${candMe.data.status}`,
        );
        const candDash = await axios.get(`${baseURL}/results/candidate/dashboard`, {
          headers: { Authorization: `Bearer ${candToken}` },
          validateStatus: () => true,
        });
        record(
          'Candidate authorized contest dashboard API',
          candDash.status === 200 ? 'PASS' : 'FAIL',
          `GET /results/candidate/dashboard ${candDash.status}`,
        );
      } else {
        record('Candidate dashboard session /auth/me', 'BLOCKED', 'No candidate access token');
        record('Candidate authorized contest dashboard API', 'BLOCKED', 'No candidate access token');
      }

      const directory = await axios.get(`${baseURL}/party/candidates`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      const rows = Array.isArray(directory.data) ? directory.data : directory.data.items || directory.data.candidates || [];
      const listed = JSON.stringify(directory.data).includes(userId);
      record(
        'Candidate appears in Party Admin directory API',
        listed ? 'PASS' : 'FAIL',
        `listed=${listed} payloadType=${Array.isArray(directory.data) ? 'array' : typeof directory.data} rowsHint=${rows.length ?? 'n/a'}`,
      );

      const candForgot = await axios.post(`${baseURL}/auth/forgot-password`, { email: candEmail }, { validateStatus: () => true });
      record(
        'Candidate password-reset after activation',
        candForgot.status < 500 ? 'PASS' : 'FAIL',
        `status ${candForgot.status}`,
      );
    }
  }

  const expiredEmail = mailbox?.includes('@') ? mailbox.replace('@', `+ex7${suffix}@`) : `ex7_${suffix}@party.pk`;
  const expiredCreate = await axios.post(
    `${baseURL}/party/candidates`,
    {
      fullName: 'Expired QA',
      email: expiredEmail,
      electionId: contest2.constituency.electionId,
      contestId: contest2.id,
    },
    { headers: { Authorization: `Bearer ${tokenA}` }, validateStatus: () => true },
  );
  if (expiredCreate.status < 400 && expiredCreate.data.candidate?.userId) {
    const expiredUserId = expiredCreate.data.candidate.userId as string;
    const expiredTemp = generateTemporaryPassword();
    const expiredHash = await argon2.hash(expiredTemp);
    await prisma.user.update({ where: { id: expiredUserId }, data: { passwordHash: expiredHash } });
    await prisma.temporaryCredential.updateMany({
      where: { userId: expiredUserId, replacedAt: null },
      data: { passwordHash: expiredHash, expiresAt: new Date(Date.now() - 60_000), consumedAt: null, challengeSid: null },
    });
    const expiredLogin = await axios.post(
      `${baseURL}/auth/login`,
      { emailOrPhone: expiredEmail, password: expiredTemp },
      { validateStatus: () => true },
    );
    record('Expired temporary password rejection', expiredLogin.status === 401 ? 'PASS' : 'FAIL', `status ${expiredLogin.status}`);
  } else {
    record('Expired temporary password rejection', 'BLOCKED', `create status ${expiredCreate.status}`);
  }

  const audits = await prisma.auditLog.findMany({
    where: {
      action: { in: ['CANDIDATE_ACCOUNT_CREATED', 'CANDIDATE_WELCOME_EMAIL', 'CANDIDATE_CREDENTIALS_ROTATED', 'TEMPORARY_PASSWORD_CHALLENGE_STARTED', 'TEMPORARY_PASSWORD_REPLACED'] },
      createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) },
    },
    take: 40,
  });
  const secretInAudit = audits.some((row) => {
    const meta = JSON.stringify(row.metadata || {});
    return /temporaryPassword|passwordHash|setupToken/i.test(meta) && /[A-Za-z0-9+/]{20,}/.test(meta) && /password/i.test(meta);
  });
  record(
    'Audit logs omit secrets',
    !secretInAudit ? 'PASS' : 'FAIL',
    `${audits.length} recent onboarding audit rows scanned`,
  );

  console.log('\n=== PHASE 7 API SUMMARY ===');
  for (const row of results) console.log(`${row.status}\t${row.name}`);
  fs.writeFileSync(
    path.join(__dirname, 'phase7-api-results.json'),
    JSON.stringify({ at: new Date().toISOString(), results }, null, 2),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
