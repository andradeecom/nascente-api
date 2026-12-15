import { Injectable, HttpException, ForbiddenException } from '@nestjs/common';
import { and, eq, lte, sql } from 'drizzle-orm';
import { usage, planUsage, generations, profiles } from '../database/schema.js';
import {
  DatabaseService,
  type Database,
  type Transaction,
} from '../database/database.service.js';
import { currentCycleStart, cycleResetAt } from './prompts.js';
import { requirePro, type Principal } from '../auth/session.js';

@Injectable()
export class MeterService {
  constructor(private database: DatabaseService) {}

  async usage(user: Principal, db: Database | Transaction = this.database.db) {
    requirePro(user);
    const cycle = currentCycleStart(user.pro_since);
    const [spend] = await db
      .select()
      .from(usage)
      .where(and(eq(usage.userId, user.id), eq(usage.month, cycle)));
    const [plans] = await db
      .select()
      .from(planUsage)
      .where(and(eq(planUsage.userId, user.id), eq(planUsage.cycle, cycle)));
    return {
      cycle,
      resetAt: cycleResetAt(cycle, user.pro_since),
      calls: spend?.calls ?? 0,
      cost: Number(spend?.cost ?? 0),
      plans: plans?.count ?? 0,
      limit: 10,
      ceiling: 1.5,
    };
  }

  private reserve(user: Principal, isPlan: boolean, token: string) {
    return this.database.db.transaction(async (tx) => {
      const [profile] = await tx
        .select()
        .from(profiles)
        .where(eq(profiles.id, user.id))
        .for('update');
      if (profile?.tier !== 'pro') throw new ForbiddenException('PRO_REQUIRED');
      const expiresAt = new Date(Date.now() + 90000);
      const [reservation] = await tx
        .insert(generations)
        .values({ userId: user.id, token, expiresAt })
        .onConflictDoUpdate({
          target: generations.userId,
          set: { token, expiresAt },
          setWhere: lte(generations.expiresAt, new Date()),
        })
        .returning();
      if (!reservation) throw new HttpException('AI_IN_PROGRESS', 429);
      const current = await this.usage(
        { ...user, pro_since: profile.proSince },
        tx,
      );
      if (isPlan && current.plans >= current.limit)
        throw new HttpException(
          { error: 'AI_PLAN_LIMIT_REACHED', ...current },
          429,
        );
      if (current.cost >= current.ceiling)
        throw new HttpException(
          { error: 'COST_CEILING_REACHED', resetAt: current.resetAt },
          429,
        );
      return current.cycle;
    });
  }

  async run<T>(
    user: Principal,
    isPlan: boolean,
    work: (charge: (cost: number) => void) => Promise<T>,
  ) {
    const token = crypto.randomUUID();
    const userId = user.id;
    const cycle = await this.reserve(user, isPlan, token);
    let cost: number | undefined;
    let success = false;
    try {
      const value = await work((amount) => {
        cost = amount;
      });
      success = true;
      return value;
    } finally {
      await this.database.db.transaction(async (tx) => {
        const [held] = await tx
          .delete(generations)
          .where(
            and(eq(generations.userId, userId), eq(generations.token, token)),
          )
          .returning();
        if (!held || cost === undefined) return;
        await tx
          .insert(usage)
          .values({ userId, month: cycle, calls: 1, cost: String(cost) })
          .onConflictDoUpdate({
            target: [usage.userId, usage.month],
            set: {
              calls: sql`${usage.calls}+1`,
              cost: sql`${usage.cost}+${String(cost)}`,
              updatedAt: new Date(),
            },
          });
        if (isPlan && success)
          await tx
            .insert(planUsage)
            .values({ userId, cycle, count: 1 })
            .onConflictDoUpdate({
              target: [planUsage.userId, planUsage.cycle],
              set: { count: sql`${planUsage.count}+1`, updatedAt: new Date() },
            });
      });
    }
  }
}
