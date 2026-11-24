import { PrismaClient, UserRole, AccountStatus, ElectionType, ElectionStatus } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

async function main() {
  console.log('[Seed] Starting database seed...');

  const superAdminEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const superAdminPassword = process.env.SUPER_ADMIN_PASSWORD || 'ChangeMeInProd123!Secure';
  const superAdminName = process.env.SUPER_ADMIN_NAME || 'Platform Super Administrator';

  const existingSuperAdmin = await prisma.user.findUnique({
    where: { email: superAdminEmail },
  });

  if (!existingSuperAdmin) {
    const passwordHash = await argon2.hash(superAdminPassword);
    const superAdmin = await prisma.user.create({
      data: {
        email: superAdminEmail,
        fullName: superAdminName,
        passwordHash,
        role: UserRole.SUPER_ADMIN,
        status: AccountStatus.ACTIVE,
      },
    });
    console.log(`[Seed] Super Admin created: ${superAdmin.email} (${superAdmin.id})`);
  } else {
    console.log(`[Seed] Super Admin already exists: ${existingSuperAdmin.email}`);
  }

  // Demonstration / Synthetic Development Organization
  const demoOrgCode = 'DEMO-PRP';
  let demoOrg = await prisma.organization.findUnique({
    where: { code: demoOrgCode },
  });

  if (!demoOrg) {
    demoOrg = await prisma.organization.create({
      data: {
        code: demoOrgCode,
        name: "Demonstration People's Reform Party (Synthetic)",
        officialSymbol: 'Lantern',
        status: AccountStatus.ACTIVE,
        isSynthetic: true,
      },
    });
    console.log(`[Seed] Demonstration Synthetic Organization created: ${demoOrg.name}`);
  }

  // Demonstration Synthetic Election
  const electionTitle = '2024 Pakistan General Elections (Synthetic Demo)';
  let demoElection = await prisma.election.findFirst({
    where: { title: electionTitle },
  });

  if (!demoElection) {
    demoElection = await prisma.election.create({
      data: {
        title: electionTitle,
        type: ElectionType.NATIONAL_ASSEMBLY,
        date: new Date('2024-02-08T00:00:00.000Z'),
        status: ElectionStatus.POLLING_ACTIVE,
        isSynthetic: true,
      },
    });
    console.log(`[Seed] Demonstration Synthetic Election created: ${demoElection.title}`);
  }

  // Demonstration Synthetic Constituency NA-118
  const constituencyCode = 'NA-118';
  let demoConstituency = await prisma.constituency.findUnique({
    where: {
      electionId_code: {
        electionId: demoElection.id,
        code: constituencyCode,
      },
    },
  });

  if (!demoConstituency) {
    demoConstituency = await prisma.constituency.create({
      data: {
        electionId: demoElection.id,
        code: constituencyCode,
        name: 'Lahore-II (Synthetic Demo)',
        assembly: 'National Assembly',
        province: 'Punjab',
        district: 'Lahore',
        registeredVoters: 524000,
        isSynthetic: true,
      },
    });
    console.log(`[Seed] Demonstration Synthetic Constituency created: ${demoConstituency.code}`);
  }

  console.log('[Seed] Database seeding completed successfully.');
}

main()
  .catch((e) => {
    console.error('[Seed] Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
