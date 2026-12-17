import { spawnSync } from 'node:child_process';
import pg from 'pg';
import setup from './database.setup.js';

describe('production migration CLI on disposable databases', () => {
  const env: NodeJS.ProcessEnv = {
    MIGRATION_MODE: 'test',
    SUPABASE_URL: 'https://test.supabase.co',
  };
  const id = crypto.randomUUID();
  const email = id + '@example.test';
  let source: pg.Client,
    target: pg.Client,
    disposeSource: () => Promise<void>,
    disposeTarget: () => Promise<void>;
  beforeAll(async () => {
    disposeSource = await setup();
    env.SOURCE_DATABASE_URL = process.env.TEST_DATABASE_URL!;
    source = new pg.Client(env.SOURCE_DATABASE_URL);
    await source.connect();
    disposeTarget = await setup();
    env.TARGET_DATABASE_URL = process.env.TEST_DATABASE_URL!;
    const destination = new URL(env.TARGET_DATABASE_URL);
    env.MIGRATION_DESTINATION = destination.host + destination.pathname;
    target = new pg.Client(env.TARGET_DATABASE_URL);
    await target.connect();
    await source.query(`create schema auth;
 create table auth.mfa_factors(status text);
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb,created_at timestamptz default now(),updated_at timestamptz default now(),deleted_at timestamptz,is_anonymous boolean default false,banned_until timestamptz,encrypted_password text);
 create table auth.identities(id uuid default gen_random_uuid(),user_id uuid,provider text,provider_id text,identity_data jsonb,created_at timestamptz default now(),updated_at timestamptz default now());`);
    await source.query(
      'insert into public."user"(id,email,name) values($1,$2,$3)',
      [id, email, 'Ana'],
    );
    await source.query(
      `insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,encrypted_password) values ($1,$2,now(),'{"firstName":"Ana","lastName":"Silva","locale":"es"}','never-import')`,
      [id, email],
    );
    await source.query(
      `insert into auth.identities(user_id,provider,provider_id,identity_data) values($1,'google','provider-sub','{"sub":"provider-sub"}'),($1,'email',$1::uuid::text,'{}')`,
      [id],
    );
    await source.query(
      "insert into notes(user_id,book_id,chapter,verse,translation,body,updated_at) values($1,43,1,1,'KJV','private content','2025-01-01T00:00:00.123456Z')",
      [id],
    );
  });
  afterAll(async () => {
    await target?.end();
    await disposeTarget?.();
    await source?.end();
    await disposeSource?.();
  });
  function run(command: string, success = true) {
    const result = spawnSync(
      process.execPath,
      ['scripts/migration/cli.mjs', ...command.split(' ')],
      { env, encoding: 'utf8' },
    );
    expect(result.stdout + result.stderr).not.toContain(email);
    expect(result.status, result.stderr).toBe(success ? 0 : 1);
    return success ? JSON.parse(result.stdout) : null;
  }
  it('requires an independently confirmed destination even for a rollback', () => {
    const expected = env.MIGRATION_DESTINATION;
    env.MIGRATION_DESTINATION = 'another-host/other';
    try {
      run('check', false);
    } finally {
      env.MIGRATION_DESTINATION = expected;
    }
  });
  it('refuses to drop verified second factors', async () => {
    await source.query("insert into auth.mfa_factors values('verified')");
    try {
      run('check', false);
    } finally {
      await source.query('delete from auth.mfa_factors');
    }
  });
  it('refuses active account bans and leaves the target empty', async () => {
    await source.query(
      "update auth.users set banned_until=now()+interval '1 day'",
    );
    try {
      run('run', false);
      expect((await target.query('select * from "user"')).rowCount).toBe(0);
    } finally {
      await source.query('update auth.users set banned_until=null');
    }
  });
  it('checks without writing and copies a live source into the empty target', async () => {
    const url = new URL(env.TARGET_DATABASE_URL!);
    const targetName = url.host + url.pathname;
    run('reset ' + targetName, false);
    expect(run('check').counts.user).toBe(1);
    expect((await target.query('select * from "user"')).rowCount).toBe(0);
    expect(run('run').counts.notes).toBe(1);
    await source.query("update notes set body='late edit'");
    run('run', false);
    expect(
      (await target.query('select id,name,email_verified from "user"')).rows,
    ).toEqual([{ id, name: 'Ana Silva', email_verified: true }]);
    expect(
      (
        await target.query(
          'select provider_id,account_id,password from account order by provider_id',
        )
      ).rows,
    ).toEqual([
      { provider_id: 'credential', account_id: id, password: null },
      { provider_id: 'google', account_id: 'provider-sub', password: null },
    ]);
    expect(
      (
        await target.query(
          "select body,to_char(updated_at,'US') as micros from notes",
        )
      ).rows,
    ).toEqual([{ body: 'private content', micros: '123456' }]);
    await target.query("update notes set body='preview only'");
    const original = env.TARGET_DATABASE_URL;
    env.TARGET_DATABASE_URL = env.SOURCE_DATABASE_URL;
    const sourceUrl = new URL(env.SOURCE_DATABASE_URL!);
    try {
      run('reset ' + sourceUrl.host + sourceUrl.pathname, false);
    } finally {
      env.TARGET_DATABASE_URL = original;
    }
    run('reset', false);
    run('reset wrong/database', false);
    expect((await target.query('select body from notes')).rows[0].body).toBe(
      'preview only',
    );
    expect(run('reset ' + targetName).reset).toBe(true);
    expect((await target.query('select * from "user"')).rowCount).toBe(0);
    expect((await source.query('select body from notes')).rows[0].body).toBe(
      'late edit',
    );
    expect(run('run --final').final).toBe(true);
    run('reset ' + targetName, false);
    expect((await target.query('select body from notes')).rows[0].body).toBe(
      'late edit',
    );
  }, 30000);
});
