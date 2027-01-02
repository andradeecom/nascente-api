import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { AccountsModule } from './accounts/accounts.module.js';
import { AiModule } from './ai/ai.module.js';
import { BillingModule } from './billing/billing.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { MaintenanceModule } from './maintenance/maintenance.module.js';
import { PlansModule } from './plans/plans.module.js';
import { ResearchModule } from './research/research.module.js';
import { SyncModule } from './sync/sync.module.js';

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
    DatabaseModule,
    HealthModule,
    AiModule,
    SyncModule,
    PlansModule,
    BillingModule,
    AccountsModule,
    ResearchModule,
    MaintenanceModule,
  ],
})
export class AppModule {}
