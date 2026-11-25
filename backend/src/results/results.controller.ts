import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantScopeGuard } from '../common/guards/tenant-scope.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ResultsService } from './results.service';
import { CorrectResultDto, ReviewResultDto, SubmitResultDto } from './results.dto';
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
  @Roles(UserRole.POLLING_AGENT, UserRole.PARTY_ADMIN)
  one(@CurrentUser() user, @Param('submissionId') id: string) {
    return this.results.one(user, id);
  }

  @Post(':submissionId/evidence')
  @Roles(UserRole.POLLING_AGENT)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  evidence(@CurrentUser() user, @Param('submissionId') id: string, @UploadedFile() file, @Req() req) {
    return this.results.evidence(user, id, file, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Get(':submissionId/evidence/:evidenceId')
  @Roles(UserRole.POLLING_AGENT, UserRole.PARTY_ADMIN)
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
