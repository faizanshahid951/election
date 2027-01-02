import {
  Injectable,
  Logger,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  BadGatewayException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SessionSockets } from '../common/session-sockets';
import { MailService } from '../mail/mail.service';
import { TEMP_PASSWORD_HOURS } from '../auth/temp-password';
import { hashSecret, newSetupSecret } from '../auth/token-hash';
import { allocateUsername } from '../auth/username';
import { CreatePartyDto, InvitePartyAdminDto, UpdatePartyDto, UpdatePartyStatusDto } from './dto/admin.dto';
import { AccountStatus, Prisma, RegistrationStatus, UserRole } from '@prisma/client';

const partyAdminSelect = {
  id: true,
  fullName: true,
  username: true,
  email: true,
  phone: true,
  status: true,
  role: true,
  createdAt: true,
} as const;

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private prisma: PrismaService,
    private sockets: SessionSockets,
    private mail: MailService,
    private config: ConfigService,
  ) {}

  private isSuperAdminCreatePartyEnabled() {
    return this.config.get<string>('SUPER_ADMIN_CREATE_PARTY') === 'true';
  }

  async createParty(dto: CreatePartyDto, currentSuperAdminId: string) {
    if (!this.isSuperAdminCreatePartyEnabled()) {
      throw new ForbiddenException('Super Admin party creation is not enabled.');
    }
    const existingOrg = await this.prisma.organization.findFirst({
      where: {
        OR: [{ code: dto.code.toUpperCase() }, { name: dto.name }],
      },
    });
    if (existingOrg) {
      throw new ConflictException(`Political party with code '${dto.code}' or name '${dto.name}' already exists.`);
    }

    const adminEmail = dto.adminEmail.trim().toLowerCase();
    const adminPhone = dto.adminPhone?.trim() || null;
    const existingUser = await this.prisma.user.findFirst({
      where: { email: adminEmail },
    });
    if (existingUser) {
      throw new ConflictException(`User with email '${dto.adminEmail}' already exists.`);
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          code: dto.code.toUpperCase(),
          name: dto.name,
          officialSymbol: dto.officialSymbol || null,
          status: AccountStatus.ACTIVE,
          isSynthetic: false,
        },
      });
      const invited = await this.invitePartyAdmin(tx, {
        organizationId: organization.id,
        fullName: dto.adminFullName,
        email: adminEmail,
        phone: adminPhone,
        actorId: currentSuperAdminId,
        action: 'ORGANIZATION_AND_PARTY_ADMIN_CREATED',
        entityType: 'Organization',
        entityId: organization.id,
        metadata: { organizationCode: organization.code },
      });
      return { organization, partyAdmin: invited.partyAdmin, setupSecret: invited.setupSecret };
    });

    try {
    await this.deliverPartyAdminWelcome(
      {
        userId: created.partyAdmin.id,
        email: created.partyAdmin.email,
        fullName: created.partyAdmin.fullName,
        username: created.partyAdmin.username!,
        setupSecret: created.setupSecret,
      },
      currentSuperAdminId,
      created.organization.id,
      'Could not deliver Party Admin credentials. The party was not onboarded. Try again after the mailbox is reachable.',
    );
    } catch (err) {
      await this.rollbackFailedPartyOnboarding(created.organization.id, created.partyAdmin.id);
      throw err;
    }

    return {
      message: 'Political party created. A one-time password setup link was emailed to the Party Admin.',
      organization: {
        id: created.organization.id,
        code: created.organization.code,
        name: created.organization.name,
        status: created.organization.status,
      },
      partyAdmin: {
        id: created.partyAdmin.id,
        email: created.partyAdmin.email,
        fullName: created.partyAdmin.fullName,
        username: created.partyAdmin.username,
        role: created.partyAdmin.role,
        status: created.partyAdmin.status,
      },
    };
  }

  async addPartyAdmin(organizationId: string, dto: InvitePartyAdminDto, currentSuperAdminId: string) {
    if (!this.isSuperAdminCreatePartyEnabled()) {
      throw new ForbiddenException('Super Admin party creation is not enabled.');
    }
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) throw new NotFoundException('Political party not found.');
    const adminEmail = dto.adminEmail.trim().toLowerCase();
    const existingUser = await this.prisma.user.findFirst({ where: { email: adminEmail } });
    if (existingUser) throw new ConflictException(`User with email '${dto.adminEmail}' already exists.`);
    const created = await this.prisma.$transaction((tx) =>
      this.invitePartyAdmin(tx, {
        organizationId,
        fullName: dto.adminFullName,
        email: adminEmail,
        phone: dto.adminPhone?.trim() || null,
        actorId: currentSuperAdminId,
        action: 'PARTY_ADMIN_INVITED',
        entityType: 'User',
        metadata: { organizationId, organizationCode: org.code },
      }),
    );
    try {
      await this.deliverPartyAdminWelcome(
        {
          userId: created.partyAdmin.id,
          email: created.partyAdmin.email,
          fullName: created.partyAdmin.fullName,
          username: created.partyAdmin.username!,
          setupSecret: created.setupSecret,
        },
        currentSuperAdminId,
        organizationId,
        'Could not deliver Party Admin credentials. The admin was not added.',
      );
    } catch (err) {
      await this.prisma.user.delete({ where: { id: created.partyAdmin.id } }).catch(() => undefined);
      throw err;
    }
    return {
      message: 'Party Admin invited. A one-time password setup link was emailed.',
      partyAdmin: {
        id: created.partyAdmin.id,
        email: created.partyAdmin.email,
        fullName: created.partyAdmin.fullName,
        username: created.partyAdmin.username,
        role: created.partyAdmin.role,
        status: created.partyAdmin.status,
        organizationId,
      },
    };
  }

  private async invitePartyAdmin(
    tx: Prisma.TransactionClient,
    input: {
      organizationId: string;
      fullName: string;
      email: string;
      phone: string | null;
      actorId: string;
      action: string;
      entityType: string;
      entityId?: string;
      metadata: Prisma.InputJsonObject;
    },
  ) {
    const username = await allocateUsername(tx, input.fullName, 'party.admin');
    const setupSecret = newSetupSecret();
    const passwordHash = await argon2.hash(crypto.randomBytes(32).toString('base64url'));
    const partyAdmin = await tx.user.create({
      data: {
        email: input.email,
        phone: input.phone,
        fullName: input.fullName.trim(),
        username,
        passwordHash,
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.INVITED,
        organizationId: input.organizationId,
      },
    });
    await tx.accountSetupToken.create({
      data: {
        userId: partyAdmin.id,
        tokenHash: hashSecret(setupSecret),
        expiresAt: new Date(Date.now() + TEMP_PASSWORD_HOURS * 60 * 60 * 1000),
      },
    });
    await tx.auditLog.create({
      data: {
        userId: input.actorId,
        organizationId: input.organizationId,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId || partyAdmin.id,
        metadata: {
          ...input.metadata,
          adminUserId: partyAdmin.id,
          username: partyAdmin.username,
          status: partyAdmin.status,
        },
      },
    });
    return { partyAdmin, setupSecret };
  }

  async resendPartyAdminCredentials(organizationId: string, currentSuperAdminId: string, userId?: string) {
    if (!this.isSuperAdminCreatePartyEnabled()) {
      throw new ForbiddenException('Super Admin party creation is not enabled.');
    }
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) throw new NotFoundException('Political party not found.');
    const admin = await this.prisma.user.findFirst({
      where: { organizationId, role: UserRole.PARTY_ADMIN, ...(userId ? { id: userId } : {}) },
      orderBy: { createdAt: 'asc' },
    });
    if (!admin) throw new NotFoundException('Party Admin not found for this organization.');
    if (admin.status === AccountStatus.ACTIVE) {
      throw new BadRequestException('This Party Admin already completed password setup. Use password reset instead.');
    }
    const setupSecret = newSetupSecret();
    const username = admin.username || (await allocateUsername(this.prisma, admin.fullName, 'party.admin'));
    await this.prisma.$transaction(async (tx) => {
      await tx.temporaryCredential.updateMany({
        where: { userId: admin.id, replacedAt: null, invalidatedAt: null },
        data: { invalidatedAt: new Date(), challengeSid: null },
      });
      await tx.accountSetupToken.updateMany({
        where: { userId: admin.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.accountSetupToken.create({
        data: {
          userId: admin.id,
          tokenHash: hashSecret(setupSecret),
          expiresAt: new Date(Date.now() + TEMP_PASSWORD_HOURS * 60 * 60 * 1000),
        },
      });
      await tx.user.update({
        where: { id: admin.id },
        data: {
          username,
          status: AccountStatus.INVITED,
          refreshTokenHash: null,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: currentSuperAdminId,
          organizationId,
          action: 'PARTY_ADMIN_CREDENTIALS_ROTATED',
          entityType: 'User',
          entityId: admin.id,
          metadata: {},
        },
      });
    });
    this.sockets.disconnectUser(admin.id);
    await this.deliverPartyAdminWelcome(
      {
        userId: admin.id,
        email: admin.email,
        fullName: admin.fullName,
        username,
        setupSecret,
      },
      currentSuperAdminId,
      organizationId,
      'Could not deliver Party Admin credentials. Try again after the mailbox is reachable.',
    );
    return { message: 'A new one-time password setup link was emailed to the Party Admin.' };
  }

  private async deliverPartyAdminWelcome(
    welcome: { userId: string; email: string; fullName: string; username: string; setupSecret: string },
    actorId: string,
    organizationId: string,
    failureMessage: string,
  ) {
    const mailResult = await this.mail.sendAccountWelcome({
      to: welcome.email,
      fullName: welcome.fullName,
      username: welcome.username,
      setupUrl: `${this.mail.appPublicUrl()}/account-setup?token=${encodeURIComponent(welcome.setupSecret)}`,
      expiresHours: TEMP_PASSWORD_HOURS,
      role: 'party_admin',
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        organizationId,
        action: 'PARTY_ADMIN_WELCOME_EMAIL',
        entityType: 'User',
        entityId: welcome.userId,
        metadata: {
          provider: mailResult.provider,
          delivered: mailResult.delivered,
        },
      },
    });
    if (!mailResult.delivered) {
      this.logger.warn(`Party Admin welcome email not delivered for user ${welcome.userId}`);
      throw new BadGatewayException(failureMessage);
    }
  }

  private async rollbackFailedPartyOnboarding(organizationId: string, adminUserId: string) {
    await this.prisma.temporaryCredential.updateMany({
      where: { userId: adminUserId, replacedAt: null, invalidatedAt: null },
      data: { invalidatedAt: new Date(), challengeSid: null },
    });
    await this.prisma.user.delete({ where: { id: adminUserId } }).catch(() => undefined);
    await this.prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined);
  }

  async getAllParties() {
    const orgs = await this.prisma.organization.findMany({
      include: {
        _count: {
          select: {
            users: true,
            candidates: true,
            resultSubmissions: true,
          },
        },
        users: {
          where: { role: UserRole.PARTY_ADMIN },
          select: partyAdminSelect,
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return orgs.map((org) => {
      const { users, ...rest } = org;
      return {
        ...rest,
        partyAdmins: users,
        partyAdmin: users[0] || null,
      };
    });
  }

  async listPartyAdmins() {
    return this.prisma.user.findMany({
      where: { role: UserRole.PARTY_ADMIN },
      select: {
        ...partyAdminSelect,
        organization: { select: { id: true, code: true, name: true, officialSymbol: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateParty(partyId: string, dto: UpdatePartyDto, currentSuperAdminId: string) {
    const org = await this.prisma.organization.findUnique({ where: { id: partyId } });
    if (!org) throw new NotFoundException('Political party not found.');
    const code = dto.code.trim().toUpperCase();
    const name = dto.name.trim().replace(/\s+/g, ' ');
    const officialSymbol = dto.officialSymbol?.trim() || null;
    if (!code || !name) throw new BadRequestException('Party code and party name are required.');
    const conflict = await this.prisma.organization.findFirst({
      where: {
        id: { not: partyId },
        OR: [
          { code: { equals: code, mode: 'insensitive' } },
          { name: { equals: name, mode: 'insensitive' } },
        ],
      },
      select: { id: true, code: true, name: true },
    });
    if (conflict) {
      throw new ConflictException(`Political party with code '${code}' or name '${name}' already exists.`);
    }
    const previous = { code: org.code, name: org.name, officialSymbol: org.officialSymbol };
    const next = { code, name, officialSymbol };
    const changed = previous.code !== next.code || previous.name !== next.name || (previous.officialSymbol || null) !== next.officialSymbol;
    if (!changed) {
      return { message: 'No changes to save.', organization: { id: org.id, code: org.code, name: org.name, officialSymbol: org.officialSymbol, status: org.status } };
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.update({
        where: { id: partyId },
        data: { code, name, officialSymbol },
      });
      await tx.auditLog.create({
        data: {
          userId: currentSuperAdminId,
          organizationId: partyId,
          action: 'ORGANIZATION_UPDATED',
          entityType: 'Organization',
          entityId: partyId,
          metadata: { previous, updated: next },
        },
      });
      return organization;
    });
    return {
      message: `Political party '${updated.name}' updated.`,
      organization: {
        id: updated.id,
        code: updated.code,
        name: updated.name,
        officialSymbol: updated.officialSymbol,
        status: updated.status,
      },
    };
  }

  async deleteParty(partyId: string, currentSuperAdminId: string) {
    const deleted = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; code: string; name: string; status: string }>>`
        SELECT id, code, name, status::text AS status
        FROM "Organization"
        WHERE id = ${partyId}
        FOR UPDATE
      `;
      const org = locked[0];
      if (!org) throw new NotFoundException('Political party not found.');
      const blockers = await this.partyDeletionBlockers(tx, partyId);
      if (blockers.length) throw new ConflictException(this.partyDeletionBlocked(blockers));
      await this.preservePartyAuditHistory(tx, partyId, org.code, org.name);
      try {
        await tx.organization.delete({ where: { id: partyId } });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
          const remaining = await this.partyDeletionBlockers(tx, partyId);
          throw new ConflictException(this.partyDeletionBlocked(remaining.length ? remaining : ['related records']));
        }
        throw error;
      }
      await tx.auditLog.create({
        data: {
          userId: currentSuperAdminId,
          action: 'ORGANIZATION_DELETED',
          entityType: 'Organization',
          entityId: partyId,
          metadata: { code: org.code, name: org.name, status: org.status },
        },
      });
      return org;
    });
    return { message: `Political party '${deleted.name}' was permanently deleted.` };
  }

  private async preservePartyAuditHistory(tx: Prisma.TransactionClient, organizationId: string, code: string, name: string) {
    const rows = await tx.auditLog.findMany({ where: { organizationId }, select: { id: true, metadata: true } });
    for (const row of rows) {
      const current =
        row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, Prisma.InputJsonValue>)
          : {};
      await tx.auditLog.update({
        where: { id: row.id },
        data: { metadata: { ...current, code, name } },
      });
    }
  }

  private partyDeletionBlocked(blockers: string[]) {
    const listed = blockers.length === 1 ? blockers[0] : `${blockers.slice(0, -1).join(', ')} and ${blockers[blockers.length - 1]}`;
    return `This party cannot be deleted because it has ${listed}. Associated records were not changed.`;
  }

  private async partyDeletionBlockers(tx: Prisma.TransactionClient, organizationId: string) {
    const [
      users,
      candidateProfiles,
      candidateRequests,
      agentInvitations,
      agentAssignments,
      submissions,
      partyRequests,
      partyAdminInvitations,
      candidateInvitations,
      agentRequests,
      countingStates,
      contestants,
      contestantImports,
      candidateImports,
      candidateHolds,
      reservations,
      rosters,
      drafts,
      form49,
      idempotency,
      corrections,
      identities,
    ] = await Promise.all([
      tx.user.groupBy({ by: ['role'], where: { organizationId }, _count: { _all: true } }),
      tx.candidateProfile.count({ where: { organizationId } }),
      tx.candidateRegistrationRequest.count({ where: { organizationId } }),
      tx.pollingAgentInvitation.count({ where: { organizationId } }),
      tx.pollingAgentAssignment.count({ where: { organizationId } }),
      tx.resultSubmission.count({ where: { organizationId } }),
      tx.partyAdminRegistrationRequest.count({ where: { createdOrganizationId: organizationId } }),
      tx.partyAdminInvitation.count({ where: { organizationId } }),
      tx.candidateInvitation.count({ where: { organizationId } }),
      tx.agentRegistrationRequest.count({ where: { organizationId } }),
      tx.stationCountingState.count({ where: { organizationId } }),
      tx.contestCandidate.count({ where: { managedByOrganizationId: organizationId } }),
      tx.contestantImportBatch.count({ where: { organizationId } }),
      tx.candidateImportBatch.count({ where: { organizationId } }),
      tx.candidateImportHold.count({ where: { organizationId } }),
      tx.partyConstituencyReservation.count({ where: { organizationId } }),
      tx.contestantRoster.count({ where: { organizationId } }),
      tx.stationResultDraft.count({ where: { organizationId } }),
      tx.form49Result.count({ where: { organizationId } }),
      tx.partyAdminCandidateIdempotency.count({ where: { organizationId } }),
      tx.finalCorrectionRequest.count({ where: { organizationId } }),
      tx.contestantIdentity.count({ where: { createdByOrganizationId: organizationId } }),
    ]);
    const items: string[] = [];
    const userLabel: Record<string, [string, string]> = {
      PARTY_ADMIN: ['party admin account', 'party admin accounts'],
      CANDIDATE: ['candidate account', 'candidate accounts'],
      POLLING_AGENT: ['polling agent account', 'polling agent accounts'],
    };
    for (const row of users) {
      const label = userLabel[row.role] || ['user account', 'user accounts'];
      items.push(this.partyDeletionCount(row._count._all, label[0], label[1]));
    }
    const records: Array<[number, string, string]> = [
      [candidateProfiles, 'candidate profile', 'candidate profiles'],
      [candidateRequests, 'candidate registration', 'candidate registrations'],
      [agentInvitations, 'agent invitation', 'agent invitations'],
      [agentAssignments, 'agent assignment', 'agent assignments'],
      [submissions, 'result submission', 'result submissions'],
      [partyRequests, 'party registration request', 'party registration requests'],
      [partyAdminInvitations, 'party admin invitation', 'party admin invitations'],
      [candidateInvitations, 'candidate invitation', 'candidate invitations'],
      [agentRequests, 'agent registration request', 'agent registration requests'],
      [countingStates, 'counting record', 'counting records'],
      [contestants, 'contestant', 'contestants'],
      [contestantImports, 'contestant import', 'contestant imports'],
      [candidateImports, 'candidate import', 'candidate imports'],
      [candidateHolds, 'candidate import hold', 'candidate import holds'],
      [reservations, 'constituency reservation', 'constituency reservations'],
      [rosters, 'contestant roster', 'contestant rosters'],
      [drafts, 'station result draft', 'station result drafts'],
      [form49, 'Form-49 result', 'Form-49 results'],
      [idempotency, 'candidate request receipt', 'candidate request receipts'],
      [corrections, 'correction request', 'correction requests'],
      [identities, 'contestant identity', 'contestant identities'],
    ];
    for (const [count, singular, plural] of records) {
      if (count > 0) items.push(this.partyDeletionCount(count, singular, plural));
    }
    return items;
  }

  private partyDeletionCount(count: number, singular: string, plural: string) {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  async updatePartyStatus(partyId: string, dto: UpdatePartyStatusDto, currentSuperAdminId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: partyId },
    });

    if (!org) {
      throw new NotFoundException('Political party not found.');
    }

    const updated = await this.prisma.organization.update({
      where: { id: partyId },
      data: { status: dto.status as AccountStatus },
    });
    if (updated.status !== AccountStatus.ACTIVE) this.sockets.disconnectOrg(partyId);

    await this.prisma.auditLog.create({
      data: {
        userId: currentSuperAdminId,
        organizationId: partyId,
        action: 'ORGANIZATION_STATUS_UPDATED',
        entityType: 'Organization',
        entityId: partyId,
        metadata: {
          oldStatus: org.status,
          newStatus: dto.status,
        },
      },
    });

    return {
      message: `Organization '${updated.name}' status updated to ${updated.status}.`,
      organization: updated,
    };
  }

  async listPartyAdminRequests() {
    return this.prisma.partyAdminRegistrationRequest.findMany({
      where: { status: { in: [RegistrationStatus.SUBMITTED, RegistrationStatus.UNDER_REVIEW] } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listPartyAdminRequestHistory() {
    return this.prisma.partyAdminRegistrationRequest.findMany({
      where: { status: { in: [RegistrationStatus.APPROVED, RegistrationStatus.REJECTED] } },
      include: { createdOrganization: { select: { id: true, code: true, status: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
  }

  async approvePartyAdminRequest(requestId: string, superAdminId: string) {
    const request = await this.prisma.partyAdminRegistrationRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Party Admin request not found.');
    if (request.status !== RegistrationStatus.SUBMITTED && request.status !== RegistrationStatus.UNDER_REVIEW) {
      throw new BadRequestException(`Request cannot be approved: current status is '${request.status}'.`);
    }
    const existingOrg = await this.prisma.organization.findFirst({
      where: { OR: [{ code: request.partyCode }, { name: request.partyName }] },
    });
    if (existingOrg) throw new ConflictException('A political party with this code or name already exists.');
    const existingUser = await this.prisma.user.findFirst({
      where: { email: request.email },
    });
    if (existingUser) throw new ConflictException('An account with this email already exists.');
    const canLoginNow = Boolean(request.passwordHash);
    const placeholderHash = request.passwordHash || await argon2.hash(crypto.randomBytes(32).toString('hex'));
    const rawToken = canLoginNow ? null : crypto.randomBytes(32).toString('hex');
    const tokenHash = rawToken ? crypto.createHash('sha256').update(rawToken).digest('hex') : null;
    const created = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          code: request.partyCode,
          name: request.partyName,
          officialSymbol: request.officialSymbol,
          status: AccountStatus.ACTIVE,
        },
      });
      const partyAdmin = await tx.user.create({
        data: {
          email: request.email,
          phone: request.phone,
          fullName: request.fullName,
          passwordHash: placeholderHash,
          role: UserRole.PARTY_ADMIN,
          status: canLoginNow ? AccountStatus.ACTIVE : AccountStatus.INVITED,
          organizationId: organization.id,
        },
      });
      let invitation = null;
      if (tokenHash) {
        invitation = await tx.partyAdminInvitation.create({
          data: {
            organizationId: organization.id,
            userId: partyAdmin.id,
            invitationToken: tokenHash,
            expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
          },
        });
        await tx.userActivationInvitation.create({
          data: {
            userId: partyAdmin.id,
            invitationToken: tokenHash,
            expiresAt: invitation.expiresAt,
          },
        });
      }
      await tx.partyAdminRegistrationRequest.update({
        where: { id: request.id },
        data: {
          status: RegistrationStatus.APPROVED,
          reviewedByUserId: superAdminId,
          createdOrganizationId: organization.id,
          createdUserId: partyAdmin.id,
          invitationId: invitation?.id,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: superAdminId,
          organizationId: organization.id,
          action: 'PARTY_ADMIN_REQUEST_APPROVED',
          entityType: 'PartyAdminRegistrationRequest',
          entityId: request.id,
          metadata: { organizationId: organization.id, userId: partyAdmin.id },
        },
      });
      return { organization, partyAdmin, invitation };
    });
    return {
      message: canLoginNow
        ? 'Party Admin request approved. The applicant can now sign in with the password they registered.'
        : 'Party Admin request approved. Share the activation token for password setup.',
      organization: { id: created.organization.id, code: created.organization.code, name: created.organization.name },
      partyAdmin: { id: created.partyAdmin.id, email: created.partyAdmin.email, status: created.partyAdmin.status },
      invitationToken: rawToken,
      activationUrl: rawToken ? `/?activate=${rawToken}&role=party-admin` : null,
      expiresAt: created.invitation?.expiresAt || null,
    };
  }

  async rejectPartyAdminRequest(requestId: string, rejectionReason: string, superAdminId: string) {
    const request = await this.prisma.partyAdminRegistrationRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Party Admin request not found.');
    if (request.status !== RegistrationStatus.SUBMITTED && request.status !== RegistrationStatus.UNDER_REVIEW) {
      throw new BadRequestException(`Request cannot be rejected: current status is '${request.status}'.`);
    }
    const updated = await this.prisma.partyAdminRegistrationRequest.update({
      where: { id: request.id },
      data: { status: RegistrationStatus.REJECTED, reviewedByUserId: superAdminId, rejectionReason },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: superAdminId,
        action: 'PARTY_ADMIN_REQUEST_REJECTED',
        entityType: 'PartyAdminRegistrationRequest',
        entityId: request.id,
        metadata: { rejectionReason },
      },
    });
    return { message: 'Party Admin request rejected.', request: updated };
  }

  async getAuditLogs() {
    return this.prisma.auditLog.findMany({
      take: 100,
      orderBy: { createdAt: 'desc' },
      include: {
        user: {
          select: { id: true, email: true, fullName: true, role: true },
        },
      },
    });
  }
}
