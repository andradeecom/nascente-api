import { ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { preview } from './ai/contracts.js';

const time = z.iso.datetime();
const tier = z.enum(['free', 'pro']);
const subscription = z.object({ tier, pro_since: time.nullable() });
const avatar = z.object({ avatar_url: z.string().nullable() });

const profile = subscription.extend({
  ...avatar.shape,
  id: z.string(),
  email: z.string(),
  name: z.string(),
  locale: z.string(),
});

const catalog = z.object({
  id: z.uuid(),
  owner_id: z.string().nullable(),
  slug: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  lang: z.string(),
  total_days: z.number(),
  is_ai_generated: z.boolean(),
  cadence: z.string(),
  created_at: time,
  updated_at: time,
});

const detail = catalog.extend({
  days: z.array(
    z.object({
      id: z.uuid(),
      plan_id: z.uuid(),
      day: z.number(),
      sort_order: z.number(),
      ref_label: z.string(),
      book_id: z.number().nullable(),
      chapter_start: z.number().nullable(),
      chapter_end: z.number().nullable(),
      created_at: time,
    }),
  ),
});

const ok = z.object({ ok: z.boolean() });

const contracts = {
  profile,
  avatar,
  subscription,
  ok,
  detail,
  catalog: z.array(catalog),
  generation: z.object({ content: z.string(), fromCache: z.boolean() }),
  preview: preview.extend({ totalDays: z.number() }),
  usage: z.object({
    cycle: z.string(),
    resetAt: z.string(),
    cost: z.number(),
    calls: z.number(),
    plans: z.number(),
    ceiling: z.number(),
    limit: z.number(),
  }),
  sync: z.object({
    rows: z.array(z.record(z.string(), z.unknown())),
    saved: z.array(z.record(z.string(), z.unknown())).optional(),
    hasMore: z.boolean().optional(),
    cursor: z.object({ time, id: z.uuid() }).nullish(),
  }),
};

export function Returns(name: keyof typeof contracts, status = 200) {
  return ApiResponse({
    status,
    schema: z.toJSONSchema(contracts[name], { target: 'openapi-3.0' }) as never,
  });
}
