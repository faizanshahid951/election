import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ElectionStatus, Prisma, UserRole } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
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
    if (actor.role === "CANDIDATE") return { candidateProfiles: { some: { userId: actor.id } } };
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
          typeSelections: {
            include: { electionType: { select: { id: true, name: true, active: true } } },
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
    ).then(async (result) => ({ ...result, items: await this.withTypes(result.items) }));
  }
  private async withTypes<T extends { id: string; typeSelections: { electionType: { id: string; name: string; active: boolean } }[] }>(rows: T[]) {
    const ids = rows.map((row) => row.id);
    const seats = ids.length
      ? await this.db.constituency.findMany({
          where: { electionId: { in: ids } },
          select: { electionId: true, electionTypeId: true },
        })
      : [];
    return rows.map((row) => {
      const { typeSelections, ...rest } = row;
      const types = typeSelections
        .map((selection) => ({
          id: selection.electionType.id,
          name: selection.electionType.name,
          active: selection.electionType.active,
          constituencyCount: seats.filter(
            (seat) => seat.electionId === row.id && seat.electionTypeId === selection.electionType.id,
          ).length,
        }))
        .sort((left, right) => left.name.localeCompare(right.name));
      return { ...rest, types };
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
          electionType: { select: { id: true, name: true, active: true } },
          election: {
            include: {
              typeSelections: { include: { electionType: { select: { id: true, name: true, active: true } } } },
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
    election: { typeSelections: { electionType: { id: string; name: string; active: boolean } }[] };
  }>(row: T) {
    const { typeSelections, ...election } = row.election;
    const types = typeSelections
      .map((selection) => selection.electionType)
      .sort((left, right) => left.name.localeCompare(right.name));
    const typeLocked =
      row._count.pollingStations > 0 ||
      row.contests.some((contest) => Object.values(contest._count).some((count) => count > 0));
    return { ...row, election: { ...election, types }, typeLocked };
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
              electionType: { select: { id: true, name: true, active: true } },
              election: {
                include: {
                  typeSelections: { include: { electionType: { select: { id: true, name: true, active: true } } } },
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
  saveElection(actor: Actor, input: ElectionInput | ElectionEdit, id?: string) {
    const { typeIds: _typeIds, ...fields } = input;
    const isSynthetic = "isSynthetic" in input ? input.isSynthetic : undefined;
    const data = {
      ...fields,
      ...(input.date && { date: new Date(input.date) }),
      ...(input.title && { title: input.title.trim() }),
    };
    const meta: { types?: string[] } = {};
    return this.write(
      actor,
      id ? "ELECTION_UPDATED" : "ELECTION_CREATED",
      "Election",
      async (tx) => {
        const selected = await this.selectedTypes(tx, input, id);
        if (!id && !selected) throw new BadRequestException("Select at least one election type.");
        if (!id) {
          const created = await tx.election.create({
            data: {
              ...data,
              date: data.date || new Date(input.date || Date.now()),
              title: data.title || "",
              status: "DRAFT",
              ...(isSynthetic !== undefined ? { isSynthetic } : {}),
            },
          });
          await this.replaceSelections(tx, created.id, selected || []);
          meta.types = (selected || []).map((row) => row.name);
          return created;
        }
        const current = await tx.election.findUniqueOrThrow({ where: { id } });
        this.editable(current.status);
        const updated = await tx.election.update({
          where: { id },
          data,
        });
        if (selected) {
          await this.replaceSelections(tx, id, selected);
          meta.types = selected.map((row) => row.name);
        }
        return updated;
      },
      meta,
    );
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
    const type = await this.resolveSeatType(tx, election, input);
    const { electionTypeId: _electionTypeId, electionId: _electionId, ...fields } = input;
    return tx.constituency.create({
      data: {
        ...fields,
        code: input.code.trim().toUpperCase(),
        electionType: { connect: { id: type.id } },
        election: { connect: { id: election.id } },
        isSynthetic: election.isSynthetic,
      },
    });
  }
  private async updateSeat(tx: Tx, id: string, input: SeatEdit) {
    const current = await tx.constituency.findUniqueOrThrow({ where: { id } });
    const election = await tx.election.findUniqueOrThrow({ where: { id: current.electionId } });
    this.editable(election.status);
    const data: Prisma.ConstituencyUpdateInput = {};
    if (input.electionTypeId) {
      const type = await this.resolveSeatType(tx, election, input);
      if (current.electionTypeId !== type.id && (await this.seatTypeLocked(tx, id)))
        throw new ConflictException("This constituency has polling stations, candidates, or results, so its election type cannot be changed.");
      data.electionType = { connect: { id: type.id } };
    }
    if (input.code !== undefined) data.code = input.code.trim().toUpperCase();
    if (input.name !== undefined) data.name = input.name.trim();
    if (input.province !== undefined) data.province = input.province;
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
    return tx.constituency.update({ where: { id }, data });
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
      if (profile.assignedContest?.id === contest.id) return profile;
      if (
        !(await tx.contestCandidate.findFirst({
          where: { contestId: contest.id, candidateProfileId: id },
        }))
      ) {
        const last = await tx.contestCandidate.aggregate({
          where: { contestId: contest.id, managedByOrganizationId: profile.organization.id },
          _max: { ballotNumber: true },
        });
        await tx.contestCandidate.create({
          data: {
            contestId: contest.id,
            candidateProfileId: id,
            candidateName: profile.user.fullName,
            partyName: profile.organization.name,
            partySymbol: profile.electoralSymbol,
            ballotNumber: (last._max.ballotNumber || 0) + 1,
            managedByOrganizationId: profile.organization.id,
            affiliation: "OWN_PARTY",
            isIndependent: false,
            rosterStatus: "ACTIVE",
          },
        });
      }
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
