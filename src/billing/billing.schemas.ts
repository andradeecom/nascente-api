import { z } from 'zod';

export const event = z.object({
  id: z.string().min(1),
  type: z.string(),
  app_user_id: z.string().optional(),
  event_timestamp_ms: z.int().positive(),
  purchased_at_ms: z.int().nullish(),
  entitlement_ids: z.array(z.string()).nullish(),
  transferred_from: z.array(z.string()).optional(),
  transferred_to: z.array(z.string()).optional(),
  environment: z.string().optional(),
});

export type WebhookEvent = z.infer<typeof event>;

export const webhookBody = z.object({ event });
