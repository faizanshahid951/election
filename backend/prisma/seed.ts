import { PrismaClient, UserRole, AccountStatus, ElectionStatus } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

const provinces = [
  ['Punjab', 80],
  ['Sindh', 45],
  ['Khyber Pakhtunkhwa', 35],
  ['Balochistan', 22],
  ['Islamabad', 8],
  ['Gilgit-Baltistan', 6],
  ['AJK', 4],
] as const;

function generate200SyntheticSeats() {
  const seats: Array<{
    code: string;
    name: string;
    typeName: string;
    province: string;
    district: string;
    registeredVoters: number;
  }> = [];

  let provinceIndex = 0;
  let provinceStart = 0;

  for (let index = 0; index < 200; index += 1) {
    while (index >= provinceStart + provinces[provinceIndex][1]) {
      provinceStart += provinces[provinceIndex][1];
      provinceIndex += 1;
    }
    const province = provinces[provinceIndex][0];
    const code =
      index === 117
        ? 'NA-118'
        : index < 80
          ? `NA-${index + 1}`
          : index < 140
            ? `PP-${index - 79}`
            : index < 175
              ? `PS-${index - 139}`
              : `PA-${index - 174}`;

    const typeName =
      code.startsWith('NA-')
        ? 'National Assembly'
        : code.startsWith('PP-')
          ? 'Punjab Assembly'
          : code.startsWith('PS-')
            ? 'Sindh Assembly'
            : 'KPK / Provincial Assembly';

    const district =
      index === 117 || code === 'NA-118'
        ? 'Lahore'
        : `${province} District ${((index - provinceStart) % 8) + 1}`;

    const name =
      code === 'NA-118'
        ? 'Lahore-II (Synthetic Demo)'
        : `${district} Seat ${code} (Synthetic Demo)`;

    const registeredVoters = 180000 + ((index * 2311) % 150000);

    seats.push({
      code,
      name,
      typeName,
      province,
      district,
      registeredVoters,
    });
  }

  return seats;
}

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Development fixtures require a non-production environment.');
  console.log('[Seed] Starting database seed...');

  const superAdminEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const superAdminPassword = process.env.SUPER_ADMIN_PASSWORD;
  const superAdminName = process.env.SUPER_ADMIN_NAME || 'Platform Super Administrator';

  // 1. Super Admin
  const existingSuperAdmin = await prisma.user.findUnique({
    where: { email: superAdminEmail },
  });

  if (!existingSuperAdmin) {
    if (!superAdminPassword) throw new Error('Set SUPER_ADMIN_PASSWORD before bootstrapping.');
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

  // 2. Demonstration / Synthetic Development Organization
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

  // 3. Demonstration Synthetic Election
  const electionTitle = '2024 Pakistan General Elections (Synthetic Demo)';
  let demoElection = await prisma.election.findFirst({
    where: { title: electionTitle },
  });

  if (!demoElection) {
    demoElection = await prisma.election.create({
      data: {
        title: electionTitle,
        date: new Date('2024-02-08T00:00:00.000Z'),
        status: ElectionStatus.POLLING_ACTIVE,
        isSynthetic: true,
      },
    });
    console.log(`[Seed] Demonstration Synthetic Election created: ${demoElection.title}`);
  }

  // 4. Clean up any previous seed discrepancies in Constituency table for this demo election
  await prisma.electionContest.deleteMany({
    where: { constituency: { electionId: demoElection.id } },
  });
  await prisma.constituency.deleteMany({
    where: { electionId: demoElection.id },
  });

  // 5. Seed exactly 200 Synthetic Constituencies directly extracted from frontend logic
  const syntheticSeats = generate200SyntheticSeats();
  console.log(`[Seed] Inserting exactly ${syntheticSeats.length} synthetic demonstration constituencies...`);
  const typeIds = new Map<string, string>();
  for (const name of [...new Set(syntheticSeats.map((seat) => seat.typeName))]) {
    const existing = await prisma.electionTypeCatalog.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
    });
    const type = existing ?? (await prisma.electionTypeCatalog.create({ data: { name, active: true } }));
    typeIds.set(name, type.id);
  }
  await prisma.electionTypeSelection.createMany({
    data: [...typeIds.values()].map((electionTypeId) => ({ electionId: demoElection.id, electionTypeId })),
    skipDuplicates: true,
  });

  for (const seat of syntheticSeats) {
    const constituency = await prisma.constituency.create({
      data: {
        electionId: demoElection.id,
        code: seat.code,
        name: seat.name,
        electionTypeId: typeIds.get(seat.typeName)!,
        province: seat.province,
        district: seat.district,
        registeredVoters: seat.registeredVoters,
        isSynthetic: true,
      },
    });

    await prisma.electionContest.create({
      data: {
        constituencyId: constituency.id,
        contestTitle: `${seat.code} General Contest (Synthetic)`,
      },
    });
  }

  console.log(`[Seed] Successfully inserted exactly ${syntheticSeats.length} synthetic demonstration constituencies.`);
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
