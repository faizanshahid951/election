import { Controller, Post, Get, Patch, Body, Param, UseGuards } from '@nestjs/common';
import { AdminService } from './admin.service';
import { CreatePartyDto, UpdatePartyStatusDto } from './dto/admin.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class AdminController {
  constructor(private adminService: AdminService) {}

  @Post('parties')
  async createParty(@Body() dto: CreatePartyDto, @CurrentUser('id') adminId: string) {
    return this.adminService.createParty(dto, adminId);
  }

  @Get('parties')
  async getAllParties() {
    return this.adminService.getAllParties();
  }

  @Patch('parties/:id/status')
  async updatePartyStatus(
    @Param('id') partyId: string,
    @Body() dto: UpdatePartyStatusDto,
    @CurrentUser('id') adminId: string,
  ) {
    return this.adminService.updatePartyStatus(partyId, dto, adminId);
  }

  @Get('audit-logs')
  async getAuditLogs() {
    return this.adminService.getAuditLogs();
  }
}
