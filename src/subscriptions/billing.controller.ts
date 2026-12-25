import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { parse } from '../common.js';
import { BillingService, event } from './billing.service.js';
import { ApiBody, ApiHeader, ApiOkResponse } from '@nestjs/swagger';

@Controller('v1/webhooks')
export class BillingController {
  constructor(private billing: BillingService) {}

  @ApiHeader({ name: 'Authorization', required: true })
  @ApiBody({ schema: z.toJSONSchema(z.object({ event })) as never })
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
  async webhook(
    @Headers('authorization') header: string | undefined,
    @Body() data: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const log = (
      result: string,
      reason?: string,
      e?: z.infer<typeof event>,
    ) => {
      console.info(
        JSON.stringify({
          event: 'revenuecat.webhook',
          requestId: response.getHeader('X-Request-Id'),
          eventId: e && z.uuid().safeParse(e.id).success ? e.id : undefined,
          type: e && /^[A-Z_]{1,48}$/.test(e.type) ? e.type : 'UNKNOWN',
          environment:
            e?.environment === 'SANDBOX' || e?.environment === 'PRODUCTION'
              ? e.environment
              : 'UNKNOWN',
          result,
          reason,
        }),
      );
    };
    const secret = process.env.REVENUECAT_WEBHOOK_SECRET;
    if (
      !header ||
      !secret ||
      Buffer.byteLength(header) !== Buffer.byteLength(secret) ||
      !timingSafeEqual(Buffer.from(header), Buffer.from(secret))
    ) {
      log('rejected', 'UNAUTHORIZED');
      throw new UnauthorizedException();
    }
    let payload: z.infer<typeof event> | undefined;
    let outcome;
    try {
      payload = parse(z.object({ event }), data).event;
      outcome = await this.billing.accept(payload);
    } catch (error) {
      if (payload) log('failed', 'PROCESSING_ERROR', payload);
      else log('rejected', 'INVALID_PAYLOAD');
      throw error;
    }
    log(
      outcome.result,
      outcome.result === 'ignored' ? outcome.reason : undefined,
      payload,
    );
    if (outcome.result === 'ignored') return { ignored: true };
    if (outcome.result === 'duplicate') return { duplicate: true };
    return { ok: true };
  }
}
