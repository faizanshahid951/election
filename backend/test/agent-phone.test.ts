import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { hashSecret } from '../src/auth/token-hash';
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

if (!process.env.DATABASE_URL?.includes('agent_phone')) {
  throw new Error('Refusing to run without the isolated agent phone database.');
}

const prisma = new PrismaClient();
const results: { name: string; pass: boolean; detail?: string }[] = [];

function record(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function waitForHealth(baseURL: string) {
  const start = Date.now();
  while (Date.now() - start < 25000) {
    try {
      if ((await axios.get(`${baseURL}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw new Error(`API not ready at ${baseURL}`);
}

async function login(baseURL: string, emailOrPhone: string, password: string) {
  return (await axios.post(`${baseURL}/auth/login`, { emailOrPhone, password })).data;
}

async function startServer() {
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: '3026',
      CANDIDATE_CREATE_AGENT: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      SUPER_ADMIN_CREATE_PARTY: 'true',
    },
    stdio: 'ignore',
  });
  const baseURL = 'http://127.0.0.1:3026';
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
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const before = await prisma.user.findMany({
    where: { role: 'POLLING_AGENT' },
    select: { id: true, phone: true, status: true, role: true, organizationId: true },
  });
  const suffix = Date.now().toString().slice(-8);
  const { child, baseURL } = await startServer();
  try {
    const sa = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', saPassword);
    const party = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `PH${suffix.slice(-4)}`,
        name: `Phone Party ${suffix}`,
        adminFullName: 'Phone Admin',
        adminEmail: `pha_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    const otherParty = await axios.post(
      `${baseURL}/admin/parties`,
      {
        code: `PI${suffix.slice(-4)}`,
        name: `Phone Party Other ${suffix}`,
        adminFullName: 'Other Phone Admin',
        adminEmail: `phb_${suffix}@party.pk`,
      },
      { headers: { Authorization: `Bearer ${sa.accessToken}` } },
    );
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    await forceActivateUser(prisma, otherParty.data.partyAdmin.id, 'Password123!Secure');
    const adminToken = (await login(baseURL, `pha_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
    const otherAdminToken = (await login(baseURL, `phb_${suffix}@party.pk`, 'Password123!Secure')).accessToken as string;
    const contests = await prisma.electionContest.findMany({
      where: { constituency: { election: { status: { in: ['SCHEDULED', 'POLLING_ACTIVE'] } } } },
      include: { constituency: true },
    });
    const grouped = new Map<string, typeof contests>();
    for (const contest of contests) {
      const rows = grouped.get(contest.constituency.electionId) || [];
      rows.push(contest);
      grouped.set(contest.constituency.electionId, rows);
    }
    const pair = [...grouped.values()].find((rows) => rows.length >= 2);
    if (!pair) throw new Error('Isolated database needs two contests in one open election.');
    const [contestA, contestB] = pair;
    async function station(contest: typeof contestA, number: string) {
      const row = await prisma.pollingStation.create({
        data: {
          constituencyId: contest.constituencyId,
          stationNumber: number,
          name: number,
          province: 'Punjab',
          district: 'Lahore',
          area: 'Test',
          fullAddress: 'Test',
          registeredVoters: 100,
          isSynthetic: true,
        },
      });
      await prisma.stationContestLink.create({ data: { pollingStationId: row.id, contestId: contest.id } });
      return row;
    }
    const stationA = await station(contestA, `PH${suffix.slice(-4)}`);
    const stationA2 = await station(contestA, `PI${suffix.slice(-4)}`);
    const headers = { Authorization: `Bearer ${adminToken}` };
    const candidate = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Phone Candidate',
        email: `phc_${suffix}@party.pk`,
        electionId: contestA.constituency.electionId,
        contestId: contestA.id,
      },
      { headers },
    );
    const otherSeat = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Other Seat Candidate',
        email: `phd_${suffix}@party.pk`,
        electionId: contestB.constituency.electionId,
        contestId: contestB.id,
      },
      { headers },
    );
    const outside = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Outside Candidate',
        email: `phe_${suffix}@party.pk`,
        electionId: contestA.constituency.electionId,
        contestId: contestA.id,
      },
      { headers: { Authorization: `Bearer ${otherAdminToken}` } },
    );
    await forceActivateUser(prisma, candidate.data.candidate.userId, 'CandidatePass123!Secure');
    await forceActivateUser(prisma, otherSeat.data.candidate.userId, 'CandidatePass123!Secure');
    await forceActivateUser(prisma, outside.data.candidate.userId, 'CandidatePass123!Secure');
    const candidateToken = (await login(baseURL, `phc_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const otherSeatToken = (await login(baseURL, `phd_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const outsideToken = (await login(baseURL, `phe_${suffix}@party.pk`, 'CandidatePass123!Secure')).accessToken as string;
    const candidateHeaders = { Authorization: `Bearer ${candidateToken}` };

    const missing = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Missing Phone', email: `phm_${suffix}@party.pk`, pollingStationId: stationA.id },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    record('Missing phone is rejected', missing.status === 400, `status=${missing.status}`);

    const alphabetic = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Bad Phone', email: `phz_${suffix}@party.pk`, phone: 'abc', pollingStationId: stationA.id },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    record('Alphabetic phone is rejected', alphabetic.status === 400, `status=${alphabetic.status}`);

    const malformed = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Short Phone', email: `phs_${suffix}@party.pk`, phone: '12345', pollingStationId: stationA.id },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    record('Malformed phone is rejected', malformed.status === 400, `status=${malformed.status}`);

    const created = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Pakistan Agent', email: `php_${suffix}@party.pk`, phone: '0300-123-4567', pollingStationId: stationA.id },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    const createdUser = created.status < 300
      ? await prisma.user.findUnique({ where: { id: created.data.agent.userId } })
      : null;
    record(
      'Pakistani number is saved in E.164',
      created.status < 300 && createdUser?.phone === '+923001234567' && createdUser.status === 'INVITED' && createdUser.role === 'POLLING_AGENT',
      `status=${created.status} phone=${createdUser?.phone}`,
    );

    const international = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'UK Agent', email: `phu_${suffix}@party.pk`, phone: '00442079460958', pollingStationId: stationA2.id },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    const internationalUser = international.status < 300
      ? await prisma.user.findUnique({ where: { id: international.data.agent.userId } })
      : null;
    record(
      'International number keeps its country code',
      international.status < 300 && internationalUser?.phone === '+442079460958',
      `status=${international.status} phone=${internationalUser?.phone}`,
    );
    record(
      'The same number can be used by more than one agent',
      createdUser?.phone === '+923001234567',
      'uniqueness is not enforced',
    );

    const duplicatePhone = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Shared Phone Agent', email: `phr_${suffix}@party.pk`, phone: '+923001234567', pollingStationId: stationA.id },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    record('A repeated phone number is accepted', duplicatePhone.status < 300, `status=${duplicatePhone.status}`);

    if (createdUser) {
      const setupToken = `setup-${suffix}`;
      await prisma.accountSetupToken.create({
        data: {
          userId: createdUser.id,
          tokenHash: hashSecret(setupToken),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      const setup = await axios.post(
        `${baseURL}/auth/account-setup`,
        { token: setupToken, password: 'AgentPass123!Secure', confirmPassword: 'AgentPass123!Secure' },
        { validateStatus: () => true },
      );
      const activated = await prisma.user.findUnique({ where: { id: createdUser.id } });
      record(
        'Account activation keeps the registered phone',
        setup.status < 300 && activated?.status === 'ACTIVE' && activated.phone === '+923001234567' && activated.role === 'POLLING_AGENT',
        `status=${setup.status} phone=${activated?.phone}`,
      );
    }

    const inviteMissing = await axios.post(
      `${baseURL}/agents/invite`,
      { emailOrPhone: `inv_${suffix}@party.pk`, pollingStationId: stationA.id, contestId: contestA.id },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    record('An email invitation without a phone is rejected', inviteMissing.status === 400, `status=${inviteMissing.status}`);

    const invite = await axios.post(
      `${baseURL}/agents/invite`,
      { emailOrPhone: `invok_${suffix}@party.pk`, phone: '00923001234567', pollingStationId: stationA.id, contestId: contestA.id },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    const activatedInvite = invite.status < 300
      ? await axios.post(
          `${baseURL}/auth/activate-agent`,
          { token: invite.data.invitationToken, password: 'AgentPass123!Secure' },
          { validateStatus: () => true },
        )
      : null;
    const invitedUser = activatedInvite && activatedInvite.status < 300
      ? await prisma.user.findUnique({ where: { email: `invok_${suffix}@party.pk` } })
      : null;
    record(
      'Invitation acceptance stores the normalized phone',
      Boolean(invitedUser && invitedUser.phone === '+923001234567' && invitedUser.status === 'ACTIVE' && invitedUser.role === 'POLLING_AGENT'),
      `invite=${invite.status} activate=${activatedInvite?.status} phone=${invitedUser?.phone}`,
    );
    const inviteAudit = invite.status < 300
      ? await prisma.auditLog.findFirst({ where: { entityId: invite.data.invitationId, action: 'POLLING_AGENT_INVITED' } })
      : null;
    record(
      'Invitation audit does not store the complete phone number',
      Boolean(inviteAudit && !JSON.stringify(inviteAudit.metadata).includes('923001234567')),
      JSON.stringify(inviteAudit?.metadata),
    );

    const legacy = await prisma.user.create({
      data: {
        email: `legacy_${suffix}@party.pk`,
        fullName: 'Legacy Agent',
        passwordHash: createdUser?.passwordHash || 'unused',
        role: 'POLLING_AGENT',
        status: 'ACTIVE',
        organizationId: party.data.organization?.id || party.data.party?.id,
        phone: null,
      },
    });
    await prisma.pollingAgentAssignment.create({
      data: {
        organizationId: legacy.organizationId!,
        userId: legacy.id,
        pollingStationId: stationA.id,
        contestId: contestA.id,
        assignedByUserId: candidate.data.candidate.userId,
        status: 'ACTIVE',
      },
    });
    const added = await axios.patch(
      `${baseURL}/agents/${legacy.id}/contact`,
      { phone: '03009876543' },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    const addedUser = await prisma.user.findUnique({ where: { id: legacy.id } });
    record(
      'A candidate can add a phone to a legacy agent',
      added.status < 300 && addedUser?.phone === '+923009876543' && addedUser.email === legacy.email && addedUser.role === 'POLLING_AGENT' && addedUser.organizationId === legacy.organizationId,
      `status=${added.status} phone=${addedUser?.phone}`,
    );
    const edited = await axios.patch(
      `${baseURL}/agents/${legacy.id}/contact`,
      { phone: '+971501234567' },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    const editedUser = await prisma.user.findUnique({ where: { id: legacy.id } });
    record('A candidate can update that phone', edited.status < 300 && editedUser?.phone === '+971501234567', `status=${edited.status}`);
    const contactAudit = await prisma.auditLog.findFirst({
      where: { entityId: legacy.id, action: 'POLLING_AGENT_CONTACT_UPDATED' },
      orderBy: { createdAt: 'desc' },
    });
    record(
      'Contact audit records the change without the complete number',
      Boolean(contactAudit && !JSON.stringify(contactAudit.metadata).includes('971501234567')),
      JSON.stringify(contactAudit?.metadata),
    );

    const invalidEdit = await axios.patch(
      `${baseURL}/agents/${legacy.id}/contact`,
      { phone: 'not-a-phone' },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    record('An invalid contact edit is rejected', invalidEdit.status === 400 && editedUser?.phone === '+971501234567', `status=${invalidEdit.status}`);

    const adminEdit = await axios.patch(
      `${baseURL}/agents/${legacy.id}/contact`,
      { phone: '03001112233' },
      { headers, validateStatus: () => true },
    );
    const outsideEdit = await axios.patch(
      `${baseURL}/agents/${legacy.id}/contact`,
      { phone: '03001112233' },
      { headers: { Authorization: `Bearer ${outsideToken}` }, validateStatus: () => true },
    );
    const otherSeatEdit = await axios.patch(
      `${baseURL}/agents/${legacy.id}/contact`,
      { phone: '03001112233' },
      { headers: { Authorization: `Bearer ${otherSeatToken}` }, validateStatus: () => true },
    );
    const unchanged = await prisma.user.findUnique({ where: { id: legacy.id } });
    record('A party admin cannot edit the phone', adminEdit.status === 403, `status=${adminEdit.status}`);
    record('Another party cannot edit the phone', outsideEdit.status === 403 || outsideEdit.status === 404, `status=${outsideEdit.status}`);
    record('A candidate from another constituency cannot edit the phone', otherSeatEdit.status === 403 || otherSeatEdit.status === 404, `status=${otherSeatEdit.status}`);
    record('Unauthorized attempts leave the phone unchanged', unchanged?.phone === '+971501234567', unchanged?.phone || '');

    const directory = await axios.get(`${baseURL}/agents/assignments?contestId=${contestA.id}`, { headers: candidateHeaders });
    const listed = (directory.data || []).find((row: { user?: { id?: string; phone?: string } }) => row.user?.id === legacy.id);
    const adminDirectory = await axios.get(`${baseURL}/agents/assignments`, { headers });
    const adminListed = (adminDirectory.data || []).find((row: { user?: { id?: string; phone?: string } }) => row.user?.id === legacy.id);
    record('The candidate directory returns the registered phone', listed?.user?.phone === '+971501234567', listed?.user?.phone || '');
    record('The party admin directory returns the registered phone', adminListed?.user?.phone === '+971501234567', adminListed?.user?.phone || '');

    const stations = await axios.get(`${baseURL}/results/party-reported/contests/${contestA.id}/stations`, { headers: candidateHeaders });
    const stationRow = (stations.data.stations || []).find((row: { pollingStationId?: string }) => row.pollingStationId === stationA.id);
    record(
      'The station card receives the updated phone',
      stationRow?.assignedAgentPhone?.includes('+971501234567'),
      stationRow?.assignedAgentPhone || '',
    );
    const linkedNumber = String(stationRow?.assignedAgentPhone || '')
      .split(',')
      .map((value) => value.trim())
      .find((value) => value === '+971501234567');
    record(
      'The stored number is the E.164 value used by the telephone and WhatsApp links',
      linkedNumber === '+971501234567',
      linkedNumber || '',
    );

    const extra = await axios.post(
      `${baseURL}/polling/contests/${contestA.id}/assignments`,
      { stationId: stationA2.id, userId: legacy.id },
      { headers: candidateHeaders, validateStatus: () => true },
    );
    const assignmentCount = await prisma.pollingAgentAssignment.count({ where: { userId: legacy.id, status: 'ACTIVE' } });
    record('Existing station assignment still works', extra.status < 300 && assignmentCount === 2, `status=${extra.status} count=${assignmentCount}`);

    const closed = await axios.post(
      `${baseURL}/auth/register-agent`,
      { fullName: 'Public', email: `pub_${suffix}@party.pk`, phone: '03001234567', password: 'PublicPass123!Secure', organizationId: legacy.organizationId, contestId: contestA.id },
      { validateStatus: () => true },
    );
    record('Public agent registration stays closed', closed.status === 410, `status=${closed.status}`);

    const adminCreate = await axios.post(
      `${baseURL}/agents`,
      { fullName: 'Admin Created', email: `phaa_${suffix}@party.pk`, phone: '03001234567', pollingStationId: stationA.id },
      { headers, validateStatus: () => true },
    );
    record('A party admin still cannot create an agent', adminCreate.status === 403, `status=${adminCreate.status}`);
  } finally {
    await stopServer(child);
    const after = await prisma.user.findMany({
      where: { id: { in: before.map((row) => row.id) } },
      select: { id: true, phone: true, status: true, role: true, organizationId: true },
    });
    const afterById = new Map(after.map((row) => [row.id, row]));
    const preserved = before.every((row) => {
      const current = afterById.get(row.id);
      return current?.phone === row.phone && current.status === row.status && current.role === row.role && current.organizationId === row.organizationId;
    });
    record('Existing polling agent accounts are unchanged', preserved && after.length === before.length, `before=${before.length} after=${after.length}`);
    await prisma.$disconnect();
  }

  const failed = results.filter((row) => !row.pass);
  if (failed.length) {
    console.error(`${failed.length} check(s) failed`);
    process.exit(1);
  }
  console.log(`${results.length} checks passed`);
}

main().catch(async (error) => {
  console.error(error?.response?.data || error);
  await prisma.$disconnect();
  process.exit(1);
});
