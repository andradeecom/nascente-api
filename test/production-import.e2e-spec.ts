import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import pg from 'pg';
import { randomBytes } from 'node:crypto';
import setup from './database.setup.js';

describe('production migration CLI on disposable databases', () => {
  const dir = mkdtempSync(join(tmpdir(), 'migration-'));
  const env: NodeJS.ProcessEnv = {
    MIGRATION_MODE: 'test',
    MIGRATION_DIR: dir,
    MIGRATION_KEY: randomBytes(32).toString('hex'),
    MIGRATION_SUPABASE_ORIGIN: 'https://test.supabase.co',
  };
  const id = crypto.randomUUID();
  const email = id + '@example.test';
  let source: pg.Client,
    target: pg.Client,
    disposeSource: () => Promise<void>,
    disposeTarget: () => Promise<void>;
  beforeAll(async () => {
    disposeSource = await setup();
    env.MIGRATION_SOURCE_URL = process.env.TEST_DATABASE_URL!;
    source = new pg.Client(env.MIGRATION_SOURCE_URL);
    await source.connect();
    disposeTarget = await setup();
    env.MIGRATION_TARGET_URL = process.env.TEST_DATABASE_URL!;
    env.MIGRATION_TARGET_DB = new URL(env.MIGRATION_TARGET_URL).pathname.slice(
      1,
    );
    target = new pg.Client(env.MIGRATION_TARGET_URL);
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
    rmSync(dir, { recursive: true, force: true });
  });
  function run(command: string, success = true) {
    const result = spawnSync(
      process.execPath,
      ['scripts/migration/cli.mjs', command],
      { env, encoding: 'utf8' },
    );
    expect(result.stdout + result.stderr).not.toContain(email);
    expect(result.status, result.stderr).toBe(success ? 0 : 1);
    return success ? JSON.parse(result.stdout) : null;
  }
  it('refuses to drop verified second factors', async () => {
    await source.query("insert into auth.mfa_factors values('verified')");
    try {
      run('preflight', false);
    } finally {
      await source.query('delete from auth.mfa_factors');
    }
  });
  it('checks, encrypts, rolls back, confirms, imports and reconciles exactly once', async () => {
    run('preflight');
    const { snapshot } = run('export');
    expect(readFileSync(join(dir, 'snapshot.enc')).includes(email)).toBe(false);
    run('apply', false);
    env.MIGRATION_CONFIRM = snapshot;
    run('dry-run');
    expect((await target.query('select * from "user"')).rowCount).toBe(0);
    run('avatars');
    run('apply');
    run('apply');
    run('verify');
    await source.query("update notes set body='late edit'");
    run('verify', false);
    await source.query("update notes set body='private content'");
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
    await target.query("update notes set body='drift'");
    run('verify', false);
    run('apply', false);
    await source.query(
      "update auth.users set banned_until=now()+interval '1 day'",
    );
    run('preflight', false);
  }, 30000);
});
