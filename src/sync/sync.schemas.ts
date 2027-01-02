import { z } from 'zod';
import { CHAPTER_COUNTS } from '../common/bible.js';

const timestamp = z.iso.datetime({ offset: true });

const verse = z
  .strictObject({
    book_id: z.int().min(1).max(66),
    chapter: z.int().min(1).max(150),
    verse: z.int().min(1).max(176),
    translation: z.string().min(1).max(64),
    created_at: timestamp.optional(),
    deleted_at: timestamp.nullish(),
  })
  .refine((v) => v.chapter <= CHAPTER_COUNTS[v.book_id - 1], {
    path: ['chapter'],
    message: 'Chapter outside this book',
  });

export const collections = {
  highlights: {
    schema: verse.safeExtend({
      color: z.enum(['yellow', 'green', 'blue', 'pink', 'purple', 'orange']),
    }),
  },
  notes: {
    schema: verse
      .safeExtend({
        body: z.string().max(50000),
        verse_end: z.int().min(1).max(176).nullish(),
      })
      .refine((v) => !v.verse_end || v.verse_end >= v.verse),
  },
  bookmarks: { schema: verse },
  'reading-progress': {
    schema: z.discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('day'),
        value: z.iso
          .date()
          .refine(
            (day) =>
              day >= '1900-01-01' &&
              day <= new Date(Date.now() + 86400000).toISOString().slice(0, 10),
          ),
      }),
      z.strictObject({
        kind: z.literal('chapter'),
        value: z
          .string()
          .regex(/^[1-9]\d?:[1-9]\d{0,2}$/)
          .refine((raw) => {
            const [book, chapter] = raw.split(':').map(Number);
            return chapter <= CHAPTER_COUNTS[book - 1];
          }),
      }),
    ]),
  },
  'plan-enrollments': {
    schema: z.strictObject({
      id: z.uuid(),
      plan_id: z.uuid(),
      current_day: z.int().positive(),
      status: z.enum(['active', 'archived', 'completed']),
      started_at: timestamp,
      restart: z.boolean().optional(),
      completed_at: timestamp.nullish(),
      created_at: timestamp.optional(),
    }),
  },
  'plan-completions': {
    schema: z.strictObject({ user_plan_id: z.uuid(), day: z.int().positive() }),
  },
};

export type CollectionName = keyof typeof collections;

export type Item<Name extends CollectionName> = z.infer<
  (typeof collections)[Name]['schema']
>;

export const names = z.enum(
  Object.keys(collections) as [CollectionName, ...CollectionName[]],
);

export function requiresPro(key: CollectionName) {
  return key === 'plan-enrollments' || key === 'plan-completions';
}

export const envelope = z.strictObject({
  changes: z.array(z.unknown()).max(500).default([]),
  cursor: z.object({ time: timestamp, id: z.uuid() }).optional(),
});

export type Cursor = z.infer<typeof envelope>['cursor'];

export const syncResult = z.object({
  rows: z.array(z.record(z.string(), z.unknown())),
  saved: z.array(z.record(z.string(), z.unknown())).optional(),
  hasMore: z.boolean().optional(),
  cursor: z.object({ time: z.iso.datetime(), id: z.uuid() }).nullish(),
});
