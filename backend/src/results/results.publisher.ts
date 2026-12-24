import { Injectable } from '@nestjs/common';
import { Server } from 'socket.io';
import { PartyReportedAggregationService } from './party-reported-aggregation.service';
import { StationComparisonService } from './station-comparison.service';

@Injectable()
export class ResultsPublisher {
  server?: Server;

  constructor(
    private partyReported: PartyReportedAggregationService,
    private comparison: StationComparisonService,
  ) {}

  emit(organizationId: string, contestId: string, event: string, stationId: string) {
    this.partyReported.invalidatePartyDashboard(organizationId, contestId);
    this.comparison.invalidateConstituencies(organizationId);
    const payload = {
      contestId,
      stationId,
      at: new Date().toISOString(),
    };
    this.server?.to(`org:${organizationId}:contest:${contestId}`).emit(event, payload);
    this.server?.to(`contest:${contestId}:platform`).emit(event, payload);
  }
}
