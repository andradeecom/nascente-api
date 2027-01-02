import { z } from 'zod';
import { locale } from '../common/locale.js';
import { preview } from '../plans/plans.schemas.js';

const coordinate = z.int().min(0).max(200000);

// The field order is part of the cache key (see AiService): do not reorder.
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

export const planRequest = z.strictObject({
  topic: z.string().trim().min(1).max(200),
  days: z.int().min(3).max(40),
  locale,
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

export const generation = z.object({
  content: z.string(),
  fromCache: z.boolean(),
});

export const planPreview = preview.extend({ totalDays: z.number() });

export const usageSummary = z.object({
  cycle: z.string(),
  resetAt: z.string(),
  cost: z.number(),
  calls: z.number(),
  plans: z.number(),
  ceiling: z.number(),
  limit: z.number(),
});
