import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PartyModule } from '../party/party.module';
import { ResultsController } from './results.controller';
import { ResultsDashboardController } from './results-dashboard.controller';
import { ResultsService } from './results.service';
import { ResultsAggregationService } from './results-aggregation.service';
import { PartyReportedAggregationService } from './party-reported-aggregation.service';
import { StationComparisonService } from './station-comparison.service';
import { EvidenceStore } from './evidence-store';
import { ResultsGateway } from './results.gateway';
import { ResultsPublisher } from './results.publisher';

@Module({
  imports: [AuthModule, PartyModule],
  controllers: [ResultsController, ResultsDashboardController],
  providers: [
    ResultsService,
    ResultsAggregationService,
    PartyReportedAggregationService,
    StationComparisonService,
    EvidenceStore,
    ResultsGateway,
    ResultsPublisher,
  ],
  exports: [ResultsAggregationService, PartyReportedAggregationService, ResultsPublisher],
})
export class ResultsModule {}
