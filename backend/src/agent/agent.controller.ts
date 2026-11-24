import { Controller, Post, Get, Body, UseGuards } from '@nestjs/common';
import { AgentService } from './agent.service';
import { InviteAgentDto } from './dto/agent.dto';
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

  @Post('invite')
  @Roles(UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  async inviteAgent(@Body() dto: InviteAgentDto, @CurrentUser() user: any) {
    return this.agentService.inviteAgent(dto, user);
  }

  @Get('assignments')
  @Roles(UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  async getAssignments(@CurrentUser('organizationId') organizationId: string) {
    return this.agentService.getStationAssignments(organizationId);
  }

  @Get('my-station')
  @Roles(UserRole.POLLING_AGENT)
  async getMyStation(@CurrentUser('id') agentId: string) {
    return this.agentService.getMyAgentAssignment(agentId);
  }
}
