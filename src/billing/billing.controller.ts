import {
  Body,
  Controller,
  HttpCode,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOkResponse } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { parse } from '../common/parse.js';
import { webhookBody, type WebhookEvent } from './billing.schemas.js';
import { BillingService } from './billing.service.js';
import { RevenueCatWebhookGuard } from './revenuecat-webhook.guard.js';
import { logWebhook } from './webhook-log.js';

@Controller('v1/webhooks')
export class BillingController {
  constructor(private billing: BillingService) {}

  @ApiHeader({ name: 'Authorization', required: true })
  @ApiBody({ schema: z.toJSONSchema(webhookBody) as never })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        duplicate: { type: 'boolean' },
        ignored: { type: 'boolean' },
      },
    },
  })
  @Post('revenuecat')
  @HttpCode(200)
  @UseGuards(RevenueCatWebhookGuard)
  async webhook(
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    let event: WebhookEvent | undefined;
    let outcome;
    try {
      event = parse(webhookBody, body).event;
      outcome = await this.billing.accept(event);
    } catch (error) {
      if (event) logWebhook(response, 'failed', 'PROCESSING_ERROR', event);
      else logWebhook(response, 'rejected', 'INVALID_PAYLOAD');
      throw error;
    }
    logWebhook(
      response,
      outcome.result,
      outcome.result === 'ignored' ? outcome.reason : undefined,
      event,
    );
    if (outcome.result === 'ignored') return { ignored: true };
    if (outcome.result === 'duplicate') return { duplicate: true };
    return { ok: true };
  }
}
