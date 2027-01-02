import { and, eq, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Transaction } from '../database/database.service.js';
import type {
  bookmarks,
  enrollments,
  highlights,
  notes,
} from '../database/schema.js';
import type { Cursor } from './sync.schemas.js';

const PAGE_SIZE = 1000;

/** The user's rows changed after the cursor, oldest first, plus what was just saved. */
export async function page(
  tx: Transaction,
  userId: string,
  t: typeof notes | typeof highlights | typeof bookmarks | typeof enrollments,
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
    .limit(PAGE_SIZE + 1);
  const pageRows = rows.slice(0, PAGE_SIZE);
  const last = pageRows.at(-1);
  return {
    saved,
    rows: pageRows,
    hasMore: rows.length > PAGE_SIZE,
    cursor: last ? { id: last.id, time: last.sync_time } : (cursor ?? null),
  };
}
