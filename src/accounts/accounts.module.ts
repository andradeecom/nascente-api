import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { AccountsController } from './accounts.controller.js';
import { AccountsService } from './accounts.service.js';

@Module({
  imports: [AuthModule, BillingModule, StorageModule],
  controllers: [AccountsController],
  providers: [AccountsService],
})
export class AccountsModule {}
