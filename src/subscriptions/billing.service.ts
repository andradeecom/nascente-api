import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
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

const timestamp = z.iso.datetime({ offset: true });
const period = z.object({
  purchase_date: timestamp,
  expires_date: timestamp,
  grace_period_expires_date: timestamp.nullish(),
});
const storeSubscription = period.extend({
  is_sandbox: z.boolean(),
  refunded_at: timestamp.nullable(),
});
const subscriptionSnapshot = z.object({
  request_date_ms: z.int().positive(),
  subscriber: z.object({
    entitlements: z.object({
      pro: period.extend({ product_identifier: z.string().min(1) }).optional(),
    }),
    subscriptions: z.record(z.string(), z.unknown()),
  }),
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

  private async lookup(id: string): Promise<unknown> {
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
    return response.json();
  }

  private async entitlement(id: string) {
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
      .parse(await this.lookup(id));
    const pro = subscriber.entitlements.pro;
    return (
      !!pro &&
      (!pro.expires_date ||
        Date.parse(pro.expires_date) > Date.now() ||
        Date.parse(pro.grace_period_expires_date ?? '') > Date.now())
    );
  }

  private async verifiedPeriod(id: string) {
    try {
      const { subscriber, request_date_ms } = subscriptionSnapshot.parse(
        await this.lookup(id),
      );
      const pro = subscriber.entitlements.pro;
      // Missing evidence can be temporary immediately after a purchase.
      if (!pro) return null;
      const row = storeSubscription.parse(
        subscriber.subscriptions[pro.product_identifier],
      );
      if (
        Date.parse(row.purchase_date) !== Date.parse(pro.purchase_date) ||
        Date.parse(row.expires_date) !== Date.parse(pro.expires_date)
      )
        throw new ServiceUnavailableException();
      if (
        row.is_sandbox &&
        process.env.NODE_ENV === 'production' &&
        !sandboxUserIds(process.env).includes(id)
      )
        return null;
      const end = row.refunded_at
        ? Date.parse(row.refunded_at)
        : Math.max(
            Date.parse(pro.expires_date),
            pro.grace_period_expires_date
              ? Date.parse(pro.grace_period_expires_date)
              : 0,
          );
      const active = !row.refunded_at && end > Date.now();
      // The lookup time is not a transaction version. A cached period must
      // never fence out a newer purchase webhook that is still in flight.
      return {
        observedAt: request_date_ms,
        transferredOut: false,
        userId: id,
        eventAt: active ? Date.parse(pro.purchase_date) : end,
        purchasedAt: new Date(pro.purchase_date),
        active,
      };
    } catch {
      throw new ServiceUnavailableException(
        'Billing reconciliation unavailable',
      );
    }
  }

  async refreshSubscription(id: string) {
    const db = this.database.db;
    const [before] = await db
      .select({ stamp: profiles.billingEvent })
      .from(profiles)
      .where(eq(profiles.id, id));
    if (!before) throw new UnauthorizedException();
    // Never hold a row lock during the network call. A concurrent webhook wins.
    const change = await this.verifiedPeriod(id);
    if (change)
      await db.transaction((tx) =>
        this.apply(tx, change, {
          stamp: before.stamp,
          observedAt: change.observedAt,
        }),
      );
    const [current] = await db
      .select({ tier: profiles.tier, pro_since: profiles.proSince })
      .from(profiles)
      .where(eq(profiles.id, id));
    if (!current) throw new UnauthorizedException();
    return current;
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
        transferredOut: transfer && !!e.transferred_from?.includes(userId),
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
    snapshot?: { stamp: number | null; observedAt: number },
  ) {
    const { userId, active, eventAt, purchasedAt } = change;
    const [profile] = await tx
      .select()
      .from(profiles)
      .where(eq(profiles.id, userId))
      .for('update');
    if (!profile) return 'missing' as const;
    if (snapshot && profile.billingEvent !== snapshot.stamp)
      return 'stale' as const;
    // A transfer back can restore the same paid period. Only a fresh, verified
    // active entitlement may recover it. Keep the existing webhook watermark.
    const restored =
      snapshot &&
      active &&
      profile.tier === 'free' &&
      profile.transferredOut &&
      profile.billingEvent !== null &&
      snapshot.observedAt > profile.billingEvent;
    if (
      profile.billingEvent === null ||
      profile.billingEvent < eventAt ||
      restored
    ) {
      await tx
        .update(profiles)
        .set({
          tier: active ? 'pro' : 'free',
          proSince: active ? (profile.proSince ?? purchasedAt) : null,
          transferredOut: !active && change.transferredOut,
          billingEvent: Math.max(profile.billingEvent ?? 0, eventAt),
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
