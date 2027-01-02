import type { Response } from 'express';
import { z } from 'zod';
import type { WebhookEvent } from './billing.schemas.js';

/** Logs the outcome of a webhook delivery, never its payload. */
export function logWebhook(
  response: Response,
  result: string,
  reason?: string,
  e?: WebhookEvent,
) {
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
}
