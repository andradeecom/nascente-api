import { z } from 'zod';
import { sandboxUserIds } from '../config.js';
import type { WebhookEvent } from './billing.schemas.js';

const grants = [
  'INITIAL_PURCHASE',
  'RENEWAL',
  'PRODUCT_CHANGE',
  'UNCANCELLATION',
  'NON_RENEWING_PURCHASE',
];

export const isGrant = (e: WebhookEvent) => grants.includes(e.type);

export const isSandboxInProduction = (e: WebhookEvent) =>
  process.env.NODE_ENV === 'production' && e.environment === 'SANDBOX';

/** Why the event must not change any subscription, or null if it may. */
export function ignoreReason(e: WebhookEvent) {
  const transfer = e.type === 'TRANSFER';
  if (process.env.NODE_ENV === 'production' && e.environment !== 'PRODUCTION') {
    // Sandbox QA must never fan out to aliases or query a mixed-environment subscriber.
    if (e.environment !== 'SANDBOX') return 'UNKNOWN_ENVIRONMENT';
    if (transfer) return 'SANDBOX_TRANSFER';
    if (!e.entitlement_ids?.includes('pro')) return 'SANDBOX_PRO_REQUIRED';
    if (!e.app_user_id) return 'MISSING_USER_ID';
    const testers = sandboxUserIds(process.env);
    if (!testers.length) return 'SANDBOX_ALLOWLIST_EMPTY';
    if (!testers.includes(e.app_user_id)) return 'SANDBOX_USER_NOT_ALLOWLISTED';
  }
  if (transfer) return null;
  if (!isGrant(e) && e.type !== 'EXPIRATION') return 'NO_TIER_CHANGE';
  if (e.entitlement_ids?.length && !e.entitlement_ids.includes('pro'))
    return 'OTHER_ENTITLEMENT';
  return null;
}

/** Our user ids named by the event, unique and in a stable (locking) order. */
export function affectedUserIds(e: WebhookEvent) {
  const accounts =
    e.type === 'TRANSFER'
      ? [...(e.transferred_from ?? []), ...(e.transferred_to ?? [])]
      : [e.app_user_id];
  return Array.from(
    new Set(
      accounts.filter(
        (id): id is string => !!id && z.uuid().safeParse(id).success,
      ),
    ),
  ).sort();
}
