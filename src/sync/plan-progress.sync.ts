import { BadRequestException, ConflictException } from '@nestjs/common';
import { and, count, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Transaction } from '../database/database.service.js';
import { completions, enrollments, plans } from '../database/schema.js';
import { optionalDate } from './annotations.sync.js';
import { page } from './page.js';
import type { Cursor, Item } from './sync.schemas.js';

const ACTIVE_PLAN_LIMIT = 50;

const enrollmentFields = {
  id: enrollments.id,
  user_id: enrollments.userId,
  plan_id: enrollments.planId,
  status: enrollments.status,
  current_day: enrollments.currentDay,
  started_at: enrollments.startedAt,
  completed_at: enrollments.completedAt,
  created_at: enrollments.createdAt,
  updated_at: enrollments.updatedAt,
};

export async function syncEnrollments(
  tx: Transaction,
  userId: string,
  items: Item<'plan-enrollments'>[],
  cursor: Cursor,
) {
  const saved: unknown[] = [];
  if (items.length) {
    await assertValidPlans(tx, userId, items);
    const previous = await tx
      .select()
      .from(enrollments)
      .where(eq(enrollments.userId, userId));
    const existing = new Map(previous.map((e) => [e.planId, e]));
    const rows = items.map((v) =>
      mergeEnrollment(userId, v, existing.get(v.plan_id)),
    );
    const result = await tx
      .insert(enrollments)
      .values(rows)
      .onConflictDoUpdate({
        target: [enrollments.userId, enrollments.planId],
        set: {
          status: sql`excluded.status`,
          startedAt: sql`excluded.started_at`,
          completedAt: sql`excluded.completed_at`,
          currentDay: sql`excluded.current_day`,
          updatedAt: sql`clock_timestamp()`,
        },
      })
      .returning(enrollmentFields);
    saved.push(...result);
    const [active] = await tx
      .select({ n: count() })
      .from(enrollments)
      .where(
        and(eq(enrollments.userId, userId), eq(enrollments.status, 'active')),
      );
    if (active.n > ACTIVE_PLAN_LIMIT)
      throw new ConflictException('ACTIVE_PLAN_LIMIT');
  }
  return page(tx, userId, enrollments, enrollmentFields, saved, cursor);
}

/** Every plan must be visible to the user and the current day inside it. */
async function assertValidPlans(
  tx: Transaction,
  userId: string,
  items: Item<'plan-enrollments'>[],
) {
  const visible = await tx
    .select({ id: plans.id, total: plans.totalDays })
    .from(plans)
    .where(
      and(
        inArray(
          plans.id,
          items.map((v) => v.plan_id),
        ),
        or(isNull(plans.ownerId), eq(plans.ownerId, userId)),
      ),
    )
    .for('share');
  const totals = new Map(visible.map((r) => [r.id, r.total]));
  if (
    visible.length !== items.length ||
    items.some((v) => v.current_day > (totals.get(v.plan_id) ?? -1) + 1)
  )
    throw new BadRequestException('Invalid plan');
}

/**
 * An archived enrollment stays archived unless explicitly restarted, and the
 * start date keeps the earliest value.
 */
function mergeEnrollment(
  userId: string,
  v: Item<'plan-enrollments'>,
  old?: typeof enrollments.$inferSelect,
) {
  const restart = v.restart && old?.status === 'archived' && v.id === old.id;
  const status = old?.status === 'archived' && !restart ? 'archived' : v.status;
  const start = new Date(v.started_at);
  return {
    userId,
    id: old?.id ?? v.id,
    planId: v.plan_id,
    status,
    startedAt: old && !restart && old.startedAt < start ? old.startedAt : start,
    currentDay: v.current_day,
    createdAt: optionalDate(v.created_at),
    completedAt: status === 'completed' ? optionalDate(v.completed_at) : null,
    updatedAt: sql`clock_timestamp()`,
  };
}

export async function syncCompletions(
  tx: Transaction,
  userId: string,
  items: Item<'plan-completions'>[],
) {
  if (items.length) {
    const allowed = await tx
      .select({ id: enrollments.id, total: plans.totalDays })
      .from(enrollments)
      .innerJoin(plans, eq(plans.id, enrollments.planId))
      .where(
        and(
          eq(enrollments.userId, userId),
          inArray(
            enrollments.id,
            items.map((v) => v.user_plan_id),
          ),
        ),
      );
    const totals = new Map(allowed.map((r) => [r.id, r.total]));
    if (items.some((v) => v.day > (totals.get(v.user_plan_id) ?? 0)))
      throw new BadRequestException('Invalid completion');
    await tx
      .insert(completions)
      .values(
        items.map((v) => ({
          userId,
          enrollment: v.user_plan_id,
          day: v.day,
        })),
      )
      .onConflictDoNothing();
  }
  return {
    rows: await tx
      .select({
        user_plan_id: completions.enrollment,
        day: completions.day,
        completed_at: completions.completedAt,
      })
      .from(completions)
      .where(eq(completions.userId, userId)),
  };
}
