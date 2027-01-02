import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, or } from 'drizzle-orm';
import { plans, days } from '../database/schema.js';
import { DatabaseService } from '../database/database.service.js';
import { validDays, type save } from './plans.schemas.js';
import type { z } from 'zod';

const catalog = {
  id: plans.id,
  owner_id: plans.ownerId,
  title: plans.title,
  slug: plans.slug,
  description: plans.description,
  lang: plans.lang,
  total_days: plans.totalDays,
  cadence: plans.cadence,
  is_ai_generated: plans.ai,
  created_at: plans.createdAt,
  updated_at: plans.updatedAt,
};

const reading = {
  id: days.id,
  day: days.day,
  plan_id: days.planId,
  sort_order: days.sort,
  ref_label: days.ref,
  book_id: days.bookId,
  chapter_start: days.start,
  chapter_end: days.end,
  created_at: days.createdAt,
};

function visible(id?: string) {
  return or(isNull(plans.ownerId), id ? eq(plans.ownerId, id) : undefined);
}

@Injectable()
export class PlansService {
  constructor(private database: DatabaseService) {}

  list(owner?: string) {
    return this.database.db
      .select(catalog)
      .from(plans)
      .where(visible(owner))
      .orderBy(plans.createdAt, plans.id);
  }

  async read(id: string, owner?: string) {
    const [plan] = await this.database.db
      .select(catalog)
      .from(plans)
      .where(and(eq(plans.id, id), visible(owner)));
    if (!plan) throw new NotFoundException();
    const readings = await this.database.db
      .select(reading)
      .from(days)
      .where(eq(days.planId, id))
      .orderBy(days.day, days.sort);
    return { ...plan, days: readings };
  }

  async save(ownerId: string, input: z.infer<typeof save>) {
    if (!validDays(input.days))
      throw new BadRequestException('Invalid readings');
    return this.database.db.transaction(async (tx) => {
      const [plan] = await tx
        .insert(plans)
        .values({
          ownerId,
          title: input.title,
          description: input.description,
          lang: input.locale,
          totalDays: input.days.length,
          ai: true,
        })
        .returning(catalog);
      const readings = await tx
        .insert(days)
        .values(
          input.days.map((d) => ({
            planId: plan.id,
            day: d.day,
            bookId: d.book_id,
            start: d.chapter_start,
            end: d.chapter_end,
            ref: d.ref_label,
          })),
        )
        .returning(reading);
      return { ...plan, days: readings };
    });
  }
}
