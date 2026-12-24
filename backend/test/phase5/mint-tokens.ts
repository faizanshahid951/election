import * as fs from 'fs';
import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import { loadPhase5Env, PHASE5_PASSWORD } from './env';

const { apiBase } = loadPhase5Env();
const prisma = new PrismaClient();
const out = process.env.PHASE5_TOKENS || '/tmp/ec-p5/tokens.json';
const needed = Number(process.env.PHASE5_TOKEN_COUNT || 50);

async function login(email: string) {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const res = await axios.post(`${apiBase}/auth/login`, { emailOrPhone: email, password: PHASE5_PASSWORD }, { validateStatus: () => true });
    if (res.status === 200) return res.data.accessToken as string;
    if (res.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 15000));
      continue;
    }
    throw new Error(`login ${email} ${res.status}`);
  }
  throw new Error(`login ${email} throttled`);
}

async function main() {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: 'phase5-' }, status: 'ACTIVE' },
    select: { email: true, role: true },
    orderBy: { email: 'asc' },
  });
  const take = (role: string, count: number) => users.filter((user) => user.role === role).slice(0, count);
  const mixed = [
    ...take('PARTY_ADMIN', Math.max(1, Math.round(needed * 0.25))),
    ...take('CANDIDATE', Math.max(1, Math.round(needed * 0.25))),
    ...take('POLLING_AGENT', Math.max(1, needed - Math.round(needed * 0.5))),
  ].slice(0, needed);
  const tokens = [];
  for (const user of mixed) {
    tokens.push({ email: user.email, role: user.role, token: await login(user.email) });
    if (tokens.length % 40 === 0) await new Promise((resolve) => setTimeout(resolve, 61000));
  }
  fs.writeFileSync(out, JSON.stringify(tokens));
  console.log(`minted ${tokens.length}`);
}

main()
  .catch((error) => {
    console.error(error.response?.data || error.message || error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
