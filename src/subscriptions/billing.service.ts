import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import {
  DatabaseService,
  type Transaction,
} from '../database/database.service.js';
import { sandboxUserIds } from '../config.js';
import { profiles, events, pendingBilling } from '../database/schema.js';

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

const grants = [
  'INITIAL_PURCHASE',
  'RENEWAL',
  'PRODUCT_CHANGE',
  'UNCANCELLATION',
  'NON_RENEWING_PURCHASE',
];

function ignored(reason: string) {
  return { result: 'ignored', reason } as const;
}

@Injectable()
export class BillingService {
  constructor(private database: DatabaseService) {}

  async entitlement(id: string) {
    const key = process.env.REVENUECAT_API_KEY;
    if (!key)
      throw new ServiceUnavailableException(
        'Billing reconciliation unavailable',
      );
    const response = await fetch(
      'https://api.revenuecat.com/v1/subscribers/' + encodeURIComponent(id),
      {
        headers: { Authorization: 'Bearer ' + key },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) throw new ServiceUnavailableException();
    const { subscriber } = z
      .object({
        subscriber: z.object({
          entitlements: z.object({
            pro: z
              .object({
                expires_date: z.string().nullable(),
                grace_period_expires_date: z.string().nullish(),
              })
              .optional(),
          }),
        }),
      })
      .parse(await response.json());
    const pro = subscriber.entitlements.pro;
    return (
      !!pro &&
      (!pro.expires_date ||
        Date.parse(pro.expires_date) > Date.now() ||
        Date.parse(pro.grace_period_expires_date ?? '') > Date.now())
    );
  }

  async accept(e: z.infer<typeof event>) {
    const transfer = e.type === 'TRANSFER';
    const production = process.env.NODE_ENV === 'production';
    const sandbox = production && e.environment === 'SANDBOX';
    if (production && e.environment !== 'PRODUCTION') {
      // Sandbox QA must never fan out to aliases or query a mixed-environment subscriber.
      if (!sandbox) return ignored('UNKNOWN_ENVIRONMENT');
      if (transfer) return ignored('SANDBOX_TRANSFER');
      if (!e.entitlement_ids?.includes('pro'))
        return ignored('SANDBOX_PRO_REQUIRED');
      if (!e.app_user_id) return ignored('MISSING_USER_ID');
      const testers = sandboxUserIds(process.env);
      if (!testers.length) return ignored('SANDBOX_ALLOWLIST_EMPTY');
      if (!testers.includes(e.app_user_id))
        return ignored('SANDBOX_USER_NOT_ALLOWLISTED');
    }
    const granted = grants.includes(e.type);
    if (!transfer && !granted && e.type !== 'EXPIRATION')
      return ignored('NO_TIER_CHANGE');
    if (
      !transfer &&
      e.entitlement_ids?.length &&
      !e.entitlement_ids.includes('pro')
    )
      return ignored('OTHER_ENTITLEMENT');
    const accounts = transfer
      ? [...(e.transferred_from ?? []), ...(e.transferred_to ?? [])]
      : [e.app_user_id];
    const ids = Array.from(
      new Set(
        accounts.filter(
          (id): id is string => !!id && z.uuid().safeParse(id).success,
        ),
      ),
    ).sort();

    if (!ids.length) return ignored('INVALID_USER_ID');
    const db = this.database.db;
    const [processed] = await db
      .select()
      .from(events)
      .where(eq(events.id, e.id));
    if (processed) return { result: 'duplicate' } as const;
    const changes = await Promise.all(
      ids.map(async (userId) => ({
        userId,
        eventAt: e.event_timestamp_ms,
        purchasedAt: new Date(e.purchased_at_ms ?? e.event_timestamp_ms),
        active:
          transfer || !e.entitlement_ids?.length
            ? await this.entitlement(userId)
            : granted,
      })),
    );
    return db.transaction(async (tx) => {
      if (sandbox) {
        // Lock before the receipt so concurrent retries never upgrade shared locks.
        // Missing testers must never receive a pending grant.
        const [tester] = await tx
          .select({ id: profiles.id })
          .from(profiles)
          .where(eq(profiles.id, ids[0]))
          .for('update');
        if (!tester) return ignored('SANDBOX_PROFILE_MISSING');
      }
      const [receipt] = await tx
        .insert(events)
        .values({ id: e.id })
        .onConflictDoNothing()
        .returning();
      if (!receipt) return { result: 'duplicate' } as const;
      const results = new Set<'applied' | 'stale' | 'pending'>();
      for (const change of changes) {
        const status = await this.apply(tx, change);
        if (status === 'missing') {
          const [queued] = await tx
            .insert(pendingBilling)
            .values(change)
            .onConflictDoUpdate({
              target: pendingBilling.userId,
              set: change,
              setWhere: lt(pendingBilling.eventAt, change.eventAt),
            })
            .returning({ userId: pendingBilling.userId });
          results.add(queued ? 'pending' : 'stale');
        } else {
          results.add(status);
        }
      }
      return {
        result: results.size === 1 ? [...results][0] : 'mixed',
      } as const;
    });
  }

  private async apply(
    tx: Transaction,
    change: typeof pendingBilling.$inferSelect,
  ) {
    const { userId, active, eventAt, purchasedAt } = change;
    const [profile] = await tx
      .select()
      .from(profiles)
      .where(eq(profiles.id, userId))
      .for('update');
    if (!profile) return 'missing' as const;
    if (profile.billingEvent === null || profile.billingEvent < eventAt) {
      await tx
        .update(profiles)
        .set({
          tier: active ? 'pro' : 'free',
          proSince: active ? (profile.proSince ?? purchasedAt) : null,
          billingEvent: eventAt,
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, userId));
      return 'applied' as const;
    }
    return 'stale' as const;
  }

  @Cron('*/10 * * * *')
  async reconcile() {
    if (process.env.JOBS_ENABLED !== 'true') return;
    const db = this.database.db;
    const pending = await db
      .select({ change: pendingBilling })
      .from(pendingBilling)
      .innerJoin(profiles, eq(profiles.id, pendingBilling.userId))
      .limit(100);
    for (const { change } of pending)
      await db.transaction(async (tx) => {
        if ((await this.apply(tx, change)) !== 'missing')
          await tx
            .delete(pendingBilling)
            .where(
              and(
                eq(pendingBilling.userId, change.userId),
                eq(pendingBilling.eventAt, change.eventAt),
              ),
            );
      });
  }
}
