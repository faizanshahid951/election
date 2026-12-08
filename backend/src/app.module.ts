import { StationsController } from './stations/stations.controller';
import { StationsService } from './stations/stations.service';
import { RegistryController } from './registry/registry.controller';
import { BulkImportService } from './registry/bulk-import.service';
import { RegistryService } from './registry/registry.service';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { AdminModule } from './admin/admin.module';
import { PartyModule } from './party/party.module';
import { AgentModule } from './agent/agent.module';
import { ResultsModule } from './results/results.module';
import { ReportsModule } from './reports/reports.module';
import { validateEnv } from './config/env';
import { LoggingInterceptor } from './common/logging.interceptor';
import { CommonModule } from './common/common.module';
import { MailModule } from './mail/mail.module';

@Module({
  controllers: [RegistryController, StationsController],
  providers: [RegistryService, BulkImportService, StationsService, { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor }],
  imports: [
    CommonModule,
    MailModule,
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      validate: validateEnv,
    }),
    ThrottlerModule.forRoot({
      skipIf: () => (process.env.NODE_ENV || 'development') !== 'production',
      throttlers: [{ ttl: 60000, limit: 20 }],
    }),
    PrismaModule,
    HealthModule,
    AuthModule,
    AdminModule,
    PartyModule,
    AgentModule,
    ResultsModule,
    ReportsModule,
  ],
})
export class AppModule {}
