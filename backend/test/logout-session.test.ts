import axios from 'axios';
import { PrismaClient, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import { readSetCookies, sessionHeaders } from './helpers/session-cookie';
import { isolatedApiBase } from './helpers/isolated-env';

const baseURL = isolatedApiBase();
const roles: UserRole[] = ['SUPER_ADMIN', 'PARTY_ADMIN', 'CANDIDATE', 'POLLING_AGENT'];

async function main() {
  const prisma = new PrismaClient();
  const suffix = Date.now().toString(36);
  const password = `Logout-${suffix}-Aa1`;
  const passwordHash = await argon2.hash(password);
  const organization = await prisma.organization.create({
    data: { code: `LO${suffix}`.slice(0, 12), name: `Logout ${suffix}`, status: 'ACTIVE', isSynthetic: true },
  });
  const users = [];
  try {
    for (const role of roles) {
      users.push(await prisma.user.create({
        data: {
          email: `logout-${role.toLowerCase()}-${suffix}@example.com`,
          fullName: `Logout ${role}`,
          role,
          status: 'ACTIVE',
          passwordHash,
          organizationId: role === 'SUPER_ADMIN' ? null : organization.id,
        },
      }));
    }

    for (const user of users) {
      const login = await axios.post(`${baseURL}/auth/login`, {
        emailOrPhone: user.email,
        password,
      });
      const cookies = readSetCookies(login);
      const rejected = await axios.post(`${baseURL}/auth/logout`, {}, {
        headers: { Authorization: `Bearer ${login.data.accessToken}`, Cookie: `ec_refresh=${cookies.ec_refresh?.value}` },
        validateStatus: () => true,
      });
      if (rejected.status !== 403) throw new Error(`${user.role} logout without CSRF returned ${rejected.status}`);
      const stillThere = await axios.post(`${baseURL}/auth/refresh`, {}, {
        headers: sessionHeaders(cookies),
        validateStatus: () => true,
      });
      if (stillThere.status !== 200) throw new Error(`${user.role} session was revoked by a logout the server rejected`);

      const currentCookies = readSetCookies(stillThere);
      const [refreshRace, logoutRace] = await Promise.all([
        axios.post(`${baseURL}/auth/refresh`, {}, { headers: sessionHeaders(currentCookies), validateStatus: () => true }),
        axios.post(`${baseURL}/auth/logout`, {}, { headers: sessionHeaders(currentCookies), validateStatus: () => true }),
      ]);
      if (logoutRace.status !== 200) throw new Error(`${user.role} logout failed during a refresh race: ${logoutRace.status}`);
      const logoutCookies = readSetCookies(logoutRace);
      const refreshFlags = logoutCookies.ec_refresh?.flags.toLowerCase() || '';
      const csrfFlags = logoutCookies.ec_csrf?.flags.toLowerCase() || '';
      if (!refreshFlags.includes('httponly') || !refreshFlags.includes('max-age=0') || !refreshFlags.includes('path=/api/auth') || !refreshFlags.includes('expires=')) {
        throw new Error(`${user.role} refresh cookie was not cleared: ${logoutCookies.ec_refresh?.flags}`);
      }
      if (csrfFlags.includes('httponly') || !csrfFlags.includes('max-age=0') || !csrfFlags.includes('path=/')) {
        throw new Error(`${user.role} CSRF cookie was not cleared: ${logoutCookies.ec_csrf?.flags}`);
      }
      const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      if (stored.refreshTokenHash || stored.previousRefreshTokenHash) {
        throw new Error(`${user.role} server session is still active after logout`);
      }

      const presented = readSetCookies(refreshRace).ec_refresh ? readSetCookies(refreshRace) : currentCookies;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const again = await axios.post(`${baseURL}/auth/refresh`, {}, {
          headers: sessionHeaders(presented),
          validateStatus: () => true,
        });
        if (again.status !== 401) throw new Error(`${user.role} refresh ${attempt} after logout returned ${again.status}`);
      }

      const fresh = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: user.email, password });
      const freshCookies = readSetCookies(fresh);
      const logout = await axios.post(`${baseURL}/auth/logout`, {}, {
        headers: {
          ...sessionHeaders(freshCookies),
          Authorization: `Bearer ${fresh.data.accessToken}`,
        },
        validateStatus: () => true,
      });
      if (logout.status !== 200) throw new Error(`${user.role} explicit logout returned ${logout.status}`);
      const revoked = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      if (revoked.refreshTokenHash) throw new Error(`${user.role} can still be restored`);
      const restored = await axios.post(`${baseURL}/auth/refresh`, {}, {
        headers: sessionHeaders(freshCookies),
        validateStatus: () => true,
      });
      if (restored.status !== 401) throw new Error(`${user.role} old cookie signed the user back in`);
      console.log(`[PASS] ${user.role} logout revokes the session and clears both cookies`);
    }
    console.log('[PASS] Logout stays signed out for every role');
  } finally {
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err.response?.data || err.message);
  process.exit(1);
});
