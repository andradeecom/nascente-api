import { generateKeyPairSync, sign } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { user, account } from '../src/database/schema.js';
import { apiFixture } from './api.fixture.js';
import { validateEnvironment } from '../src/config.js';

describe('native ID token sign-in', () => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const id = crypto.randomUUID();
  const email = id + '@example.test';
  const providers = [
    {
      provider: 'apple',
      iss: 'https://appleid.apple.com',
      aud: 'com.example.app',
      url: 'https://appleid.apple.com/auth/keys',
    },
    {
      provider: 'google',
      iss: 'https://accounts.google.com',
      aud: 'web.example',
      url: 'https://www.googleapis.com/oauth2/v3/certs',
    },
  ];
  beforeAll(async () => {
    process.env.APPLE_BUNDLE_ID = 'com.example.app';
    delete process.env.APPLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_ID = 'ios.example, web.example';
    const db = drizzle(process.env.TEST_DATABASE_URL!);
    try {
      await db
        .insert(user)
        .values({ id, email, emailVerified: true, name: 'Native' });
      await db.insert(account).values(
        providers.map(({ provider }) => ({
          id: crypto.randomUUID(),
          userId: id,
          providerId: provider,
          accountId: id + '-' + provider,
        })),
      );
    } finally {
      await db.$client.end();
    }
  });
  const { http } = apiFixture({ closedSignup: true });
  it('starts without OAuth client secrets', () => {
    expect(() => validateEnvironment(process.env)).not.toThrow();
  });
  it('requires a native ID token instead of starting browser OAuth', async () => {
    await http()
      .post('/v1/auth/sign-in/social')
      .send({ provider: 'apple' })
      .expect(400);
  });
  it.each(providers)(
    'authenticates a migrated $provider identity with provider keys alone',
    async ({ provider, iss, aud, url }) => {
      const jwk = {
        ...keys.publicKey.export({ format: 'jwk' }),
        kid: 'fixture',
        alg: 'RS256',
        use: 'sig',
      };
      vi.stubGlobal('fetch', async (input: Request | string | URL) => {
        expect(input instanceof Request ? input.url : String(input)).toBe(url);
        return Response.json({ keys: [jwk] });
      });
      function login(
        overrides: Record<string, unknown> = {},
        signingKey = keys.privateKey,
      ) {
        const now = Math.floor(Date.now() / 1000);
        const encoded = (data: object) =>
          Buffer.from(JSON.stringify(data)).toString('base64url');
        const payload =
          encoded({ alg: 'RS256', kid: 'fixture' }) +
          '.' +
          encoded({
            iss,
            aud,
            iat: now,
            exp: now + 300,
            sub: id + '-' + provider,
            email: provider + id + '@example.test',
            email_verified: true,
            name: 'Native',
            ...overrides,
          });
        const token =
          payload +
          '.' +
          sign('RSA-SHA256', Buffer.from(payload), signingKey).toString(
            'base64url',
          );
        return http()
          .post('/v1/auth/sign-in/social')
          .send({ provider, idToken: { token } });
      }
      const result = await login().expect(200);
      expect(result.body.user.id).toBe(id);
      expect(result.headers['set-cookie']).toBeDefined();
      await login({
        sub: crypto.randomUUID(),
        email: crypto.randomUUID() + '@example.test',
      }).expect(401);
      await login({ aud: 'different-app' }).expect(401);
      await login({ iss: 'https://unrelated.example' }).expect(401);
      await login({ exp: 1 }).expect(401);
      const unrelated = generateKeyPairSync('rsa', { modulusLength: 2048 });
      await login({}, unrelated.privateKey).expect(401);
    },
  );
});
