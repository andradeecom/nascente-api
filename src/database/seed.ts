import { hashPassword } from 'better-auth/crypto';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { seed } from 'drizzle-seed';
import { and, eq, isNull } from 'drizzle-orm';
import {
  user,
  account,
  progress,
  profiles,
  bookmarks,
  highlights,
  notes,
  days,
  plans,
  enrollments,
  completions,
} from './schema.js';

const environment = process.env.NODE_ENV ?? 'development';
const url = new URL(
  process.env.DATABASE_URL ??
    'postgresql://nascente:local-development-only@127.0.0.1:5432/nascente_dev',
);

if (
  environment !== 'development' ||
  !['postgres:', 'postgresql:'].includes(url.protocol) ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
  url.pathname !== '/nascente_dev' ||
  url.search
) {
  throw new Error(
    'Seed requires NODE_ENV=development and a local nascente_dev database without URL parameters',
  );
}

const pool = new pg.Pool({ connectionString: url.href });
try {
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder: './drizzle' });
  await db.transaction(async (tx) => {
    const today = new Date();
    const proId = '00000000-0000-4000-8000-000000000002';
    for (const tier of ['free', 'pro'] as const) {
      const userId =
        tier === 'free' ? '00000000-0000-4000-8000-000000000001' : proId;
      const email = tier + '@example.test';
      await tx
        .insert(user)
        .values({
          id: userId,
          email,
          name: 'Nascente ' + tier,
          emailVerified: true,
        })
        .onConflictDoNothing();
      const [identity] = await tx
        .select()
        .from(user)
        .where(eq(user.id, userId));
      if (identity?.email !== email) throw new Error('Seed identity collision');
      await tx
        .insert(account)
        .values({
          id: crypto.randomUUID(),
          accountId: userId,
          userId,
          providerId: 'credential',
          password: await hashPassword('Nascente-local-123!'),
        })
        .onConflictDoNothing();
      await tx
        .insert(progress)
        .values([
          { userId, kind: 'chapter', value: '43:1' },
          { userId, kind: 'day', value: today.toISOString().slice(0, 10) },
        ])
        .onConflictDoNothing();
    }
    await tx
      .update(profiles)
      .set({ tier: 'pro', proSince: new Date(Date.now() - 10 * 86400000) })
      .where(and(eq(profiles.id, proId), isNull(profiles.proSince)));
    const verse = {
      userId: proId,
      bookId: 43,
      chapter: 1,
      verse: 1,
      translation: 'BibliaLivre',
    };
    await tx
      .insert(highlights)
      .values({ ...verse, color: 'yellow' })
      .onConflictDoNothing();
    await tx
      .insert(notes)
      .values({ ...verse, body: 'Nota de desenvolvimento' })
      .onConflictDoNothing();
    await tx
      .insert(bookmarks)
      .values({ ...verse, verse: 2, deletedAt: today })
      .onConflictDoNothing();
    const [sample] = await tx
      .select({ id: highlights.id })
      .from(highlights)
      .where(
        and(
          eq(highlights.userId, proId),
          eq(highlights.bookId, 43),
          eq(highlights.chapter, 3),
        ),
      )
      .limit(1);
    if (!sample)
      await seed(tx, { highlights }, { seed: 43, count: 6 }).refine((f) => ({
        highlights: {
          columns: {
            userId: f.default({ defaultValue: proId }),
            bookId: f.default({ defaultValue: 43 }),
            chapter: f.default({ defaultValue: 3 }),
            verse: f.int({ minValue: 1, maxValue: 36, isUnique: true }),
            color: f.valuesFromArray({
              values: ['yellow', 'green', 'pink', 'blue', 'purple', 'orange'],
              isUnique: true,
            }),
            translation: f.default({ defaultValue: 'BibliaLivre' }),
            createdAt: f.default({ defaultValue: today }),
            updatedAt: f.default({ defaultValue: today }),
            deletedAt: f.default({ defaultValue: null }),
          },
        },
      }));
    for (const [slug, title, ownerId] of [
      ['seed-hope', 'Esperança', null],
      ['seed-private', 'Confiança', proId],
    ] as const) {
      await tx
        .insert(plans)
        .values({
          slug,
          title,
          ownerId,
          lang: 'pt',
          totalDays: 3,
          ai: !!ownerId,
        })
        .onConflictDoNothing();
      const [plan] = await tx.select().from(plans).where(eq(plans.slug, slug));
      if (plan.ownerId !== ownerId) throw new Error('Seed plan collision');
      await tx
        .insert(days)
        .values(
          [1, 2, 3].map((day) => ({
            planId: plan.id,
            day,
            ref: 'João ' + day,
            bookId: 43,
            start: day,
            end: day,
          })),
        )
        .onConflictDoNothing();
      if (ownerId) continue;
      await tx
        .insert(enrollments)
        .values({ userId: proId, planId: plan.id, currentDay: 2 })
        .onConflictDoNothing();
      const [entry] = await tx
        .select()
        .from(enrollments)
        .where(
          and(eq(enrollments.userId, proId), eq(enrollments.planId, plan.id)),
        );
      await tx
        .insert(completions)
        .values({ userId: proId, enrollment: entry.id, day: 1 })
        .onConflictDoNothing();
    }
  });
  console.info('Local development fixtures ready');
} finally {
  await pool.end();
}
