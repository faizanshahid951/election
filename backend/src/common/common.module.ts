import { Global, Module } from '@nestjs/common';
import { PrincipalCache } from '../auth/principal-cache';
import { SessionSockets } from './session-sockets';

@Global()
@Module({
  providers: [PrincipalCache, SessionSockets],
  exports: [PrincipalCache, SessionSockets],
})
export class CommonModule {}
