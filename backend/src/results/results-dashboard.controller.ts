import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantScopeGuard } from '../common/guards/tenant-scope.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ResultsAggregationService } from './results-aggregation.service';

@ApiTags('Provisional results')
@ApiBearerAuth()
@Controller('results')
@UseGuards(JwtAuthGuard, RolesGuard, TenantScopeGuard)
export class ResultsDashboardController {
  constructor(private aggregation: ResultsAggregationService) {}

  @Get('command-overview')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  overview(@CurrentUser() user) {
    return this.aggregation.commandOverview(user);
  }

  @Get('candidate/dashboard')
  @Roles(UserRole.CANDIDATE)
  candidate(@CurrentUser() user) {
    return this.aggregation.candidateDashboard(user);
  }

  @Get('party/dashboard')
  @Roles(UserRole.PARTY_ADMIN, UserRole.SUPER_ADMIN)
  party(@CurrentUser() user, @Query() query: Record<string, string>) {
    return this.aggregation.partyDashboard(user, query);
  }

  @Get('contests/:contestId/summary')
  @Roles(UserRole.CANDIDATE, UserRole.PARTY_ADMIN, UserRole.SUPER_ADMIN)
  summary(@CurrentUser() user, @Param('contestId') contestId: string) {
    return this.aggregation.summary(user, contestId);
  }

  @Get('contests/:contestId/stations')
  @Roles(UserRole.CANDIDATE, UserRole.PARTY_ADMIN, UserRole.SUPER_ADMIN)
  stations(@CurrentUser() user, @Param('contestId') contestId: string, @Query() query) {
    return this.aggregation.stations(user, contestId, query);
  }

  @Get('contests/:contestId/candidates')
  @Roles(UserRole.CANDIDATE, UserRole.PARTY_ADMIN, UserRole.SUPER_ADMIN)
  candidates(@CurrentUser() user, @Param('contestId') contestId: string) {
    return this.aggregation.candidates(user, contestId);
  }

  @Get('stations/:stationId/summary')
  @Roles(UserRole.CANDIDATE, UserRole.PARTY_ADMIN, UserRole.SUPER_ADMIN)
  station(@CurrentUser() user, @Param('stationId') stationId: string, @Query('contestId') contestId: string) {
    return this.aggregation.station(user, stationId, contestId);
  }
}
