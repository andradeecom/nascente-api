import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { AppModule } from '../src/app.module.js';
import { mountAuth } from '../src/auth/mount-auth.js';
import { DatabaseService } from '../src/database/database.service.js';
import { user } from '../src/database/schema.js';

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'email authentication (e2e)',
  () => {
    let app: NestExpressApplication;
    const email = `${randomUUID()}@example.test`;
    const password = 'local-test-password-123';

    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
      process.env.BETTER_AUTH_URL = 'http://localhost:3000';
      process.env.BETTER_AUTH_SECRET =
        'local-test-secret-not-for-production-12345';
      process.env.AUTH_ALLOW_SIGN_UP = 'true';
      const module = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = module.createNestApplication<NestExpressApplication>({
        bodyParser: false,
      });
      mountAuth(app);
      await app.init();
    });

    afterAll(async () => {
      if (app) {
        await app
          .get(DatabaseService)
          .db.delete(user)
          .where(eq(user.email, email));
        await app.close();
      }
      delete process.env.AUTH_ALLOW_SIGN_UP;
    });

    it('creates an account, signs in, retrieves and revokes a session', async () => {
      const server = app.getHttpServer();
      await request(server).get('/api/auth/ok').expect(404);
      const signup = await request(server)
        .post('/auth/sign-up/email')
        .send({ name: 'Test User', email, password })
        .expect(200);
      expect(signup.body.user.id).toMatch(/^[0-9a-f-]{36}$/);
      await request(server)
        .post('/auth/sign-in/email')
        .send({ email, password: 'wrong-password' })
        .expect(401);
      const signin = await request(server)
        .post('/auth/sign-in/email')
        .send({ email, password })
        .expect(200);
      const cookie = signin.headers['set-cookie'];
      expect(cookie).toBeDefined();
      const session = await request(server)
        .get('/auth/get-session')
        .set('Cookie', cookie)
        .expect(200);
      expect(session.body.user.email).toBe(email);
      await request(server)
        .post('/auth/sign-out')
        .set('Cookie', cookie)
        .expect(200);
      const revoked = await request(server)
        .get('/auth/get-session')
        .set('Cookie', cookie)
        .expect(200);
      expect(revoked.body).toBeNull();
    });

    it('disables signup unless explicitly enabled', async () => {
      delete process.env.AUTH_ALLOW_SIGN_UP;
      const module = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      const lockedApp = module.createNestApplication<NestExpressApplication>({
        bodyParser: false,
      });
      try {
        mountAuth(lockedApp);
        await lockedApp.init();
        await request(lockedApp.getHttpServer())
          .post('/auth/sign-up/email')
          .send({ name: 'Blocked', email: `blocked-${email}`, password })
          .expect(400);
      } finally {
        await lockedApp.close();
      }
    });
  },
);
