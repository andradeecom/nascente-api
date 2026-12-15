import { authMail } from './mail.js';
import { COPY } from './auth-copy.js';
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it.each(['en', 'es', 'pt'] as const)(
  'uses localized verification and reset links for %s',
  async (locale) => {
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('RESEND_API_KEY', 'test');
    vi.stubEnv('AUTH_EMAIL_FROM', 'dev@example.test');
    for (const kind of ['signup', 'recovery'] as const) {
      const url = 'https://example.test/v1/auth/' + kind;
      await authMail(kind)(
        { user: { email: 'test@example.test' }, url },
        new Request(url, { headers: { 'accept-language': locale } }),
      );
      const sent = JSON.parse(fetch.mock.lastCall![1].body);
      expect(sent.subject).toBe(COPY[locale][kind].subject);
      expect(sent.text).toContain(url);
    }
  },
);
