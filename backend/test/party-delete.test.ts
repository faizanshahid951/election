import "reflect-metadata";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { AdminController } from "../src/admin/admin.controller";
import { AdminService } from "../src/admin/admin.service";
import { ROLES_KEY } from "../src/common/decorators/roles.decorator";
import { PrismaService } from "../src/prisma/prisma.service";

process.env.DATABASE_URL = "postgresql://faizanshahid@localhost:5432/election_command_import_verify";

const results: string[] = [];
function record(name: string, ok: boolean, detail = "") {
  const line = `${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`;
  results.push(line);
  console.log(line);
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function main() {
  const methodRoles = Reflect.getMetadata(ROLES_KEY, AdminController.prototype.deleteParty);
  const classRoles = Reflect.getMetadata(ROLES_KEY, AdminController);
  record(
    "only Super Admin is allowed to delete a party",
    Array.isArray(methodRoles) && methodRoles.length === 1 && methodRoles[0] === UserRole.SUPER_ADMIN && Array.isArray(classRoles) && classRoles.includes(UserRole.SUPER_ADMIN),
    `method ${JSON.stringify(methodRoles)}`,
  );

  const prisma = new PrismaService();
  await prisma.$connect();
  const admin = new AdminService(prisma, { disconnectOrg() {} } as never, {} as never, { get: () => "false" } as never);
  const onboarding = new AdminService(
    prisma,
    { disconnectOrg() {} } as never,
    { appPublicUrl: () => "http://localhost", sendAccountWelcome: async () => ({ provider: "test", delivered: true }) } as never,
    { get: (key: string) => (key === "SUPER_ADMIN_CREATE_PARTY" ? "true" : undefined) } as never,
  );
  const actor = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN" }, select: { id: true } });
  if (!actor) throw new Error("The isolated database needs a Super Admin.");
  const stamp = Date.now().toString().slice(-8);
  const created: string[] = [];

  async function party(suffix: string) {
    const row = await prisma.organization.create({
      data: { code: `DELP${stamp}${suffix}`, name: `Delete Probe ${stamp} ${suffix}`, status: "ACTIVE", isSynthetic: true },
    });
    created.push(row.id);
    return row;
  }

  try {
    let missing = "";
    try {
      await admin.deleteParty("00000000-0000-4000-8000-000000000000", actor.id);
    } catch (error) {
      missing = error instanceof NotFoundException ? message(error) : message(error);
    }
    record("a missing party is rejected", missing.includes("not found"), missing);

    const empty = await party("A");
    const removed = await admin.deleteParty(empty.id, actor.id);
    const gone = await prisma.organization.findUnique({ where: { id: empty.id } });
    const log = await prisma.auditLog.findFirst({
      where: { action: "ORGANIZATION_DELETED", entityType: "Organization", entityId: empty.id },
    });
    const metadata = log?.metadata && typeof log.metadata === "object" ? (log.metadata as { code?: string; name?: string }) : {};
    record(
      "an empty party is permanently deleted and recorded",
      gone === null && removed.message.includes(empty.name) && log?.organizationId == null && metadata.code === empty.code && metadata.name === empty.name,
      removed.message,
    );

    const staffed = await party("B");
    const account = await prisma.user.create({
      data: {
        email: `delete-probe-${stamp}@example.test`,
        fullName: "Delete Probe Admin",
        passwordHash: "not-a-real-password",
        role: "PARTY_ADMIN",
        status: "INVITED",
        organizationId: staffed.id,
      },
    });
    let blocked = "";
    try {
      await admin.deleteParty(staffed.id, actor.id);
    } catch (error) {
      blocked = error instanceof ConflictException ? message(error) : message(error);
    }
    const stillThere = await prisma.organization.findUnique({ where: { id: staffed.id }, select: { id: true } });
    const accountRemains = await prisma.user.findUnique({ where: { id: account.id }, select: { organizationId: true } });
    const noDeleteLog = await prisma.auditLog.count({ where: { action: "ORGANIZATION_DELETED", entityId: staffed.id } });
    record(
      "a party with an account is kept and the reason is returned",
      blocked.includes("1 party admin account") && blocked.includes("were not changed") && stillThere?.id === staffed.id && accountRemains?.organizationId === staffed.id && noDeleteLog === 0,
      blocked,
    );

    const historical = await party("C");
    const prior = await prisma.auditLog.create({
      data: {
        userId: actor.id,
        organizationId: historical.id,
        action: "ORGANIZATION_UPDATED",
        entityType: "Organization",
        entityId: historical.id,
        metadata: { probe: stamp },
      },
    });
    const historyRemoved = await admin.deleteParty(historical.id, actor.id);
    const historyRow = await prisma.auditLog.findUnique({ where: { id: prior.id } });
    const historyMeta = historyRow?.metadata && typeof historyRow.metadata === "object" ? (historyRow.metadata as { code?: string; name?: string; probe?: string }) : {};
    const historyParty = await prisma.organization.findUnique({ where: { id: historical.id }, select: { id: true } });
    record(
      "activity history alone does not block deletion and keeps the party name and code",
      historyRemoved.message.includes(historical.name) && historyParty === null && historyRow?.organizationId == null && historyMeta.code === historical.code && historyMeta.name === historical.name && historyMeta.probe === stamp,
      historyRemoved.message,
    );

    const createdParty = await onboarding.createParty(
      {
        code: `DELP${stamp}E`,
        name: `Delete Probe ${stamp} Created`,
        officialSymbol: "Star",
        adminFullName: "Created Probe Admin",
        adminEmail: `created-probe-${stamp}@example.test`,
      },
      actor.id,
    );
    created.push(createdParty.organization.id);
    const createdLogs = await prisma.auditLog.findMany({
      where: { organizationId: createdParty.organization.id },
      select: { id: true, action: true },
    });
    let createdBlocked = "";
    try {
      await admin.deleteParty(createdParty.organization.id, actor.id);
    } catch (error) {
      createdBlocked = error instanceof ConflictException ? message(error) : message(error);
    }
    record(
      "the normal create workflow writes activity history and the party admin still blocks deletion",
      createdLogs.some((row) => row.action === "ORGANIZATION_AND_PARTY_ADMIN_CREATED") && createdBlocked.includes("1 party admin account") && !createdBlocked.includes("activity log"),
      createdBlocked,
    );
    await prisma.user.delete({ where: { id: createdParty.partyAdmin.id } });
    const createdRemoved = await admin.deleteParty(createdParty.organization.id, actor.id);
    const createdGone = await prisma.organization.findUnique({ where: { id: createdParty.organization.id } });
    const preserved = await prisma.auditLog.findMany({ where: { id: { in: createdLogs.map((row) => row.id) } } });
    record(
      "a created party can be deleted once it is otherwise empty, and its activity history keeps the name and code",
      createdRemoved.message.includes(createdParty.organization.name) && createdGone === null && preserved.length === createdLogs.length && preserved.every((row) => {
        const meta = row.metadata && typeof row.metadata === "object" ? (row.metadata as { code?: string; name?: string }) : {};
        return row.organizationId == null && meta.code === createdParty.organization.code && meta.name === createdParty.organization.name;
      }),
      `${preserved.length} activity entries preserved`,
    );

    const linked = await party("D");
    const identity = await prisma.contestantIdentity.create({
      data: {
        contestId: "00000000-0000-4000-8000-0000000000d1",
        displayName: `Probe ${stamp}`,
        affiliation: "OWN_PARTY",
        createdByOrganizationId: linked.id,
      },
    });
    const correction = await prisma.finalCorrectionRequest.create({
      data: {
        organizationId: linked.id,
        contestId: "00000000-0000-4000-8000-0000000000d2",
        pollingStationId: "00000000-0000-4000-8000-0000000000d3",
        contestantId: identity.id,
        baseSubmissionId: "00000000-0000-4000-8000-0000000000d4",
        baseVersion: 1,
        previousVotes: 1,
        correctedVotes: 2,
        reason: "probe",
        requestedByUserId: actor.id,
        requestIdempotencyKey: `delete-probe-${stamp}`,
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: actor.id,
        organizationId: linked.id,
        action: "ORGANIZATION_UPDATED",
        entityType: "Organization",
        entityId: linked.id,
        metadata: { probe: stamp },
      },
    });
    await prisma.partyAdminCandidateIdempotency.create({
      data: {
        organizationId: linked.id,
        idempotencyKey: `delete-probe-${stamp}`,
        requestFingerprint: stamp,
        responseJson: {},
      },
    });
    let linkedBlocked = "";
    try {
      await admin.deleteParty(linked.id, actor.id);
    } catch (error) {
      linkedBlocked = error instanceof ConflictException ? message(error) : message(error);
    }
    const identityRemains = await prisma.contestantIdentity.findUnique({ where: { id: identity.id }, select: { id: true } });
    const correctionRemains = await prisma.finalCorrectionRequest.findUnique({ where: { id: correction.id }, select: { id: true } });
    record(
      "contestant history and correction records block deletion",
      linkedBlocked.includes("1 contestant identity") && linkedBlocked.includes("1 correction request") && linkedBlocked.includes("1 candidate request receipt") && !linkedBlocked.includes("activity log") && Boolean(identityRemains) && Boolean(correctionRemains),
      linkedBlocked,
    );
  } finally {
    const orgs = await prisma.organization.findMany({ where: { id: { in: created } }, select: { id: true } });
    const orgIds = orgs.map((row) => row.id);
    if (orgIds.length) {
      await prisma.user.deleteMany({ where: { organizationId: { in: orgIds } } });
      await prisma.contestantIdentity.deleteMany({ where: { createdByOrganizationId: { in: orgIds } } });
      await prisma.finalCorrectionRequest.deleteMany({ where: { organizationId: { in: orgIds } } });
      await prisma.partyAdminCandidateIdempotency.deleteMany({ where: { organizationId: { in: orgIds } } });
      await prisma.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
      await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    }
    await prisma.user.deleteMany({ where: { email: { in: [`delete-probe-${stamp}@example.test`, `created-probe-${stamp}@example.test`] } } });
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { entityId: { in: created } },
          { metadata: { path: ["code"], string_starts_with: `DELP${stamp}` } },
        ],
      },
    });
    await prisma.$disconnect();
    console.log("\n" + results.join("\n"));
  }
  if (results.some((line) => line.startsWith("FAIL"))) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
