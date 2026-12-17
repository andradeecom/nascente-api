import setup from './database.setup.js';
import { apiFixture } from './api.fixture.js';
import { spawnSync } from 'node:child_process';
function run(
  data: unknown,
  mode = '--dry-run',
  url = process.env.TEST_DATABASE_URL!,
) {
  return spawnSync(process.execPath, ['scripts/import-snapshot.ts', mode], {
    input: JSON.stringify({ rows: [{ snapshot: data }] }),
    encoding: 'utf8',
    env: { NODE_ENV: 'test', TEST_DATABASE_URL: url },
  });
}

describe('recovery after import', () => {
  let dispose: () => Promise<void>;
  beforeAll(async () => {
    dispose = await setup();
    process.env.RESEND_API_KEY = 'fixture';
    process.env.AUTH_EMAIL_FROM = 'test@example.test';
  });
  afterAll(async () => {
    await dispose?.();
  });
  const { http } = apiFixture({ closedSignup: true });
  const id = crypto.randomUUID();
  const email = 'reader-1@example.test';
  const now = new Date().toISOString();
  const dates = { created_at: now, updated_at: now };
  const input = {
    version: 1,
    users: [
      {
        id,
        email,
        name: 'Reader 1',
        verified: true,
        locale: 'pt',
        blocked: false,
        ...dates,
      },
    ],
    identities: [
      {
        id: crypto.randomUUID(),
        user_id: id,
        provider: 'email',
        subject: id,
        ...dates,
      },
    ],
    profiles: [{ id, tier: 'pro', pro_since: now, ...dates }],
    reading_plans: [],
    reading_plan_days: [],
    user_reading_plans: [],
    user_reading_plan_completions: [],
    user_reading_progress: [
      { user_id: id, kind: 'chapter', value: '43:1', created_at: now },
    ],
    highlights: [],
    notes: [
      {
        id: crypto.randomUUID(),
        user_id: id,
        book_id: 43,
        chapter: 1,
        verse: 1,
        verse_end: null,
        translation: 'KJV',
        body: 'Masked note',
        ...dates,
        updated_at: '2026-01-02T00:00:00.123456Z',
        deleted_at: null,
      },
    ],
    bookmarks: [],
    ai_usage: [],
    ai_plan_usage: [],
    research_email_sends: [],
    research_email_optouts: [],
  };
  it('rejects unsafe targets, real email addresses and blocked accounts', () => {
    const unmasked = run({
      ...input,
      users: [{ ...input.users[0], email: 'real@example.com' }],
    });
    expect(unmasked.status).toBe(1);
    const unsafe = run(input, '--apply', 'postgresql://localhost/nascente_dev');
    expect(unsafe.status).toBe(1);
    expect(unsafe.stderr).toContain('Unsafe rehearsal target');
    const blocked = run({
      ...input,
      users: [{ ...input.users[0], blocked: true }],
    });
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).not.toContain(email);
  });
  it('rolls back a dry run and refuses partial data or drift', () => {
    const dry = run(input);
    expect(dry.status, dry.stderr).toBe(0);
    expect(JSON.parse(dry.stdout)).toMatchObject({
      mode: '--dry-run',
      counts: { user: 1, notes: 1 },
    });
    const orphan = run(
      {
        ...input,
        notes: [{ ...input.notes[0], user_id: crypto.randomUUID() }],
      },
      '--apply',
    );
    expect(orphan.status).toBe(1);
    const applied = run(input, '--apply');
    expect(applied.status, applied.stderr).toBe(0);
    expect(JSON.parse(applied.stdout)).toMatchObject({ existing: false });
    const repeat = run(input, '--apply');
    expect(JSON.parse(repeat.stdout)).toMatchObject({
      existing: true,
      counts: { user: 1, account: 1, notes: 1 },
    });
    const changed = run(
      { ...input, users: [{ ...input.users[0], name: 'Reader 2' }] },
      '--apply',
    );
    expect(changed.status).toBe(1);
  }, 15000);
  it('sets the first password once and exposes imported data through the API', async () => {
    const loaded = run(input, '--apply');
    expect(loaded.status, loaded.stderr).toBe(0);
    let token = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, options: RequestInit) => {
        if (typeof options.body !== 'string') throw new Error('Missing body');
        const message = JSON.parse(options.body) as { text: string };
        token =
          message.text.match(/reset-password\/([a-zA-Z0-9_-]+)/)?.[1] ?? '';
        return Response.json({ id: 'fixture' });
      }),
    );
    await http()
      .post('/v1/auth/request-password-reset')
      .send({ email, redirectTo: 'nascenteapp://reset-password' })
      .expect(200);
    expect(token).toBeTruthy();
    const password = crypto.randomUUID();
    const reset = () =>
      http()
        .post('/v1/auth/reset-password')
        .send({ token, newPassword: password });
    await reset().expect(200);
    await reset().expect(400);
    const login = await http()
      .post('/v1/auth/sign-in/email')
      .send({ email, password })
      .expect(200);
    const profile = await http()
      .get('/v1/me')
      .set('Cookie', login.headers['set-cookie'])
      .expect(200);
    expect(profile.body).toMatchObject({ id, tier: 'pro', email });
    const pull = (collection: string) =>
      http()
        .post('/v1/sync/' + collection)
        .set('Cookie', login.headers['set-cookie'])
        .send({ changes: [] })
        .expect(201);
    expect((await pull('reading-progress')).body.rows).toEqual([
      { kind: 'chapter', value: '43:1' },
    ]);
    expect((await pull('notes')).body.rows).toMatchObject([
      { body: 'Masked note', sync_time: '2026-01-02T00:00:00.123456Z' },
    ]);
  });
});
