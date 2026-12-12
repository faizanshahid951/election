import { Controller, Delete, Post, Get, Patch, Body, Param, UseGuards } from '@nestjs/common';
import { AdminService } from './admin.service';
import { CreatePartyDto, InvitePartyAdminDto, ResendPartyAdminDto, UpdatePartyDto, UpdatePartyStatusDto } from './dto/admin.dto';
import { RejectCandidateDto } from '../party/dto/party.dto';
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

  @Get('party-admins')
  async listPartyAdmins() {
    return this.adminService.listPartyAdmins();
  }

  @Post('parties/:id/admins')
  async addPartyAdmin(@Param('id') partyId: string, @Body() dto: InvitePartyAdminDto, @CurrentUser('id') adminId: string) {
    return this.adminService.addPartyAdmin(partyId, dto, adminId);
  }

  @Post('parties/:id/resend-admin-credentials')
  async resendPartyAdminCredentials(
    @Param('id') partyId: string,
    @Body() dto: ResendPartyAdminDto,
    @CurrentUser('id') adminId: string,
  ) {
    return this.adminService.resendPartyAdminCredentials(partyId, adminId, dto.userId);
  }

  @Patch('parties/:id')
  async updateParty(@Param('id') partyId: string, @Body() dto: UpdatePartyDto, @CurrentUser('id') adminId: string) {
    return this.adminService.updateParty(partyId, dto, adminId);
  }

  @Delete('parties/:id')
  @Roles(UserRole.SUPER_ADMIN)
  async deleteParty(@Param('id') partyId: string, @CurrentUser('id') adminId: string) {
    return this.adminService.deleteParty(partyId, adminId);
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

  @Get('party-admin-requests/history')
  async partyAdminRequestHistory() {
    return this.adminService.listPartyAdminRequestHistory();
  }

  @Get('party-admin-requests')
  async listPartyAdminRequests() {
    return this.adminService.listPartyAdminRequests();
  }

  @Post('party-admin-requests/:id/approve')
  async approvePartyAdminRequest(@Param('id') requestId: string, @CurrentUser('id') adminId: string) {
    return this.adminService.approvePartyAdminRequest(requestId, adminId);
  }

  @Post('party-admin-requests/:id/reject')
  async rejectPartyAdminRequest(
    @Param('id') requestId: string,
    @Body() dto: RejectCandidateDto,
    @CurrentUser('id') adminId: string,
  ) {
    return this.adminService.rejectPartyAdminRequest(requestId, dto.rejectionReason, adminId);
  }
}
