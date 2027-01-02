import { z } from 'zod';
import { locale } from '../common/locale.js';

export const profilePatch = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(),
  locale: locale.optional(),
});

const time = z.iso.datetime();

export const subscription = z.object({
  tier: z.enum(['free', 'pro']),
  pro_since: time.nullable(),
});

export const avatar = z.object({ avatar_url: z.string().nullable() });

export const profile = subscription.extend({
  ...avatar.shape,
  id: z.string(),
  email: z.string(),
  name: z.string(),
  locale: z.string(),
});

export const ok = z.object({ ok: z.boolean() });
