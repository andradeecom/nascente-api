import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { logWebhook } from './webhook-log.js';

/** Accepts only requests whose Authorization header is the shared secret. */
@Injectable()
export class RevenueCatWebhookGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const header = http.getRequest<Request>().headers.authorization;
    const secret = process.env.REVENUECAT_WEBHOOK_SECRET;
    if (
      !header ||
      !secret ||
      Buffer.byteLength(header) !== Buffer.byteLength(secret) ||
      !timingSafeEqual(Buffer.from(header), Buffer.from(secret))
    ) {
      logWebhook(http.getResponse<Response>(), 'rejected', 'UNAUTHORIZED');
      throw new UnauthorizedException();
    }
    return true;
  }
}
