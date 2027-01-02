import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';
import { RevenueCatClient } from './revenuecat.client.js';

@Module({
  controllers: [BillingController],
  providers: [BillingService, RevenueCatClient],
  exports: [BillingService],
})
export class BillingModule {}
