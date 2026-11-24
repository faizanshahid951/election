import { Controller, Get, Post, Body, Param, UseGuards } from '@nestjs/common';
import { PartyService } from './party.service';
import { ApproveCandidateDto, RejectCandidateDto } from './dto/party.dto';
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
  constructor(private partyService: PartyService) {}

  @Get('dashboard')
  async getDashboard(@CurrentUser('organizationId') organizationId: string) {
    return this.partyService.getPartyOverview(organizationId);
  }

  @Get('candidates/pending')
  async getPendingCandidates(@CurrentUser('organizationId') organizationId: string) {
    return this.partyService.getPendingCandidates(organizationId);
  }

  @Get('candidates')
  async getAllCandidates(@CurrentUser('organizationId') organizationId: string) {
    return this.partyService.getAllCandidates(organizationId);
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
