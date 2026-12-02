import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantScopeGuard } from '../common/guards/tenant-scope.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ResultsAggregationService } from './results-aggregation.service';
import { PartyReportedAggregationService } from './party-reported-aggregation.service';
import { StationComparisonService } from './station-comparison.service';
import { ResultsService } from './results.service';
import { ApplyFinalCorrectionDto } from './results.dto';

@ApiTags('Provisional results')
@ApiBearerAuth()
@Controller('results')
@UseGuards(JwtAuthGuard, RolesGuard, TenantScopeGuard)
export class ResultsDashboardController {
  constructor(
    private aggregation: ResultsAggregationService,
    private partyReported: PartyReportedAggregationService,
    private comparison: StationComparisonService,
    private results: ResultsService,
  ) {}

  @Get('final-corrections')
  @Roles(UserRole.PARTY_ADMIN)
  listFinalCorrections(@CurrentUser() user) {
    return this.results.listFinalCorrections(user);
  }

  @Post('final-corrections/:requestId/apply')
  @Roles(UserRole.PARTY_ADMIN)
  applyFinalCorrection(@CurrentUser() user, @Param('requestId') requestId: string, @Body() dto: ApplyFinalCorrectionDto, @Req() req) {
    return this.results.applyFinalCorrection(user, requestId, dto, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Post('final-corrections/:requestId/reject')
  @Roles(UserRole.PARTY_ADMIN)
  rejectFinalCorrection(@CurrentUser() user, @Param('requestId') requestId: string, @Req() req) {
    return this.results.rejectFinalCorrection(user, requestId, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  @Get('comparison/constituencies')
  @Roles(UserRole.PARTY_ADMIN)
  comparisonConstituencies(@CurrentUser() user) {
    return this.comparison.constituencies(user);
  }

  @Get('comparison/contests/:contestId/stations')
  @Roles(UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  comparisonStations(@CurrentUser() user, @Param('contestId') contestId: string) {
    return this.comparison.stations(user, contestId);
  }

  @Get('comparison/contests/:contestId/stations/:stationId')
  @Roles(UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  comparisonStation(@CurrentUser() user, @Param('contestId') contestId: string, @Param('stationId') stationId: string) {
    return this.comparison.stationDetail(user, contestId, stationId);
  }

  @Get('command-overview')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  overview(@CurrentUser() user) {
    return this.aggregation.commandOverview(user);
  }

  @Get('candidate/dashboard')
  @Roles(UserRole.CANDIDATE)
  candidate(@CurrentUser() user, @Query('contestId') contestId?: string) {
    return this.aggregation.candidateDashboard(user, contestId);
  }

  @Get('party-reported/candidate/overview')
  @Roles(UserRole.CANDIDATE)
  partyReportedCandidateOverview(@CurrentUser() user) {
    return this.partyReported.candidateOverview(user);
  }

  @Get('party-reported/candidate')
  @Roles(UserRole.CANDIDATE)
  partyReportedCandidate(@CurrentUser() user, @Query('contestId') contestId?: string) {
    return this.partyReported.candidateDashboard(user, contestId);
  }

  @Get('party-reported/party')
  @Roles(UserRole.PARTY_ADMIN)
  partyReportedParty(@CurrentUser() user) {
    return this.partyReported.partyDashboard(user);
  }

  @Get('party-reported/contests/:contestId/stations')
  @Roles(UserRole.CANDIDATE, UserRole.PARTY_ADMIN)
  partyReportedStations(@CurrentUser() user, @Param('contestId') contestId: string) {
    return this.partyReported.contestStations(user, contestId);
  }

  @Get('party/dashboard')
  @Roles(UserRole.PARTY_ADMIN)
  party(@CurrentUser() user, @Query() query: Record<string, string>) {
    return this.aggregation.partyDashboard(user, query);
  }

  @Get('contests/:contestId/summary')
  @Roles(UserRole.CANDIDATE, UserRole.PARTY_ADMIN)
  summary(@CurrentUser() user, @Param('contestId') contestId: string) {
    return this.aggregation.summary(user, contestId);
  }

  @Get('contests/:contestId/stations')
  @Roles(UserRole.CANDIDATE, UserRole.PARTY_ADMIN)
  stations(@CurrentUser() user, @Param('contestId') contestId: string, @Query() query) {
    return this.aggregation.stations(user, contestId, query);
  }

  @Get('contests/:contestId/candidates')
  @Roles(UserRole.CANDIDATE, UserRole.PARTY_ADMIN)
  candidates(@CurrentUser() user, @Param('contestId') contestId: string) {
    return this.aggregation.candidates(user, contestId);
  }

  @Get('stations/:stationId/summary')
  @Roles(UserRole.CANDIDATE, UserRole.PARTY_ADMIN)
  station(@CurrentUser() user, @Param('stationId') stationId: string, @Query('contestId') contestId: string) {
    return this.aggregation.station(user, stationId, contestId);
  }
}
