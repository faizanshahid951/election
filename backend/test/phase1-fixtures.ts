import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
import { isolatedApiBase } from './helpers/isolated-env';
import { loadIsolatedTestEnv } from './helpers/load-isolated-env';
import { readCapturedMail } from './helpers/mock-smtp';

loadIsolatedTestEnv();

const prisma = new PrismaClient();
const baseURL = isolatedApiBase();
const password = 'Phase1Fixture!2026';

function tokenFromMail(email: string) {
  const match = [...readCapturedMail()].reverse().find((row) => row.data.toLowerCase().includes(email.toLowerCase()) && row.data.includes('account-setup?token='));
  const token = match?.data.match(/account-setup\?token=([^&\s"']+)/)?.[1];
  if (!token) throw new Error(`No setup email captured for ${email}`);
  return decodeURIComponent(token);
}

async function activateFromMail(email: string) {
  const token = tokenFromMail(email);
  const setup = await axios.post(`${baseURL}/auth/account-setup`, {
    token,
    password,
    confirmPassword: password,
  });
  if (setup.status >= 300) throw new Error(`Setup failed for ${email}`);
}

async function main() {
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const sa = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: saEmail, password: saPassword });
  const headers = { Authorization: `Bearer ${sa.data.accessToken}` };
  const typeId = (await catalogType(prisma, 'National Assembly')).id;
  const existingElection = await prisma.election.findFirst({ where: { code: 'EL-P1-FIX' } });
  const election = existingElection
    ? { data: existingElection }
    : await axios.post(`${baseURL}/elections`, {
        title: 'Phase 1 Fixture Election',
        code: 'EL-P1-FIX',
        typeIds: [typeId],
        date: '2026-12-21',
        isSynthetic: true,
      }, { headers });
  if (!existingElection) {
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'POLLING_ACTIVE' }, { headers });
  }
  for (const code of ['NA-P1A', 'NA-P1B']) {
    const present = await prisma.constituency.findFirst({ where: { electionId: election.data.id, code } });
    if (present) continue;
    await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id,
      code,
      name: `Phase 1 ${code}`,
      electionTypeId: typeId,
      province: 'Punjab',
      district: 'Lahore',
      registeredVoters: 1000,
    }, { headers });
  }
  for (const party of [
    { code: 'P1A', name: 'Phase 1 Party A', email: 'phase1-admin-a@example.com' },
    { code: 'P1B', name: 'Phase 1 Party B', email: 'phase1-admin-b@example.com' },
  ]) {
    const existing = await prisma.user.findUnique({ where: { email: party.email } });
    if (!existing) {
      await axios.post(`${baseURL}/admin/parties`, {
        code: party.code,
        name: party.name,
        adminFullName: `${party.name} Admin`,
        adminEmail: party.email,
      }, { headers });
    }
    const current = await prisma.user.findUniqueOrThrow({ where: { email: party.email } });
    if (current.status !== 'ACTIVE') await activateFromMail(party.email);
  }
  const contests = await prisma.electionContest.count({ where: { constituency: { electionId: election.data.id } } });
  const parties = await prisma.organization.count({ where: { code: { in: ['P1A', 'P1B'] } } });
  if (contests < 2 || parties !== 2) throw new Error(`Fixture incomplete contests=${contests} parties=${parties}`);
  console.log(JSON.stringify({ electionId: election.data.id, contests, parties, capturedMail: readCapturedMail().length }));
  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error.response?.data || error.message || error);
  await prisma.$disconnect();
  process.exit(1);
});
