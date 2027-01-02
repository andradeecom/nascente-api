import { z } from 'zod';
import { CHAPTER_COUNTS } from '../common/bible.js';
import { locale } from '../common/locale.js';

const day = z.object({
  day: z.int().positive(),
  book_id: z.int().min(1).max(66),
  chapter_start: z.int().positive(),
  chapter_end: z.int().positive(),
});

/** A plan as the AI proposes it, before the user saves it. */
export const preview = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(500),
  days: z.array(day).min(1).max(42),
});

export const save = preview.extend({
  locale,
  days: z
    .array(day.extend({ ref_label: z.string().trim().min(1).max(150) }))
    .min(1)
    .max(42),
});

/** Days must be numbered in order and point at chapters that exist. */
export function validDays(days: z.infer<typeof day>[]) {
  return days.every(
    (d, i) =>
      d.day === i + 1 &&
      d.chapter_start <= d.chapter_end &&
      d.chapter_end <= CHAPTER_COUNTS[d.book_id - 1],
  );
}

const time = z.iso.datetime();

const plan = z.object({
  id: z.uuid(),
  owner_id: z.string().nullable(),
  slug: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  lang: z.string(),
  total_days: z.number(),
  is_ai_generated: z.boolean(),
  cadence: z.string(),
  created_at: time,
  updated_at: time,
});

export const catalog = z.array(plan);

export const detail = plan.extend({
  days: z.array(
    z.object({
      id: z.uuid(),
      plan_id: z.uuid(),
      day: z.number(),
      sort_order: z.number(),
      ref_label: z.string(),
      book_id: z.number().nullable(),
      chapter_start: z.number().nullable(),
      chapter_end: z.number().nullable(),
      created_at: time,
    }),
  ),
});
