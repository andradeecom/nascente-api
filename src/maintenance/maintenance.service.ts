import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  and,
  eq,
  exists,
  gte,
  isNotNull,
  lt,
  notExists,
  or,
} from 'drizzle-orm';
import { DatabaseService } from '../database/database.service.js';
import {
  bookmarks,
  completions,
  enrollments,
  highlights,
  notes,
  plans,
} from '../database/schema.js';
import { StorageService } from '../storage/storage.service.js';

const daysAgo = (days: number) => new Date(Date.now() - days * 86400000);

/** Background cleanup jobs. Each runs on one instance at a time. */
@Injectable()
export class MaintenanceService {
  constructor(
    private database: DatabaseService,
    private storage: StorageService,
  ) {}

  /** Drops 90-day-old tombstones and unused AI plans. */
  @Cron('30 3 * * *', { timeZone: 'UTC' })
  async purge() {
    if (process.env.JOBS_ENABLED !== 'true') return;
    await this.database.withAdvisoryLock(101, async () => {
      await this.purgeTombstones();
      await this.purgeUnusedPlans();
    });
  }

  @Cron('*/10 * * * *')
  async flushStorage() {
    if (process.env.JOBS_ENABLED === 'true')
      await this.database.withAdvisoryLock(102, () => this.storage.flush());
  }

  private async purgeTombstones() {
    const expired = daysAgo(90);
    for (const t of [notes, bookmarks, highlights])
      await this.database.db
        .delete(t)
        .where(and(lt(t.deletedAt, expired), lt(t.updatedAt, expired)));
  }

  /** AI plans untouched for 30 days that no enrollment still needs. */
  private async purgeUnusedPlans() {
    const db = this.database.db;
    const cutoff = daysAgo(30);
    const recent = db
      .select()
      .from(completions)
      .where(
        and(
          eq(completions.enrollment, enrollments.id),
          gte(completions.completedAt, cutoff),
        ),
      );
    const retained = db
      .select()
      .from(enrollments)
      .where(
        and(
          eq(enrollments.planId, plans.id),
          or(
            eq(enrollments.status, 'active'),
            gte(enrollments.updatedAt, cutoff),
            exists(recent),
          ),
        ),
      );
    await db
      .delete(plans)
      .where(
        and(
          eq(plans.ai, true),
          isNotNull(plans.ownerId),
          lt(plans.updatedAt, cutoff),
          notExists(retained),
        ),
      );
  }
}
