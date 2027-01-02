import { Injectable, Logger, ConflictException, NotFoundException, BadRequestException, ForbiddenException, BadGatewayException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { SessionSockets } from '../common/session-sockets';
import { TEMP_PASSWORD_HOURS } from '../auth/temp-password';
import { hashSecret, newSetupSecret } from '../auth/token-hash';
import { allocateUsername } from '../auth/username';
import {
  ApproveCandidateDto,
  AssignExistingCandidateDto,
  CreateCandidateDto,
  UpdateCandidateDto,
  InviteCandidateDto,
  RejectCandidateDto,
} from './dto/party.dto';
import { AccountStatus, ContestantAffiliation, ContestantRosterStatus, Prisma, RegistrationStatus, UserRole } from '@prisma/client';
import { createUnverifiedContestantIdentity } from './contestant-identity';
import {
  CONSTITUENCY_TAKEN,
  listOccupiedConstituencies,
  lockPartyConstituencies,
  partyConstituencyOccupant,
  releaseProfileConstituencies,
  reservePartyConstituency,
} from './constituency-seat';

const ASSIGNABLE_CANDIDATE_STATUSES: AccountStatus[] = [AccountStatus.ACTIVE, AccountStatus.INVITED];
const AUTHORIZED_ELECTION_STATUSES = ['SCHEDULED', 'POLLING_ACTIVE'] as const;

type ContestWithSeat = Prisma.ElectionContestGetPayload<{
  include: { constituency: { include: { election: true } } };
}>;

@Injectable()
export class PartyService {
  private readonly logger = new Logger(PartyService.name);

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private mail: MailService,
    private sockets: SessionSockets,
  ) {}

  async getPendingCandidates(organizationId?: string) {
    const requests = await this.prisma.candidateRegistrationRequest.findMany({
      where: {
        ...(organizationId ? { organizationId } : {}),
        status: { in: [RegistrationStatus.SUBMITTED, RegistrationStatus.UNDER_REVIEW] },
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        requestedElectionId: true,
        requestedConstituencyCode: true,
        createdAt: true,
        status: true,
        organizationId: true,
        organization: { select: { id: true, name: true, code: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!requests.length) return [];
    const contests = await this.prisma.electionContest.findMany({
      where:{ constituency:{code:{in:requests.map(r=>r.requestedConstituencyCode)},election:{status:{in:['SCHEDULED','POLLING_ACTIVE']}}} },
      select:{id:true,contestTitle:true,constituency:{select:{code:true,electionId:true,election:{select:{isSynthetic:true}}}}},
    });
    return requests.map((r) => ({
      ...r,
      displayStatus: r.status === RegistrationStatus.SUBMITTED ? 'PENDING' : r.status,
      contests: contests
        .filter(
          (c) =>
            c.constituency.code === r.requestedConstituencyCode &&
            (c.constituency.electionId === r.requestedElectionId ||
              (r.requestedElectionId === 'demo-election' && c.constituency.election.isSynthetic)),
        )
        .map((c) => ({ id: c.id, title: c.contestTitle })),
    }));
  }

  async getAllCandidates(organizationId: string) {
    const rows = await this.prisma.candidateProfile.findMany({
      where: { organizationId },
      include: {
        user: {
          select: { id: true, email: true, username: true, phone: true, fullName: true, status: true, role: true },
        },
        assignedContest: {
          include: {
            constituency: {
              include: {
                election: { select: { id: true, title: true, status: true } },
                electionType: { select: { id: true, name: true } },
              },
            },
          },
        },
        contestRegistrations: {
          include: {
            contest: {
              include: {
                constituency: {
                  include: {
                    election: { select: { id: true, title: true, status: true } },
                    electionType: { select: { id: true, name: true } },
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const locks = await this.contestAssignmentLocks(organizationId, rows);
    return rows.map((row) => ({
      ...row,
      contestRegistrations: row.contestRegistrations.map((registration) => ({
        ...registration,
        lockedReason: locks.get(`${row.id}:${registration.contestId}`) || null,
      })),
    }));
  }

  async approveCandidate(
    requestId: string,
    dto: ApproveCandidateDto,
    reviewerId: string,
    organizationId: string | null,
    options?: { platformAdmin?: boolean },
  ) {
    return this.prisma.$transaction(async tx => {
    const request = await tx.candidateRegistrationRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) {
      throw new NotFoundException('Registration request not found.');
    }

    if (options?.platformAdmin) {
      throw new ForbiddenException('Only a Party Admin of the requested party can approve candidate registrations.');
    }
    const tenantId = organizationId;
    if (!tenantId) {
      throw new ForbiddenException('Organization scope is required to approve this request.');
    }
    if (request.organizationId !== tenantId) {
      throw new ForbiddenException("Cannot approve candidate requests belonging to another political party.");
    }

    if (request.status !== RegistrationStatus.SUBMITTED && request.status !== RegistrationStatus.UNDER_REVIEW) {
      throw new BadRequestException(`Request cannot be approved: current status is '${request.status}'.`);
    }

    const party = await tx.organization.findUnique({ where: { id: tenantId } });
    if (!party || party.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('The requested political party is not active.');
    }

    const electionFilter: Prisma.ElectionWhereInput =
      request.requestedElectionId === 'demo-election'
        ? { isSynthetic: true, status: { in: ['SCHEDULED', 'POLLING_ACTIVE'] } }
        : { id: request.requestedElectionId, status: { in: ['SCHEDULED', 'POLLING_ACTIVE'] } };

    const matches = await tx.electionContest.findMany({
      where: {
        ...(dto.contestId ? { id: dto.contestId } : {}),
        constituency: {
          code: request.requestedConstituencyCode,
          election: electionFilter,
        },
      },
      include: { constituency: true },
      take: 2,
    });
    if (matches.length !== 1) {
      throw new BadRequestException('The requested constituency must match a single eligible contest.');
    }
    const [contest] = matches;

      const existingUser = await tx.user.findFirst({
        where: { email: request.email },
      });
      if (existingUser) {
        throw new ConflictException('An account with this email already exists.');
      }

      await reservePartyConstituency(tx, {
        organizationId: tenantId,
        electionId: contest.constituency.electionId,
        constituencyId: contest.constituencyId,
        candidateProfileId: null,
      });

      const canLoginNow = Boolean(request.passwordHash);
      const placeholderHash = request.passwordHash || await argon2.hash(crypto.randomBytes(32).toString('hex'));
      const user = await tx.user.create({
        data: {
          email: request.email,
          phone: request.phone,
          fullName: request.fullName,
          passwordHash: placeholderHash,
          role: UserRole.CANDIDATE,
          status: canLoginNow ? AccountStatus.ACTIVE : AccountStatus.INVITED,
          organizationId: tenantId,
        },
      });
      const rawToken = canLoginNow ? null : crypto.randomBytes(32).toString('hex');
      if (rawToken) {
        await tx.userActivationInvitation.create({
          data: {
            userId: user.id,
            invitationToken: crypto.createHash('sha256').update(rawToken).digest('hex'),
            expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
          },
        });
      }

      // 2. Create CandidateProfile
      const candidateProfile = await tx.candidateProfile.create({
        data: {
          userId: user.id,
          organizationId: tenantId,
          assignedContestId: contest.id,
          electoralSymbol: dto.electoralSymbol || request.electoralSymbol || null,
        },
      });
      await reservePartyConstituency(tx, {
        organizationId: tenantId,
        electionId: contest.constituency.electionId,
        constituencyId: contest.constituencyId,
        candidateProfileId: candidateProfile.id,
        exceptProfileId: candidateProfile.id,
        alreadyLocked: true,
      });
      await tx.candidateContestRegistration.create({
        data: { candidateProfileId: candidateProfile.id, contestId: contest.id },
      });

      // 3. Register as participating ContestCandidate for results tallying
      const nextBallotNumber =
        ((await tx.contestCandidate.aggregate({ where: { contestId: contest.id, managedByOrganizationId: tenantId }, _max: { ballotNumber: true } }))._max.ballotNumber ?? 0) + 1;
      const identity = await createUnverifiedContestantIdentity(tx, {
        contestId: contest.id,
        organizationId: tenantId,
        displayName: user.fullName,
        affiliation: ContestantAffiliation.OWN_PARTY,
        partyName: party?.name || 'Authorized Party',
        symbol: candidateProfile.electoralSymbol || party?.officialSymbol || null,
        isIndependent: false,
      });

      await tx.contestCandidate.create({
        data: {
          contestId: contest.id,
          identityId: identity.id,
          candidateProfileId: candidateProfile.id,
          candidateName: user.fullName,
          partyName: party?.name || 'Authorized Party',
          partySymbol: candidateProfile.electoralSymbol || party?.officialSymbol || 'Party Symbol',
          ballotNumber: nextBallotNumber,
          managedByOrganizationId: tenantId,
          affiliation: ContestantAffiliation.OWN_PARTY,
          isIndependent: false,
          rosterStatus: ContestantRosterStatus.ACTIVE,
        },
      });

      // 4. Update request status to APPROVED
      await tx.candidateRegistrationRequest.update({
        where: { id: request.id },
        data: {
          status: RegistrationStatus.APPROVED,
          reviewedByUserId: reviewerId,
          approvedContestId: contest.id,
          createdUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: reviewerId,
          organizationId: request.organizationId,
          action: 'CANDIDATE_REQUEST_APPROVED',
          entityType: 'CandidateProfile',
          entityId: candidateProfile.id,
          metadata: {
            candidateUserId: user.id,
            contestId: contest.id,
            constituencyCode: contest.constituency.code,
            platformAdmin: Boolean(options?.platformAdmin),
          },
        },
      });

      return {
        message: canLoginNow
          ? 'Candidate request approved. The applicant can now sign in with the password they registered.'
          : 'Candidate request approved. Share the activation link for password setup.',
        invitationToken: rawToken,
        activationUrl: rawToken ? `/?activate=${rawToken}&role=candidate` : null,
        candidate: {
          id: candidateProfile.id,
          userId: user.id,
          fullName: user.fullName,
          email: user.email,
          contest: contest.contestTitle,
          constituency: contest.constituency.code,
          status: canLoginNow ? AccountStatus.ACTIVE : AccountStatus.INVITED,
        },
      };
    }, {isolationLevel:'Serializable'}).catch(error => {
      if (['P2002','P2034'].includes(error.code)) throw new ConflictException('Candidate or contest changed. Refresh and try again.');
      throw error;
    });
  }

  async rejectCandidate(
    requestId: string,
    dto: RejectCandidateDto,
    reviewerId: string,
    organizationId: string | null,
    options?: { platformAdmin?: boolean },
  ) {
    const request = await this.prisma.candidateRegistrationRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) {
      throw new NotFoundException('Registration request not found.');
    }

    const tenantId = options?.platformAdmin ? request.organizationId : organizationId;
    if (!tenantId) {
      throw new ForbiddenException('Organization scope is required to reject this request.');
    }
    if (request.organizationId !== tenantId) {
      throw new ForbiddenException("Cannot reject candidate requests belonging to another political party.");
    }

    if (request.status !== RegistrationStatus.SUBMITTED && request.status !== RegistrationStatus.UNDER_REVIEW) {
      throw new BadRequestException(`Request cannot be rejected: current status is '${request.status}'.`);
    }

    const updated = await this.prisma.candidateRegistrationRequest.update({
      where: { id: request.id },
      data: {
        status: RegistrationStatus.REJECTED,
        reviewedByUserId: reviewerId,
        rejectionReason: dto.rejectionReason,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: reviewerId,
        organizationId: request.organizationId,
        action: 'CANDIDATE_REQUEST_REJECTED',
        entityType: 'CandidateRegistrationRequest',
        entityId: request.id,
        metadata: {
          rejectionReason: dto.rejectionReason,
          platformAdmin: Boolean(options?.platformAdmin),
        },
      },
    });

    return {
      message: 'Candidate request rejected.',
      request: updated,
    };
  }

  async inviteCandidate(dto: InviteCandidateDto, partyAdminId: string, organizationId: string) {
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org || org.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('The political party is not active.');
    }
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: dto.contestId },
      include: { constituency: { include: { election: true } } },
    });
    if (!contest || !['SCHEDULED', 'POLLING_ACTIVE'].includes(contest.constituency.election.status)) {
      throw new BadRequestException('Contest is not available for candidate invitation.');
    }
    const existingUser = await this.prisma.user.findFirst({
      where: { email: dto.email },
    });
    if (existingUser) throw new ConflictException('An account with this email already exists.');
    const openInvite = await this.prisma.candidateInvitation.findFirst({
      where: {
        usedAt: null,
        expiresAt: { gt: new Date() },
        email: dto.email,
      },
    });
    if (openInvite) throw new ConflictException('An unused candidate invitation already exists for this email.');
    const raw = crypto.randomBytes(32).toString('hex');
    const invitation = await this.prisma.$transaction(async (tx) => {
      const created = await tx.candidateInvitation.create({
        data: {
          organizationId,
          contestId: contest.id,
          fullName: dto.fullName,
          email: dto.email,
          phone: dto.phone,
          electoralSymbol: dto.electoralSymbol || null,
          invitationToken: crypto.createHash('sha256').update(raw).digest('hex'),
          expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
          createdByUserId: partyAdminId,
        },
      });
      await reservePartyConstituency(tx, {
        organizationId,
        electionId: contest.constituency.electionId,
        constituencyId: contest.constituencyId,
        invitationId: created.id,
        exceptInvitationId: created.id,
      });
      return created;
    }, { isolationLevel: 'Serializable' });
    await this.prisma.auditLog.create({
      data: {
        userId: partyAdminId,
        organizationId,
        action: 'CANDIDATE_INVITED',
        entityType: 'CandidateInvitation',
        entityId: invitation.id,
        metadata: { contestId: contest.id, email: dto.email },
      },
    });
    return {
      message: 'Candidate invitation issued. Share the token for password setup.',
      invitationId: invitation.id,
      invitationToken: raw,
      expiresAt: invitation.expiresAt,
      contest: contest.contestTitle,
    };
  }

  async setCandidateStatus(candidateUserId: string, status: AccountStatus, organizationId: string, adminId: string) {
    if (!([AccountStatus.ACTIVE, AccountStatus.SUSPENDED, AccountStatus.DEACTIVATED] as AccountStatus[]).includes(status)) {
      throw new BadRequestException('Unsupported candidate status.');
    }
    const user = await this.prisma.user.findFirst({
      where: { id: candidateUserId, organizationId, role: UserRole.CANDIDATE },
    });
    if (!user) throw new NotFoundException('Candidate not found in this party.');
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { status },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        organizationId,
        action: 'CANDIDATE_STATUS_UPDATED',
        entityType: 'User',
        entityId: user.id,
        metadata: { oldStatus: user.status, newStatus: status },
      },
    });
    if (updated.status !== AccountStatus.ACTIVE) this.sockets.disconnectUser(updated.id);
    return { message: `Candidate status updated to ${updated.status}.`, userId: updated.id, status: updated.status };
  }

  async getPartyOverview(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        _count: {
          select: {
            candidates: true,
            agentAssignments: true,
            resultSubmissions: true,
          },
        },
      },
    });

    const pendingRequestsCount = await this.prisma.candidateRegistrationRequest.count({
      where: {
        organizationId,
        status: RegistrationStatus.SUBMITTED,
      },
    });

    return {
      organization: org,
      metrics: {
        candidatesCount: org?._count.candidates || 0,
        agentsCount: org?._count.agentAssignments || 0,
        pendingCandidateRequests: pendingRequestsCount,
        submissionsCount: org?._count.resultSubmissions || 0,
      },
    };
  }

  async createCandidate(
    dto: CreateCandidateDto,
    partyAdminId: string,
    organizationId: string,
    idempotencyKey?: string,
  ) {
    if (!this.isPartyAdminCreateCandidateEnabled()) {
      throw new ForbiddenException(
        'Party Admin candidate account creation is disabled until credential delivery and first-login are complete.',
      );
    }
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const email = dto.email.trim().toLowerCase();
    const phone = this.normalizePhone(dto.phone);
    const selections = this.constituencySelections(dto);
    if (selections.length > 1 && !this.isMultiContestCreateEnabled()) {
      throw new ForbiddenException('Multi-constituency candidate registration is not available yet.');
    }
    const fingerprint = this.fingerprint({
      fullName: dto.fullName.trim(),
      email,
      phone,
      electionId: dto.electionId,
      contestId: dto.contestId || null,
      constituencyId: dto.constituencyId || null,
      ...(dto.electionTypeId ? { electionTypeId: dto.electionTypeId } : {}),
      ...(dto.constituencies?.length
        ? {
            constituencies: dto.constituencies
              .map((row) => `${row.electionTypeId}:${row.constituencyId}`)
              .sort(),
          }
        : {}),
    });

    if (idempotencyKey) {
      const replay = await this.replayIdempotent(organizationId, idempotencyKey, fingerprint);
      if (replay) return replay;
    }

    const result = await this.prisma
      .$transaction(
        async (tx) => {
          const org = await tx.organization.findUnique({ where: { id: organizationId } });
          if (!org || org.status !== AccountStatus.ACTIVE) {
            throw new BadRequestException('The political party is not active.');
          }
          const contests = await this.resolveAuthorizedContests(tx, dto, organizationId, false);
          const contest = contests[0];

          const existing = await this.findUserByEmail(tx, email);
          if (existing) {
            if (contests.length > 1) {
              throw new BadRequestException('Additional constituencies cannot be added to an existing candidate.');
            }
            this.assertEligibleExistingCandidate(existing, organizationId);
            const assigned = await this.assignProfileToContest(tx, {
              user: existing,
              organizationId,
              contest,
              partyName: org.name,
              partySymbol: org.officialSymbol,
              actorId: partyAdminId,
              createdAccount: false,
            });
            return assigned;
          }

          await this.assertContestsUnoccupied(tx, contests, organizationId);
          const username = await allocateUsername(tx, dto.fullName, 'candidate');
          const setupSecret = newSetupSecret();
          const passwordHash = await argon2.hash(crypto.randomBytes(32).toString('base64url'));
          const user = await tx.user.create({
            data: {
              email,
              username,
              phone,
              fullName: dto.fullName.trim(),
              passwordHash,
              role: UserRole.CANDIDATE,
              status: AccountStatus.INVITED,
              organizationId,
            },
          });
          await tx.accountSetupToken.create({
            data: {
              userId: user.id,
              tokenHash: hashSecret(setupSecret),
              expiresAt: new Date(Date.now() + TEMP_PASSWORD_HOURS * 60 * 60 * 1000),
            },
          });
          const profile = await tx.candidateProfile.create({
            data: {
              userId: user.id,
              organizationId,
              assignedContestId: contest.id,
            },
          });
          for (const selected of contests) {
            await reservePartyConstituency(tx, {
              organizationId,
              electionId: selected.constituency.electionId,
              constituencyId: selected.constituencyId,
              candidateProfileId: profile.id,
              exceptProfileId: profile.id,
              alreadyLocked: true,
            });
            await tx.candidateContestRegistration.create({
              data: { candidateProfileId: profile.id, contestId: selected.id },
            });
            await this.ensureContestCandidate(tx, {
              contestId: selected.id,
              organizationId,
              profileId: profile.id,
              candidateName: user.fullName,
              partyName: org.name,
              partySymbol: org.officialSymbol,
            });
            await tx.auditLog.create({
              data: {
                userId: partyAdminId,
                organizationId,
                action: 'CANDIDATE_ASSIGNED_TO_CONTEST',
                entityType: 'CandidateProfile',
                entityId: profile.id,
                metadata: {
                  candidateUserId: user.id,
                  contestId: selected.id,
                  constituencyId: selected.constituencyId,
                },
              },
            });
          }
          await tx.auditLog.create({
            data: {
              userId: partyAdminId,
              organizationId,
              action: 'CANDIDATE_ACCOUNT_CREATED',
              entityType: 'User',
              entityId: user.id,
              metadata: {
                username: user.username,
                contestId: contest.id,
                contestIds: contests.map((selected) => selected.id),
                electionId: contest.constituency.electionId,
                status: user.status,
              },
            },
          });
          return {
            payload: this.toCandidatePayload(user, profile.id, contest, true, false, contests.map((selected) => selected.id)),
            welcome: {
              userId: user.id,
              email: user.email,
              fullName: user.fullName,
              username: user.username!,
              setupSecret,
            },
          };
        },
        { isolationLevel: 'Serializable' },
      )
      .catch((error) => {
        if (['P2002', 'P2034'].includes(error.code)) {
          throw new ConflictException('Candidate or contest changed. Refresh and try again.');
        }
        throw error;
      });

    if (result && 'welcome' in result && result.welcome) {
      try {
        const mailResult = await this.deliverWelcome(result.welcome, partyAdminId, organizationId);
        if (mailResult.redirected && mailResult.deliveredTo) {
          result.payload.message = `Candidate account created. The setup email was delivered to ${mailResult.deliveredTo} because this server redirects development mail. It was not sent to ${result.welcome.email}.`;
        }
      } catch (err) {
        await this.rollbackFailedOnboarding(result.welcome.userId);
        throw err;
      }
      const payload = { ...result.payload, credentialsDelivered: true };
      if (idempotencyKey) await this.storeIdempotent(organizationId, idempotencyKey, fingerprint, payload);
      return payload;
    }

    if (idempotencyKey) await this.storeIdempotent(organizationId, idempotencyKey, fingerprint, result);
    return result;
  }

  async updateCandidate(userId: string, dto: UpdateCandidateDto, partyAdminId: string, organizationId: string) {
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const fullName = dto.fullName.trim();
    const phone = this.normalizePhone(dto.phone);
    const updated = await this.prisma.$transaction(
      async (tx) => {
        const user = await tx.user.findFirst({
          where: { id: userId, organizationId, role: UserRole.CANDIDATE },
          include: {
            candidateProfile: {
              include: {
                contestRegistrations: {
                  include: { contest: { include: { constituency: { select: { electionId: true, code: true } } } } },
                },
              },
            },
          },
        });
        if (!user) throw new NotFoundException('Candidate not found in this party.');
        this.assertEligibleExistingCandidate(user, organizationId);
        const profile = user.candidateProfile;
        if (!profile) throw new ConflictException('Candidate account is missing a profile and cannot be assigned.');
        const org = await tx.organization.findUnique({ where: { id: organizationId } });
        if (!org || org.status !== AccountStatus.ACTIVE) throw new BadRequestException('The political party is not active.');

        const held = new Set(profile.contestRegistrations.map((row) => row.contestId));

        const seen = new Set<string>();
        const requested: ContestWithSeat[] = [];
        for (const selection of dto.constituencies) {
          const { contest } = await this.resolveAuthorizedContest(tx, {
            electionId: dto.electionId,
            constituencyId: selection.constituencyId,
            electionTypeId: selection.electionTypeId,
          });
          if (seen.has(contest.id)) throw new BadRequestException('Each constituency can be registered once.');
          seen.add(contest.id);
          requested.push(contest);
        }

        const registrations = await tx.candidateContestRegistration.findMany({
          where: { candidateProfileId: profile.id },
          include: { contest: { include: { constituency: { select: { electionId: true, code: true } } } } },
        });
        const outsideElection = registrations
          .filter((row) => row.contest.constituency.electionId !== dto.electionId)
          .map((row) => row.contestId);
        const removing = registrations.filter(
          (row) => row.contest.constituency.electionId === dto.electionId && !seen.has(row.contestId),
        );
        const blocks: string[] = [];
        for (const row of removing) {
          const reason = await this.halqaRemovalBlock(
            tx,
            organizationId,
            profile.id,
            row.contestId,
            row.contest.constituency.code,
          );
          if (reason) blocks.push(reason);
        }
        if (blocks.length) throw new ConflictException(blocks.join(' '));

        const lockIds = [...seen, ...removing.map((row) => row.contestId)].sort();
        for (const contestId of lockIds) {
          await tx.$queryRaw`SELECT id FROM "ElectionContest" WHERE id = ${contestId} FOR UPDATE`;
        }
        await lockPartyConstituencies(tx, organizationId, [
          ...requested.map((contest) => contest.constituencyId),
          ...removing.map((row) => row.contest.constituencyId),
        ]);

        const added = [];
        for (const contest of requested) {
          if (held.has(contest.id)) continue;
          await reservePartyConstituency(tx, {
            organizationId,
            electionId: contest.constituency.electionId,
            constituencyId: contest.constituencyId,
            candidateProfileId: profile.id,
            exceptProfileId: profile.id,
            alreadyLocked: true,
          });
          await tx.candidateContestRegistration.create({
            data: { candidateProfileId: profile.id, contestId: contest.id },
          });
          await this.ensureContestCandidate(tx, {
            contestId: contest.id,
            organizationId,
            profileId: profile.id,
            candidateName: fullName,
            partyName: org.name,
            partySymbol: org.officialSymbol,
          });
          await tx.auditLog.create({
            data: {
              userId: partyAdminId,
              organizationId,
              action: 'CANDIDATE_ASSIGNED_TO_CONTEST',
              entityType: 'CandidateProfile',
              entityId: profile.id,
              metadata: {
                candidateUserId: user.id,
                contestId: contest.id,
                constituencyId: contest.constituencyId,
                constituencyCode: contest.constituency.code,
                electionId: contest.constituency.electionId,
                existingAccount: true,
                credentialsUnchanged: true,
                invitationSent: false,
              },
            },
          });
          added.push(contest.id);
        }

        const removed = [];
        for (const row of removing) {
          await this.releaseContestRegistration(tx, profile.id, row.contestId);
          await tx.auditLog.create({
            data: {
              userId: partyAdminId,
              organizationId,
              action: 'CANDIDATE_CONTEST_UNASSIGNED',
              entityType: 'CandidateProfile',
              entityId: profile.id,
              metadata: {
                candidateUserId: user.id,
                contestId: row.contestId,
                constituencyCode: row.contest.constituency.code,
                electionId: dto.electionId,
                credentialsUnchanged: true,
              },
            },
          });
          removed.push(row.contestId);
        }

        const remaining = new Set([...outsideElection, ...seen]);
        let assignedContestId = profile.assignedContestId && remaining.has(profile.assignedContestId)
          ? profile.assignedContestId
          : null;
        if (!assignedContestId || !remaining.has(assignedContestId)) {
          assignedContestId = [...remaining][0] || null;
          await tx.candidateProfile.update({
            where: { id: profile.id },
            data: { assignedContestId },
          });
        }
        await releaseProfileConstituencies(tx, [profile.id]);
        await tx.user.update({
          where: { id: user.id },
          data: { fullName, phone },
        });
        await tx.contestCandidate.updateMany({
          where: { candidateProfileId: profile.id },
          data: { candidateName: fullName },
        });
        await tx.auditLog.create({
          data: {
            userId: partyAdminId,
            organizationId,
            action: 'CANDIDATE_UPDATED',
            entityType: 'User',
            entityId: user.id,
            metadata: {
              nameChanged: user.fullName !== fullName,
              phoneChanged: user.phone !== phone,
              addedContestIds: added,
              removedContestIds: removed,
              credentialsUnchanged: true,
              emailUnchanged: true,
            },
          },
        });
        return {
          message: 'Candidate updated. The login was not changed.',
          created: false,
          credentialsChanged: false,
          invitationSent: false,
          candidateUserId: user.id,
          profileId: profile.id,
          assignedContestId,
          contestIds: [...remaining],
        };
      },
      { isolationLevel: 'Serializable' },
    ).catch((error) => {
      if (error?.code === 'P2002') throw new ConflictException('This constituency is already assigned to the candidate.');
      if (error?.code === 'P2003') throw new ConflictException('A selected halqa has dependent records and was not changed.');
      if (error?.code === 'P2034') throw new ConflictException('Candidate or contest changed. Refresh and try again.');
      throw error;
    });
    return updated;
  }

  async resendCandidateCredentials(candidateUserId: string, organizationId: string, adminId: string) {
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const user = await this.prisma.user.findFirst({
      where: { id: candidateUserId, organizationId, role: UserRole.CANDIDATE },
    });
    if (!user) throw new NotFoundException('Candidate not found in this party.');
    if (user.status === AccountStatus.ACTIVE) {
      throw new BadRequestException('This candidate already completed password setup. Use password reset instead.');
    }

    const setupSecret = newSetupSecret();
    const username = user.username || (await allocateUsername(this.prisma, user.fullName, 'candidate'));
    await this.prisma.$transaction(async (tx) => {
      await tx.temporaryCredential.updateMany({
        where: { userId: user.id, replacedAt: null, invalidatedAt: null },
        data: { invalidatedAt: new Date(), challengeSid: null },
      });
      await tx.accountSetupToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.accountSetupToken.create({
        data: {
          userId: user.id,
          tokenHash: hashSecret(setupSecret),
          expiresAt: new Date(Date.now() + TEMP_PASSWORD_HOURS * 60 * 60 * 1000),
        },
      });
      await tx.user.update({
        where: { id: user.id },
        data: {
          username,
          status: AccountStatus.INVITED,
          refreshTokenHash: null,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: adminId,
          organizationId,
          action: 'CANDIDATE_CREDENTIALS_ROTATED',
          entityType: 'User',
          entityId: user.id,
          metadata: {},
        },
      });
    });
    this.sockets.disconnectUser(user.id);
    try {
      const mailResult = await this.deliverWelcome(
        {
          userId: user.id,
          email: user.email,
          fullName: user.fullName,
          username,
          setupSecret,
        },
        adminId,
        organizationId,
      );
      return {
        message: mailResult.redirected && mailResult.deliveredTo
          ? `Replacement credentials were emailed to ${mailResult.deliveredTo} because this server redirects development mail. They were not sent to ${user.email}.`
          : 'Replacement credentials were emailed to the candidate.',
        userId: user.id,
        email: user.email,
        deliveredTo: mailResult.deliveredTo || user.email,
      };
    } catch (err) {
      await this.prisma.temporaryCredential.updateMany({
        where: { userId: user.id, replacedAt: null, invalidatedAt: null },
        data: { invalidatedAt: new Date(), challengeSid: null },
      });
      await this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await argon2.hash(crypto.randomBytes(32).toString('hex')), refreshTokenHash: null },
      });
      throw err;
    }
  }

  async assignExistingCandidate(
    dto: AssignExistingCandidateDto,
    partyAdminId: string,
    organizationId: string,
    idempotencyKey?: string,
  ) {
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const email = dto.email?.trim().toLowerCase();
    if (!dto.userId && !email) {
      throw new BadRequestException('Provide userId or email of an existing candidate.');
    }
    const fingerprint = this.fingerprint({
      userId: dto.userId || null,
      email: email || null,
      electionId: dto.electionId,
      contestId: dto.contestId || null,
      constituencyId: dto.constituencyId || null,
      ...(dto.electionTypeId ? { electionTypeId: dto.electionTypeId } : {}),
    });
    if (idempotencyKey) {
      const replay = await this.replayIdempotent(organizationId, idempotencyKey, fingerprint);
      if (replay) return replay;
    }

    const result = await this.prisma
      .$transaction(
        async (tx) => {
          const org = await tx.organization.findUnique({ where: { id: organizationId } });
          if (!org || org.status !== AccountStatus.ACTIVE) {
            throw new BadRequestException('The political party is not active.');
          }
          const { contest } = await this.resolveAuthorizedContest(tx, dto);
          await tx.$queryRaw`SELECT id FROM "ElectionContest" WHERE id = ${contest.id} FOR UPDATE`;
          await lockPartyConstituencies(tx, organizationId, [contest.constituencyId]);
          const existing = dto.userId
            ? await tx.user.findUnique({
                where: { id: dto.userId },
                include: { candidateProfile: true },
              })
            : await this.findUserByEmail(tx, email!);
          if (!existing) throw new NotFoundException('Eligible candidate was not found in this party.');
          this.assertEligibleExistingCandidate(existing, organizationId);
          return this.assignProfileToContest(tx, {
            user: existing,
            organizationId,
            contest,
            partyName: org.name,
            partySymbol: org.officialSymbol,
            actorId: partyAdminId,
            createdAccount: false,
          });
        },
        { isolationLevel: 'Serializable' },
      )
      .catch((error) => {
        if (['P2002', 'P2034'].includes(error.code)) {
          throw new ConflictException('Candidate or contest changed. Refresh and try again.');
        }
        throw error;
      });

    if (idempotencyKey) {
      await this.storeIdempotent(organizationId, idempotencyKey, fingerprint, result);
    }
    return result;
  }

  async deliverImportedWelcome(
    welcome: { userId: string; email: string; fullName: string; username: string; setupSecret: string },
    actorId: string,
    organizationId: string,
  ) {
    await this.deliverWelcome(welcome, actorId, organizationId);
  }

  async deliverImportedWelcomeResult(
    welcome: { userId: string; email: string; fullName: string; username: string; setupSecret: string },
    actorId: string,
    organizationId: string,
  ) {
    try {
      return await this.deliverWelcome(welcome, actorId, organizationId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not deliver candidate credentials.';
      return { delivered: false, provider: 'none' as const, error: message };
    }
  }

  async rollbackImportedAccount(userId: string) {
    await this.rollbackFailedOnboarding(userId);
  }

  private async deliverWelcome(
    welcome: { userId: string; email: string; fullName: string; username: string; setupSecret: string },
    actorId: string,
    organizationId: string,
  ) {
    const mailResult = await this.mail.sendCandidateWelcome({
      to: welcome.email,
      fullName: welcome.fullName,
      username: welcome.username,
      setupUrl: `${this.mail.appPublicUrl()}/account-setup?token=${encodeURIComponent(welcome.setupSecret)}`,
      expiresHours: TEMP_PASSWORD_HOURS,
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        organizationId,
        action: 'CANDIDATE_WELCOME_EMAIL',
        entityType: 'User',
        entityId: welcome.userId,
        metadata: {
          provider: mailResult.provider,
          delivered: mailResult.delivered,
          intendedTo: welcome.email,
          deliveredTo: mailResult.deliveredTo || null,
          redirected: Boolean(mailResult.redirected),
          messageId: mailResult.messageId || null,
          error: mailResult.error || null,
        },
      },
    });
    if (!mailResult.delivered) {
      this.logger.error(
        `Candidate welcome email was not delivered for user ${welcome.userId}: ${mailResult.error || 'unknown mail error'}`,
      );
      throw new BadGatewayException(
        mailResult.error
          ? `Could not deliver the setup email. ${mailResult.error}`
          : 'Could not deliver candidate credentials. The account was not onboarded. Try again or use Resend credentials after the mailbox is reachable.',
      );
    }
    return mailResult;
  }

  private async rollbackFailedOnboarding(userId: string) {
    await this.prisma.temporaryCredential.updateMany({
      where: { userId, replacedAt: null, invalidatedAt: null },
      data: { invalidatedAt: new Date(), challengeSid: null },
    });
    await this.prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
  }

  private isPartyAdminCreateCandidateEnabled() {
    return this.config.get<string>('PARTY_ADMIN_CREATE_CANDIDATE') === 'true';
  }

  private isMultiContestCreateEnabled() {
    return this.config.get<string>('CANDIDATE_MULTI_CONTEST') === 'true';
  }

  private constituencySelections(dto: CreateCandidateDto) {
    if (dto.constituencies?.length) {
      return dto.constituencies.map((row) => ({
        electionId: dto.electionId,
        constituencyId: row.constituencyId,
        electionTypeId: row.electionTypeId,
      }));
    }
    return [
      {
        electionId: dto.electionId,
        contestId: dto.contestId,
        constituencyId: dto.constituencyId,
        electionTypeId: dto.electionTypeId,
      },
    ];
  }

  private async resolveAuthorizedContests(
    tx: Prisma.TransactionClient,
    dto: CreateCandidateDto,
    organizationId: string,
    checkOccupancy = true,
  ) {
    const contests: ContestWithSeat[] = [];
    const seen = new Set<string>();
    for (const selection of this.constituencySelections(dto)) {
      const { contest } = await this.resolveAuthorizedContest(tx, selection);
      if (seen.has(contest.id)) {
        throw new BadRequestException('Each constituency can be registered once.');
      }
      seen.add(contest.id);
      contests.push(contest);
    }
    for (const contestId of [...seen].sort()) {
      await tx.$queryRaw`SELECT id FROM "ElectionContest" WHERE id = ${contestId} FOR UPDATE`;
    }
    await lockPartyConstituencies(tx, organizationId, contests.map((contest) => contest.constituencyId));
    if (checkOccupancy) await this.assertContestsUnoccupied(tx, contests, organizationId);
    return contests;
  }

  private async assertContestsUnoccupied(
    tx: Prisma.TransactionClient,
    contests: ContestWithSeat[],
    organizationId: string,
  ) {
    for (const contest of contests) {
      const occupant = await partyConstituencyOccupant(tx, {
        organizationId,
        electionId: contest.constituency.electionId,
        constituencyId: contest.constituencyId,
      });
      if (occupant) throw new ConflictException(CONSTITUENCY_TAKEN);
    }
  }

  private normalizePhone(phone?: string) {
    const value = phone?.trim();
    return value ? value : null;
  }

  private fingerprint(payload: Record<string, unknown>) {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  private async replayIdempotent(organizationId: string, key: string, fingerprint: string) {
    const row = await this.prisma.partyAdminCandidateIdempotency.findUnique({
      where: { organizationId_idempotencyKey: { organizationId, idempotencyKey: key } },
    });
    if (!row) return null;
    if (row.requestFingerprint !== fingerprint) {
      throw new ConflictException('Idempotency-Key was reused with a different candidate request.');
    }
    return row.responseJson as Record<string, unknown>;
  }

  private async storeIdempotent(
    organizationId: string,
    key: string,
    fingerprint: string,
    responseJson: Record<string, unknown>,
  ) {
    try {
      await this.prisma.partyAdminCandidateIdempotency.create({
        data: {
          organizationId,
          idempotencyKey: key,
          requestFingerprint: fingerprint,
          responseJson: responseJson as Prisma.InputJsonValue,
        },
      });
    } catch (error: any) {
      if (error?.code === 'P2002') {
        const replay = await this.replayIdempotent(organizationId, key, fingerprint);
        if (replay) return;
      }
      throw error;
    }
  }

  private async resolveAuthorizedContest(
    tx: Prisma.TransactionClient,
    dto: { electionId: string; contestId?: string; constituencyId?: string; electionTypeId?: string },
  ) {
    const election = await tx.election.findUnique({ where: { id: dto.electionId } });
    if (!election || !AUTHORIZED_ELECTION_STATUSES.includes(election.status as (typeof AUTHORIZED_ELECTION_STATUSES)[number])) {
      throw new BadRequestException('Election is not authorized for candidate assignment.');
    }
    if (!dto.contestId && !dto.constituencyId) {
      throw new BadRequestException('Provide contestId or constituencyId.');
    }
    let contest: ContestWithSeat | null = null;
    if (dto.contestId) {
      contest = await tx.electionContest.findUnique({
        where: { id: dto.contestId },
        include: { constituency: { include: { election: true } } },
      });
      if (!contest) throw new BadRequestException('Contest not found.');
      if (contest.constituency.electionId !== dto.electionId) {
        throw new BadRequestException('Contest does not belong to the specified election.');
      }
      if (
        dto.constituencyId &&
        contest.constituencyId !== dto.constituencyId &&
        contest.constituency.code !== dto.constituencyId
      ) {
        throw new BadRequestException('Contest does not match the specified constituency.');
      }
    } else if (dto.constituencyId) {
      const matches = await tx.electionContest.findMany({
        where: {
          constituency: {
            electionId: dto.electionId,
            OR: [{ id: dto.constituencyId }, { code: dto.constituencyId }],
          },
        },
        include: { constituency: { include: { election: true } } },
        take: 2,
      });
      if (matches.length !== 1) {
        throw new BadRequestException('Constituency must match a single eligible contest in that election.');
      }
      contest = matches[0];
    }
    if (!contest) throw new BadRequestException('Unable to resolve an authorized contest.');
    if (dto.electionTypeId) {
      const selected = await tx.electionTypeSelection.findUnique({
        where: { electionId_electionTypeId: { electionId: dto.electionId, electionTypeId: dto.electionTypeId } },
      });
      if (!selected) throw new BadRequestException('Choose an election type selected for this election.');
      if (contest.constituency.electionTypeId !== dto.electionTypeId) {
        throw new BadRequestException('Constituency does not belong to the selected election type.');
      }
    }
    if (
      !AUTHORIZED_ELECTION_STATUSES.includes(
        contest.constituency.election.status as (typeof AUTHORIZED_ELECTION_STATUSES)[number],
      )
    ) {
      throw new BadRequestException('Contest is not available for candidate assignment.');
    }
    return { election, contest };
  }

  private async findUserByEmail(tx: Prisma.TransactionClient, email: string) {
    return tx.user.findUnique({
      where: { email },
      include: { candidateProfile: true },
    });
  }

  private assertEligibleExistingCandidate(
    user: {
      id: string;
      role: UserRole;
      status: AccountStatus;
      organizationId: string | null;
      candidateProfile: { id: string } | null;
    },
    organizationId: string,
  ) {
    if (user.role !== UserRole.CANDIDATE) {
      throw new ConflictException('This person already has a different role. One role per person is required.');
    }
    if (user.organizationId !== organizationId) {
      throw new ForbiddenException('Cannot assign a candidate that belongs to another political party.');
    }
    if (!ASSIGNABLE_CANDIDATE_STATUSES.includes(user.status)) {
      throw new BadRequestException(`Candidate account status '${user.status}' is not eligible for assignment.`);
    }
    if (!user.candidateProfile) {
      throw new ConflictException('Candidate account is missing a profile and cannot be assigned.');
    }
  }

  private async contestAssignmentLocks(
    organizationId: string,
    profiles: {
      id: string;
      contestRegistrations: { contestId: string; contest: { constituency: { code: string } } }[];
    }[],
  ) {
    const reasons = new Map<string, string>();
    const contestIds = [...new Set(profiles.flatMap((row) => row.contestRegistrations.map((item) => item.contestId)))];
    const profileIds = profiles.map((row) => row.id);
    if (!contestIds.length || !profileIds.length) return reasons;
    const ballots = await this.prisma.contestCandidate.findMany({
      where: { candidateProfileId: { in: profileIds }, contestId: { in: contestIds } },
      select: { id: true, contestId: true, candidateProfileId: true },
    });
    const ballotIds = ballots.map((row) => row.id);
    const [votes, corrections, agents, invitations, submissions, rosters] = await Promise.all([
      ballotIds.length
        ? this.prisma.candidateVoteEntry.groupBy({
            by: ['contestCandidateId'],
            where: { contestCandidateId: { in: ballotIds } },
            _count: { _all: true },
          })
        : [],
      ballotIds.length
        ? this.prisma.contestantCorrectionRequest.groupBy({
            by: ['contestCandidateId'],
            where: { contestCandidateId: { in: ballotIds } },
            _count: { _all: true },
          })
        : [],
      this.prisma.pollingAgentAssignment.groupBy({
        by: ['contestId'],
        where: { organizationId, contestId: { in: contestIds } },
        _count: { _all: true },
      }),
      this.prisma.pollingAgentInvitation.groupBy({
        by: ['contestId'],
        where: { organizationId, contestId: { in: contestIds } },
        _count: { _all: true },
      }),
      this.prisma.resultSubmission.groupBy({
        by: ['contestId'],
        where: { organizationId, contestId: { in: contestIds } },
        _count: { _all: true },
      }),
      this.prisma.contestantRoster.groupBy({
        by: ['contestId'],
        where: { organizationId, contestId: { in: contestIds } },
        _count: { _all: true },
      }),
    ]);
    const voteIds = new Set(votes.map((row) => row.contestCandidateId));
    const correctionIds = new Set(corrections.map((row) => row.contestCandidateId));
    const agentContests = new Set(agents.map((row) => row.contestId));
    const invitationContests = new Set(invitations.map((row) => row.contestId));
    const submissionContests = new Set(submissions.map((row) => row.contestId));
    const rosterContests = new Set(rosters.map((row) => row.contestId));
    for (const profile of profiles) {
      for (const registration of profile.contestRegistrations) {
        const ballot = ballots.find(
          (row) => row.candidateProfileId === profile.id && row.contestId === registration.contestId,
        );
        const reason = this.halqaLockLabel({
          code: registration.contest.constituency.code,
          votes: Boolean(ballot && voteIds.has(ballot.id)),
          corrections: Boolean(ballot && correctionIds.has(ballot.id)),
          agents: agentContests.has(registration.contestId),
          invitations: invitationContests.has(registration.contestId),
          submissions: submissionContests.has(registration.contestId),
          roster: rosterContests.has(registration.contestId),
        });
        if (reason) reasons.set(`${profile.id}:${registration.contestId}`, reason);
      }
    }
    return reasons;
  }

  private halqaLockLabel(input: {
    code: string;
    votes: boolean;
    corrections: boolean;
    agents: boolean;
    invitations: boolean;
    submissions: boolean;
    roster: boolean;
  }) {
    if (input.votes) return `${input.code} has reported votes and cannot be removed.`;
    if (input.agents) return `${input.code} has polling agent assignments and cannot be removed.`;
    if (input.submissions) return `${input.code} has result records and cannot be removed.`;
    if (input.invitations) return `${input.code} has polling agent invitations and cannot be removed.`;
    if (input.corrections) return `${input.code} has contestant correction records and cannot be removed.`;
    if (input.roster) return `${input.code} has a contestant roster and cannot be removed.`;
    return null;
  }

  private async halqaRemovalBlock(
    tx: Prisma.TransactionClient,
    organizationId: string,
    profileId: string,
    contestId: string,
    code: string,
  ) {
    const ballot = await tx.contestCandidate.findFirst({
      where: { contestId, candidateProfileId: profileId },
      select: { id: true },
    });
    const [votes, corrections, agents, invitations, submissions, rosters] = await Promise.all([
      ballot ? tx.candidateVoteEntry.count({ where: { contestCandidateId: ballot.id } }) : 0,
      ballot ? tx.contestantCorrectionRequest.count({ where: { contestCandidateId: ballot.id } }) : 0,
      tx.pollingAgentAssignment.count({ where: { organizationId, contestId } }),
      tx.pollingAgentInvitation.count({ where: { organizationId, contestId } }),
      tx.resultSubmission.count({ where: { organizationId, contestId } }),
      tx.contestantRoster.count({ where: { organizationId, contestId } }),
    ]);
    return this.halqaLockLabel({
      code,
      votes: votes > 0,
      corrections: corrections > 0,
      agents: agents > 0,
      invitations: invitations > 0,
      submissions: submissions > 0,
      roster: rosters > 0,
    });
  }

  private async releaseContestRegistration(tx: Prisma.TransactionClient, profileId: string, contestId: string) {
    const ballot = await tx.contestCandidate.findFirst({
      where: { contestId, candidateProfileId: profileId },
      select: { id: true, identityId: true },
    });
    await tx.candidateContestRegistration.deleteMany({
      where: { candidateProfileId: profileId, contestId },
    });
    if (!ballot) return;
    const sharedIdentities = ballot.identityId
      ? await tx.contestCandidate.count({ where: { identityId: ballot.identityId } })
      : 0;
    await tx.contestCandidate.delete({ where: { id: ballot.id } });
    if (ballot.identityId && sharedIdentities === 1) {
      await tx.contestantIdentity.delete({ where: { id: ballot.identityId } });
    }
  }

  occupiedConstituencies(organizationId: string, electionId: string) {
    if (!organizationId || !electionId) return [];
    return listOccupiedConstituencies(this.prisma, organizationId, electionId);
  }

  private async ensureContestCandidate(
    tx: Prisma.TransactionClient,
    input: {
      contestId: string;
      organizationId: string;
      profileId: string;
      candidateName: string;
      partyName: string;
      partySymbol: string | null;
    },
  ) {
    const existing = await tx.contestCandidate.findFirst({
      where: { contestId: input.contestId, candidateProfileId: input.profileId },
    });
    if (existing) {
      if (!existing.managedByOrganizationId) {
        return tx.contestCandidate.update({
          where: { id: existing.id },
          data: {
            managedByOrganizationId: input.organizationId,
            affiliation: ContestantAffiliation.OWN_PARTY,
            isIndependent: false,
            rosterStatus: ContestantRosterStatus.ACTIVE,
          },
        });
      }
      return existing;
    }
    const nextBallotNumber =
      ((await tx.contestCandidate.aggregate({
        where: { contestId: input.contestId, managedByOrganizationId: input.organizationId },
        _max: { ballotNumber: true },
      }))._max.ballotNumber ?? 0) + 1;
    const identity = await createUnverifiedContestantIdentity(tx, {
      contestId: input.contestId,
      organizationId: input.organizationId,
      displayName: input.candidateName,
      affiliation: ContestantAffiliation.OWN_PARTY,
      partyName: input.partyName,
      symbol: input.partySymbol,
      isIndependent: false,
    });
    return tx.contestCandidate.create({
      data: {
        contestId: input.contestId,
        identityId: identity.id,
        candidateProfileId: input.profileId,
        candidateName: input.candidateName,
        partyName: input.partyName,
        partySymbol: input.partySymbol,
        ballotNumber: nextBallotNumber,
        managedByOrganizationId: input.organizationId,
        affiliation: ContestantAffiliation.OWN_PARTY,
        isIndependent: false,
        rosterStatus: ContestantRosterStatus.ACTIVE,
      },
    });
  }

  private async assignProfileToContest(
    tx: Prisma.TransactionClient,
    input: {
      user: {
        id: string;
        fullName: string;
        email: string;
        username: string | null;
        phone: string | null;
        status: AccountStatus;
        candidateProfile: { id: string; assignedContestId: string | null } | null;
      };
      organizationId: string;
      contest: ContestWithSeat;
      partyName: string;
      partySymbol: string | null;
      actorId: string;
      createdAccount: boolean;
    },
  ) {
    const profile = input.user.candidateProfile;
    if (!profile) throw new ConflictException('Candidate account is missing a profile and cannot be assigned.');

    await tx.$queryRaw`SELECT id FROM "ElectionContest" WHERE id = ${input.contest.id} FOR UPDATE`;
    await lockPartyConstituencies(tx, input.organizationId, [input.contest.constituencyId]);

    const registrations = await tx.candidateContestRegistration.findMany({
      where: { candidateProfileId: profile.id },
      select: { contestId: true },
    });
    const registeredIds = new Set(registrations.map((row) => row.contestId));
    const alreadyRegistered = registeredIds.has(input.contest.id);
    const heldContestIds = new Set(registeredIds);
    const selectedContestRegistered = Boolean(profile.assignedContestId && registeredIds.has(profile.assignedContestId));

    if (!alreadyRegistered) {
      if (heldContestIds.size > 0 && !heldContestIds.has(input.contest.id) && !this.isMultiContestCreateEnabled()) {
        throw new ForbiddenException('Multi-constituency candidate registration is not available yet.');
      }
      await reservePartyConstituency(tx, {
        organizationId: input.organizationId,
        electionId: input.contest.constituency.electionId,
        constituencyId: input.contest.constituencyId,
        candidateProfileId: profile.id,
        exceptProfileId: profile.id,
        alreadyLocked: true,
      });
      await tx.candidateContestRegistration.create({
        data: { candidateProfileId: profile.id, contestId: input.contest.id },
      });
      registeredIds.add(input.contest.id);
      if (!selectedContestRegistered) {
        await tx.candidateProfile.update({
          where: { id: profile.id },
          data: { assignedContestId: input.contest.id },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: input.actorId,
          organizationId: input.organizationId,
          action: 'CANDIDATE_ASSIGNED_TO_CONTEST',
          entityType: 'CandidateProfile',
          entityId: profile.id,
          metadata: {
            candidateUserId: input.user.id,
            contestId: input.contest.id,
            constituencyId: input.contest.constituencyId,
            existingAccount: true,
          },
        },
      });
    } else if (!selectedContestRegistered) {
      await tx.candidateProfile.update({
        where: { id: profile.id },
        data: { assignedContestId: input.contest.id },
      });
    }

    await this.ensureContestCandidate(tx, {
      contestId: input.contest.id,
      organizationId: input.organizationId,
      profileId: profile.id,
      candidateName: input.user.fullName,
      partyName: input.partyName,
      partySymbol: input.partySymbol,
    });
    return this.toCandidatePayload(
      input.user,
      profile.id,
      input.contest,
      input.createdAccount,
      alreadyRegistered,
      [...registeredIds],
      selectedContestRegistered && profile.assignedContestId ? profile.assignedContestId : input.contest.id,
    );
  }

  private toCandidatePayload(
    user: {
      id: string;
      email: string;
      username: string | null;
      fullName: string;
      phone: string | null;
      status: AccountStatus;
    },
    profileId: string,
    contest: ContestWithSeat,
    createdAccount: boolean,
    alreadyAssigned = false,
    contestIds: string[] = [contest.id],
    assignedContestId: string = contest.id,
  ) {
    return {
      message: createdAccount
        ? 'Candidate account created. Sign-in instructions were emailed to the candidate.'
        : alreadyAssigned
          ? 'Candidate is already assigned to this contest.'
          : 'Existing candidate assigned to the contest.',
      created: createdAccount,
      alreadyAssigned,
      candidate: {
        userId: user.id,
        profileId,
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        phone: user.phone,
        status: user.status,
        assignedContestId,
        contestIds,
        contestTitle: contest.contestTitle,
        constituencyCode: contest.constituency.code,
        electionId: contest.constituency.electionId,
      },
    };
  }
}
