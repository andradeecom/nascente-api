import { BlockList } from 'node:net';
import { z } from 'zod';
const flag = z.enum(['true', 'false']).optional();
const proxyAddress = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]);

function validProxy(value: string) {
  if (!proxyAddress.safeParse(value).success) return false;
  const [ip, prefix] = value.split('/');
  if (prefix === undefined) return true;
  if (Number(prefix) === 0) return false;
  // A single IPv6 subnet can also cover every IPv4-mapped socket address.
  if (!ip.includes(':') || Number(prefix) > 96) return true;
  const subnet = new BlockList();
  subnet.addSubnet(ip, Number(prefix), 'ipv6');
  return !subnet.check('::ffff:0:0', 'ipv6');
}

export function trustedProxyIps(env: NodeJS.ProcessEnv) {
  if (env.TRUSTED_PROXY_IPS === undefined) return;
  if (Number(env.TRUST_PROXY_HOPS ?? 0) !== 0)
    throw new Error('Choose TRUSTED_PROXY_IPS or TRUST_PROXY_HOPS');
  const addresses = env.TRUSTED_PROXY_IPS.split(',').map((ip) => ip.trim());
  if (!addresses.every(validProxy))
    throw new Error('Invalid TRUSTED_PROXY_IPS');
  return addresses;
}
export function sandboxUserIds(env: NodeJS.ProcessEnv) {
  const raw = env.REVENUECAT_SANDBOX_USER_IDS?.trim();
  if (!raw) return [];
  const ids = raw.split(',').map((id) => id.trim());
  if (!ids.every((id) => z.uuid().safeParse(id).success))
    throw new Error('Invalid REVENUECAT_SANDBOX_USER_IDS');
  return ids;
}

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
  trustedProxyIps(env);
  sandboxUserIds(env);
  const groups = [
    ['REVENUECAT_API_KEY', 'REVENUECAT_WEBHOOK_SECRET'],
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
