import {
  BadRequestException,
  ConflictException,
  Injectable,
  ForbiddenException,
} from '@nestjs/common';
import {
  eq,
  and,
  or,
  isNull,
  inArray,
  sql,
  count,
  type SQL,
} from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import {
  DatabaseService,
  type Transaction,
} from '../database/database.service.js';
import {
  notes,
  highlights,
  bookmarks,
  progress,
  plans,
  enrollments,
  completions,
  profiles,
} from '../database/schema.js';
import { parse } from '../common.js';
import { collections, envelope, requiresPro } from './contracts.js';

type Cursor = z.infer<typeof envelope>['cursor'];
type Enrollment = z.infer<(typeof collections)['plan-enrollments']['schema']>;
type Completion = z.infer<(typeof collections)['plan-completions']['schema']>;
type Collection =
  typeof notes | typeof highlights | typeof bookmarks | typeof enrollments;
const verseFields = (
  t: typeof notes | typeof highlights | typeof bookmarks,
) => ({
  id: t.id,
  user_id: t.userId,
  book_id: t.bookId,
  chapter: t.chapter,
  verse: t.verse,
  translation: t.translation,
  created_at: t.createdAt,
  updated_at: t.updatedAt,
  deleted_at: t.deletedAt,
});
const highlightFields = { ...verseFields(highlights), color: highlights.color };
const noteFields = {
  ...verseFields(notes),
  body: notes.body,
  verse_end: notes.verseEnd,
};
const bookmarkFields = verseFields(bookmarks);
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
const optionalDate = (s?: string | null) => (s ? new Date(s) : undefined);
function verseRow(
  userId: string,
  v: z.infer<typeof collections.bookmarks.schema>,
) {
  return {
    userId,
    bookId: v.book_id,
    chapter: v.chapter,
    verse: v.verse,
    translation: v.translation,
    createdAt: optionalDate(v.created_at),
    deletedAt: optionalDate(v.deleted_at) ?? null,
    updatedAt: sql`clock_timestamp()`,
  };
}
function conflict(
  t: typeof notes | typeof highlights | typeof bookmarks,
  extra: Record<string, SQL> = {},
) {
  return {
    target: [t.userId, t.bookId, t.chapter, t.verse],
    set: {
      translation: sql`excluded.translation`,
      deletedAt: sql`excluded.deleted_at`,
      updatedAt: sql`clock_timestamp()`,
      ...extra,
    },
  };
}

@Injectable()
export class SyncService {
  constructor(private database: DatabaseService) {}

  async sync(
    userId: string,
    key: keyof typeof collections,
    changes: unknown[],
    cursor: Cursor,
  ) {
    return this.database.db.transaction(async (tx) => {
      const [profile] = await tx
        .select({ tier: profiles.tier })
        .from(profiles)
        .where(eq(profiles.id, userId))
        .for('update');
      if (!profile || (requiresPro(key) && profile.tier !== 'pro'))
        throw new ForbiddenException();
      switch (key) {
        case 'reading-progress': {
          const items = parse(collections[key].schema.array(), changes);
          if (items.length)
            await tx
              .insert(progress)
              .values(items.map((v) => ({ ...v, userId })))
              .onConflictDoNothing();
          return {
            rows: await tx
              .select({ kind: progress.kind, value: progress.value })
              .from(progress)
              .where(eq(progress.userId, userId)),
          };
        }
        case 'plan-completions':
          return this.complete(
            tx,
            userId,
            parse(collections[key].schema.array(), changes),
          );
        case 'plan-enrollments':
          return this.enroll(
            tx,
            userId,
            parse(collections[key].schema.array(), changes),
            cursor,
          );
        case 'notes': {
          const items = parse(collections[key].schema.array(), changes);
          const saved = items.length
            ? await tx
                .insert(notes)
                .values(
                  items.map((v) => ({
                    ...verseRow(userId, v),
                    body: v.body,
                    verseEnd: v.verse_end,
                  })),
                )
                .onConflictDoUpdate(
                  conflict(notes, {
                    body: sql`excluded.body`,
                    verseEnd: sql`excluded.verse_end`,
                  }),
                )
                .returning(noteFields)
            : [];
          return this.page(tx, userId, notes, noteFields, saved, cursor);
        }
        case 'highlights': {
          const items = parse(collections[key].schema.array(), changes);
          const saved = items.length
            ? await tx
                .insert(highlights)
                .values(
                  items.map((v) => ({
                    ...verseRow(userId, v),
                    color: v.color,
                  })),
                )
                .onConflictDoUpdate(
                  conflict(highlights, { color: sql`excluded.color` }),
                )
                .returning(highlightFields)
            : [];
          return this.page(
            tx,
            userId,
            highlights,
            highlightFields,
            saved,
            cursor,
          );
        }
        case 'bookmarks': {
          const items = parse(collections[key].schema.array(), changes);
          const saved = items.length
            ? await tx
                .insert(bookmarks)
                .values(items.map((v) => verseRow(userId, v)))
                .onConflictDoUpdate(conflict(bookmarks))
                .returning(bookmarkFields)
            : [];
          return this.page(
            tx,
            userId,
            bookmarks,
            bookmarkFields,
            saved,
            cursor,
          );
        }
      }
    });
  }

  private async page(
    tx: Transaction,
    userId: string,
    t: Collection,
    fields: Record<string, AnyPgColumn>,
    saved: unknown[],
    cursor: Cursor,
  ) {
    // Preserve microseconds across page boundaries. JS Date would round this to milliseconds.
    const after = cursor
      ? sql`(${t.updatedAt},${t.id}) > (${cursor.time}::timestamptz,${cursor.id}::uuid)`
      : undefined;
    const rows = await tx
      .select({
        ...fields,
        id: t.id,
        sync_time: sql<string>`to_char(${t.updatedAt} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(t)
      .where(and(eq(t.userId, userId), after))
      .orderBy(t.updatedAt, t.id)
      .limit(1001);
    const page = rows.slice(0, 1000);
    const last = page.at(-1);
    return {
      saved,
      rows: page,
      hasMore: rows.length > 1000,
      cursor: last ? { id: last.id, time: last.sync_time } : (cursor ?? null),
    };
  }

  private async complete(tx: Transaction, userId: string, items: Completion[]) {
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

  private async enroll(
    tx: Transaction,
    userId: string,
    items: Enrollment[],
    cursor: Cursor,
  ) {
    const saved: unknown[] = [];
    if (items.length) {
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
      const previous = await tx
        .select()
        .from(enrollments)
        .where(eq(enrollments.userId, userId));
      const existing = new Map(previous.map((e) => [e.planId, e]));
      const rows = items.map((v) => {
        const old = existing.get(v.plan_id);
        const restart =
          v.restart && old?.status === 'archived' && v.id === old.id;
        const status =
          old?.status === 'archived' && !restart ? 'archived' : v.status;
        const start = new Date(v.started_at);
        return {
          userId,
          id: old?.id ?? v.id,
          planId: v.plan_id,
          status,
          startedAt:
            old && !restart && old.startedAt < start ? old.startedAt : start,
          currentDay: v.current_day,
          createdAt: optionalDate(v.created_at),
          completedAt:
            status === 'completed' ? optionalDate(v.completed_at) : null,
          updatedAt: sql`clock_timestamp()`,
        };
      });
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
      if (active.n > 50) throw new ConflictException('ACTIVE_PLAN_LIMIT');
    }
    return this.page(tx, userId, enrollments, enrollmentFields, saved, cursor);
  }
}
