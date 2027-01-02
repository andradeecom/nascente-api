import { sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/database.service.js';
import { bookmarks, highlights, notes } from '../database/schema.js';
import { page } from './page.js';
import type { Cursor, Item } from './sync.schemas.js';

type Annotations = typeof notes | typeof highlights | typeof bookmarks;

const verseFields = (t: Annotations) => ({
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

export const optionalDate = (s?: string | null) =>
  s ? new Date(s) : undefined;

function verseRow(userId: string, v: Item<'bookmarks'>) {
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

/** One row per verse: the last write wins. */
function conflict(t: Annotations, extra: Record<string, SQL> = {}) {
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

export async function syncNotes(
  tx: Transaction,
  userId: string,
  items: Item<'notes'>[],
  cursor: Cursor,
) {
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
  return page(tx, userId, notes, noteFields, saved, cursor);
}

export async function syncHighlights(
  tx: Transaction,
  userId: string,
  items: Item<'highlights'>[],
  cursor: Cursor,
) {
  const saved = items.length
    ? await tx
        .insert(highlights)
        .values(items.map((v) => ({ ...verseRow(userId, v), color: v.color })))
        .onConflictDoUpdate(
          conflict(highlights, { color: sql`excluded.color` }),
        )
        .returning(highlightFields)
    : [];
  return page(tx, userId, highlights, highlightFields, saved, cursor);
}

export async function syncBookmarks(
  tx: Transaction,
  userId: string,
  items: Item<'bookmarks'>[],
  cursor: Cursor,
) {
  const saved = items.length
    ? await tx
        .insert(bookmarks)
        .values(items.map((v) => verseRow(userId, v)))
        .onConflictDoUpdate(conflict(bookmarks))
        .returning(bookmarkFields)
    : [];
  return page(tx, userId, bookmarks, bookmarkFields, saved, cursor);
}
