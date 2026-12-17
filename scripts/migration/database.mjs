import pg from 'pg';
import {
  getTableColumns,
  getTableName,
  sql,
  TransactionRollbackError,
} from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/database/schema.ts';
import { z } from 'zod';

export class Refusal extends Error {}
export function requireSafe(condition, message) {
  if (!condition) throw new Refusal(message);
}
const domains = [
  schema.plans,
  schema.days,
  schema.enrollments,
  schema.completions,
  schema.progress,
  schema.highlights,
  schema.notes,
  schema.bookmarks,
  schema.usage,
  schema.planUsage,
  schema.sends,
  schema.optouts,
];
const tables = [schema.user, schema.profiles, schema.account, ...domains];
const fields = (table) =>
  Object.values(getTableColumns(table)).map((c) => c.name);
const columns = (table) =>
  fields(table)
    .map((c) => '"' + c + '"')
    .join(',');
const env = process.env;

export function connect(source) {
  const url = new URL(
    source ? env.MIGRATION_SOURCE_URL : env.MIGRATION_TARGET_URL,
  );
  const db = url.pathname.slice(1);
  const test = env.MIGRATION_MODE === 'test';
  const host = url.hostname;
  const user = decodeURIComponent(url.username);
  requireSafe(
    ['postgres:', 'postgresql:'].includes(url.protocol) &&
      !url.search &&
      !url.hash &&
      url.password,
    'Check database URL format',
  );
  if (test)
    requireSafe(
      ['localhost', '127.0.0.1', '[::1]'].includes(host) &&
        /^nascente_test_[a-f0-9]{32}$/.test(db),
      'Unsafe test target',
    );
  else {
    requireSafe(
      ['staging', 'production'].includes(env.MIGRATION_MODE),
      'Choose staging or production',
    );
    if (source) {
      const ref = new URL(env.MIGRATION_SUPABASE_ORIGIN).hostname.split('.')[0];
      requireSafe(
        /^[a-z0-9]+$/.test(ref) &&
          env.MIGRATION_SUPABASE_ORIGIN === 'https://' + ref + '.supabase.co' &&
          (host === 'db.' + ref + '.supabase.co' ||
            (host.endsWith('.pooler.supabase.com') &&
              user.endsWith('.' + ref))) &&
          (!url.port || url.port === '5432'),
        'Unexpected Supabase source',
      );
    } else
      requireSafe(
        host === env.MIGRATION_TARGET_HOST &&
          !host.endsWith('.supabase.co') &&
          !host.endsWith('.supabase.com'),
        'Unexpected target host',
      );
  }
  if (!source)
    requireSafe(db === env.MIGRATION_TARGET_DB, 'Target database mismatch');
  return new pg.Pool({
    host: host === '[::1]' ? '::1' : host,
    port: Number(url.port || 5432),
    user,
    password: decodeURIComponent(url.password),
    database: db,
    ssl:
      test || (!source && env.MIGRATION_PRIVATE_NETWORK === 'true')
        ? false
        : {
            rejectUnauthorized: true,
            ...(source && env.MIGRATION_SOURCE_CA_BASE64
              ? {
                  ca: Buffer.from(
                    env.MIGRATION_SOURCE_CA_BASE64,
                    'base64',
                  ).toString('utf8'),
                }
              : {}),
          },
    connectionTimeoutMillis: 10000,
    statement_timeout: 90000,
    max: 1,
    application_name: 'nascente-migration',
  });
}

async function rows(client, query) {
  const result = await client.query(
    'select to_jsonb(t) as data from (' +
      query +
      ') t order by to_jsonb(t)::text',
  );
  return result.rows.map((row) => row.data);
}

export async function readSource() {
  const pool = connect(true);
  try {
    const client = await pool.connect();
    try {
      await client.query('begin isolation level repeatable read read only');
      // PostgreSQL raises instead of returning a partial snapshot when a policy would filter rows.
      await client.query('set local row_security = off');
      await client.query("set local time zone 'UTC'");
      const factors = await client.query(
        "select 1 from auth.mfa_factors where status = 'verified' limit 1",
      );
      requireSafe(
        !factors.rowCount,
        'Resolve verified MFA factors before migration',
      );
      const people = await rows(
        client,
        `select id,lower(trim(email)) email,email_confirmed_at is not null email_verified,
 coalesce(nullif(trim(concat_ws(' ',raw_user_meta_data->>'firstName',raw_user_meta_data->>'lastName')),''),nullif(trim(raw_user_meta_data->>'full_name'),''),nullif(trim(raw_user_meta_data->>'name'),''),'Nascente') as name,
 raw_user_meta_data->>'locale' locale,raw_user_meta_data->>'profileImageUrl' avatar,
 deleted_at is not null or is_anonymous or coalesce(banned_until>now(),false) as blocked,created_at,updated_at from auth.users`,
      );
      requireSafe(
        people.length > 0 &&
          people.every(
            (p) => !p.blocked && z.email().safeParse(p.email).success,
          ),
        'Resolve blocked, anonymous, deleted or invalid email accounts',
      );
      requireSafe(
        new Set(people.map((p) => p.email)).size === people.length,
        'Resolve duplicate normalized emails',
      );
      const identities = await rows(
        client,
        `select id,user_id,provider,provider_id,identity_data->>'sub' as subject,created_at,updated_at from auth.identities`,
      );
      const byId = new Map(people.map((p) => [p.id, p]));
      const linked = new Set();
      const account = identities.map(
        ({ provider, provider_id, subject, user_id, ...rest }) => {
          const person = byId.get(user_id);
          const credential = provider === 'email';
          requireSafe(
            person &&
              (credential ||
                (['apple', 'google'].includes(provider) &&
                  person.email_verified &&
                  subject &&
                  subject === provider_id)),
            'Resolve unsupported or inconsistent identities',
          );
          linked.add(user_id);
          return {
            ...rest,
            user_id,
            provider_id: credential ? 'credential' : provider,
            account_id: credential ? user_id : subject,
            password: null,
            access_token: null,
            refresh_token: null,
            id_token: null,
            access_token_expires_at: null,
            refresh_token_expires_at: null,
            scope: null,
          };
        },
      );
      requireSafe(linked.size === people.length, 'Missing provider identity');
      const user = people.map(
        ({ id, name, email, email_verified, created_at, updated_at }) => ({
          id,
          name,
          email,
          email_verified,
          image: null,
          created_at,
          updated_at,
        }),
      );
      const profiles = await rows(
        client,
        'select id,tier,pro_since,created_at,updated_at from public.profiles',
      );
      requireSafe(
        profiles.length === people.length &&
          profiles.every((p) => byId.has(p.id)),
        'Missing or orphaned profile',
      );
      const avatars = [];
      for (const p of profiles) {
        const person = byId.get(p.id);
        p.locale = ['pt', 'es', 'en'].includes(person.locale)
          ? person.locale
          : 'pt';
        p.billing_event = null;
        p.avatar = null;
        if (person.avatar) avatars.push({ owner: p.id, url: person.avatar });
      }
      const data = { user, account, profiles };
      for (const table of domains) {
        const name = getTableName(table);
        const projection = columns(table).replace(
          '"cost_usd"',
          '"cost_usd"::text as cost_usd',
        );
        data[name] = await rows(
          client,
          'select ' + projection + ' from public."' + name + '"',
        );
      }
      const owners = new Map(data.reading_plans.map((p) => [p.id, p.owner_id]));
      requireSafe(
        data.user_reading_plans.every(
          (e) =>
            owners.get(e.plan_id) === null ||
            owners.get(e.plan_id) === e.user_id,
        ),
        'Invalid plan ownership',
      );
      requireSafe(
        data.notes.every((n) => n.body.length <= 50000),
        'Resolve oversized notes',
      );
      await client.query('commit');
      return { data, avatars };
    } finally {
      client.release(true);
    }
  } finally {
    await pool.end();
  }
}

export async function reconcile(data, mode) {
  const pool = connect(false);
  let existing = false;
  try {
    await drizzle(pool).transaction(async (tx) => {
      await tx.execute(sql`set local row_security = off`);
      await tx.execute(sql`select pg_advisory_xact_lock(947264)`);
      await tx.execute(sql`set local lock_timeout='10s'`);
      for (const table of tables)
        await tx.execute(sql`lock table ${table} in share row exclusive mode`);
      const conflicts = await tx.execute(
        sql`select exists(select from public.session) or exists(select from public.verification) or exists(select from public.pending_billing) or exists(select from public.billing_events) as populated`,
      );
      requireSafe(
        !conflicts.rows[0].populated,
        'Resolve existing sessions, verifications or billing state',
      );
      existing = !!(
        await tx.select({ id: schema.user.id }).from(schema.user).limit(1)
      ).length;
      requireSafe(mode !== 'verify' || existing, 'No imported accounts');
      for (const table of tables) {
        const name = getTableName(table);
        const records = data[name];
        const keys = fields(table);
        requireSafe(
          records.every(
            (row) =>
              Object.keys(row).length === keys.length &&
              keys.every((k) => Object.hasOwn(row, k)),
          ),
          'Unexpected columns in ' + name,
        );
        // PostgreSQL casts the snapshot directly, keeping numeric scale and microsecond timestamps.
        const expected = sql`select * from jsonb_populate_recordset(null::${table},${JSON.stringify(records)}::jsonb)`;
        if (!existing && mode !== 'verify' && records.length) {
          if (table === schema.profiles) {
            // The new_profile trigger creates these rows when users are inserted.
            await tx.execute(
              sql`update ${table} p set tier=s.tier,locale=s.locale,avatar=s.avatar,pro_since=s.pro_since,created_at=s.created_at,updated_at=s.updated_at from (${expected}) s where p.id=s.id`,
            );
          } else await tx.execute(sql`insert into ${table} ${expected}`);
        }
        const result = await tx.execute(
          sql`select (select count(*) from ${table})::int as total, exists((${expected}) except all (select * from ${table})) as missing`,
        );
        requireSafe(
          result.rows[0].total === records.length && !result.rows[0].missing,
          'Reconciliation failed for ' + name,
        );
      }
      if (mode !== 'apply') tx.rollback();
    });
  } catch (error) {
    if (mode === 'apply' || !(error instanceof TransactionRollbackError))
      throw error;
  } finally {
    await pool.end();
  }
  return existing;
}
