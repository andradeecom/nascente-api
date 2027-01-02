function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
import { eq, like } from 'drizzle-orm';
import {
  optouts,
  bookmarks,
  usage as usageTable,
  planUsage,
  cleanup,
  pendingBilling,
  user,
  profiles,
} from '../src/database/schema.js';
import { BillingService } from '../src/billing/billing.service.js';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { DatabaseService } from '../src/database/database.service.js';
import { GeminiAdapter, GeminiFailure } from '../src/ai/gemini.adapter.js';
import { S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { MaintenanceService } from '../src/maintenance/maintenance.service.js';
import { ResearchService } from '../src/research/research.service.js';
import { createHmac } from 'node:crypto';

describe('application contracts', () => {
  let app: NestExpressApplication;
  let db: DatabaseService;
  const generate = vi.fn();

  const http = () => request(app.getHttpServer());
  async function signup() {
    const response = await http()
      .post('/v1/auth/sign-up/email')
      .send({
        name: 'Tester',
        email: crypto.randomUUID() + '@example.test',
        password: 'only-for-testing',
      })
      .expect(200);
    const id: string = response.body.user.id;

    return { id, cookie: response.headers['set-cookie'] };
  }
  const secret = crypto.randomUUID();
  function event(id: string, type: string, time: number) {
    return {
      id: crypto.randomUUID(),
      app_user_id: id,
      event_timestamp_ms: time,
      type,
      entitlement_ids: ['pro'],
    };
  }
  function webhook(payload: unknown) {
    return http()
      .post('/v1/webhooks/revenuecat')
      .set('Authorization', secret)
      .send({ event: payload })
      .expect(200);
  }
  async function pro() {
    const user = await signup();
    await webhook(event(user.id, 'INITIAL_PURCHASE', Date.now() - 10000));
    return user;
  }
  beforeAll(async () => {
    Object.assign(process.env, {
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      BETTER_AUTH_URL: 'http://localhost:3000',
      BETTER_AUTH_SECRET: crypto.randomUUID(),
      AUTH_ALLOW_SIGN_UP: 'true',
      REVENUECAT_WEBHOOK_SECRET: secret,
      RESEARCH_EMAIL_UNSUB_SECRET: secret,
      R2_ENDPOINT: 'https://test.r2.cloudflarestorage.com',
      R2_BUCKET: 'test',
      R2_ACCESS_KEY_ID: 'fixture',
      R2_SECRET_ACCESS_KEY: 'fixture',
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GeminiAdapter)
      .useValue({ provider: 'gemini', generate })
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureApp(app);
    await app.init();
    db = app.get(DatabaseService);
  });
  afterAll(async () => {
    await app?.close();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it('checks readiness, protects profiles and accepts only trusted, ordered grants', async () => {
    await http().get('/health/ready').expect(200);
    await http().get('/v1/me').expect(401);
    const { id, cookie } = await signup();
    await http()
      .patch('/v1/me')
      .set('Cookie', cookie)
      .send({ tier: 'pro' })
      .expect(400);
    await http()
      .patch('/v1/me')
      .set('Cookie', cookie)
      .send({ locale: 'es', name: 'Test' })
      .expect(200);
    await http()
      .post('/v1/sync/notes')
      .set('Cookie', cookie)
      .send({})
      .expect(201);
    await http().post('/v1/webhooks/revenuecat').send({}).expect(401);
    const grant = event(id, 'INITIAL_PURCHASE', Date.now());
    await webhook(grant);
    expect((await webhook(grant)).body.duplicate).toBe(true);
    await webhook(event(id, 'EXPIRATION', grant.event_timestamp_ms - 1));
    expect(
      (await http().get('/v1/me').set('Cookie', cookie).expect(200)).body,
    ).toMatchObject({ tier: 'pro', locale: 'es', name: 'Test' });
    await webhook(event(id, 'EXPIRATION', grant.event_timestamp_ms + 1));
    await http()
      .post('/v1/ai/generate')
      .set('Cookie', cookie)
      .send({})
      .expect(400);
    await http().get('/v1/ai/usage').set('Cookie', cookie).expect(403);
  });
  it('merges progress and keeps study changes and tombstones scoped to their owner', async () => {
    const a = await pro(),
      b = await pro();
    const sync = (name: string, body: object, cookie = a.cookie) =>
      http()
        .post('/v1/sync/' + name)
        .set('Cookie', cookie)
        .send(body);
    const progress = { kind: 'day', value: '2026-12-11' };
    expect(
      (
        await sync('reading-progress', {
          changes: [progress, progress],
        }).expect(201)
      ).body.rows,
    ).toEqual([progress]);
    await sync('reading-progress', {
      changes: [{ kind: 'chapter', value: '43:22' }],
    }).expect(400);
    await sync('reading-progress', {
      changes: [{ kind: 'day', value: 'free-form' }],
    }).expect(400);
    const note = {
      book_id: 43,
      chapter: 1,
      verse: 1,
      translation: 'WEB',
      body: 'private',
    };
    const { body } = await sync('notes', { changes: [note] }).expect(201);
    expect(body.rows).toHaveLength(1);
    expect((await sync('notes', {}, b.cookie)).body.rows).toHaveLength(0);
    await sync('notes', { changes: [{ ...note, user_id: b.id }] }).expect(400);
    expect(
      (await sync('notes', { cursor: body.cursor })).body.rows,
    ).toHaveLength(0);
    const deleted = await sync('notes', {
      cursor: body.cursor,
      changes: [{ ...note, deleted_at: new Date().toISOString() }],
    }).expect(201);
    expect(deleted.body.rows[0].deleted_at).toBeTruthy();
  });
  it('restricts private plans, enrollment and completion', async () => {
    const a = await pro(),
      b = await pro();
    const day = {
      day: 1,
      book_id: 43,
      chapter_start: 1,
      chapter_end: 1,
      ref_label: 'John 1',
    };
    const plan = await http()
      .post('/v1/plans')
      .set('Cookie', a.cookie)
      .send({
        title: 'Mine',
        description: 'Private',
        locale: 'en',
        days: [day],
      })
      .expect(201);
    const path = '/v1/plans/' + plan.body.id;
    await http().get(path).expect(404);
    await http().get(path).set('Cookie', b.cookie).expect(404);
    await http().get(path).set('Cookie', a.cookie).expect(200);
    const id = crypto.randomUUID();
    const changes = [
      {
        id,
        plan_id: plan.body.id,
        status: 'active',
        current_day: 1,
        started_at: new Date().toISOString(),
      },
    ];
    await http()
      .post('/v1/sync/plan-enrollments')
      .set('Cookie', b.cookie)
      .send({ changes })
      .expect(400);
    await http()
      .post('/v1/sync/plan-enrollments')
      .set('Cookie', a.cookie)
      .send({ changes })
      .expect(201);
    const replay = async (change: object) =>
      http()
        .post('/v1/sync/plan-enrollments')
        .set('Cookie', a.cookie)
        .send({ changes: [{ ...changes[0], ...change }] })
        .expect(201);
    await replay({ status: 'archived' });
    const stale = await replay({
      started_at: new Date(Date.now() + 5000).toISOString(),
    });
    expect(stale.body.saved[0]).toMatchObject({
      status: 'archived',
      started_at: changes[0].started_at,
    });
    expect((await replay({ restart: true })).body.saved[0].status).toBe(
      'active',
    );
    const done = { changes: [{ user_plan_id: id, day: 1 }] };
    await http()
      .post('/v1/sync/plan-completions')
      .set('Cookie', b.cookie)
      .send(done)
      .expect(400);
    await http()
      .post('/v1/sync/plan-completions')
      .set('Cookie', a.cookie)
      .send(done)
      .expect(201);
  });
  it('caches successful generations and serializes spending', async () => {
    const { cookie, id } = await pro();
    const payload = {
      translationId: 'WEB',
      bookId: 43,
      chapter: 1,
      verseStart: 1,
      verseEnd: 1,
      passageText: crypto.randomUUID(),
      promptType: 'explain',
      locale: 'en',
    };
    const run = () =>
      http().post('/v1/ai/generate').set('Cookie', cookie).send(payload);
    generate.mockResolvedValue({
      text: 'Answer',
      inputTokens: 100,
      outputTokens: 20,
      thoughtTokens: 40,
    });
    generate.mockRejectedValueOnce(new GeminiFailure('incomplete'));
    await run().expect(503);
    expect((await run().expect(201)).body.fromCache).toBe(false);
    expect((await run().expect(201)).body.fromCache).toBe(true);
    expect(generate).toHaveBeenCalledTimes(2);
    const usage = await http()
      .get('/v1/ai/usage')
      .set('Cookie', cookie)
      .expect(200);
    expect(usage.body.cost).toBeCloseTo(0.0006, 8);
    const gate = deferred<{
      text: string;
      inputTokens: number;
      outputTokens: number;
    }>();
    const started = deferred<void>();
    generate.mockImplementationOnce(() => {
      started.resolve();
      return gate.promise;
    });
    payload.passageText = crypto.randomUUID();
    const pending = run()
      .expect(201)
      .then((r) => r.body);
    await started.promise;
    try {
      await run().expect(429);
    } finally {
      gate.resolve({ text: 'Answer', inputTokens: 1, outputTokens: 1 });
    }
    await pending;
    await db.db
      .update(usageTable)
      .set({ cost: '1.5' })
      .where(eq(usageTable.userId, id));
    await run().expect(429);
  });
  it('uses private avatar URLs, removes files and revokes sessions on deletion', async () => {
    const { cookie } = await signup();
    const send = vi
      .spyOn(S3Client.prototype, 'send')
      .mockResolvedValue({} as never);
    const file = await sharp({
      create: { width: 10, height: 10, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    await http()
      .post('/v1/me/avatar')
      .set('Cookie', cookie)
      .attach('file', Buffer.from('bad'), 'bad.png')
      .expect(400);
    const response = await http()
      .post('/v1/me/avatar')
      .set('Cookie', cookie)
      .attach('file', file, 'test.png')
      .expect(201);
    expect(response.body.avatar_url).toContain('X-Amz-Signature');
    await http().delete('/v1/me').set('Cookie', cookie).expect(200);
    await http().get('/v1/me').set('Cookie', cookie).expect(401);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });
  it('validates research opt-outs and leaves email scheduling off by default', async () => {
    const { id } = await signup();
    const url = '/v1/research/unsubscribe?u=' + id + '&s=';
    const signed =
      url + createHmac('sha256', secret).update(id).digest('base64url');
    const rows = () =>
      db.db.select().from(optouts).where(eq(optouts.userId, id));
    await http()
      .get(signed)
      .set('Accept-Language', 'es-ES')
      .expect(302)
      .expect(
        'Location',
        'https://nascente.app/es/unsubscribe?' + signed.split('?')[1],
      );
    await http()
      .post(url + 'x')
      .set('Origin', 'https://www.nascente.app')
      .expect('Access-Control-Allow-Origin', 'https://www.nascente.app')
      .expect(400);
    const foreign = await http()
      .post(signed)
      .set('Origin', 'https://other.example')
      .expect(403);
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
    expect(await rows()).toHaveLength(0);
    await http()
      .post(signed)
      .set('Origin', 'https://nascente.app')
      .expect('Access-Control-Allow-Origin', 'https://nascente.app')
      .expect(200, { unsubscribed: true });
    await http().post(signed).expect(200, { unsubscribed: true });
    expect(await rows()).toHaveLength(1);
    await app.get(ResearchService).sendEmails();
  });

  it('accounts for valid plan previews and enforces the billing-cycle limit', async () => {
    const { cookie, id } = await pro();
    const run = () =>
      http()
        .post('/v1/ai/plans')
        .set('Cookie', cookie)
        .send({ topic: 'hope', locale: 'en', days: 3 });
    generate.mockResolvedValueOnce({
      text: '{}',
      inputTokens: 10,
      outputTokens: 20,
    });
    await run().expect(503);
    const days = [1, 2, 3].map((day) => ({
      day,
      book_id: 43,
      chapter_start: day,
      chapter_end: day,
    }));
    generate.mockResolvedValueOnce({
      text: JSON.stringify({ title: 'Hope', description: 'Test', days }),
      inputTokens: 50,
      outputTokens: 100,
      thoughtTokens: 60,
    });
    expect((await run().expect(201)).body.totalDays).toBe(3);
    const usage = (await http().get('/v1/ai/usage').set('Cookie', cookie)).body;
    expect(usage).toMatchObject({ plans: 1, calls: 2 });
    expect(usage.cost).toBeCloseTo(0.00144, 8);
    await db.db
      .update(planUsage)
      .set({ count: 10 })
      .where(eq(planUsage.userId, id));
    await run().expect(429);
  });
  it('pages timestamp ties and purges expired tombstones only', async () => {
    const { cookie, id } = await pro();
    const updatedAt = new Date(Date.now() - 94 * 86400000);
    await db.db.insert(bookmarks).values(
      Array.from({ length: 1001 }, (_, n) => ({
        userId: id,
        bookId: 43,
        chapter: 1 + Math.floor(n / 100),
        verse: 1 + (n % 100),
        translation: 'WEB',
        updatedAt,
        deletedAt: n === 0 ? updatedAt : null,
      })),
    );
    const first = await http()
      .post('/v1/sync/bookmarks')
      .set('Cookie', cookie)
      .send({})
      .expect(201);
    expect(first.body.hasMore).toBe(true);
    const last = await http()
      .post('/v1/sync/bookmarks')
      .set('Cookie', cookie)
      .send({ cursor: first.body.cursor })
      .expect(201);
    expect(last.body.rows).toHaveLength(1);
    vi.stubEnv('JOBS_ENABLED', 'true');
    try {
      await app.get(MaintenanceService).purge();
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await db.db.$count(bookmarks, eq(bookmarks.userId, id))).toBe(1000);
  });

  it('recovers abandoned avatar uploads without deleting a pending upload', async () => {
    const send = vi
      .spyOn(S3Client.prototype, 'send')
      .mockRejectedValueOnce(new Error('simulated outage'))
      .mockResolvedValue({} as never);
    const { id, cookie } = await signup();
    const image = await sharp({
      create: { width: 10, height: 10, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    await http()
      .post('/v1/me/avatar')
      .set('Cookie', cookie)
      .attach('file', image, 'test.png')
      .expect(503);
    vi.stubEnv('JOBS_ENABLED', 'true');
    try {
      await app.get(MaintenanceService).flushStorage();
      expect(send).toHaveBeenCalledTimes(1);
      await db.db
        .update(cleanup)
        .set({ createdAt: new Date(0) })
        .where(like(cleanup.key, 'avatars/' + id + '/%'));
      await app.get(MaintenanceService).flushStorage();
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('reconciles both identities on a transfer and deduplicates retries', async () => {
    const a = await pro(),
      b = await signup();
    const fetch = vi.fn((url: string) =>
      Promise.resolve(
        Response.json({
          subscriber: {
            entitlements: url.endsWith(b.id)
              ? { pro: { expires_date: null } }
              : {},
          },
        }),
      ),
    );
    vi.stubEnv('REVENUECAT_API_KEY', 'fixture');
    vi.stubGlobal('fetch', fetch);
    try {
      const transfer = {
        id: crypto.randomUUID(),
        type: 'TRANSFER',
        event_timestamp_ms: Date.now(),
        transferred_from: [a.id],
        transferred_to: [b.id],
      };
      await webhook(transfer);
      await webhook(transfer);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(
        (await http().get('/v1/me').set('Cookie', a.cookie)).body.tier,
      ).toBe('free');
      expect(
        (await http().get('/v1/me').set('Cookie', b.cookie)).body.tier,
      ).toBe('pro');
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('replays a purchase received before profile import', async () => {
    const id = crypto.randomUUID();
    await webhook(event(id, 'INITIAL_PURCHASE', Date.now()));
    expect(
      await db.db.$count(pendingBilling, eq(pendingBilling.userId, id)),
    ).toBe(1);
    await db.db
      .insert(user)
      .values({ id, email: id + '@example.test', name: 'Imported' });
    vi.stubEnv('JOBS_ENABLED', 'true');
    try {
      await app.get(BillingService).reconcile();
    } finally {
      vi.unstubAllEnvs();
    }
    expect(
      await db.db.$count(pendingBilling, eq(pendingBilling.userId, id)),
    ).toBe(0);
    const [profile] = await db.db
      .select()
      .from(profiles)
      .where(eq(profiles.id, id));
    expect(profile.tier).toBe('pro');
  });

  it('shares the research email budget across tiers and rechecks opt-outs before delivery', async () => {
    const ids = Array.from({ length: 3 }, () => crypto.randomUUID());
    const old = Date.now() - 20 * 86400000;
    await db.db.insert(user).values(
      ids.map((id, i) => ({
        id,
        name: 'Tester',
        email: id + '@example.test',
        emailVerified: true,
        createdAt: new Date(old + i * 1000),
      })),
    );
    await db.db
      .update(profiles)
      .set({ tier: 'pro', proSince: new Date(old) })
      .where(eq(profiles.id, ids[1]));
    const research = app.get(ResearchService);
    const send = vi.fn(async () => {
      await research.optOut(ids[1]);
      return Response.json({ id: 'local' });
    });
    vi.stubGlobal('fetch', send);
    vi.stubEnv('RESEARCH_EMAILS_MAX_PER_RUN', '2');
    vi.stubEnv('RESEARCH_EMAILS_ENABLED', 'true');
    vi.stubEnv('AUTH_EMAIL_FROM', 'noreply@example.test');
    vi.stubEnv('RESEND_API_KEY', 'fixture');
    try {
      await research.sendEmails();
      expect(send).toHaveBeenCalledTimes(1);
      await research.sendEmails();
      expect(send).toHaveBeenCalledTimes(2);
      await research.sendEmails();
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
