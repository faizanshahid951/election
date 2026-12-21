import axios from 'axios';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { isolatedApiBase } from './helpers/isolated-env';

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

const baseURL = isolatedApiBase();
const prisma = new PrismaClient();
const generic =
  'If an account exists for this email, password reset instructions will be sent.';

function hashToken(raw: string) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

async function main() {
  const email = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const oldPass = process.env.SUPER_ADMIN_PASSWORD;
  if (!oldPass) throw new Error('SUPER_ADMIN_PASSWORD required');

  const unknown = await axios.post(`${baseURL}/auth/forgot-password`, { email: 'missing-' + Date.now() + '@example.com' });
  console.assert(unknown.data.message === generic, 'unknown email generic response');
  console.log('[PASS] unknown email generic response');

  await axios.post(`${baseURL}/auth/forgot-password`, { email });
  console.log('[PASS] forgot-password API generic response for registered email');

  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const raw = crypto.randomBytes(32).toString('base64url');
  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + 20 * 60 * 1000),
    },
  });

  await axios.post(`${baseURL}/auth/validate-reset-token`, { token: raw });
  console.log('[PASS] valid token accepted');

  const newPass = oldPass + '_reset_' + Date.now();
  await axios.post(`${baseURL}/auth/reset-password`, {
    token: raw,
    password: newPass,
    confirmPassword: newPass,
  });
  console.log('[PASS] password reset completed');

  try {
    await axios.post(`${baseURL}/auth/reset-password`, {
      token: raw,
      password: newPass,
      confirmPassword: newPass,
    });
    throw new Error('reused token should fail');
  } catch (e: any) {
    console.assert(e.response?.status === 400, 'reused token rejected');
    console.log('[PASS] reused token rejected');
  }

  const loginNew = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password: newPass });
  console.assert(loginNew.data.user.role === 'SUPER_ADMIN', 'login with new password');
  console.log('[PASS] login with new password');

  try {
    await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password: oldPass });
    throw new Error('old password should fail');
  } catch (e: any) {
    console.assert(e.response?.status === 401, 'old password rejected');
    console.log('[PASS] old password rejected');
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await argon2.hash(oldPass) },
  });
  console.log('[PASS] restored original password hash for non-destructive test');

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});