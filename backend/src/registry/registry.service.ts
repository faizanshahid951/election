import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ElectionStatus, Prisma, UserRole } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { canonicalProvince, constituencyPrefixProblem, constituencyVoterProblem, normalizeConstituencyCode } from "./constituency-rules";
import { assemblyCodeOf, categoryCodeOf } from "./election-structure";
import {
  AssignmentInput,
  ContestInput,
  ContestEdit,
  ElectionInput,
  ElectionEdit,
  SeatInput,
  SeatEdit,
  RegistryQuery,
} from "./registry.dto";

type Actor = { id: string; role: UserRole; organizationId: string | null };

type Tx = Prisma.TransactionClient;
const candidateView = {
  id: true,
  electoralSymbol: true,
  organization: { select: { id: true, name: true } },
  user: { select: { id: true, fullName: true, status: true } },
  assignedContest: { include: { constituency: { include: { election: true } } } },
} satisfies Prisma.CandidateProfileSelect;

@Injectable()
export class RegistryService {
  constructor(private db: PrismaService) {}

  private contestScope(actor: Actor): Prisma.ElectionContestWhereInput {
    if (actor.role === "SUPER_ADMIN") return {};
    if (actor.role === "CANDIDATE") {
      return {
        contestRegistrations: {
          some: { candidateProfile: { userId: actor.id, organizationId: actor.organizationId ?? undefined } },
        },
      };
    }
    // Published reference data is shared for nominations. Draft configuration is private.
    return { constituency: { election: { status: { not: "DRAFT" } } } };
  }

  private seatWhere(actor: Actor, q: RegistryQuery): Prisma.ConstituencyWhereInput {
    const scope =
      actor.role === "CANDIDATE"
        ? { contests: { some: this.contestScope(actor) } }
        : actor.role === "PARTY_ADMIN"
          ? { election: { status: { not: ElectionStatus.DRAFT } } }
          : {};
    return {
      ...scope,
      electionId: q.electionId,
      id: q.constituencyId,
      province: q.province,
      district: q.district,
      ...(q.electionType
        ? { electionType: { name: { equals: q.electionType, mode: "insensitive" } } }
        : {}),
    };
  }

  private async page<T>(
    q: RegistryQuery,
    rows: Prisma.PrismaPromise<T[]>,
    count: Prisma.PrismaPromise<number>,
  ) {
    const [items, total] = await this.db.$transaction([rows, count], {
      isolationLevel: "RepeatableRead",
    });
    return { items, total, page: q.page, limit: q.limit };
  }
  elections(actor: Actor, q: RegistryQuery, id?: string) {
    const where: Prisma.ElectionWhereInput = {
      id: id || q.electionId,
      title: { contains: q.search, mode: "insensitive" },
      ...(actor.role === "CANDIDATE"
        ? { constituencies: { some: { contests: { some: this.contestScope(actor) } } } }
        : actor.role === "PARTY_ADMIN"
          ? { status: { not: "DRAFT" } }
          : {}),
    };
    return this.page(
      q,
      this.db.election.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: {
          category: { select: { id: true, code: true, name: true } },
          assemblySelections: {
            include: { assemblyBody: { select: { id: true, code: true, name: true } } },
          },
          typeSelections: {
            include: { electionType: { select: { id: true, code: true, name: true, active: true } } },
          },
          ...(id
            ? {
                constituencies: {
                  orderBy: { code: "asc" as const },
                  select: {
                    id: true,
                    code: true,
                    name: true,
                    province: true,
                    district: true,
                    registeredVoters: true,
                    contests: { select: { id: true, contestTitle: true }, orderBy: { createdAt: "asc" as const } },
                  },
                },
              }
            : {}),
        },
      }),
      this.db.election.count({ where }),
    ).then(async (result) => {
      const items = await this.withTypes(result.items);
      if (!id || actor.role !== "SUPER_ADMIN") return { ...result, items };
      const detailed = [];
      for (const item of items) {
        detailed.push({ ...item, reopen: await this.reopenEligibility(item.id, item.status) });
      }
      return { ...result, items: detailed };
    });
  }
  private async withTypes<T extends {
    id: string;
    assemblySelections?: { assemblyBody: { id: string; code: string; name: string } }[];
    typeSelections: { electionType: { id: string; code?: string | null; name: string; active: boolean } }[];
  }>(rows: T[]) {
    const ids = rows.map((row) => row.id);
    const seats = ids.length
      ? await this.db.constituency.findMany({
          where: { electionId: { in: ids } },
          select: { electionId: true, electionTypeId: true, assemblyBodyId: true, electionType: { select: { code: true, name: true } } },
        })
      : [];
    return rows.map((row) => {
      const { typeSelections, assemblySelections, ...rest } = row;
      const types = typeSelections
        .map((selection) => ({
          id: selection.electionType.id,
          code: selection.electionType.code || null,
          name: selection.electionType.name,
          active: selection.electionType.active,
          constituencyCount: seats.filter(
            (seat) => seat.electionId === row.id && seat.electionTypeId === selection.electionType.id,
          ).length,
        }))
        .sort((left, right) => left.name.localeCompare(right.name));
      const assemblies = (assemblySelections || [])
        .map((selection) => ({
          ...selection.assemblyBody,
          constituencyCount: seats.filter(
            (seat) =>
              seat.electionId === row.id &&
              (seat.assemblyBodyId === selection.assemblyBody.id || assemblyCodeOf(seat.electionType) === selection.assemblyBody.code),
          ).length,
        }))
        .sort((left, right) => left.name.localeCompare(right.name));
      return { ...rest, types, assemblies };
    });
  }
  async seats(actor: Actor, q: RegistryQuery, id?: string) {
    const where: Prisma.ConstituencyWhereInput = {
      ...this.seatWhere(actor, q),
      ...(id && { id }),
      ...(q.search && {
        OR: ["name", "code"].map((k) => ({ [k]: { contains: q.search, mode: "insensitive" } })),
      }),
    };
    const result = await this.page(
      q,
      this.db.constituency.findMany({
        where,
        include: {
          electionType: { select: { id: true, code: true, name: true, active: true } },
          assemblyBody: { select: { id: true, code: true, name: true } },
          election: {
            include: {
              category: { select: { id: true, code: true, name: true } },
              assemblySelections: { include: { assemblyBody: { select: { id: true, code: true, name: true } } } },
              typeSelections: { include: { electionType: { select: { id: true, code: true, name: true, active: true } } } },
            },
          },
          _count: { select: { pollingStations: true } },
          contests: {
            select: {
              id: true,
              contestTitle: true,
              _count: {
                select: {
                  candidates: true,
                  submissions: true,
                  agentAssignments: true,
                  stationLinks: true,
                  candidateProfiles: true,
                },
              },
            },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: [{ code: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.db.constituency.count({ where }),
    );
    return { ...result, items: result.items.map((row) => this.presentSeat(row)) };
  }
  private presentSeat<T extends {
    electionType: { id: string; name: string; active: boolean } | null;
    _count: { pollingStations: number };
    contests: { _count: Record<string, number> }[];
    election: {
      category?: { id: string; code: string; name: string } | null;
      assemblySelections?: { assemblyBody: { id: string; code: string; name: string } }[];
      typeSelections: { electionType: { id: string; name: string; active: boolean } }[];
    };
  }>(row: T) {
    const { typeSelections, assemblySelections, category, ...election } = row.election;
    const types = typeSelections
      .map((selection) => selection.electionType)
      .sort((left, right) => left.name.localeCompare(right.name));
    const assemblies = (assemblySelections || [])
      .map((selection) => selection.assemblyBody)
      .sort((left, right) => left.name.localeCompare(right.name));
    const typeLocked =
      row._count.pollingStations > 0 ||
      row.contests.some((contest) => Object.values(contest._count).some((count) => count > 0));
    return { ...row, election: { ...election, category: category || null, types, assemblies }, typeLocked };
  }
  async contests(actor: Actor, q: RegistryQuery, id?: string) {
    const where: Prisma.ElectionContestWhereInput = {
      id,
      AND: [this.contestScope(actor), { constituency: this.seatWhere(actor, q) }],
      contestTitle: { contains: q.search, mode: "insensitive" },
    };
    const ownRoster = actor.role !== "SUPER_ADMIN";
    const organizationId = actor.organizationId || "unavailable";
    const result = await this.page(
      q,
      this.db.electionContest.findMany({
        where,
        include: {
          constituency: {
            include: {
              electionType: { select: { id: true, code: true, name: true, active: true } },
              assemblyBody: { select: { id: true, code: true, name: true } },
              election: {
                include: {
                  category: { select: { id: true, code: true, name: true } },
                  assemblySelections: { include: { assemblyBody: { select: { id: true, code: true, name: true } } } },
                  typeSelections: { include: { electionType: { select: { id: true, code: true, name: true, active: true } } } },
                },
              },
            },
          },
          candidates: {
            where: ownRoster ? { managedByOrganizationId: organizationId } : {},
            select: {
              id: true,
              candidateName: true,
              partyName: true,
              ballotNumber: true,
              affiliation: true,
              rosterStatus: true,
              managedByOrganizationId: true,
              managedByOrganization: { select: { id: true, name: true, code: true } },
              identity: { select: { provenance: true, verificationStatus: true } },
            },
            orderBy: [{ ballotNumber: "asc" }, { id: "asc" }],
          },
          contestantRosters: {
            where: ownRoster ? { organizationId } : {},
            select: {
              organizationId: true,
              status: true,
              version: true,
              officiallyVerified: true,
              organization: { select: { id: true, name: true, code: true } },
            },
          },
        },
        orderBy: [{ contestTitle: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.db.electionContest.count({ where }),
    );
    return {
      ...result,
      items: result.items.map((item) => this.withParticipantRosters(item)),
    };
  }
  candidates(actor: Actor, q: RegistryQuery, id?: string) {
    const where: Prisma.CandidateProfileWhereInput = {
      id,
      ...(actor.role === "PARTY_ADMIN"
        ? { organizationId: actor.organizationId }
        : actor.role === "CANDIDATE"
          ? { userId: actor.id }
          : {}),
      user: { fullName: { contains: q.search, mode: "insensitive" } },
      ...((q.electionId || q.constituencyId || q.province || q.district || q.electionType) && {
        assignedContest: { constituency: this.seatWhere(actor, q) },
      }),
    };
    return this.page(
      q,
      this.db.candidateProfile.findMany({
        where,
        select: candidateView,
        orderBy: [{ user: { fullName: "asc" } }, { id: "asc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.db.candidateProfile.count({ where }),
    );
  }
  private withParticipantRosters<T extends {
    candidates: {
      id: string;
      candidateName: string;
      partyName: string;
      ballotNumber: number;
      affiliation: string;
      rosterStatus: string;
      managedByOrganizationId: string | null;
      managedByOrganization: { id: string; name: string; code: string } | null;
      identity: { provenance: string; verificationStatus: string } | null;
    }[];
    contestantRosters: {
      organizationId: string;
      status: string;
      version: number;
      officiallyVerified: boolean;
      organization: { id: string; name: string; code: string };
    }[];
  }>(item: T) {
    const groups = new Map<string, {
      organizationId: string | null;
      organizationName: string;
      organizationCode: string | null;
      publicationStatus: string;
      version: number | null;
      officiallyVerified: boolean;
      contestants: {
        id: string;
        candidateName: string;
        partyName: string;
        ballotNumber: number;
        affiliation: string;
        rosterStatus: string;
        verificationStatus: string;
        provenance: string | null;
      }[];
    }>();
    for (const roster of item.contestantRosters) {
      groups.set(roster.organizationId, {
        organizationId: roster.organizationId,
        organizationName: roster.organization.name,
        organizationCode: roster.organization.code,
        publicationStatus: roster.status,
        version: roster.version,
        officiallyVerified: roster.officiallyVerified,
        contestants: [],
      });
    }
    for (const row of item.candidates) {
      const key = row.managedByOrganizationId || "unscoped";
      const group = groups.get(key) || {
        organizationId: row.managedByOrganizationId,
        organizationName: row.managedByOrganization?.name || "Unscoped roster",
        organizationCode: row.managedByOrganization?.code || null,
        publicationStatus: "NOT_PUBLISHED",
        version: null,
        officiallyVerified: false,
        contestants: [],
      };
      group.contestants.push({
        id: row.id,
        candidateName: row.candidateName,
        partyName: row.partyName,
        ballotNumber: row.ballotNumber,
        affiliation: row.affiliation,
        rosterStatus: row.rosterStatus,
        verificationStatus: row.identity?.verificationStatus || "UNVERIFIED",
        provenance: row.identity?.provenance || null,
      });
      groups.set(key, group);
    }
    const participantRosters = [...groups.values()]
      .map((group) => {
        const numbers = group.contestants.map((row) => row.ballotNumber);
        return {
          ...group,
          contestantCount: group.contestants.length,
          ballotConflict: new Set(numbers).size !== numbers.length,
        };
      })
      .sort((left, right) => left.organizationName.localeCompare(right.organizationName));
    const { contestantRosters: _rosters, ...rest } = item;
    return { ...rest, participantRosters };
  }

  async detail<T>(result: Promise<{ items: T[] }>) {
    const row = (await result).items[0];
    if (!row) throw new NotFoundException();
    return row;
  }

  private async write<T extends { id: string }>(
    actor: Actor,
    action: string,
    entityType: string,
    fn: (tx: Tx) => Promise<T>,
    metadata?: Prisma.InputJsonValue,
  ) {
    // Retry serializable transactions when concurrent administrators modify the same reference records.
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.$transaction(
          async (tx) => {
            const row = await fn(tx);
            await tx.auditLog.create({
              data: {
                userId: actor.id,
                organizationId: actor.organizationId,
                action,
                entityType,
                entityId: row.id,
                ...(metadata === undefined ? {} : { metadata }),
              },
            });
            return row;
          },
          { isolationLevel: "Serializable" },
        );
      } catch (e) {
        if (e.code === "P2034" && attempt < 3) continue;
        if (["P2002", "P2034"].includes(e.code))
          throw new ConflictException("Conflicting reference record or concurrent change.");
        if (["P2025", "P2003"].includes(e.code))
          throw new NotFoundException("Related record unavailable.");
        throw e;
      }
    }
  }
  categories() {
    return this.db.electionCategory.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { elections: true } } },
    }).then((rows) => rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description,
      electionCount: row._count.elections,
    })));
  }
  assemblies() {
    return this.db.assemblyBody.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { elections: true, constituencies: true } } },
    }).then((rows) => rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description,
      electionCount: row._count.elections,
      constituencyCount: row._count.constituencies,
    })));
  }
  private catalogCode(code: string) {
    const cleaned = code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]+$/.test(cleaned) || cleaned.length > 16) {
      throw new BadRequestException("Code must use letters, numbers, hyphens, or underscores.");
    }
    return cleaned;
  }
  private catalogName(name: string, label: string) {
    const cleaned = name.trim().replace(/\s+/g, " ");
    if (!cleaned) throw new BadRequestException(`${label} is required.`);
    if (cleaned.length > 120) throw new BadRequestException(`${label} must be 120 characters or fewer.`);
    return cleaned;
  }
  private catalogDescription(value?: string | null) {
    if (value === undefined) return undefined;
    const cleaned = value.trim().replace(/\s+/g, " ");
    return cleaned || null;
  }
  private async catalogTaken(
    tx: Tx,
    model: "electionCategory" | "assemblyBody",
    code: string,
    name: string,
    id?: string,
  ) {
    const rows = model === "electionCategory"
      ? await tx.electionCategory.findMany({ select: { id: true, code: true, name: true } })
      : await tx.assemblyBody.findMany({ select: { id: true, code: true, name: true } });
    const others = rows.filter((row) => row.id !== id);
    if (others.some((row) => row.code.toLowerCase() === code.toLowerCase())) {
      throw new ConflictException("This code is already in use.");
    }
    if (others.some((row) => row.name.toLowerCase() === name.toLowerCase())) {
      throw new ConflictException("This name is already in use.");
    }
  }
  createCategory(actor: Actor, input: { code: string; name: string; description?: string }) {
    const code = this.catalogCode(input.code);
    const name = this.catalogName(input.name, "Category name");
    const description = this.catalogDescription(input.description) ?? null;
    return this.write(actor, "ELECTION_CATEGORY_CREATED", "ElectionCategory", async (tx) => {
      await this.catalogTaken(tx, "electionCategory", code, name);
      return tx.electionCategory.create({ data: { code, name, description } });
    }, { code, name });
  }
  updateCategory(actor: Actor, id: string, input: { code?: string; name?: string; description?: string }) {
    const code = input.code === undefined ? undefined : this.catalogCode(input.code);
    const name = input.name === undefined ? undefined : this.catalogName(input.name, "Category name");
    const description = this.catalogDescription(input.description);
    return this.write(actor, "ELECTION_CATEGORY_UPDATED", "ElectionCategory", async (tx) => {
      const current = await tx.electionCategory.findUnique({ where: { id }, include: { _count: { select: { elections: true } } } });
      if (!current) throw new NotFoundException("Election category was not found.");
      const nextCode = code ?? current.code;
      const nextName = name ?? current.name;
      if (nextCode !== current.code && current._count.elections) {
        throw new ConflictException("This code is linked to an election and cannot be changed.");
      }
      await this.catalogTaken(tx, "electionCategory", nextCode, nextName, id);
      return tx.electionCategory.update({
        where: { id },
        data: { code: nextCode, name: nextName, ...(description !== undefined ? { description } : {}) },
      });
    }, { code: code ?? null, name: name ?? null });
  }
  createAssembly(actor: Actor, input: { code: string; name: string; description?: string }) {
    const code = this.catalogCode(input.code);
    const name = this.catalogName(input.name, "Assembly name");
    const description = this.catalogDescription(input.description) ?? null;
    return this.write(actor, "ASSEMBLY_BODY_CREATED", "AssemblyBody", async (tx) => {
      await this.catalogTaken(tx, "assemblyBody", code, name);
      return tx.assemblyBody.create({ data: { code, name, description } });
    }, { code, name });
  }
  updateAssembly(actor: Actor, id: string, input: { code?: string; name?: string; description?: string }) {
    const code = input.code === undefined ? undefined : this.catalogCode(input.code);
    const name = input.name === undefined ? undefined : this.catalogName(input.name, "Assembly name");
    const description = this.catalogDescription(input.description);
    return this.write(actor, "ASSEMBLY_BODY_UPDATED", "AssemblyBody", async (tx) => {
      const current = await tx.assemblyBody.findUnique({
        where: { id },
        include: { _count: { select: { elections: true, constituencies: true } } },
      });
      if (!current) throw new NotFoundException("Assembly type was not found.");
      const nextCode = code ?? current.code;
      const nextName = name ?? current.name;
      if (nextCode !== current.code && (current._count.elections || current._count.constituencies)) {
        throw new ConflictException("This code is linked to an election or constituency and cannot be changed.");
      }
      await this.catalogTaken(tx, "assemblyBody", nextCode, nextName, id);
      return tx.assemblyBody.update({
        where: { id },
        data: { code: nextCode, name: nextName, ...(description !== undefined ? { description } : {}) },
      });
    }, { code: code ?? null, name: name ?? null });
  }
  electionTypes() {
    return this.db.electionTypeCatalog.findMany({
      orderBy: [{ name: "asc" }, { id: "asc" }],
      include: { _count: { select: { elections: true, constituencies: true } } },
    }).then((rows) => rows.map((row) => ({
      id: row.id,
      name: row.name,
      active: row.active,
      electionCount: row._count.elections,
      constituencyCount: row._count.constituencies,
    })));
  }
  private cleanTypeName(name: string) {
    const cleaned = name.trim().replace(/\s+/g, " ");
    if (!cleaned) throw new BadRequestException("Election type name is required.");
    return cleaned;
  }
  private async nameTaken(tx: Tx, name: string, id?: string) {
    const existing = await tx.electionTypeCatalog.findFirst({
      where: {
        name: { equals: name, mode: "insensitive" },
        ...(id ? { id: { not: id } } : {}),
      },
      select: { id: true },
    });
    if (existing) throw new ConflictException("An election type with this name already exists.");
  }
  createElectionType(actor: Actor, name: string) {
    const cleaned = this.cleanTypeName(name);
    return this.write(actor, "ELECTION_TYPE_CREATED", "ElectionType", async (tx) => {
      await this.nameTaken(tx, cleaned);
      return tx.electionTypeCatalog.create({ data: { name: cleaned, active: true } });
    }, { name: cleaned });
  }
  updateElectionType(actor: Actor, id: string, input: { name?: string; active?: boolean }) {
    const nextName = input.name === undefined ? undefined : this.cleanTypeName(input.name);
    const meta: { previousName?: string; name?: string; active?: boolean } = {};
    return this.write(actor, input.active === false && nextName === undefined ? "ELECTION_TYPE_DEACTIVATED" : input.active === true && nextName === undefined ? "ELECTION_TYPE_ACTIVATED" : "ELECTION_TYPE_RENAMED", "ElectionType", async (tx) => {
      const current = await tx.electionTypeCatalog.findUniqueOrThrow({ where: { id } });
      if (nextName !== undefined) {
        await this.nameTaken(tx, nextName, id);
        meta.previousName = current.name;
        meta.name = nextName;
      }
      if (input.active !== undefined) meta.active = input.active;
      return tx.electionTypeCatalog.update({
        where: { id },
        data: {
          ...(nextName !== undefined ? { name: nextName } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
      });
    }, meta);
  }
  deleteElectionType(actor: Actor, id: string) {
    const meta = { name: "" };
    return this.write(actor, "ELECTION_TYPE_DELETED", "ElectionType", async (tx) => {
      const current = await tx.electionTypeCatalog.findUniqueOrThrow({
        where: { id },
        include: { _count: { select: { elections: true, constituencies: true } } },
      });
      if (current._count.elections || current._count.constituencies) {
        throw new ConflictException("This election type is in use and cannot be deleted.");
      }
      meta.name = current.name;
      await tx.electionTypeCatalog.delete({ where: { id } });
      return { id: current.id };
    }, meta);
  }
  private editable(status: ElectionStatus) {
    if (status === "ARCHIVED") throw new ConflictException("Election is archived.");
  }
  private async selectedTypes(tx: Tx, input: { typeIds?: string[] }, electionId?: string) {
    if (!input.typeIds) return null;
    const unique = [...new Set(input.typeIds)];
    if (!unique.length) throw new BadRequestException("Select at least one election type.");
    const rows = await tx.electionTypeCatalog.findMany({ where: { id: { in: unique } } });
    if (rows.length !== unique.length) throw new BadRequestException("One or more election types do not exist.");
    const current = electionId
      ? new Set((await tx.electionTypeSelection.findMany({ where: { electionId }, select: { electionTypeId: true } })).map((row) => row.electionTypeId))
      : new Set<string>();
    const inactive = rows.find((row) => !row.active && !current.has(row.id));
    if (inactive) throw new BadRequestException("Inactive election types cannot be added.");
    const byId = new Map(rows.map((row) => [row.id, row]));
    return unique.map((typeId) => byId.get(typeId)!);
  }
  private async replaceSelections(tx: Tx, electionId: string, selected: { id: string; name: string }[]) {
    const next = new Set(selected.map((row) => row.id));
    const current = await tx.electionTypeSelection.findMany({ where: { electionId }, select: { electionTypeId: true } });
    const removed = current.map((row) => row.electionTypeId).filter((typeId) => !next.has(typeId));
    if (removed.length) {
      const removedTypes = await tx.electionTypeCatalog.findMany({ where: { id: { in: removed } } });
      const seats = await tx.constituency.findMany({
        where: { electionId },
        select: { electionTypeId: true },
      });
      const blocked = removedTypes.filter((type) => seats.some((seat) => seat.electionTypeId === type.id));
      if (blocked.length)
        throw new ConflictException(
          `This election type is used by a constituency and cannot be removed: ${blocked.map((type) => type.name).join(", ")}.`,
        );
      await tx.electionTypeSelection.deleteMany({ where: { electionId, electionTypeId: { in: removed } } });
    }
    await tx.electionTypeSelection.createMany({
      data: selected.map((type) => ({ electionId, electionTypeId: type.id })),
      skipDuplicates: true,
    });
  }
  private usesStructure(input: { categoryCode?: string; assemblyCodes?: string[] }) {
    return input.categoryCode !== undefined || input.assemblyCodes !== undefined;
  }
  async applyStructure(tx: Tx, electionId: string, categoryCode: string, assemblyCodes: string[]) {
    const category = await tx.electionCategory.findFirst({
      where: { code: { equals: categoryCode.trim(), mode: "insensitive" } },
    });
    if (!category) throw new BadRequestException("Choose a General Election, By-Election, or Local Government Election category.");
    const unique = [...new Set(assemblyCodes.map((code) => code.trim().toUpperCase()))];
    const assemblies = await tx.assemblyBody.findMany({ where: { code: { in: unique } } });
    if (assemblies.length !== unique.length) {
      throw new BadRequestException("Choose National Assembly, Provincial Assembly, Local Government, Gilgit-Baltistan Assembly, or AJK Legislative Assembly.");
    }
    const current = await tx.electionAssemblySelection.findMany({
      where: { electionId },
      include: { assemblyBody: true },
    });
    const next = new Set(assemblies.map((row) => row.id));
    const removed = current.filter((row) => !next.has(row.assemblyBodyId));
    if (removed.length) {
      const seats = await tx.constituency.findMany({
        where: { electionId },
        select: { assemblyBodyId: true, electionType: { select: { code: true, name: true } } },
      });
      const blocked = removed.filter((row) =>
        seats.some((seat) => seat.assemblyBodyId === row.assemblyBodyId || assemblyCodeOf(seat.electionType) === row.assemblyBody.code),
      );
      if (blocked.length) {
        throw new ConflictException(
          `This assembly is used by a constituency and cannot be removed: ${blocked.map((row) => row.assemblyBody.name).join(", ")}.`,
        );
      }
      await tx.electionAssemblySelection.deleteMany({
        where: { electionId, assemblyBodyId: { in: removed.map((row) => row.assemblyBodyId) } },
      });
    }
    await tx.electionAssemblySelection.createMany({
      data: assemblies.map((row) => ({ electionId, assemblyBodyId: row.id })),
      skipDuplicates: true,
    });
    await tx.election.update({ where: { id: electionId }, data: { categoryId: category.id } });
    await this.syncLegacySelections(tx, electionId, category.code, assemblies.map((row) => row.code));
    return { category, assemblies };
  }
  private async syncLegacySelections(tx: Tx, electionId: string, categoryCode: string, assemblyCodes: string[]) {
    const catalogs = await tx.electionTypeCatalog.findMany();
    const wanted = catalogs
      .filter((row) => categoryCodeOf(row) === categoryCode || assemblyCodes.includes(assemblyCodeOf(row) || ""))
      .map((row) => row.id);
    const current = await tx.electionTypeSelection.findMany({
      where: { electionId },
      include: { electionType: true },
    });
    const preserved = current
      .filter((row) => !categoryCodeOf(row.electionType) && !assemblyCodeOf(row.electionType))
      .map((row) => row.electionTypeId);
    const keep = new Set([...wanted, ...preserved]);
    const remove = current.filter((row) => !keep.has(row.electionTypeId)).map((row) => row.electionTypeId);
    if (remove.length) {
      const used = await tx.constituency.count({ where: { electionId, electionTypeId: { in: remove } } });
      if (used) throw new ConflictException("This election type is used by a constituency and cannot be removed.");
      await tx.electionTypeSelection.deleteMany({ where: { electionId, electionTypeId: { in: remove } } });
    }
    await tx.electionTypeSelection.createMany({
      data: [...keep].map((electionTypeId) => ({ electionId, electionTypeId })),
      skipDuplicates: true,
    });
  }
  private async mirrorLegacy(tx: Tx, electionId: string) {
    const selections = await tx.electionTypeSelection.findMany({
      where: { electionId },
      include: { electionType: true },
    });
    const categoryCodes = [...new Set(selections.map((row) => categoryCodeOf(row.electionType)).filter((code): code is string => Boolean(code)))];
    const assemblyCodes = [...new Set(selections.map((row) => assemblyCodeOf(row.electionType)).filter((code): code is string => Boolean(code)))];
    if (categoryCodes.length === 1) {
      const category = await tx.electionCategory.findFirst({ where: { code: categoryCodes[0] } });
      if (category) await tx.election.update({ where: { id: electionId }, data: { categoryId: category.id } });
    }
    const bodies = assemblyCodes.length ? await tx.assemblyBody.findMany({ where: { code: { in: assemblyCodes } } }) : [];
    const keep = new Set(bodies.map((row) => row.id));
    const current = await tx.electionAssemblySelection.findMany({ where: { electionId } });
    const extra = current.filter((row) => !keep.has(row.assemblyBodyId)).map((row) => row.assemblyBodyId);
    if (extra.length) {
      const used = await tx.constituency.count({ where: { electionId, assemblyBodyId: { in: extra } } });
      if (!used) await tx.electionAssemblySelection.deleteMany({ where: { electionId, assemblyBodyId: { in: extra } } });
    }
    if (bodies.length) {
      await tx.electionAssemblySelection.createMany({
        data: bodies.map((row) => ({ electionId, assemblyBodyId: row.id })),
        skipDuplicates: true,
      });
    }
  }
  saveElection(actor: Actor, input: ElectionInput | ElectionEdit, id?: string) {
    if (actor.role !== "SUPER_ADMIN") throw new ForbiddenException("Only a Super Admin can change an election.");
    const isSynthetic = "isSynthetic" in input ? input.isSynthetic : undefined;
    const code = "code" in input && input.code !== undefined ? input.code.trim() : undefined;
    if (!id && !code) throw new BadRequestException("Election code is required.");
    if (code) this.assertElectionCode(code);
    const data = {
      ...(input.title ? { title: input.title.trim() } : {}),
      ...(code ? { code } : {}),
      ...(input.date ? { date: new Date(input.date) } : {}),
      ...("description" in input ? { description: input.description?.trim() || null } : {}),
    };
    const meta: {
      superAdminId?: string;
      types?: string[];
      category?: string;
      assemblies?: string[];
      previous?: { title: string; date: string; description: string | null; category: string | null; assemblies: string[]; types: string[] };
      updated?: { title: string; date: string; description: string | null; category: string | null; assemblies: string[]; types: string[] };
    } = {};
    return this.write(
      actor,
      id ? "ELECTION_UPDATED" : "ELECTION_CREATED",
      "Election",
      async (tx) => {
        const structured = this.usesStructure(input);
        if (structured && (!input.categoryCode || !input.assemblyCodes?.length)) {
          throw new BadRequestException("Select one election category and at least one assembly.");
        }
        const selected = structured ? null : await this.selectedTypes(tx, input, id);
        if (!id && !structured && !selected) throw new BadRequestException("Select one election category and at least one assembly.");
        const snapshot = async (electionId: string) => {
          const row = await tx.election.findUniqueOrThrow({
            where: { id: electionId },
            include: {
              category: true,
              assemblySelections: { include: { assemblyBody: true } },
              typeSelections: { include: { electionType: true } },
            },
          });
          return {
            title: row.title,
            date: row.date.toISOString(),
            description: row.description,
            category: row.category?.name || null,
            assemblies: row.assemblySelections.map((item) => item.assemblyBody.name).sort((left, right) => left.localeCompare(right)),
            types: row.typeSelections.map((item) => item.electionType.name).sort((left, right) => left.localeCompare(right)),
          };
        };
        if (code) await this.assertElectionCodeFree(tx, code, id);
        if (!id) {
          const created = await this.createElectionRow(tx, {
            ...data,
            date: data.date || new Date(input.date || Date.now()),
            title: data.title || "",
            status: "DRAFT",
            ...(isSynthetic !== undefined ? { isSynthetic } : {}),
          });
          if (structured) await this.applyStructure(tx, created.id, input.categoryCode || "", input.assemblyCodes || []);
          else {
            await this.replaceSelections(tx, created.id, selected || []);
            await this.mirrorLegacy(tx, created.id);
          }
          const next = await snapshot(created.id);
          meta.superAdminId = actor.id;
          meta.types = next.types;
          meta.category = next.category || undefined;
          meta.assemblies = next.assemblies;
          return created;
        }
        const previous = await snapshot(id);
        const updated = await this.updateElectionRow(tx, id, data);
        if (structured) await this.applyStructure(tx, id, input.categoryCode || "", input.assemblyCodes || []);
        else if (selected) {
          await this.replaceSelections(tx, id, selected);
          await this.mirrorLegacy(tx, id);
        }
        const next = await snapshot(id);
        meta.superAdminId = actor.id;
        meta.types = next.types;
        meta.category = next.category || undefined;
        meta.assemblies = next.assemblies;
        meta.previous = previous;
        meta.updated = next;
        return updated;
      },
      meta,
    );
  }
  async reopen(actor: Actor, id: string, reason: string) {
    if (actor.role !== "SUPER_ADMIN") throw new ForbiddenException("Only a Super Admin can reopen an election.");
    const cleaned = reason.trim();
    if (!cleaned) throw new BadRequestException("A reopening reason is required.");
    const meta: {
      superAdminId: string;
      reason: string;
      previousStatus?: ElectionStatus;
      status: "SCHEDULED";
      previous: { status: ElectionStatus };
      updated: { status: "SCHEDULED" };
    } = {
      superAdminId: actor.id,
      reason: cleaned,
      status: "SCHEDULED",
      previous: { status: "ARCHIVED" },
      updated: { status: "SCHEDULED" },
    };
    return this.write(actor, "ELECTION_REOPENED", "Election", async (tx) => {
      const row = await tx.election.findUniqueOrThrow({ where: { id } });
      if (row.status !== "ARCHIVED" && row.status !== "POLLING_CONCLUDED") {
        throw new ConflictException("Only a closed election can be reopened.");
      }
      const blockers = await this.operationalBlockers(tx, id);
      if (blockers.length) throw new ConflictException(this.reopenBlockedMessage(blockers));
      meta.previousStatus = row.status;
      meta.previous = { status: row.status };
      return tx.election.update({ where: { id }, data: { status: "SCHEDULED" } });
    }, meta);
  }
  private async reopenEligibility(id: string, status: ElectionStatus) {
    if (status !== "ARCHIVED" && status !== "POLLING_CONCLUDED") {
      return { allowed: false, explanation: "Only a closed election can be reopened." };
    }
    const blockers = await this.operationalBlockers(this.db, id);
    if (blockers.length) return { allowed: false, explanation: this.reopenBlockedMessage(blockers) };
    return { allowed: true, explanation: null };
  }
  private reopenBlockedMessage(blockers: string[]) {
    return `This election cannot be reopened because it has ${blockers.join(", ")}. Reopening stays blocked until a safe workflow for elections with operational data or finalized results is approved. Constituencies, polling stations, contestants, assignments, votes, Form-45 evidence, and verification records were not changed.`;
  }
  private async operationalBlockers(db: Tx | PrismaService, electionId: string) {
    const [stations, form49, contests] = await Promise.all([
      db.pollingStation.count({ where: { constituency: { electionId } } }),
      db.form49Result.count({ where: { electionId } }),
      db.electionContest.findMany({ where: { constituency: { electionId } }, select: { id: true } }),
    ]);
    const contestIds = contests.map((row) => row.id);
    const [
      submissions,
      evidence,
      votes,
      reviews,
      agents,
      counting,
      contestants,
      registrations,
      agentInvites,
      candidateInvites,
      rosters,
    ] = contestIds.length
      ? await Promise.all([
          db.resultSubmission.count({ where: { contestId: { in: contestIds } } }),
          db.resultEvidence.count({ where: { submission: { contestId: { in: contestIds } } } }),
          db.candidateVoteEntry.count({ where: { submission: { contestId: { in: contestIds } } } }),
          db.resultReviewEvent.count({ where: { submission: { contestId: { in: contestIds } } } }),
          db.pollingAgentAssignment.count({ where: { contestId: { in: contestIds } } }),
          db.stationCountingState.count({ where: { contestId: { in: contestIds } } }),
          db.contestCandidate.count({ where: { contestId: { in: contestIds } } }),
          db.candidateContestRegistration.count({ where: { contestId: { in: contestIds } } }),
          db.pollingAgentInvitation.count({ where: { contestId: { in: contestIds } } }),
          db.candidateInvitation.count({ where: { contestId: { in: contestIds } } }),
          db.contestantRoster.count({ where: { contestId: { in: contestIds } } }),
        ])
      : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const items: [number, string, string][] = [
      [stations, "polling station", "polling stations"],
      [agents, "agent assignment", "agent assignments"],
      [agentInvites, "agent invitation", "agent invitations"],
      [contestants, "contestant", "contestants"],
      [registrations, "candidate registration", "candidate registrations"],
      [candidateInvites, "candidate invitation", "candidate invitations"],
      [rosters, "contestant roster", "contestant rosters"],
      [submissions, "result submission", "result submissions"],
      [votes, "vote record", "vote records"],
      [evidence, "Form-45 evidence file", "Form-45 evidence files"],
      [reviews, "verification record", "verification records"],
      [counting, "counting record", "counting records"],
      [form49, "finalized Form-49 result", "finalized Form-49 results"],
    ];
    return items.filter(([count]) => count > 0).map(([count, singular, plural]) => `${count} ${count === 1 ? singular : plural}`);
  }
  lifecycle(actor: Actor, id: string, status: ElectionStatus) {
    const states: ElectionStatus[] = [
      "DRAFT",
      "SCHEDULED",
      "POLLING_ACTIVE",
      "POLLING_CONCLUDED",
      "ARCHIVED",
    ];
    return this.write(actor, "ELECTION_" + status, "Election", async (tx) => {
      const row = await tx.election.findUniqueOrThrow({ where: { id } });
      if (row.status === status) return row;
      this.editable(row.status);
      if (status !== "ARCHIVED" && states.indexOf(status) !== states.indexOf(row.status) + 1)
        throw new ConflictException("Invalid lifecycle transition.");
      return tx.election.update({ where: { id }, data: { status } });
    });
  }
  saveSeat(actor: Actor, input: SeatInput | SeatEdit, id?: string) {
    return this.write(
      actor,
      id ? "CONSTITUENCY_UPDATED" : "CONSTITUENCY_CREATED",
      "Constituency",
      async (tx) => {
        const seat = id
          ? await this.updateSeat(tx, id, input as SeatEdit)
          : await this.insertSeat(tx, input as SeatInput);
        await this.ensureContest(tx, actor, seat.id);
        return seat;
      },
    );
  }
  saveSeats(actor: Actor, inputs: SeatInput[]) {
    return this.write(
      actor,
      "CONSTITUENCY_BATCH_CREATED",
      "Constituency",
      async (tx) => {
        const ids: string[] = [];
        for (const input of inputs) {
          const seat = await this.insertSeat(tx, input);
          await this.ensureContest(tx, actor, seat.id);
          ids.push(seat.id);
          await tx.auditLog.create({
            data: {
              userId: actor.id,
              organizationId: actor.organizationId,
              action: "CONSTITUENCY_CREATED",
              entityType: "Constituency",
              entityId: seat.id,
            },
          });
        }
        return { id: ids[0], count: ids.length, ids };
      },
    );
  }
  private async resolveSeatAssembly(tx: Tx, electionId: string, input: { electionTypeId?: string; assemblyCode?: string }) {
    if (input.assemblyCode) {
      const code = assemblyCodeOf({ code: input.assemblyCode, name: input.assemblyCode });
      if (!code) throw new BadRequestException("Choose an assembly selected for this election.");
      const body = await tx.assemblyBody.findFirst({ where: { code } });
      const selected = body
        ? await tx.electionAssemblySelection.findUnique({
            where: { electionId_assemblyBodyId: { electionId, assemblyBodyId: body.id } },
          })
        : null;
      if (!body || !selected) throw new BadRequestException("Choose an assembly selected for this election.");
      const catalog = await tx.electionTypeCatalog.findFirst({ where: { OR: [{ code }, { name: body.name }] } });
      if (!catalog) throw new BadRequestException(`${body.name} is not available in the election catalog.`);
      await tx.electionTypeSelection.upsert({
        where: { electionId_electionTypeId: { electionId, electionTypeId: catalog.id } },
        update: {},
        create: { electionId, electionTypeId: catalog.id },
      });
      return { body, catalog };
    }
    if (!input.electionTypeId) throw new BadRequestException("Select an assembly.");
    const catalog = await this.resolveSeatType(tx, { id: electionId }, input);
    const code = assemblyCodeOf(catalog);
    const body = code ? await tx.assemblyBody.findFirst({ where: { code } }) : null;
    if (body) {
      await tx.electionAssemblySelection.upsert({
        where: { electionId_assemblyBodyId: { electionId, assemblyBodyId: body.id } },
        update: {},
        create: { electionId, assemblyBodyId: body.id },
      });
    }
    return { body, catalog };
  }
  private async resolveSeatType(tx: Tx, election: { id: string }, input: { electionTypeId?: string }) {
    if (!input.electionTypeId) throw new BadRequestException("Select an election type.");
    const selection = await tx.electionTypeSelection.findUnique({
      where: { electionId_electionTypeId: { electionId: election.id, electionTypeId: input.electionTypeId } },
      include: { electionType: true },
    });
    if (!selection) throw new BadRequestException("Choose an election type selected for this election.");
    return selection.electionType;
  }
  private async seatTypeLocked(tx: Tx, constituencyId: string) {
    const stations = await tx.pollingStation.count({ where: { constituencyId } });
    if (stations) return true;
    const contests = await tx.electionContest.findMany({
      where: { constituencyId },
      select: {
        _count: {
          select: {
            candidates: true,
            submissions: true,
            agentAssignments: true,
            stationLinks: true,
            candidateProfiles: true,
            invitations: true,
            candidateInvitations: true,
            agentRegistrationRequests: true,
            contestantRosters: true,
            contestantImports: true,
          },
        },
      },
    });
    return contests.some((contest) => Object.values(contest._count).some((count) => count > 0));
  }
  private async insertSeat(tx: Tx, input: SeatInput) {
    const election = await tx.election.findUniqueOrThrow({ where: { id: input.electionId } });
    this.editable(election.status);
    const province = this.seatProvince(input.province);
    const code = this.seatCode(input.code);
    const resolved = await this.resolveSeatAssembly(tx, election.id, input);
    this.assertSeat(code, province, resolved.catalog.name, input.registeredVoters, input.maleRegisteredVoters, input.femaleRegisteredVoters);
    await this.assertSeatCodeFree(tx, election.id, code);
    const { electionTypeId: _electionTypeId, assemblyCode: _assemblyCode, electionId: _electionId, extentOfConstituency, ...fields } = input;
    try {
      return await tx.constituency.create({
        data: {
          ...fields,
          province,
          code,
          extentOfConstituency: extentOfConstituency?.trim() || null,
          electionType: { connect: { id: resolved.catalog.id } },
          ...(resolved.body ? { assemblyBody: { connect: { id: resolved.body.id } } } : {}),
          election: { connect: { id: election.id } },
          isSynthetic: election.isSynthetic,
        },
      });
    } catch (error) {
      this.duplicateSeat(error);
      throw error;
    }
  }
  private async updateSeat(tx: Tx, id: string, input: SeatEdit) {
    const current = await tx.constituency.findUniqueOrThrow({ where: { id } });
    const election = await tx.election.findUniqueOrThrow({ where: { id: current.electionId } });
    this.editable(election.status);
    const data: Prisma.ConstituencyUpdateInput = {};
    let assembly = "";
    if (input.assemblyCode || input.electionTypeId) {
      const resolved = await this.resolveSeatAssembly(tx, election.id, input);
      const nextAssemblyId = resolved.body?.id || null;
      if ((current.electionTypeId !== resolved.catalog.id || current.assemblyBodyId !== nextAssemblyId) && (await this.seatTypeLocked(tx, id)))
        throw new ConflictException("This constituency has polling stations, candidates, or results, so its assembly cannot be changed.");
      data.electionType = { connect: { id: resolved.catalog.id } };
      data.assemblyBody = resolved.body ? { connect: { id: resolved.body.id } } : { disconnect: true };
      assembly = resolved.catalog.name;
    } else {
      const type = await tx.electionTypeCatalog.findUnique({ where: { id: current.electionTypeId }, select: { name: true } });
      assembly = type?.name || "";
    }
    const code = this.seatCode(input.code !== undefined ? input.code : current.code);
    const province = input.province !== undefined ? this.seatProvince(input.province) : current.province;
    const registeredVoters = input.registeredVoters !== undefined ? input.registeredVoters : current.registeredVoters;
    const male = input.maleRegisteredVoters !== undefined ? input.maleRegisteredVoters : current.maleRegisteredVoters;
    const female = input.femaleRegisteredVoters !== undefined ? input.femaleRegisteredVoters : current.femaleRegisteredVoters;
    const prefix = constituencyPrefixProblem(code, province, String(assembly));
    if (prefix) throw new BadRequestException(prefix);
    await this.assertSeatCodeFree(tx, current.electionId, code, id);
    if (input.registeredVoters !== undefined || input.maleRegisteredVoters !== undefined || input.femaleRegisteredVoters !== undefined) {
      const voters = constituencyVoterProblem(registeredVoters, male, female);
      if (voters) throw new BadRequestException(voters);
    }
    if (input.code !== undefined) data.code = code;
    if (input.name !== undefined) data.name = input.name.trim();
    if (input.province !== undefined) data.province = province;
    if (input.district !== undefined) data.district = input.district.trim();
    if (input.registeredVoters !== undefined) {
      const stations = await tx.pollingStation.aggregate({
        where: { constituencyId: id },
        _sum: { registeredVoters: true },
      });
      const stationTotal = stations._sum.registeredVoters ?? 0;
      if (input.registeredVoters < stationTotal)
        throw new BadRequestException(
          `Polling station registered voters (${stationTotal}) cannot exceed this constituency's registered voters (${input.registeredVoters}).`,
        );
      data.registeredVoters = input.registeredVoters;
    }
    if (input.maleRegisteredVoters !== undefined) data.maleRegisteredVoters = input.maleRegisteredVoters;
    if (input.femaleRegisteredVoters !== undefined) data.femaleRegisteredVoters = input.femaleRegisteredVoters;
    if (input.extentOfConstituency !== undefined) data.extentOfConstituency = input.extentOfConstituency?.trim() || null;
    try {
      return await tx.constituency.update({ where: { id }, data });
    } catch (error) {
      this.duplicateSeat(error);
      throw error;
    }
  }
  private seatCode(value: string) {
    const code = normalizeConstituencyCode(value || "");
    if (!code) throw new BadRequestException("Constituency code is required.");
    return code;
  }
  private async assertSeatCodeFree(tx: Tx, electionId: string, code: string, id?: string) {
    const taken = await tx.constituency.findFirst({
      where: { electionId, id: id ? { not: id } : undefined, code: { equals: code, mode: "insensitive" } },
      select: { id: true },
    });
    if (taken) throw new ConflictException("This constituency code already exists in this election.");
  }
  private seatProvince(value: string) {
    const province = canonicalProvince(value);
    if (!province) throw new BadRequestException("Province must be Punjab, Sindh, Khyber Pakhtunkhwa, Balochistan, Islamabad, Gilgit-Baltistan, or AJK.");
    return province;
  }
  private assertSeat(
    code: string,
    province: string,
    assembly: string,
    registeredVoters: number,
    male?: number | null,
    female?: number | null,
  ) {
    const prefix = constituencyPrefixProblem(code, province, assembly);
    if (prefix) throw new BadRequestException(prefix);
    const voters = constituencyVoterProblem(registeredVoters, male, female);
    if (voters) throw new BadRequestException(voters);
  }
  private assertElectionCode(code: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(code) || code.length > 32) {
      throw new BadRequestException("Election code must use letters, numbers, hyphens, or underscores and be 32 characters or fewer.");
    }
  }
  private async assertElectionCodeFree(tx: Tx, code: string, id?: string) {
    const taken = await tx.election.findFirst({
      where: { id: id ? { not: id } : undefined, code: { equals: code, mode: "insensitive" } },
      select: { id: true },
    });
    if (taken) throw new ConflictException("This election code is already in use.");
  }
  private duplicateElectionCode(error: unknown): never | void {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const target = Array.isArray(error.meta?.target) ? error.meta.target.join(",") : String(error.meta?.target || "");
      if (target.toLowerCase().includes("code")) throw new ConflictException("This election code is already in use.");
    }
  }
  private async createElectionRow(tx: Tx, data: Prisma.ElectionCreateInput) {
    try {
      return await tx.election.create({ data });
    } catch (error) {
      this.duplicateElectionCode(error);
      throw error;
    }
  }
  private async updateElectionRow(tx: Tx, id: string, data: Prisma.ElectionUpdateInput) {
    try {
      return await tx.election.update({ where: { id }, data });
    } catch (error) {
      this.duplicateElectionCode(error);
      throw error;
    }
  }
  private duplicateSeat(error: unknown): never | void {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictException("This constituency code already exists in this election.");
    }
  }
  private async lockContest(tx: Tx, constituencyId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`election-contest:${constituencyId}`}))`;
  }
  private async ensureContest(tx: Tx, actor: Actor, constituencyId: string) {
    await this.lockContest(tx, constituencyId);
    const existing = await tx.electionContest.findFirst({
      where: { constituencyId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    if (existing) return existing;
    const seat = await tx.constituency.findUniqueOrThrow({
      where: { id: constituencyId },
      include: { election: true },
    });
    const contest = await tx.electionContest.create({
      data: {
        constituencyId,
        contestTitle: `${seat.election.title.trim()} - ${seat.code}`,
      },
    });
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        organizationId: actor.organizationId,
        action: "CONTEST_CREATED",
        entityType: "ElectionContest",
        entityId: contest.id,
        metadata: { constituencyId, automatic: true },
      },
    });
    return contest;
  }
  saveContest(actor: Actor, input: ContestInput | ContestEdit, id?: string) {
    return this.write(
      actor,
      id ? "CONTEST_UPDATED" : "CONTEST_CREATED",
      "ElectionContest",
      async (tx) => {
        const constituencyId = id
          ? (await tx.electionContest.findUniqueOrThrow({ where: { id } })).constituencyId
          : (input as ContestInput).constituencyId;
        const seat = await tx.constituency.findUniqueOrThrow({
          where: { id: constituencyId },
          include: { election: true },
        });
        this.editable(seat.election.status);
        await this.lockContest(tx, constituencyId);
        const contestTitle = input.contestTitle.trim();
        if (!id && (await tx.electionContest.count({ where: { constituencyId } })) > 0) {
          throw new ConflictException("This constituency already has a contest.");
        }
        if (
          await tx.electionContest.count({
            where: {
              constituencyId,
              id: id ? { not: id } : undefined,
              contestTitle: { equals: contestTitle, mode: "insensitive" },
            },
          })
        )
          throw new ConflictException("Contest already exists.");
        return id
          ? tx.electionContest.update({ where: { id }, data: { contestTitle } })
          : tx.electionContest.create({ data: { contestTitle, constituencyId } });
      },
    );
  }
  assign(actor: Actor, id: string, input: AssignmentInput) {
    return this.write(actor, "CANDIDATE_ASSIGNMENT_UPDATED", "CandidateProfile", async (tx) => {
      const profile = await tx.candidateProfile.findFirstOrThrow({
        where: { id, organizationId: actor.organizationId },
        select: candidateView,
      });
      const contest = await tx.electionContest.findUniqueOrThrow({
        where: { id: input.contestId },
        include: { constituency: { include: { election: true } } },
      });
      if (
        !["SCHEDULED", "POLLING_ACTIVE"].includes(contest.constituency.election.status) ||
        profile.user.status !== "ACTIVE"
      )
        throw new BadRequestException(
          "Assignment requires an active candidate and an open election.",
        );
      const registered = await tx.candidateContestRegistration.findFirst({
        where: { candidateProfileId: id, contestId: contest.id },
        select: { id: true },
      });
      if (!registered) {
        throw new ForbiddenException("This candidate is not registered for that contest.");
      }
      if (profile.assignedContest?.id === contest.id) return profile;
      await tx.auditLog.create({
        data: {
          action: "CONTEST_ASSIGNMENT_HISTORY",
          entityType: "CandidateProfile",
          entityId: id,
          userId: actor.id,
          organizationId: profile.organization.id,
          metadata: {
            previousContestId: profile.assignedContest?.id || null,
            contestId: contest.id,
          },
        },
      });
      return tx.candidateProfile.update({
        where: { id },
        data: { assignedContestId: contest.id },
        select: candidateView,
      });
    });
  }
}
