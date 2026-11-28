import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantScopeGuard } from '../common/guards/tenant-scope.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ResultsService } from './results.service';
import {
  CompleteCountingDto,
  AcceptCumulativeFinalDto,
  Form45FiguresDto,
  ConfirmStationResultDto,
  ApplyFinalCorrectionDto,
  CorrectContestantCountDto,
  CorrectPartyCandidateVotesDto,
  RequestFinalCorrectionDto,
  StationResultCheckDto,
  AddContestantVotesDto,
  IncrementPartyCandidateVotesDto,
  ReviewResultDto,
  SaveStationResultDraftDto,
  SubmitPartyCandidateVotesDto,
  SubmitResultDto,
} from './results.dto';
import { VerificationStatus } from '@prisma/client';

@ApiTags('Agent results')
@ApiBearerAuth()
@Controller('agents/results')
@UseGuards(JwtAuthGuard, RolesGuard, TenantScopeGuard)
export class ResultsController {
  constructor(private results: ResultsService) {}

  @Get('assignments')
  @Roles(UserRole.POLLING_AGENT)
  assignments(@CurrentUser() user) {
    return this.results.assignments(user);
  }

  @Get('published-roster')
  @Roles(UserRole.POLLING_AGENT)
  publishedRoster(@CurrentUser() user, @Query('contestId') contestId: string) {
    return this.results.publishedRoster(user, contestId);
  }

  @Get('station-result/draft')
  @Roles(UserRole.POLLING_AGENT)
  stationResultDraft(@CurrentUser() user, @Query('assignmentId') assignmentId: string) {
    return this.results.stationResultDraft(user, assignmentId);
  }

  @Put('station-result/draft')
  @Roles(UserRole.POLLING_AGENT)
  saveStationResultDraft(@CurrentUser() user, @Body() dto: SaveStationResultDraftDto) {
    return this.results.saveStationResultDraft(user, dto);
  }

  @Post('station-result/preview')
  @Roles(UserRole.POLLING_AGENT)
  previewStationResult(@CurrentUser() user, @Body() dto: StationResultCheckDto) {
    return this.results.previewStationResult(user, dto);
  }

  @Post('station-result')
  @Roles(UserRole.POLLING_AGENT)
  confirmStationResult(@CurrentUser() user, @Body() dto: ConfirmStationResultDto, @Req() req) {
    return this.results.confirmStationResult(user, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Get('station-result')
  @Roles(UserRole.POLLING_AGENT)
  stationResult(@CurrentUser() user, @Query('assignmentId') assignmentId: string) {
    return this.results.stationResult(user, assignmentId);
  }

  @Get('ballot/:contestId')
  @Roles(UserRole.POLLING_AGENT)
  ballot(@CurrentUser() user, @Param('contestId') contestId: string) {
    return this.results.ballot(user, contestId);
  }

  @Post('submit')
  @Roles(UserRole.POLLING_AGENT)
  submit(@CurrentUser() user, @Body() dto: SubmitResultDto, @Req() req) {
    return this.results.submit(user, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Post('candidate-votes')
  @Roles(UserRole.POLLING_AGENT)
  submitPartyCandidateVotes(@CurrentUser() user, @Body() dto: SubmitPartyCandidateVotesDto, @Req() req) {
    return this.results.submitPartyCandidateVotes(user, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Post('candidate-votes/increment')
  @Roles(UserRole.POLLING_AGENT)
  incrementPartyCandidateVotes(@CurrentUser() user, @Body() dto: IncrementPartyCandidateVotesDto, @Req() req) {
    return this.results.incrementPartyCandidateVotes(user, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Post('candidate-votes/additions')
  @Roles(UserRole.POLLING_AGENT)
  addContestantVotes(@CurrentUser() user, @Body() dto: AddContestantVotesDto, @Req() req) {
    return this.results.addContestantVotes(user, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Post('candidate-votes/correct')
  @Roles(UserRole.POLLING_AGENT)
  correctPartyCandidateVotes(@CurrentUser() user, @Body() dto: CorrectPartyCandidateVotesDto, @Req() req) {
    return this.results.correctPartyCandidateVotes(user, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Post('candidate-votes/correct-contestant')
  @Roles(UserRole.POLLING_AGENT)
  correctContestantCount(@CurrentUser() user, @Body() dto: CorrectContestantCountDto, @Req() req) {
    return this.results.correctContestantCount(user, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Post('final-corrections')
  @Roles(UserRole.POLLING_AGENT)
  requestFinalCorrection(@CurrentUser() user, @Body() dto: RequestFinalCorrectionDto, @Req() req) {
    return this.results.requestFinalCorrection(user, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Get('counting-status')
  @Roles(UserRole.POLLING_AGENT)
  countingStatus(
    @CurrentUser() user,
    @Query('stationId') stationId?: string,
    @Query('contestId') contestId?: string,
    @Query('assignmentId') assignmentId?: string,
  ) {
    return this.results.countingStatus(user, { stationId, contestId, assignmentId });
  }

  @Post('counting-complete')
  @Roles(UserRole.POLLING_AGENT)
  completeCounting(@CurrentUser() user, @Body() dto: CompleteCountingDto, @Req() req) {
    return this.results.completeCounting(user, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Get('final-review')
  @Roles(UserRole.POLLING_AGENT)
  cumulativeFinalReview(@CurrentUser() user, @Query('assignmentId') assignmentId: string) {
    return this.results.cumulativeFinalReview(user, assignmentId);
  }

  @Post('final-review')
  @Roles(UserRole.POLLING_AGENT)
  acceptCumulativeFinal(@CurrentUser() user, @Body() dto: AcceptCumulativeFinalDto, @Req() req) {
    return this.results.acceptCumulativeFinal(user, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Get('review-queue')
  @Roles(UserRole.PARTY_ADMIN)
  reviewQueue(@CurrentUser() user) {
    return this.results.reviewQueue(user);
  }

  @Post(':submissionId/review')
  @Roles(UserRole.PARTY_ADMIN)
  review(
    @CurrentUser() user,
    @Param('submissionId') id: string,
    @Body() dto: ReviewResultDto,
    @Req() req,
  ) {
    return this.results.setVerification(user, id, dto.status as VerificationStatus, {
      ip: req.ip,
      ua: req.headers['user-agent'],
    });
  }

  @Get('my-submissions')
  @Roles(UserRole.POLLING_AGENT, UserRole.PARTY_ADMIN)
  mine(@CurrentUser() user) {
    return this.results.mine(user);
  }

  @Get(':submissionId')
  @Roles(UserRole.POLLING_AGENT, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  one(@CurrentUser() user, @Param('submissionId') id: string) {
    return this.results.one(user, id);
  }

  @Post(':submissionId/form45-figures')
  @Roles(UserRole.POLLING_AGENT)
  recordForm45Figures(@CurrentUser() user, @Param('submissionId') id: string, @Body() dto: Form45FiguresDto, @Req() req) {
    return this.results.recordForm45Figures(user, id, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Post(':submissionId/evidence')
  @Roles(UserRole.POLLING_AGENT)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } }))
  evidence(@CurrentUser() user, @Param('submissionId') id: string, @UploadedFile() file, @Req() req) {
    return this.results.evidence(user, id, file, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Get(':submissionId/evidence/:evidenceId')
  @Roles(UserRole.POLLING_AGENT, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  async download(@CurrentUser() user, @Param('submissionId') id: string, @Param('evidenceId') evidenceId: string) {
    const file = await this.results.openEvidence(user, id, evidenceId);
    return new StreamableFile(file.stream, { type: file.mimeType });
  }

  @Post(':submissionId/correct')
  @Roles(UserRole.POLLING_AGENT, UserRole.PARTY_ADMIN, UserRole.SUPER_ADMIN, UserRole.CANDIDATE)
  correct() {
    return this.results.forbidCorrection();
  }
}
