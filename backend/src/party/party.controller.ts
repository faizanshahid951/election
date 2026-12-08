import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req, UseGuards, Headers, UseInterceptors, UploadedFile, StreamableFile, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { PartyService } from './party.service';
import { ContestantRosterService } from './contestant-roster.service';
import { ContestantPublicationService } from './contestant-publication.service';
import { ContestantCorrectionDto, CreateContestantDto, ListContestantsQuery, PublishRosterDto, ReviseRosterDto, UpdateContestantDto, ConfirmContestantImportDto } from './dto/contestant.dto';
import {
  ApproveCandidateDto,
  AssignExistingCandidateDto,
  ConfirmCandidateImportDto,
  CreateCandidateDto,
  InviteImportedCandidateDto,
  UpdateCandidateDto,
  InviteCandidateDto,
  RejectCandidateDto,
} from './dto/party.dto';
import { CandidateImportService } from './candidate-import.service';
import { AccountStatus } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantScopeGuard } from '../common/guards/tenant-scope.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';

@Controller('party')
@UseGuards(JwtAuthGuard, RolesGuard, TenantScopeGuard)
@Roles(UserRole.PARTY_ADMIN)
export class PartyController {
  constructor(
    private partyService: PartyService,
    private contestants: ContestantRosterService,
    private publication: ContestantPublicationService,
    private candidateImports: CandidateImportService,
  ) {}

  @Get('contestants')
  listContestants(@CurrentUser('organizationId') organizationId: string, @Query() query: ListContestantsQuery) {
    return this.contestants.list(organizationId, query.contestId);
  }

  @Get('contestants/import-template')
  async contestantTemplate() {
    const file = await this.contestants.template();
    return new StreamableFile(file, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="contestants.xlsx"',
    });
  }

  @Get('contestants/imports')
  listContestantImports(@CurrentUser('organizationId') organizationId: string, @Query() query: ListContestantsQuery) {
    return this.contestants.listImports(organizationId, query.contestId);
  }

  @Post('contestants/import-preview')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } }))
  previewContestantImport(
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @UploadedFile() file: { originalname: string; buffer: Buffer },
    @Body('contestId') contestId: string,
    @Req() req,
  ) {
    if (!contestId) throw new BadRequestException('Select a contest before uploading.');
    if (!file) throw new BadRequestException('Choose a CSV or XLSX file.');
    return this.contestants.previewImport(adminId, organizationId, contestId, file, {
      ip: req.ip,
      ua: req.headers['user-agent'],
    });
  }

  @Post('contestants/imports/:batchId/confirm')
  confirmContestantImport(
    @Param('batchId') batchId: string,
    @Body() dto: ConfirmContestantImportDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req,
  ) {
    return this.contestants.confirmImport(adminId, organizationId, batchId, idempotencyKey, {
      ip: req.ip,
      ua: req.headers['user-agent'],
    }, dto.rows);
  }

  @Get('contestants/roster')
  reviewRoster(
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Query() query: ListContestantsQuery,
  ) {
    return this.publication.review(organizationId, query.contestId, adminId);
  }

  @Post('contestants/roster/publish')
  publishRoster(
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Body() dto: PublishRosterDto,
    @Req() req,
  ) {
    return this.publication.publish(adminId, organizationId, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Post('contestants/roster/revise')
  reviseRoster(
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Body() dto: ReviseRosterDto,
    @Req() req,
  ) {
    return this.publication.revise(adminId, organizationId, dto.contestId, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Post('contestants/:id/correction-request')
  requestContestantCorrection(
    @Param('id') id: string,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Body() dto: ContestantCorrectionDto,
    @Req() req,
  ) {
    return this.publication.requestCorrection(adminId, organizationId, id, dto.reason, dto.changes, {
      ip: req.ip,
      ua: req.headers['user-agent'],
    });
  }

  @Get('contestants/:id')
  getContestant(@CurrentUser('organizationId') organizationId: string, @Param('id') id: string) {
    return this.contestants.one(organizationId, id);
  }

  @Post('contestants')
  createContestant(
    @Body() dto: CreateContestantDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Req() req,
  ) {
    return this.contestants.create(adminId, organizationId, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Patch('contestants/:id')
  updateContestant(
    @Param('id') id: string,
    @Body() dto: UpdateContestantDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Req() req,
  ) {
    return this.contestants.update(adminId, organizationId, id, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Delete('contestants/:id')
  removeContestant(
    @Param('id') id: string,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Req() req,
  ) {
    return this.contestants.remove(adminId, organizationId, id, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Get('dashboard')
  async getDashboard(@CurrentUser('organizationId') organizationId: string) {
    return this.partyService.getPartyOverview(organizationId);
  }

  @Get('candidates/pending')
  async getPendingCandidates(@CurrentUser('organizationId') organizationId: string) {
    return this.partyService.getPendingCandidates(organizationId);
  }

  @Get('candidates/occupied-constituencies')
  occupiedConstituencies(
    @CurrentUser('organizationId') organizationId: string,
    @Query('electionId') electionId: string,
  ) {
    return this.partyService.occupiedConstituencies(organizationId, electionId);
  }

  @Get('candidates')
  async getAllCandidates(@CurrentUser('organizationId') organizationId: string) {
    return this.partyService.getAllCandidates(organizationId);
  }

  @Get('candidates/import-template')
  async candidateImportTemplate() {
    const file = await this.candidateImports.template();
    return new StreamableFile(file, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="candidates.xlsx"',
    });
  }

  @Get('candidates/import-holds')
  candidateImportHolds(@CurrentUser('organizationId') organizationId: string) {
    return this.candidateImports.holds(organizationId);
  }

  @Post('candidates/import-preview')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } }))
  previewCandidateImport(
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @UploadedFile() file: { originalname: string; buffer: Buffer },
    @Body('electionId') electionId: string,
    @Body('constituencyId') constituencyId: string,
    @Req() req,
  ) {
    if (!file) throw new BadRequestException('Choose a CSV or XLSX file.');
    return this.candidateImports.preview(adminId, organizationId, file, { electionId, constituencyId }, {
      ip: req.ip,
      ua: req.headers['user-agent'],
    });
  }

  @Post('candidates/imports/:batchId/confirm')
  confirmCandidateImport(
    @Param('batchId') batchId: string,
    @Body() dto: ConfirmCandidateImportDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req,
  ) {
    return this.candidateImports.confirm(adminId, organizationId, batchId, dto.emails, idempotencyKey, {
      ip: req.ip,
      ua: req.headers['user-agent'],
    }, dto.rows);
  }

  @Post('candidates/import-holds/:id/invite')
  inviteImportedCandidate(
    @Param('id') id: string,
    @Body() dto: InviteImportedCandidateDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
  ) {
    return this.candidateImports.inviteHold(adminId, organizationId, id, dto.email);
  }

  @Post('candidates/invite')
  async inviteCandidate(
    @Body() dto: InviteCandidateDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
  ) {
    return this.partyService.inviteCandidate(dto, adminId, organizationId);
  }

  @Post('candidates')
  async createCandidate(
    @Body() dto: CreateCandidateDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.partyService.createCandidate(dto, adminId, organizationId, idempotencyKey);
  }

  @Post('candidates/:userId/resend-credentials')
  async resendCandidateCredentials(
    @Param('userId') userId: string,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
  ) {
    return this.partyService.resendCandidateCredentials(userId, organizationId, adminId);
  }

  @Patch('candidates/:userId')
  async updateCandidate(
    @Param('userId') userId: string,
    @Body() dto: UpdateCandidateDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
  ) {
    return this.partyService.updateCandidate(userId, dto, adminId, organizationId);
  }

  @Post('candidates/assign')
  async assignExistingCandidate(
    @Body() dto: AssignExistingCandidateDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.partyService.assignExistingCandidate(dto, adminId, organizationId, idempotencyKey);
  }

  @Patch('candidates/:userId/status')
  async setCandidateStatus(
    @Param('userId') userId: string,
    @Body() body: { status: AccountStatus },
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
  ) {
    return this.partyService.setCandidateStatus(userId, body.status, organizationId, adminId);
  }

  @Post('candidates/:id/approve')
  async approveCandidate(
    @Param('id') requestId: string,
    @Body() dto: ApproveCandidateDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
  ) {
    return this.partyService.approveCandidate(requestId, dto, adminId, organizationId);
  }

  @Post('candidates/:id/reject')
  async rejectCandidate(
    @Param('id') requestId: string,
    @Body() dto: RejectCandidateDto,
    @CurrentUser('id') adminId: string,
    @CurrentUser('organizationId') organizationId: string,
  ) {
    return this.partyService.rejectCandidate(requestId, dto, adminId, organizationId);
  }
}
