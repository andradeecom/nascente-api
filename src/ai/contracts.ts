import { z } from 'zod';
import { CHAPTER_COUNTS } from './prompts.js';

const locale = z.enum(['pt', 'es', 'en']);
const coordinate = z.int().min(0).max(200000);

export const study = z.strictObject({
  translationId: z.string().trim().min(1).max(64),
  bookId: coordinate,
  chapter: coordinate,
  verseStart: coordinate,
  verseEnd: coordinate,
  promptType: z.enum([
    'explain',
    'explain_simple',
    'chapter_summary',
    'devotional',
    'prayer_prompt',
  ]),
  passageText: z.string().trim().min(1).max(20000),
  reference: z.string().trim().max(128).optional(),
  locale,
});

export const plan = z.strictObject({
  topic: z.string().trim().min(1).max(200),
  days: z.int().min(3).max(40),
  locale,
});

const day = z.object({
  day: z.int().positive(),
  book_id: z.int().min(1).max(66),
  chapter_start: z.int().positive(),
  chapter_end: z.int().positive(),
});

export const preview = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(500),
  days: z.array(day).min(1).max(42),
});

// Keep provider constraints simple; preview and validDays enforce the full contract.
export const planGenerationSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    days: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          day: { type: 'integer' },
          book_id: { type: 'integer' },
          chapter_start: { type: 'integer' },
          chapter_end: { type: 'integer' },
        },
        required: ['day', 'book_id', 'chapter_start', 'chapter_end'],
      },
    },
  },
  required: ['title', 'description', 'days'],
};

export const save = preview.extend({
  locale,
  days: z
    .array(day.extend({ ref_label: z.string().trim().min(1).max(150) }))
    .min(1)
    .max(42),
});

export function validDays(days: z.infer<typeof day>[]) {
  return days.every(
    (d, i) =>
      d.day === i + 1 &&
      d.chapter_start <= d.chapter_end &&
      d.chapter_end <= CHAPTER_COUNTS[d.book_id - 1],
  );
}
