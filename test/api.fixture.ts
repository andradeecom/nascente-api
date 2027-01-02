import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { SyncService } from '../src/sync/sync.service.js';

export function apiFixture(options: { closedSignup?: boolean } = {}) {
  let app: NestExpressApplication;
  const secret = crypto.randomUUID();
  const http = () => request(app.getHttpServer());
  beforeAll(async () => {
    Object.assign(process.env, {
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      BETTER_AUTH_URL: 'http://localhost:3000',
      BETTER_AUTH_SECRET: crypto.randomUUID(),
      AUTH_ALLOW_SIGN_UP: options.closedSignup ? 'false' : 'true',
      REVENUECAT_WEBHOOK_SECRET: secret,
      REVENUECAT_API_KEY: 'fixture',
      R2_ENDPOINT: 'https://test.r2.cloudflarestorage.com',
      R2_BUCKET: 'test',
      R2_ACCESS_KEY_ID: 'fixture',
      R2_SECRET_ACCESS_KEY: 'fixture',
    });
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureApp(app);
    await app.init();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });
  afterAll(async () => {
    await app?.close();
  });
  function event(userId: string, type: string, time = Date.now()) {
    return {
      id: crypto.randomUUID(),
      app_user_id: userId,
      type,
      event_timestamp_ms: time,
      entitlement_ids: ['pro'],
    };
  }
  function deliver(payload: object) {
    return http()
      .post('/v1/webhooks/revenuecat')
      .set('Authorization', secret)
      .send({ event: payload });
  }
  async function signup(tier: 'free' | 'pro' = 'free') {
    const credentials = {
      email: crypto.randomUUID() + '@example.test',
      password: 'only-for-testing',
    };
    const response = await http()
      .post('/v1/auth/sign-up/email')
      .send({ ...credentials, name: 'Tester' })
      .expect(200);
    const id: string = response.body.user.id;
    const cookie = response.headers['set-cookie'];
    if (tier === 'pro')
      await deliver(event(id, 'INITIAL_PURCHASE', Date.now() - 10000)).expect(
        200,
      );
    return {
      credentials,
      id,
      cookie,
      subscription: () =>
        http().get('/v1/me/subscription').set('Cookie', cookie).expect(200),
      profile: () => http().get('/v1/me').set('Cookie', cookie),
      sync: (collection: string, changes: object[] = [], cursor?: unknown) =>
        http()
          .post('/v1/sync/' + collection)
          .set('Cookie', cookie)
          .send({ changes, cursor }),
    };
  }
  return {
    http,
    signup,
    event,
    deliver,
    syncService: () => app.get(SyncService),
  };
}
