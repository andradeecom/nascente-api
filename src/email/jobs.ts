import {
  Controller,
  ForbiddenException,
  Header,
  Headers,
  Redirect,
  Res,
  Get,
  Post,
  Query,
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
  HttpCode,
} from '@nestjs/common';
import type { Response } from 'express';
import { Cron } from '@nestjs/schedule';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  and,
  eq,
  lt,
  or,
  gte,
  isNotNull,
  exists,
  notExists,
  sql,
} from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import {
  user,
  profiles,
  bookmarks,
  notes,
  highlights,
  optouts,
  sends,
  plans,
  enrollments,
  completions,
} from '../database/schema.js';
import { DatabaseService } from '../database/database.service.js';
import { Storage } from '../accounts/storage.js';
import { send, language } from './mail.js';
import { COPY } from './research-copy.js';

function sign(id: string) {
  const key = process.env.RESEARCH_EMAIL_UNSUB_SECRET;
  if (!key) throw new ServiceUnavailableException();
  return createHmac('sha256', key).update(id).digest('base64url');
}

@Injectable()
export class Jobs {
  constructor(
    private database: DatabaseService,
    private storage: Storage,
  ) {}
  async optOut(id: string) {
    const db = this.database.db;
    const [profile] = await db
      .select({ id: profiles.id })
      .from(profiles)
      .where(eq(profiles.id, id));
    if (profile)
      await db.insert(optouts).values({ userId: id }).onConflictDoNothing();
    return { unsubscribed: true };
  }
  private async locked(key: number, work: () => Promise<void>) {
    const client = await this.database.pool.connect();
    try {
      const lock = await drizzle(client).execute<{ ok: boolean }>(
        sql`select pg_try_advisory_lock(${key}) as ok`,
      );
      if (lock.rows[0].ok) await work();
    } finally {
      client.release(true);
    }
  }
  @Cron('30 3 * * *', { timeZone: 'UTC' })
  async purge() {
    if (process.env.JOBS_ENABLED !== 'true') return;
    await this.locked(101, async () => {
      const db = this.database.db;
      const expired = new Date(Date.now() - 90 * 86400000);
      for (const t of [notes, bookmarks, highlights])
        await db
          .delete(t)
          .where(and(lt(t.deletedAt, expired), lt(t.updatedAt, expired)));
      const cutoff = new Date(Date.now() - 30 * 86400000);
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
    });
  }
  @Cron('*/10 * * * *')
  async cleanup() {
    if (process.env.JOBS_ENABLED === 'true')
      await this.locked(102, () => this.storage.flush());
  }
  @Cron('0 12 * * *', { timeZone: 'UTC' })
  async research() {
    if (process.env.RESEARCH_EMAILS_ENABLED !== 'true') return;
    await this.locked(103, async () => {
      const db = this.database.db;
      const eligible = and(
        eq(user.emailVerified, true),
        or(
          and(
            eq(profiles.tier, 'free'),
            lt(user.createdAt, new Date(Date.now() - 3 * 86400000)),
          ),
          and(
            eq(profiles.tier, 'pro'),
            lt(
              sql<string>`coalesce(${profiles.proSince},${profiles.updatedAt})`,
              new Date(Date.now() - 7 * 86400000).toISOString(),
            ),
          ),
        ),
        notExists(db.select().from(optouts).where(eq(optouts.userId, user.id))),
        notExists(
          db
            .select()
            .from(sends)
            .where(
              and(eq(sends.userId, user.id), eq(sends.kind, profiles.tier)),
            ),
        ),
      );
      const candidates = await db
        .select({ id: user.id })
        .from(user)
        .innerJoin(profiles, eq(user.id, profiles.id))
        .where(eligible)
        .orderBy(user.createdAt)
        .limit(Number(process.env.RESEARCH_EMAILS_MAX_PER_RUN || 50));
      for (const candidate of candidates) {
        const [row] = await db
          .select({
            id: user.id,
            name: user.name,
            email: user.email,
            locale: profiles.locale,
            kind: profiles.tier,
          })
          .from(user)
          .innerJoin(profiles, eq(user.id, profiles.id))
          .where(and(eq(user.id, candidate.id), eligible));
        if (!row) continue;
        const kind = row.kind;
        const copy = COPY[language(row.locale)];
        const item = copy[kind];
        const url =
          process.env.BETTER_AUTH_URL +
          '/v1/research/unsubscribe?u=' +
          row.id +
          '&s=' +
          sign(row.id);
        const text = [
          item.greeting(row.name.split(' ')[0]),
          ...item.intro,
          ...item.questions.map((q) => q.title + ' ' + q.hint),
          ...item.outro,
          item.signOff,
          copy.common.author,
          copy.common.unsubscribeNote,
          copy.common.unsubscribe,
          url,
        ].join('\n\n');
        try {
          await send(
            row.email,
            item.subject,
            text,
            'research-' + kind + '-' + row.id,
            url,
          );
          await db
            .insert(sends)
            .values({ userId: row.id, kind })
            .onConflictDoNothing();
        } catch {
          console.warn('Research delivery deferred');
        }
      }
    });
  }
}

@Controller('v1/research')
export class ResearchController {
  constructor(private jobs: Jobs) {}
  // Mail scanners can follow the link. Only a POST records consent changes.
  @Get('unsubscribe')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  @Redirect()
  get(
    @Query('u') id: string,
    @Query('s') signature: string,
    @Headers('accept-language') locale?: string,
  ) {
    this.verify(id, signature);
    const query = new URLSearchParams({ u: id, s: signature });
    return {
      url:
        'https://nascente.app/' +
        language(locale) +
        '/unsubscribe?' +
        query.toString(),
    };
  }

  @Post('unsubscribe')
  @HttpCode(200)
  async unsubscribe(
    @Query('u') id: string,
    @Query('s') signature: string,
    @Headers('origin') origin: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.vary('Origin');
    // One-click mail clients can POST without a browser Origin.
    if (origin !== undefined) {
      if (
        origin !== 'https://nascente.app' &&
        origin !== 'https://www.nascente.app'
      )
        throw new ForbiddenException();
      response.setHeader('Access-Control-Allow-Origin', origin);
    }
    this.verify(id, signature);
    return this.jobs.optOut(id);
  }

  private verify(id: string, signature: string) {
    if (
      !z.uuid().safeParse(id).success ||
      typeof signature !== 'string' ||
      Buffer.byteLength(signature) !== 43 ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(id)))
    )
      throw new BadRequestException();
  }
}
