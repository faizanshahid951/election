import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ElectionStatus, ElectionType, Prisma, UserRole } from "@prisma/client";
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

const assemblyForElection: Record<ElectionType, string> = {
  NATIONAL_ASSEMBLY: "National Assembly",
  PROVINCIAL_ASSEMBLY: "Provincial Assembly",
  LOCAL_GOVERNMENT: "Local Government",
};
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
      assembly: q.assembly,
      province: q.province,
      district: q.district,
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
        orderBy: [{ date: "desc" }, { id: "asc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        ...(id
          ? {
              include: {
                constituencies: {
                  orderBy: { code: "asc" },
                  select: {
                    id: true,
                    code: true,
                    name: true,
                    assembly: true,
                    province: true,
                    district: true,
                    registeredVoters: true,
                  },
                },
              },
            }
          : {}),
      }),
      this.db.election.count({ where }),
    );
  }
  seats(actor: Actor, q: RegistryQuery, id?: string) {
    const where: Prisma.ConstituencyWhereInput = {
      ...this.seatWhere(actor, q),
      ...(id && { id }),
      ...(q.search && {
        OR: ["name", "code"].map((k) => ({ [k]: { contains: q.search, mode: "insensitive" } })),
      }),
    };
    return this.page(
      q,
      this.db.constituency.findMany({
        where,
        include: { election: true },
        orderBy: [{ code: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.db.constituency.count({ where }),
    );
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
          constituency: { include: { election: true } },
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
      ...((q.electionId || q.constituencyId || q.province || q.district || q.assembly) && {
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
  ) {
    // Retry serializable transactions when concurrent administrators modify the same reference records.
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.$transaction(
          async (tx) => {
            const row = await fn(tx);
            await tx.auditLog.create({
              data: { userId: actor.id, organizationId: actor.organizationId, action, entityType, entityId: row.id },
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
  private editable(status: ElectionStatus) {
    if (status === "ARCHIVED") throw new ConflictException("Election is archived.");
  }
  saveElection(actor: Actor, input: ElectionInput | ElectionEdit, id?: string) {
    const data = {
      ...input,
      ...(input.date && { date: new Date(input.date) }),
      ...(input.title && { title: input.title.trim() }),
    };
    return this.write(
      actor,
      id ? "ELECTION_UPDATED" : "ELECTION_CREATED",
      "Election",
      async (tx) => {
        if (!id)
          return tx.election.create({
            data: { ...data, status: "DRAFT" } as Prisma.ElectionCreateInput,
          });
        this.editable((await tx.election.findUniqueOrThrow({ where: { id } })).status);
        return tx.election.update({ where: { id }, data });
      },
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
        const electionId = id
          ? (await tx.constituency.findUniqueOrThrow({ where: { id } })).electionId
          : (input as SeatInput).electionId;
        const election = await tx.election.findUniqueOrThrow({ where: { id: electionId } });
        this.editable(election.status);
        if (!id && (input as SeatInput).assembly !== assemblyForElection[election.type])
          throw new BadRequestException("Assembly must match the selected election type.");
        const data = { ...input, ...(input.code && { code: input.code.trim().toUpperCase() }) };
        return id
          ? tx.constituency.update({ where: { id }, data })
          : tx.constituency.create({
              data: {
                ...data,
                electionId,
                isSynthetic: election.isSynthetic,
              } as Prisma.ConstituencyUncheckedCreateInput,
            });
      },
    );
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
        !["SCHEDULED"].includes(contest.constituency.election.status) ||
        profile.user.status !== "ACTIVE"
      )
        throw new BadRequestException(
          "Assignment requires an active candidate and scheduled election.",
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
