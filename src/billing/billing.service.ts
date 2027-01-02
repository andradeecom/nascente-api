import { Injectable, UnauthorizedException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, eq, lt } from 'drizzle-orm';
import {
  DatabaseService,
  type Transaction,
} from '../database/database.service.js';
import { events, pendingBilling, profiles } from '../database/schema.js';
import type { WebhookEvent } from './billing.schemas.js';
import { RevenueCatClient } from './revenuecat.client.js';
import {
  affectedUserIds,
  ignoreReason,
  isGrant,
  isSandboxInProduction,
} from './webhook-event.js';

/** A subscription state to write onto one profile. */
type Change = typeof pendingBilling.$inferSelect;

function ignored(reason: string) {
  return { result: 'ignored', reason } as const;
}

@Injectable()
export class BillingService {
  constructor(
    private database: DatabaseService,
    private revenueCat: RevenueCatClient,
  ) {}

  /** Re-reads the user's subscription from RevenueCat and returns the result. */
  async refreshSubscription(id: string) {
    const db = this.database.db;
    const [before] = await db
      .select({ stamp: profiles.billingEvent })
      .from(profiles)
      .where(eq(profiles.id, id));
    if (!before) throw new UnauthorizedException();
    // Never hold a row lock during the network call. A concurrent webhook wins.
    const change = await this.revenueCat.verifiedPeriod(id);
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

  /** Processes one webhook event, at most once per event id. */
  async accept(e: WebhookEvent) {
    const reason = ignoreReason(e);
    if (reason) return ignored(reason);
    const ids = affectedUserIds(e);
    if (!ids.length) return ignored('INVALID_USER_ID');

    const db = this.database.db;
    const [processed] = await db
      .select()
      .from(events)
      .where(eq(events.id, e.id));
    if (processed) return { result: 'duplicate' } as const;

    // Looked up before the transaction, so no lock is held during network calls.
    const changes = await Promise.all(
      ids.map((userId) => this.toChange(e, userId)),
    );
    return db.transaction(async (tx) => {
      if (isSandboxInProduction(e)) {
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
        results.add(
          status === 'missing' ? await this.queue(tx, change) : status,
        );
      }
      return {
        result: results.size === 1 ? [...results][0] : 'mixed',
      } as const;
    });
  }

  /** Applies purchases that arrived before their account existed. */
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

  private async toChange(e: WebhookEvent, userId: string): Promise<Change> {
    const transfer = e.type === 'TRANSFER';
    return {
      userId,
      transferredOut: transfer && !!e.transferred_from?.includes(userId),
      eventAt: e.event_timestamp_ms,
      purchasedAt: new Date(e.purchased_at_ms ?? e.event_timestamp_ms),
      // Transfers and events without entitlements don't say who has Pro: ask.
      active:
        transfer || !e.entitlement_ids?.length
          ? await this.revenueCat.hasActivePro(userId)
          : isGrant(e),
    };
  }

  /** Keeps the newest change for a user who has no profile yet. */
  private async queue(tx: Transaction, change: Change) {
    const [queued] = await tx
      .insert(pendingBilling)
      .values(change)
      .onConflictDoUpdate({
        target: pendingBilling.userId,
        set: change,
        setWhere: lt(pendingBilling.eventAt, change.eventAt),
      })
      .returning({ userId: pendingBilling.userId });
    return queued ? 'pending' : 'stale';
  }

  private async apply(
    tx: Transaction,
    change: Change,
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
}
