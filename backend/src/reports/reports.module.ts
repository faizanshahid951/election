import { Module } from '@nestjs/common';
import { ResultsModule } from '../results/results.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { ReportsExport } from './reports.export';
import { AuditQueryService } from './audit.service';

@Module({
  imports: [ResultsModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportsExport, AuditQueryService],
})
export class ReportsModule {}
