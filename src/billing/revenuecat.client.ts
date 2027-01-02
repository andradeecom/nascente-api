import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { sandboxUserIds } from '../config.js';

const entitlementResponse = z.object({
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

/** Reads subscriber state from the RevenueCat REST API. */
@Injectable()
export class RevenueCatClient {
  /** Whether RevenueCat currently grants the user the Pro entitlement. */
  async hasActivePro(userId: string) {
    const { subscriber } = entitlementResponse.parse(await this.fetch(userId));
    const pro = subscriber.entitlements.pro;
    return (
      !!pro &&
      (!pro.expires_date ||
        Date.parse(pro.expires_date) > Date.now() ||
        Date.parse(pro.grace_period_expires_date ?? '') > Date.now())
    );
  }

  /**
   * The user's Pro period, cross-checked against the store subscription.
   * Null when there is nothing trustworthy to apply.
   */
  async verifiedPeriod(userId: string) {
    try {
      const { subscriber, request_date_ms } = subscriptionSnapshot.parse(
        await this.fetch(userId),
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
        !sandboxUserIds(process.env).includes(userId)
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
        userId,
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

  private async fetch(userId: string): Promise<unknown> {
    const key = process.env.REVENUECAT_API_KEY;
    if (!key)
      throw new ServiceUnavailableException(
        'Billing reconciliation unavailable',
      );
    const response = await fetch(
      'https://api.revenuecat.com/v1/subscribers/' + encodeURIComponent(userId),
      {
        headers: { Authorization: 'Bearer ' + key },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) throw new ServiceUnavailableException();
    return response.json();
  }
}
