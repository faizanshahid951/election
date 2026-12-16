import { Module } from '@nestjs/common';
import { PartyModule } from '../party/party.module';
import { ResultsModule } from '../results/results.module';
import { AgentService } from './agent.service';
import { AgentController } from './agent.controller';

@Module({
  imports: [PartyModule, ResultsModule],
  controllers: [AgentController],
  providers: [AgentService],
  exports: [AgentService],
})
export class AgentModule {}
