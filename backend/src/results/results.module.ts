import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ResultsController } from './results.controller';
import { ResultsDashboardController } from './results-dashboard.controller';
import { ResultsService } from './results.service';
import { ResultsAggregationService } from './results-aggregation.service';
import { EvidenceStore } from './evidence-store';
import { ResultsGateway } from './results.gateway';
import { ResultsPublisher } from './results.publisher';

@Module({
  imports: [AuthModule],
  controllers: [ResultsController, ResultsDashboardController],
  providers: [ResultsService, ResultsAggregationService, EvidenceStore, ResultsGateway, ResultsPublisher],
  exports: [ResultsAggregationService],
})
export class ResultsModule {}
