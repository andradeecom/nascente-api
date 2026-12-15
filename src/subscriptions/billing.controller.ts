import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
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
  ) {
    const secret = process.env.REVENUECAT_WEBHOOK_SECRET;
    if (
      !header ||
      !secret ||
      Buffer.byteLength(header) !== Buffer.byteLength(secret) ||
      !timingSafeEqual(Buffer.from(header), Buffer.from(secret))
    )
      throw new UnauthorizedException();
    const { event: e } = parse(z.object({ event }), data);
    return this.billing.accept(e);
  }
}
