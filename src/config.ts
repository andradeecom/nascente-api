import { z } from 'zod';
const flag = z.enum(['true', 'false']).optional();
const environment = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  BETTER_AUTH_URL: z.url({ protocol: /^https?$/ }),
  BETTER_AUTH_SECRET: z.string().min(32),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).optional(),
  AUTH_ALLOW_SIGN_UP: flag,
  JOBS_ENABLED: flag,
  RESEARCH_EMAILS_ENABLED: flag,
  RESEARCH_EMAILS_MAX_PER_RUN: z.coerce
    .number()
    .int()
    .positive()
    .max(500)
    .optional(),
});

export function validateEnvironment(env: NodeJS.ProcessEnv) {
  const result = environment.safeParse(env);
  if (!result.success)
    throw new Error(
      'Invalid configuration for ' +
        result.error.issues.map((i) => i.path.join('.')).join(', '),
    );
  const groups = [
    ['REVENUECAT_API_KEY', 'REVENUECAT_WEBHOOK_SECRET'],
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    ['APPLE_CLIENT_ID', 'APPLE_CLIENT_SECRET'],
    ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'],
    ['RESEND_API_KEY', 'AUTH_EMAIL_FROM'],
  ];
  for (const group of groups) {
    if (group.some((key) => !!env[key]) && group.some((key) => !env[key]))
      throw new Error('Incomplete configuration for ' + group.join(', '));
  }
  if (
    env.RESEARCH_EMAILS_ENABLED === 'true' &&
    (!env.RESEND_API_KEY || !env.RESEARCH_EMAIL_UNSUB_SECRET)
  )
    throw new Error(
      'Research emails require email credentials and unsubscribe secret',
    );
  if (
    env.NODE_ENV === 'production' &&
    env.AUTH_ALLOW_SIGN_UP === 'true' &&
    (!env.RESEND_API_KEY || !env.BETTER_AUTH_URL?.startsWith('https://'))
  )
    throw new Error(
      'Production registration requires HTTPS and email delivery',
    );
}
