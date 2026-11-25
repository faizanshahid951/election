const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const fs = require('fs');

async function run() {
  const baseURL = 'http://localhost:3000';
  const prisma = new PrismaClient();
  const envContent = fs.readFileSync('.env', 'utf8');
  const match = envContent.match(/SUPER_ADMIN_PASSWORD="([^"]+)"/);
  const superAdminPassword = match ? match[1] : process.env.SUPER_ADMIN_PASSWORD;
  if (!superAdminPassword) throw new Error('SUPER_ADMIN_PASSWORD missing');

  const suffix = Math.floor(Math.random() * 90000) + 10000;
  const sa = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: 'superadmin@electioncommand.internal',
    password: superAdminPassword,
  });
  const saToken = sa.data.accessToken;

  const partyRes = await axios.post(
    baseURL + '/admin/parties',
    {
      code: 'CAP-' + suffix,
      name: 'Candidate Approval Party ' + suffix,
      adminFullName: 'Cap Admin',
      adminEmail: `cap_admin_${suffix}@party.pk`,
      adminPassword: 'Password123!Secure',
    },
    { headers: { Authorization: 'Bearer ' + saToken } },
  );
  const partyId = partyRes.data.organization.id;

  const pa = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: `cap_admin_${suffix}@party.pk`,
    password: 'Password123!Secure',
  });
  const paToken = pa.data.accessToken;

  const elections = await axios.get(baseURL + '/auth/registration-elections');
  const parties = await axios.get(baseURL + '/auth/registration-parties');
  if (!parties.data.find((p) => p.id === partyId)) {
    throw new Error('Active party missing from public registration dropdown.');
  }
  const contest = await prisma.electionContest.findFirst({
    where: { constituency: { code: 'NA-118', electionId: elections.data[0].id } },
    include: { constituency: true },
  }) || await prisma.electionContest.findFirst({
    where: { constituency: { electionId: elections.data[0].id } },
    include: { constituency: true },
  });
  if (!contest) throw new Error('Eligible contest missing.');

  const payload = {
    fullName: 'Approval Candidate',
    email: `cap_cand_${suffix}@test.pk`,
    phone: `0321${suffix}`,
    password: 'CandidatePass123!Secure',
    organizationId: partyId,
    requestedElectionId: elections.data[0].id,
    requestedConstituencyCode: contest.constituency.code,
  };
  const submitted = await axios.post(baseURL + '/auth/register-candidate', payload);
  if (submitted.data.status !== 'PENDING') {
    throw new Error('Expected PENDING status, got ' + submitted.data.status);
  }
  const requestId = submitted.data.requestId;

  try {
    await axios.post(baseURL + '/auth/register-candidate', payload);
    throw new Error('Duplicate submit was accepted');
  } catch (err) {
    if (err.response?.status !== 409) throw err;
    console.log(' -> Duplicate submit blocked');
  }

  try {
    await axios.post(baseURL + '/auth/login', {
      emailOrPhone: payload.email,
      password: payload.password,
    });
    throw new Error('Pending candidate logged in');
  } catch (err) {
    const message = err.response?.data?.message || '';
    if (!String(message).includes('pending Party Admin')) throw err;
    console.log(' -> Pending login blocked');
  }

  try {
    await axios.get(baseURL + '/admin/candidate-requests', {
      headers: { Authorization: 'Bearer ' + saToken },
    });
    throw new Error('Super Admin listed candidate requests');
  } catch (err) {
    if (![401, 403, 404].includes(err.response?.status)) throw err;
    console.log(' -> Super Admin cannot approve candidates');
  }

  const listed = await axios.get(baseURL + '/party/candidates/pending', {
    headers: { Authorization: 'Bearer ' + paToken },
  });
  const found = listed.data.find((row) => row.id === requestId);
  if (!found) throw new Error('Party Admin did not see pending request');

  const approved = await axios.post(
    baseURL + `/party/candidates/${requestId}/approve`,
    { contestId: contest.id },
    { headers: { Authorization: 'Bearer ' + paToken } },
  );
  console.log(' -> Party Admin approved:', approved.data.message);

  const candLogin = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: payload.email,
    password: payload.password,
  });
  if (candLogin.data.user.role !== 'CANDIDATE' || candLogin.data.user.organizationId !== partyId) {
    throw new Error('Approved candidate not bound to authorized party');
  }

  const rejectParty = await axios.post(
    baseURL + '/admin/parties',
    {
      code: 'CAPR-' + suffix,
      name: 'Reject Party ' + suffix,
      adminFullName: 'Reject Admin',
      adminEmail: `cap_rej_admin_${suffix}@party.pk`,
      adminPassword: 'Password123!Secure',
    },
    { headers: { Authorization: 'Bearer ' + saToken } },
  );
  const rejectPayload = {
    fullName: 'Rejected Candidate',
    email: `cap_rej_${suffix}@test.pk`,
    phone: `0333${suffix}`,
    password: 'CandidatePass123!Secure',
    organizationId: rejectParty.data.organization.id,
    requestedElectionId: elections.data[0].id,
    requestedConstituencyCode: contest.constituency.code,
  };
  const rejectPa = await axios.post(baseURL + '/auth/login', {
    emailOrPhone: `cap_rej_admin_${suffix}@party.pk`,
    password: 'Password123!Secure',
  });
  const rejectReq = await axios.post(baseURL + '/auth/register-candidate', rejectPayload);
  await axios.post(
    baseURL + `/party/candidates/${rejectReq.data.requestId}/reject`,
    { rejectionReason: 'Incomplete affiliation documents.' },
    { headers: { Authorization: 'Bearer ' + rejectPa.data.accessToken } },
  );
  try {
    await axios.post(baseURL + '/auth/login', {
      emailOrPhone: rejectPayload.email,
      password: rejectPayload.password,
    });
    throw new Error('Rejected candidate logged in');
  } catch (err) {
    const message = err.response?.data?.message || '';
    if (!String(message).includes('not approved')) throw err;
    console.log(' -> Rejected login blocked');
  }

  const audit = await prisma.auditLog.findFirst({
    where: { action: 'CANDIDATE_REQUEST_APPROVED', entityId: approved.data.candidate.id },
  });
  if (!audit) throw new Error('Approval audit missing');

  const stored = await prisma.candidateRegistrationRequest.findUnique({ where: { id: requestId } });
  if (stored?.status !== 'APPROVED') throw new Error('Request was not marked APPROVED');

  console.log('\n>>> CANDIDATE REGISTRATION APPROVAL REGRESSION PASSED <<<');
  await prisma.$disconnect();
}

run().catch(async (err) => {
  console.error(err.response?.data || err.message);
  process.exit(1);
});
