import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, eq, lt, notExists, or, sql } from 'drizzle-orm';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { DatabaseService } from '../database/database.service.js';
import { optouts, profiles, sends, user } from '../database/schema.js';
import { language, send } from '../email/mail.js';
import { COPY } from './research-copy.js';

function sign(id: string) {
  const key = process.env.RESEARCH_EMAIL_UNSUB_SECRET;
  if (!key) throw new ServiceUnavailableException();
  return createHmac('sha256', key).update(id).digest('base64url');
}

function emailText(
  recipient: { id: string; name: string; locale: string },
  kind: 'free' | 'pro',
  unsubscribeUrl: string,
) {
  const copy = COPY[language(recipient.locale)];
  const item = copy[kind];
  return {
    subject: item.subject,
    text: [
      item.greeting(recipient.name.split(' ')[0]),
      ...item.intro,
      ...item.questions.map((q) => q.title + ' ' + q.hint),
      ...item.outro,
      item.signOff,
      copy.common.author,
      copy.common.unsubscribeNote,
      copy.common.unsubscribe,
      unsubscribeUrl,
    ].join('\n\n'),
  };
}

/** Who may receive a research email: once per tier, never after opting out. */
function eligibility(db: DatabaseService['db']) {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86400000);
  return and(
    eq(user.emailVerified, true),
    or(
      and(eq(profiles.tier, 'free'), lt(user.createdAt, daysAgo(3))),
      and(
        eq(profiles.tier, 'pro'),
        lt(
          sql<string>`coalesce(${profiles.proSince},${profiles.updatedAt})`,
          daysAgo(7).toISOString(),
        ),
      ),
    ),
    notExists(db.select().from(optouts).where(eq(optouts.userId, user.id))),
    notExists(
      db
        .select()
        .from(sends)
        .where(and(eq(sends.userId, user.id), eq(sends.kind, profiles.tier))),
    ),
  );
}

@Injectable()
export class ResearchService {
  constructor(private database: DatabaseService) {}

  verifySignature(id: string, signature: string) {
    if (
      !z.uuid().safeParse(id).success ||
      typeof signature !== 'string' ||
      Buffer.byteLength(signature) !== 43 ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(id)))
    )
      throw new BadRequestException();
  }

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

  @Cron('0 12 * * *', { timeZone: 'UTC' })
  async sendEmails() {
    if (process.env.RESEARCH_EMAILS_ENABLED !== 'true') return;
    await this.database.withAdvisoryLock(103, async () => {
      const db = this.database.db;
      const eligible = eligibility(db);
      const candidates = await db
        .select({ id: user.id })
        .from(user)
        .innerJoin(profiles, eq(user.id, profiles.id))
        .where(eligible)
        .orderBy(user.createdAt)
        .limit(Number(process.env.RESEARCH_EMAILS_MAX_PER_RUN || 50));
      for (const candidate of candidates) await this.sendTo(candidate.id);
    });
  }

  private async sendTo(userId: string) {
    const db = this.database.db;
    // Checked again right before sending: the user may have opted out meanwhile.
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
      .where(and(eq(user.id, userId), eligibility(db)));
    if (!row) return;
    const url =
      process.env.BETTER_AUTH_URL +
      '/v1/research/unsubscribe?u=' +
      row.id +
      '&s=' +
      sign(row.id);
    const { subject, text } = emailText(row, row.kind, url);
    try {
      await send(
        row.email,
        subject,
        text,
        'research-' + row.kind + '-' + row.id,
        url,
      );
      await db
        .insert(sends)
        .values({ userId: row.id, kind: row.kind })
        .onConflictDoNothing();
    } catch {
      console.warn('Research delivery deferred');
    }
  }
}
