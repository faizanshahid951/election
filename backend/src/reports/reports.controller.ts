import { Controller, Get, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { TenantScopeGuard } from '../common/guards/tenant-scope.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ReportsService } from './reports.service';
import { ReportsExport } from './reports.export';
import { AuditQueryService } from './audit.service';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('Reports')
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard, TenantScopeGuard)
export class ReportsController {
  constructor(
    private reports: ReportsService,
    private files: ReportsExport,
    private audit: AuditQueryService,
    private prisma: PrismaService,
  ) {}

  @Get('reports/types')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  types() {
    return this.reports.types();
  }

  @Get('reports/election-overview')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  election(@CurrentUser() user, @Query() query) {
    return this.reports.run(user, 'election-overview', query);
  }

  @Get('reports/candidate-results')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  candidates(@CurrentUser() user, @Query() query) {
    return this.reports.run(user, 'candidate-results', query);
  }

  @Get('reports/party-overview')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN)
  party(@CurrentUser() user, @Query() query) {
    return this.reports.run(user, 'party-overview', query);
  }

  @Get('reports/polling-stations')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  stations(@CurrentUser() user, @Query() query) {
    return this.reports.run(user, 'polling-stations', query);
  }

  @Get('reports/pending-results')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  pending(@CurrentUser() user, @Query() query) {
    return this.reports.run(user, 'pending-results', query);
  }

  @Get('reports/agent-coverage')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN)
  agents(@CurrentUser() user, @Query() query) {
    return this.reports.run(user, 'agent-coverage', query);
  }

  @Get('reports/evidence-status')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  evidence(@CurrentUser() user, @Query() query) {
    return this.reports.run(user, 'evidence-status', query);
  }

  @Get('reports/corrections')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  corrections(@CurrentUser() user, @Query() query) {
    return this.reports.run(user, 'corrections', query);
  }

  @Get('reports/export')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE)
  async export(@CurrentUser() user, @Query() query, @Res() res, @Req() req) {
    const type = query.type || 'election-overview';
    const format = query.format || 'csv';
    const report = await this.reports.run(user, type, query);
    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        organizationId: user.organizationId || report.organization?.id,
        action: 'REPORT_EXPORTED',
        entityType: 'Report',
        entityId: type,
        ipAddress: req.ip,
        metadata: { format, filters: Object.keys(query || {}) },
      },
    });
    const name = this.files.filename(type, format);
    if (format === 'xlsx') {
      const body = await this.files.xlsx(report);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      return res.send(body);
    }
    if (format === 'pdf') {
      const body = await this.files.pdf(report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      return res.send(body);
    }
    const body = this.files.csv(report);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    return res.send(body);
  }

  @Get('audit-logs')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE, UserRole.POLLING_AGENT)
  async logs(@CurrentUser() user, @Query() query, @Res({ passthrough: true }) res) {
    const data = await this.audit.list(user, query);
    if (query.format === 'csv') {
      const csvCell = (value: unknown) => {
        const text = this.files.cell(value);
        return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
      };
      const lines = [
        'id,action,entityType,entityId,actor,createdAt',
        ...data.rows.map((row) =>
          [row.id, row.action, row.entityType, row.entityId, row.user?.fullName || '', row.createdAt.toISOString()]
            .map(csvCell)
            .join(','),
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="audit-logs.csv"');
      res.send('\uFEFF' + lines.join('\n'));
      return;
    }
    return data;
  }

  @Get('audit-logs/:id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.PARTY_ADMIN, UserRole.CANDIDATE, UserRole.POLLING_AGENT)
  one(@CurrentUser() user, @Param('id') id: string) {
    return this.audit.one(user, id);
  }
}
