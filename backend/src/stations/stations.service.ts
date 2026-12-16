import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, UserRole } from "@prisma/client";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import { Assignment, CreateStation, EditStation, StationFields } from "./station.dto";
import { assignmentError, districtAllowed } from "./station-assignment";
import { normalizeAgentPhone, packInvitationDestination } from "../common/phone-number";
import { PreviewRow, readStations } from "./station-file";

type Actor = {
  id: string;
  role: UserRole;
  organizationId: string | null;
  candidateProfile?: { assignedContestId?: string | null } | null;
};
type Tx = Prisma.TransactionClient;
type Batch = {
  contestId: string;
  organizationId: string | null;
  filename: string;
  rows: PreviewRow[];
};
const agentSelect = { id: true, fullName: true, email: true };
function voterCapMessage(stationTotal: number, constituencyTotal: number) {
  return `Polling station registered voters (${stationTotal}) cannot exceed this constituency's registered voters (${constituencyTotal}).`;
}
@Injectable()
export class StationsService {
  constructor(private db: PrismaService) {}
  private scope(u: Actor): Prisma.ElectionContestWhereInput {
    switch (u.role) {
      case "SUPER_ADMIN":
        return {};
      case "PARTY_ADMIN":
        return {
          OR: [
            { contestRegistrations: { some: { candidateProfile: { organizationId: u.organizationId } } } },
            { candidateProfiles: { some: { organizationId: u.organizationId } } },
            { agentAssignments: { some: { organizationId: u.organizationId, status: "ACTIVE" } } },
          ],
        };
      case "CANDIDATE":
        return {
          contestRegistrations: {
            some: { candidateProfile: { userId: u.id, organizationId: u.organizationId } },
          },
        };
      case "POLLING_AGENT":
        return {
          agentAssignments: {
            some: { userId: u.id, organizationId: u.organizationId, status: "ACTIVE" },
          },
        };
    }
  }
  contests(u: Actor) {
    return this.db.electionContest.findMany({
      where: this.scope(u),
      include: {
        constituency: {
          include: {
            electionType: { select: { id: true, name: true } },
            election: {
              include: {
                typeSelections: { include: { electionType: { select: { id: true, name: true } } } },
              },
            },
          },
        },
      },
      orderBy: [{ contestTitle: "asc" }, { id: "asc" }],
    });
  }
  private async contest(tx: Tx, u: Actor, id: string, write = false) {
    const c = await tx.electionContest.findFirst({
      where: { id, AND: [this.scope(u)] },
      include: {
        constituency: {
          include: {
            electionType: { select: { id: true, name: true } },
            election: {
              include: {
                typeSelections: { include: { electionType: { select: { id: true, name: true } } } },
              },
            },
          },
        },
      },
    });
    if (!c) throw new NotFoundException("Contest unavailable.");
    if (
      write &&
      (c.constituency.election.status === "ARCHIVED" ||
        c.constituency.election.status === "POLLING_CONCLUDED" ||
        u.role === "POLLING_AGENT")
    )
      throw new ForbiddenException("Contest is read-only.");
    return c;
  }
  private transaction<T>(fn: (tx: Tx) => Promise<T>) {
    return this.db
      .$transaction(fn, { isolationLevel: "Serializable", timeout: 60000 })
      .catch((e) => {
        if (["P2002", "P2034"].includes(e.code))
          throw new ConflictException("Concurrent or duplicate change. Refresh and retry.");
        throw e;
      });
  }
  private audit(
    tx: Tx,
    u: Actor,
    action: string,
    entityType: string,
    entityId: string,
    metadata: object,
  ) {
    return tx.auditLog.create({
      data: {
        userId: u.id,
        organizationId: u.organizationId,
        action,
        entityType,
        entityId,
        metadata: { ...metadata, organizationId: u.organizationId } as Prisma.InputJsonObject,
      },
    });
  }
  private stationScope(contestId: string, constituencyId: string): Prisma.PollingStationWhereInput {
    return {
      OR: [
        { contestLinks: { some: { contestId } } },
        { constituencyId, contestLinks: { none: {} } },
      ],
    };
  }
  async workspace(u: Actor, id: string) {
    const contest = await this.contest(this.db, u, id);
    const assignments: Prisma.PollingAgentAssignmentWhereInput = {
      contestId: id,
      status: "ACTIVE",
      ...(u.role !== "SUPER_ADMIN" && { organizationId: u.organizationId }),
      ...(u.role === "POLLING_AGENT" && { userId: u.id }),
    };
    const stations = await this.db.pollingStation.findMany({
      where: {
        ...this.stationScope(id, contest.constituencyId),
        ...(u.role === "POLLING_AGENT" && { assignments: { some: assignments } }),
      },
      include: { assignments: { where: assignments, include: { user: { select: agentSelect } } } },
      orderBy: { stationNumber: "asc" },
    });
    const agents = ["PARTY_ADMIN", "CANDIDATE"].includes(u.role)
      ? await this.db.user.findMany({
          where: {
            organizationId: u.organizationId,
            role: "POLLING_AGENT",
            status: "ACTIVE",
            ...(u.role === "CANDIDATE" && {
              agentAssignments: { some: { contestId: id, organizationId: u.organizationId } },
            }),
          },
          select: agentSelect,
          orderBy: { fullName: "asc" },
        })
      : [];
    return { contest, stations, agents };
  }
  private checkInvitationPhone(row: PreviewRow, existingAccount: boolean) {
    const supplied = row.data.agentPhone?.trim() || "";
    if (!row.data.agentEmail || existingAccount) {
      if (existingAccount && supplied) row.notices.push("Existing agent account was left unchanged.");
      return;
    }
    if (!supplied) {
      row.errors.push("Phone number is required for a new polling agent invitation.");
      return;
    }
    try {
      row.data.agentPhone = normalizeAgentPhone(supplied);
    } catch (error) {
      row.errors.push(error instanceof Error ? error.message : "Enter a valid phone number.");
    }
  }
  private assertMasterManager(u: Actor) {
    if (u.role !== "SUPER_ADMIN")
      throw new ForbiddenException("Only Super Admin can create or change master polling stations.");
  }
  private async assertVoterCap(
    tx: Tx,
    constituencyId: string,
    changes: { stationId?: string; registeredVoters: number }[],
  ) {
    const seat = await tx.constituency.findUniqueOrThrow({
      where: { id: constituencyId },
      select: { registeredVoters: true },
    });
    const stations = await tx.pollingStation.findMany({
      where: { constituencyId },
      select: { id: true, registeredVoters: true },
    });
    const totals = new Map(stations.map((station) => [station.id, station.registeredVoters]));
    let added = 0;
    for (const change of changes) {
      if (change.stationId && totals.has(change.stationId)) totals.set(change.stationId, change.registeredVoters);
      else added += change.registeredVoters;
    }
    const sum = [...totals.values()].reduce((total, voters) => total + voters, 0) + added;
    if (sum > seat.registeredVoters) throw new BadRequestException(voterCapMessage(sum, seat.registeredVoters));
  }
  private markVoterCap(
    constituencyTotal: number,
    existing: { stationNumber: string; registeredVoters: number }[],
    rows: PreviewRow[],
  ) {
    const known = new Set(existing.map((station) => station.stationNumber));
    let sum = existing.reduce((total, station) => total + station.registeredVoters, 0);
    for (const row of rows) {
      if (row.errors.length || known.has(row.data.stationNumber)) continue;
      sum += row.data.registeredVoters ?? 0;
      if (sum > constituencyTotal) row.errors.push(voterCapMessage(sum, constituencyTotal));
    }
  }
  private async storeStation(
    tx: Tx,
    u: Actor,
    contest: Awaited<ReturnType<StationsService["contest"]>>,
    data: StationFields,
  ) {
    const constituencyId = contest.constituencyId,
      stationNumber = data.stationNumber.trim();
    const existing = await tx.pollingStation.findUnique({
      where: { constituencyId_stationNumber: { constituencyId, stationNumber } },
    });
    if (existing && Object.entries(data).some(([k, v]) => v !== undefined && existing[k] !== v))
      throw new ConflictException(
        "Station number already exists with different reference details.",
      );
    const station =
      existing ||
      (await tx.pollingStation.create({
        data: {
          ...data,
          stationNumber,
          constituencyId,
          isSynthetic: contest.constituency.isSynthetic,
          provenance: "SUPER_ADMIN",
          verificationStatus: "UNVERIFIED",
        },
      }));
    await tx.stationContestLink.upsert({
      where: {
        pollingStationId_contestId: { pollingStationId: station.id, contestId: contest.id },
      },
      create: { pollingStationId: station.id, contestId: contest.id },
      update: {},
    });
    await this.audit(
      tx,
      u,
      existing ? "STATION_ASSOCIATED" : "STATION_CREATED",
      "PollingStation",
      station.id,
      { contestId: contest.id },
    );
    return station;
  }
  create(u: Actor, id: string, data: CreateStation) {
    this.assertMasterManager(u);
    return this.transaction(async (tx) => {
      const contest = await this.contest(tx, u, id, true);
      const mismatch = assignmentError(
        {
          electionId: contest.constituency.electionId,
          electionTypeId: contest.constituency.electionTypeId,
          constituencyId: contest.constituencyId,
        },
        data,
      );
      if (mismatch) throw new BadRequestException(mismatch);
      const station = this.stationFields(data);
      if (data.electionId) {
        if (station.province.trim() !== contest.constituency.province)
          throw new BadRequestException("Province must match the selected constituency.");
        const known = await tx.constituency.findMany({
          where: { province: contest.constituency.province },
          select: { district: true },
          distinct: ["district"],
        });
        if (!districtAllowed(known.map((row) => row.district), station.district))
          throw new BadRequestException("Choose a district in the selected province.");
      }
      const stationNumber = station.stationNumber.trim();
      const existing = await tx.pollingStation.findUnique({
        where: { constituencyId_stationNumber: { constituencyId: contest.constituencyId, stationNumber } },
      });
      if (!existing)
        await this.assertVoterCap(tx, contest.constituencyId, [{ registeredVoters: station.registeredVoters ?? 0 }]);
      return this.storeStation(tx, u, contest, station);
    });
  }
  private stationFields(data: CreateStation): StationFields {
    const station = { ...data };
    delete station.electionId;
    delete station.electionTypeId;
    delete station.constituencyId;
    return station;
  }
  edit(u: Actor, id: string, stationId: string, data: EditStation) {
    this.assertMasterManager(u);
    return this.transaction(async (tx) => {
      const c = await this.contest(tx, u, id, true);
      const current = await tx.pollingStation.findFirst({
        where: { id: stationId, ...this.stationScope(id, c.constituencyId) },
      });
      if (!current) throw new NotFoundException();
      await this.assertVoterCap(tx, c.constituencyId, [
        {
          stationId,
          registeredVoters: data.registeredVoters !== undefined ? data.registeredVoters : current.registeredVoters,
        },
      ]);
      const result = await tx.pollingStation.update({ where: { id: stationId }, data });
      await this.audit(tx, u, "STATION_UPDATED", "PollingStation", stationId, { contestId: id });
      return result;
    });
  }
  private async assign(tx: Tx, u: Actor, contestId: string, stationId: string, userId: string) {
    const user = await tx.user.findFirst({
      where: {
        id: userId,
        role: "POLLING_AGENT",
        status: u.role === "CANDIDATE" ? { in: ["ACTIVE", "INVITED"] } : "ACTIVE",
        organizationId: u.organizationId,
      },
    });
    if (!user) throw new BadRequestException("Agent is unavailable for this organization.");
    const key = { userId, contestId, pollingStationId: stationId };
    return tx.pollingAgentAssignment.upsert({
      where: { userId_contestId_pollingStationId: key },
      create: {
        ...key,
        organizationId: u.organizationId,
        assignedByUserId: u.id,
        status: "ACTIVE",
      },
      update: { status: "ACTIVE", assignedByUserId: u.id },
    });
  }
  async assignment(u: Actor, id: string, data?: Assignment, priorId?: string) {
    if (!["PARTY_ADMIN", "CANDIDATE"].includes(u.role)) throw new ForbiddenException();
    return this.transaction(async (tx) => {
      const c = await this.contest(tx, u, id, true);
      const prior = priorId
        ? await tx.pollingAgentAssignment.findFirst({
            where: {
              id: priorId,
              organizationId: u.organizationId,
              contestId: id,
              status: "ACTIVE",
            },
          })
        : null;
      if (priorId && !prior) throw new NotFoundException("Assignment unavailable.");
      if (
        data &&
        !(await tx.pollingStation.findFirst({
          where: { id: data.stationId, ...this.stationScope(id, c.constituencyId) },
        }))
      )
        throw new BadRequestException("Station unavailable for this contest.");
      if (prior)
        await tx.pollingAgentAssignment.update({
          where: { id: prior.id },
          data: { status: "DEACTIVATED" },
        });
      const result = data ? await this.assign(tx, u, id, data.stationId, data.userId) : null;
      await this.audit(
        tx,
        u,
        result ? (prior ? "AGENT_REASSIGNED" : "AGENT_ASSIGNED") : "AGENT_UNASSIGNED",
        "PollingAgentAssignment",
        result?.id || prior.id,
        {
          contestId: id,
          previous: prior ? { userId: prior.userId, stationId: prior.pollingStationId } : null,
          current: data || null,
        },
      );
      return { id: result?.id || prior.id };
    });
  }
  async preview(u: Actor, id: string, file: { originalname: string; buffer: Buffer }) {
    this.assertMasterManager(u);
    const c = await this.contest(this.db, u, id, true);
    const rows = await readStations(file);
    const stations = await this.db.pollingStation.findMany({
      where: { constituencyId: c.constituencyId },
    });
    const byNumber = new Map(stations.map((s) => [s.stationNumber, s]));
    const emails = rows.map((r) => r.data.agentEmail).filter(Boolean);
    const agents = await this.db.user.findMany({
      where: { email: { in: emails } },
      select: { email: true, role: true, status: true, organizationId: true },
    });
    const byEmail = new Map(agents.map((a) => [a.email, a]));
    for (const row of rows) {
      const { agentEmail, agentPhone: _agentPhone, ...data } = row.data,
        existing = byNumber.get(data.stationNumber);
      if (existing && Object.entries(data).some(([k, v]) => existing[k] !== v))
        row.errors.push("Station number conflicts with existing reference details. The existing station was not changed.");
      else if (existing)
        row.notices.push(`Station ${existing.stationNumber} already exists in this constituency. It will be referenced and was not merged or edited.`);
      const agent = byEmail.get(agentEmail);
      if (
        agentEmail &&
        (u.role === "SUPER_ADMIN" ||
          (agent &&
            (agent.organizationId !== u.organizationId ||
              agent.role !== "POLLING_AGENT" ||
              agent.status !== "ACTIVE")))
      )
        row.errors.push("Agent is unavailable for assignment.");
      this.checkInvitationPhone(row, Boolean(agent));
    }
    this.markVoterCap(c.constituency.registeredVoters, stations, rows);
    const batch: Batch = {
      contestId: id,
      organizationId: u.organizationId,
      filename: file.originalname.slice(0, 240),
      rows,
    };
    const log = await this.audit(
      this.db,
      u,
      "IMPORT_PREVIEW",
      "StationImport",
      randomUUID(),
      batch,
    );
    return { id: log.entityId, rows, valid: rows.every((r) => !r.errors.length) };
  }
  async history(u: Actor, id: string) {
    this.assertMasterManager(u);
    await this.contest(this.db, u, id);
    const logs = await this.db.auditLog.findMany({
      where: {
        entityType: "StationImport",
        userId: u.id,
        metadata: { path: ["contestId"], equals: id },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return logs.map((l) => ({
      id: l.entityId,
      action: l.action,
      createdAt: l.createdAt,
      filename: l.metadata["filename"],
      rowCount: l.metadata["rows"]?.length ?? l.metadata["rowCount"],
      errors: (l.metadata["rows"] || [])
        .filter((r) => r.errors.length)
        .map((r) => ({ number: r.number, errors: r.errors })),
    }));
  }
  confirm(u: Actor, id: string, batchId: string) {
    this.assertMasterManager(u);
    return this.transaction(async (tx) => {
      const c = await this.contest(tx, u, id, true);
      const log = await tx.auditLog.findFirst({
        where: {
          entityId: batchId,
          entityType: "StationImport",
          userId: u.id,
          action: "IMPORT_PREVIEW",
        },
      });
      const batch = log?.metadata as unknown as Batch;
      if (!batch || batch.contestId !== id || batch.organizationId !== u.organizationId)
        throw new NotFoundException();
      if (batch.rows.some((r) => r.errors.length))
        throw new BadRequestException("Correct row errors and upload again.");
      const known = new Set(
        (
          await tx.pollingStation.findMany({
            where: { constituencyId: c.constituencyId },
            select: { stationNumber: true },
          })
        ).map((station) => station.stationNumber),
      );
      const additions = batch.rows
        .filter((row) => !known.has(row.data.stationNumber))
        .map((row) => ({ registeredVoters: row.data.registeredVoters ?? 0 }));
      if (additions.length) await this.assertVoterCap(tx, c.constituencyId, additions);
      if (
        await tx.auditLog.findFirst({
          where: { entityType: "StationImport", entityId: batchId, action: "IMPORT_CONFIRMED" },
        })
      )
        throw new ConflictException("Import already confirmed.");
      const invitations: { email: string; token: string }[] = [];
      for (const row of batch.rows) {
        const { agentEmail, agentPhone: _importedPhone, ...data } = row.data;
        const station = await this.storeStation(tx, u, c, data);
        if (!agentEmail) continue;
        if (u.role === "SUPER_ADMIN") throw new ForbiddenException();
        const agent = await tx.user.findUnique({ where: { email: agentEmail } });
        if (agent) {
          const assigned = await this.assign(tx, u, id, station.id, agent.id);
          await this.audit(tx, u, "AGENT_ASSIGNED", "PollingAgentAssignment", assigned.id, {
            contestId: id,
            userId: agent.id,
            stationId: station.id,
            batchId,
          });
        } else {
          let phone: string;
          try {
            phone = normalizeAgentPhone(row.data.agentPhone);
          } catch (error) {
            throw new BadRequestException(error instanceof Error ? error.message : "Enter a valid phone number.");
          }
          const token = randomBytes(32).toString("hex");
          await tx.pollingAgentInvitation.create({
            data: {
              organizationId: u.organizationId,
              pollingStationId: station.id,
              contestId: id,
              emailOrPhone: packInvitationDestination(agentEmail, phone),
              invitationToken: createHash("sha256").update(token).digest("hex"),
              expiresAt: new Date(Date.now() + 48 * 3600000),
              createdByUserId: u.id,
            },
          });
          invitations.push({ email: agentEmail, token });
        }
      }
      await this.audit(tx, u, "IMPORT_CONFIRMED", "StationImport", batchId, {
        contestId: id,
        filename: batch.filename,
        rowCount: batch.rows.length,
      });
      return { id: batchId, count: batch.rows.length, invitations };
    });
  }
}
