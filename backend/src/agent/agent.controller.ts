import { Controller, Post, Get, Patch, Body, Param, Query, UseGuards } from '@nestjs/common';
import { AgentService } from './agent.service';
import { CreateAgentDto, InviteAgentDto, UpdateAgentContactDto } from './dto/agent.dto';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

class RejectBody {
  @IsString()
  @IsNotEmpty()
  rejectionReason: string;
}

class AssignBody {
  @IsString()
  @IsNotEmpty()
  agentUserId: string;

  @IsString()
  @IsNotEmpty()
  pollingStationId: string;

  @IsString()
  @IsOptional()
  contestId?: string;
}
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantScopeGuard } from '../common/guards/tenant-scope.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';

@Controller('agents')
@UseGuards(JwtAuthGuard, RolesGuard, TenantScopeGuard)
export class AgentController {
  constructor(private agentService: AgentService) {}

  @Post()
  @Roles(UserRole.CANDIDATE)
  async createAgent(@Body() dto: CreateAgentDto, @CurrentUser() user: any) {
    return this.agentService.createAgent(dto, user);
  }

  @Post('invite')
  @Roles(UserRole.CANDIDATE)
  async inviteAgent(@Body() dto: InviteAgentDto, @CurrentUser() user: any) {
    return this.agentService.inviteAgent(dto, user);
  }

  @Patch(':id/contact')
  @Roles(UserRole.CANDIDATE)
  async updateAgentContact(@Param('id') id: string, @Body() dto: UpdateAgentContactDto, @CurrentUser() user: any) {
    return this.agentService.updateAgentContact(id, dto.phone, user);
  }

  @Post(':id/resend-credentials')
  @Roles(UserRole.CANDIDATE)
  async resendAgentCredentials(@Param('id') id: string, @Query('contestId') contestId: string, @CurrentUser() user: any) {
    return this.agentService.resendAgentCredentials(id, user, contestId);
  }

  @Get('assignments')
  @Roles(UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  async getAssignments(@CurrentUser() user: any, @Query('contestId') contestId?: string) {
    return this.agentService.getStationAssignments(user, contestId);
  }

  @Get('my-station')
  @Roles(UserRole.POLLING_AGENT)
  async getMyStation(@CurrentUser() user: { id: string; organizationId: string | null }) {
    return this.agentService.getMyAgentAssignment(user);
  }

  @Get('requests')
  @Roles(UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  listRequests(@CurrentUser() user: any) {
    return this.agentService.listRegistrationRequests(user);
  }

  @Post('requests/:id/approve')
  @Roles(UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  approveRequest(@Param('id') id: string, @CurrentUser() user: any) {
    return this.agentService.decideRegistration(id, user, 'approve');
  }

  @Post('requests/:id/reject')
  @Roles(UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  rejectRequest(@Param('id') id: string, @Body() dto: RejectBody, @CurrentUser() user: any) {
    return this.agentService.decideRegistration(id, user, 'reject', dto.rejectionReason);
  }

  @Post('assign')
  @Roles(UserRole.CANDIDATE)
  assign(@Body() dto: AssignBody, @CurrentUser() user: any) {
    return this.agentService.assignAgent(user, {
      agentUserId: dto.agentUserId,
      pollingStationId: dto.pollingStationId,
      contestId: dto.contestId || user.candidateProfile?.assignedContestId,
    });
  }
}
