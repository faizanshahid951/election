import { Injectable } from '@nestjs/common';
import { Server } from 'socket.io';

@Injectable()
export class ResultsPublisher {
  server?: Server;

  emit(organizationId: string, contestId: string, event: string, stationId: string) {
    const payload = {
      contestId,
      stationId,
      at: new Date().toISOString(),
    };
    this.server?.to(`org:${organizationId}:contest:${contestId}`).emit(event, payload);
    this.server?.to(`contest:${contestId}:platform`).emit(event, payload);
  }
}
