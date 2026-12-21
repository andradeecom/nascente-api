import { apiFixture } from './api.fixture.js';

describe('client IP behind two trusted proxies', () => {
  beforeAll(() => {
    vi.stubEnv('TRUST_PROXY_HOPS', undefined);
    vi.stubEnv('TRUSTED_PROXY_IPS', '127.0.0.1,::1,192.0.2.0/24');
  });
  afterAll(() => vi.unstubAllEnvs());
  const { http } = apiFixture();

  it('shares a limit across edge servers and separates different clients', async () => {
    const remaining = async (chain: string) => {
      const response = await http()
        .get('/v1/auth/get-session')
        .set('X-Forwarded-For', chain)
        .expect(200);
      return Number(response.headers['ratelimit-remaining']);
    };
    const first = await remaining('203.0.113.1, 198.51.100.1, 192.0.2.1');
    expect(await remaining('203.0.113.2, 198.51.100.1, 192.0.2.2')).toBe(
      first - 1,
    );
    expect(await remaining('198.51.100.2, 192.0.2.2')).toBe(first);
  });
});

describe.each([
  ['127.0.0.1,::1,192.0.2.0/24', '198.51.100.10'],
  ['192.0.2.0/24', '127.0.0.1'],
])('authentication with trusted proxies %s', (trusted, expected) => {
  beforeAll(() => {
    vi.stubEnv('TRUST_PROXY_HOPS', undefined);
    vi.stubEnv('TRUSTED_PROXY_IPS', trusted);
  });
  afterAll(() => vi.unstubAllEnvs());
  const { http } = apiFixture();

  it('records the client IP without trusting caller-supplied headers', async () => {
    const signup = await http()
      .post('/v1/auth/sign-up/email')
      .set('X-Forwarded-For', '203.0.113.42, 198.51.100.10, 192.0.2.7')
      .set('CF-Connecting-IP', '203.0.113.42')
      .set('X-Nascente-Client-IP', '203.0.113.42')
      .send({
        name: 'Tester',
        email: crypto.randomUUID() + '@example.test',
        password: 'testing-only',
      })
      .expect(200);
    const session = await http()
      .get('/v1/auth/get-session')
      .set('X-Forwarded-For', '203.0.113.99, 198.51.100.10, 192.0.2.9')
      .set('Cookie', signup.headers['set-cookie'])
      .expect(200);
    expect(Number(session.headers['ratelimit-remaining'])).toBe(
      Number(signup.headers['ratelimit-remaining']) - 1,
    );
    expect(session.body.session.ipAddress).toBe(expected);
  });
});
