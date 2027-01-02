import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';
import { GeminiAdapter } from './gemini.adapter.js';
import { MeterService } from './meter.service.js';
import { MODEL_ADAPTERS, Models } from './models.js';

@Module({
  imports: [AuthModule],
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
export class AiModule {}
