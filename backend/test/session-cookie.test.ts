import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import { readSetCookies, sessionHeaders } from './helpers/session-cookie';
import { isolatedApiBase } from './helpers/isolated-env';

async function main() {
  const baseURL = isolatedApiBase();
  const prisma = new PrismaClient();
  const envContent = fs.readFileSync('.env', 'utf8');
  const match = envContent.match(/SUPER_ADMIN_PASSWORD="([^"]+)"/);
  if (!match) throw new Error('SUPER_ADMIN_PASSWORD missing');
  const email = 'superadmin@electioncommand.internal';

  const login = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password: match[1] });
  if (login.data.refreshToken) throw new Error('Refresh token leaked in JSON');
  const cookies = readSetCookies(login);
  const refreshFlags = cookies.ec_refresh?.flags || '';
  if (!/httponly/i.test(refreshFlags) || !/samesite=lax/i.test(refreshFlags) || !/path=\/api\/auth/i.test(refreshFlags)) {
    throw new Error(`Refresh cookie flags are wrong: ${refreshFlags}`);
  }
  if (process.env.NODE_ENV === 'production' ? !/secure/i.test(refreshFlags) : /secure/i.test(refreshFlags)) {
    throw new Error('Secure flag does not match this environment');
  }
  console.log('[PASS] Login sets an HttpOnly SameSite=Lax refresh cookie and hides the token');

  const missingCsrf = await axios.post(`${baseURL}/auth/refresh`, {}, {
    headers: { Cookie: `ec_refresh=${cookies.ec_refresh?.value}` },
    validateStatus: () => true,
  });
  if (missingCsrf.status !== 403) throw new Error(`Missing CSRF should be 403, got ${missingCsrf.status}`);
  console.log('[PASS] Refresh without the CSRF header is rejected');

  const userId = login.data.user.id as string;
  const before = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const activity = await axios.post(`${baseURL}/auth/activity`, {}, {
    headers: { Authorization: `Bearer ${login.data.accessToken}` },
  });
  const afterActivity = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (afterActivity.sessionStartedAt?.getTime() !== before.sessionStartedAt?.getTime()) {
    throw new Error('Stay signed in moved the 12-hour start');
  }
  if (!activity.data.session?.absoluteExpiresAt) throw new Error('Activity did not return the absolute end');
  console.log('[PASS] Stay signed in does not move the 12-hour start');

  const started = new Date(Date.now() - 13 * 60 * 60 * 1000);
  await prisma.user.update({ where: { id: userId }, data: { sessionStartedAt: started } });
  const expired = await axios.post(`${baseURL}/auth/activity`, {}, {
    headers: { Authorization: `Bearer ${login.data.accessToken}` },
    validateStatus: () => true,
  });
  const ended = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (expired.status !== 401 || ended.refreshTokenHash || ended.sessionStartedAt?.getTime() !== started.getTime()) {
    throw new Error('Absolute end did not clear the session without moving its start');
  }
  console.log('[PASS] The 12-hour end clears the session and Stay signed in cannot extend it');

  const again = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password: match[1] });
  const idleCookies = readSetCookies(again);
  await prisma.user.update({
    where: { id: userId },
    data: { lastUserActivityAt: new Date(Date.now() - 61 * 60 * 1000) },
  });
  const idle = await axios.post(`${baseURL}/auth/refresh`, {}, {
    headers: sessionHeaders(idleCookies),
    validateStatus: () => true,
  });
  if (idle.status !== 401) throw new Error(`Idle session should end, got ${idle.status}`);
  console.log('[PASS] Sixty minutes of inactivity ends the session');

  const third = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password: match[1] });
  const raceCookies = readSetCookies(third);
  const pair = await Promise.all([
    axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(raceCookies), validateStatus: () => true }),
    axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(raceCookies), validateStatus: () => true }),
  ]);
  const statuses = pair.map((res) => res.status).sort();
  if (statuses[0] !== 200 || statuses[1] !== 409) {
    throw new Error(`Parallel refresh should be 200 and 409, got ${statuses.join(', ')}`);
  }
  const winner = pair.find((res) => res.status === 200);
  if (!winner) throw new Error('Winning refresh missing');
  const followed = await axios.post(`${baseURL}/auth/refresh`, {}, {
    headers: sessionHeaders(readSetCookies(winner)),
    validateStatus: () => true,
  });
  if (followed.status !== 200) throw new Error('The 409 response revoked the winning session');
  console.log('[PASS] A parallel refresh gets 409 and does not revoke the session');

  await prisma.$disconnect();
  console.log('[PASS] Session cookie limits');
}

main().catch((err) => {
  console.error(err.response?.data || err.message);
  process.exit(1);
});
