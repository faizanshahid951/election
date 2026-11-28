import { Module } from '@nestjs/common';
import { PartyService } from './party.service';
import { PartyController } from './party.controller';
import { ContestantRosterService } from './contestant-roster.service';
import { ContestantPublicationService } from './contestant-publication.service';

@Module({
  controllers: [PartyController],
  providers: [PartyService, ContestantRosterService, ContestantPublicationService],
  exports: [PartyService, ContestantPublicationService],
})
export class PartyModule {}
