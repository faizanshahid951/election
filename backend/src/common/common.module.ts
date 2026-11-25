import { Global, Module } from '@nestjs/common';
import { SessionSockets } from './session-sockets';

@Global()
@Module({
  providers: [SessionSockets],
  exports: [SessionSockets],
})
export class CommonModule {}
