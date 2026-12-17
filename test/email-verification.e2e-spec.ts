import { apiFixture } from './api.fixture.js';

describe('Unverified accounts', () => {
  beforeAll(() => {
    vi.stubEnv('RESEND_API_KEY', 'fixture');
    vi.stubEnv('AUTH_EMAIL_FROM', 'Nascente <auth@example.test>');
  });
  const { http } = apiFixture();
  it('only resends verification after a valid password and preserves the account', async () => {
    const mail: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      expect(url).toBe('https://api.resend.com/emails');
      if (typeof init.body !== 'string') throw new Error('Expected JSON');
      mail.push(JSON.parse(init.body).text);
      return new Response('{}');
    });
    const credentials = {
      email: crypto.randomUUID() + '@example.test',
      password: 'only-for-testing',
    };
    const signup = await http()
      .post('/v1/auth/sign-up/email')
      .send({ ...credentials, name: 'Tester' })
      .expect(200);
    expect(mail).toHaveLength(1);
    const login = (password = credentials.password) =>
      http()
        .post('/v1/auth/sign-in/email')
        .set('Accept-Language', 'es')
        .send({ ...credentials, password });
    await login('incorrect-password').expect(401);
    expect(mail).toHaveLength(1);
    await login().expect(403);
    expect(mail).toHaveLength(2);
    const url = new URL(
      mail[1].split('\n').find((line) => line.startsWith('http'))!,
    );
    const result = await http()
      .get(url.pathname + url.search)
      .expect(302);
    expect(result.headers.location).toContain(
      'nascenteapp://confirm-email?verified=true&locale=es',
    );
    const signedIn = await login().expect(200);
    expect(signedIn.body.user.id).toBe(signup.body.user.id);
  });
});
