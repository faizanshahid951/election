import { PrismaClient } from '@prisma/client';
import { assemblyCodeOf } from '../../src/registry/election-structure';

const legacyNames: Record<string, string> = {
  NATIONAL_ASSEMBLY: 'National Assembly',
  PROVINCIAL_ASSEMBLY: 'Provincial Assembly',
  LOCAL_GOVERNMENT: 'Local Government',
};

export async function catalogType(prisma: PrismaClient, name: string) {
  const existing = await prisma.electionTypeCatalog.findFirst({
    where: { name: { equals: name, mode: 'insensitive' } },
  });
  if (existing) return existing;
  return prisma.electionTypeCatalog.create({ data: { name, active: true } });
}

export async function openElection(prisma: PrismaClient, args: { data: Record<string, unknown> }) {
  const data = { ...args.data };
  const legacy = typeof data.type === 'string' ? data.type : undefined;
  const typeIds = Array.isArray(data.typeIds) ? data.typeIds.map(String) : undefined;
  delete data.type;
  delete data.typeIds;
  const election = await prisma.election.create({ data: data as never });
  const ids = typeIds?.length
    ? typeIds
    : [(await catalogType(prisma, legacyNames[legacy || ''] || 'National Assembly')).id];
  await prisma.electionTypeSelection.createMany({
    data: ids.map((electionTypeId) => ({ electionId: election.id, electionTypeId })),
    skipDuplicates: true,
  });
  return election;
}

export async function openSeat(prisma: PrismaClient, args: { data: Record<string, unknown> }) {
  const data = { ...args.data };
  const assembly = typeof data.assembly === 'string' ? data.assembly : undefined;
  delete data.assembly;
  const electionTypeId = typeof data.electionTypeId === 'string'
    ? data.electionTypeId
    : (await catalogType(prisma, assembly || 'National Assembly')).id;
  await prisma.electionTypeSelection.upsert({
    where: {
      electionId_electionTypeId: {
        electionId: String(data.electionId),
        electionTypeId,
      },
    },
    update: {},
    create: { electionId: String(data.electionId), electionTypeId },
  });
  const catalog = await prisma.electionTypeCatalog.findUnique({ where: { id: electionTypeId } });
  const assemblyCode = catalog ? assemblyCodeOf(catalog) : null;
  const body = assemblyCode ? await prisma.assemblyBody.findFirst({ where: { code: assemblyCode } }) : null;
  if (body) {
    await prisma.electionAssemblySelection.upsert({
      where: { electionId_assemblyBodyId: { electionId: String(data.electionId), assemblyBodyId: body.id } },
      update: {},
      create: { electionId: String(data.electionId), assemblyBodyId: body.id },
    });
  }
  return prisma.constituency.create({ data: { ...data, electionTypeId, ...(body ? { assemblyBodyId: body.id } : {}) } as never });
}
