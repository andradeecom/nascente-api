import { BillingService } from './subscriptions/billing.service.js';
import { SyncService } from './sync/sync.service.js';
import { AiService } from './ai/ai.service.js';
import { MeterService } from './ai/meter.service.js';
import { PlansService } from './sync/plans.service.js';
import { AccountsService } from './accounts/accounts.service.js';
import { Module, Global } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { HealthModule } from './health/health.module.js';
import { DatabaseService } from './database/database.service.js';
import { SessionGuard } from './auth/session.js';
import { Storage } from './accounts/storage.js';
import { AccountsController } from './accounts/accounts.controller.js';
import { SyncController } from './sync/sync.controller.js';
import { PlansController } from './sync/plans.controller.js';
import { BillingController } from './subscriptions/billing.controller.js';
import { Jobs, ResearchController } from './email/jobs.js';
import { GeminiAdapter } from './ai/gemini.adapter.js';
import { Models, MODEL_ADAPTERS } from './ai/models.js';
import { AiController } from './ai/ai.controller.js';

@Global()
@Module({
  providers: [DatabaseService, SessionGuard, Storage],
  exports: [DatabaseService, SessionGuard, Storage],
})
class PlatformModule {}
@Module({
  controllers: [AiController],
  providers: [
    GeminiAdapter,
    {
      provide: MODEL_ADAPTERS,
      inject: [GeminiAdapter],
      useFactory: (gemini: GeminiAdapter) => [gemini],
    },
    Models,
    AiService,
    MeterService,
  ],
})
class AiModule {}
@Module({
  controllers: [SyncController, PlansController],
  providers: [PlansService, SyncService],
})
class ReadingModule {}
@Module({
  controllers: [BillingController, AccountsController, ResearchController],
  providers: [Jobs, AccountsService, BillingService],
})
class AccountsModule {}
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      envFilePath:
        process.env.NODE_ENV === 'development'
          ? ['.env.development.local', '.env']
          : ['.env'],
    }),
    ScheduleModule.forRoot(),
    PlatformModule,
    HealthModule,
    AiModule,
    ReadingModule,
    AccountsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
