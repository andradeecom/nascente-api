import { readFileSync } from 'node:fs';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import {
  getTableColumns,
  getTableName,
  sql,
  TransactionRollbackError,
} from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../src/database/schema.ts';

const timestamp = z.iso.datetime({ offset: true });
const dates = { created_at: timestamp, updated_at: timestamp };
const rows = z.array(z.record(z.string(), z.unknown()));
const snapshot = z.strictObject({
  version: z.literal(1),
  users: z.array(
    z.strictObject({
      id: z.uuid(),
      email: z.string().regex(/^reader-[1-9]\d*@example\.test$/),
      name: z.string().regex(/^Reader [1-9]\d*$/),
      verified: z.boolean(),
      blocked: z.literal(false),
      locale: z.enum(['pt', 'en', 'es']),
      ...dates,
    }),
  ),
  identities: z.array(
    z.strictObject({
      id: z.uuid(),
      user_id: z.uuid(),
      provider: z.enum(['email', 'google', 'apple']),
      subject: z.uuid(),
      ...dates,
    }),
  ),
  profiles: z.array(
    z.strictObject({
      id: z.uuid(),
      tier: z.enum(['free', 'pro']),
      pro_since: timestamp.nullable(),
      ...dates,
    }),
  ),
  reading_plans: z.array(
    z.looseObject({
      title: z.string().regex(/^Plan \d+$/),
      description: z.null(),
      slug: z
        .string()
        .regex(/^plan-\d+$/)
        .nullable(),
      lang: z.enum(['pt', 'en', 'es']),
      cadence: z.literal('daily'),
    }),
  ),
  reading_plan_days: z.array(
    z.looseObject({ ref_label: z.string().regex(/^Day \d+$/) }),
  ),
  user_reading_plans: rows,
  user_reading_plan_completions: rows,
  user_reading_progress: rows,
  highlights: rows,
  notes: z.array(z.looseObject({ body: z.literal('Masked note') })),
  bookmarks: rows,
  ai_usage: rows,
  ai_plan_usage: rows,
  research_email_sends: rows,
  research_email_optouts: rows,
});

function localTarget(connection: string) {
  const url = new URL(connection);
  const testing =
    process.env.NODE_ENV === 'test' &&
    /^\/nascente_test_[a-f0-9]{32}$/.test(url.pathname);
  if (
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    (testing
      ? !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      : url.hostname !== '127.0.0.1') ||
    url.search ||
    url.hash ||
    (!testing &&
      (url.pathname !== '/nascente_rehearsal' ||
        url.port !== '55439' ||
        url.username !== 'rehearsal'))
  )
    throw new Error('Unsafe rehearsal target');
  return new pg.Pool({
    host: url.hostname === '[::1]' ? '::1' : url.hostname,
    port: Number(url.port),
    database: url.pathname.slice(1),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    max: 1,
  });
}

function prepare(input: unknown) {
  const data = snapshot.parse(input);
  const profileById = new Map(data.profiles.map((p) => [p.id, p]));
  const identities = new Set(data.identities.map((i) => i.user_id));
  if (
    !data.users.length ||
    data.users.length !== data.profiles.length ||
    data.users.some((u) => !identities.has(u.id) || !profileById.has(u.id))
  )
    throw new Error('Incomplete accounts');
  const owners = new Map(data.reading_plans.map((p) => [p.id, p.owner_id]));
  for (const row of data.user_reading_plans) {
    const owner = owners.get(row.plan_id);
    if (owner !== null && owner !== row.user_id)
      throw new Error('Invalid plan ownership');
  }
  const users = data.users.map(
    ({ id, name, email, verified, created_at, updated_at }) => ({
      id,
      name,
      email,
      email_verified: verified,
      image: null,
      created_at,
      updated_at,
    }),
  );
  const profiles = data.users.map((u) => ({
    ...profileById.get(u.id)!,
    locale: u.locale,
    avatar: null,
    billing_event: null,
    transferred_out: false,
  }));
  const accounts = data.identities.map(
    ({ provider, subject, user_id, ...rest }) => ({
      ...rest,
      user_id,
      provider_id: provider === 'email' ? 'credential' : provider,
      account_id: provider === 'email' ? user_id : subject,
      password: null,
      access_token: null,
      refresh_token: null,
      id_token: null,
      access_token_expires_at: null,
      refresh_token_expires_at: null,
      scope: null,
    }),
  );
  return [
    [schema.user, users],
    [schema.profiles, profiles],
    [schema.account, accounts],
    [schema.plans, data.reading_plans],
    [schema.days, data.reading_plan_days],
    [schema.enrollments, data.user_reading_plans],
    [schema.completions, data.user_reading_plan_completions],
    [schema.progress, data.user_reading_progress],
    [schema.highlights, data.highlights],
    [schema.notes, data.notes],
    [schema.bookmarks, data.bookmarks],
    [schema.usage, data.ai_usage],
    [schema.planUsage, data.ai_plan_usage],
    [schema.sends, data.research_email_sends],
    [schema.optouts, data.research_email_optouts],
  ] as const;
}

export async function importSnapshot(
  input: unknown,
  connection: string,
  apply = false,
) {
  const tables = prepare(input);
  const pool = localTarget(connection);
  const counts: Record<string, number> = {};
  let replay = false;
  try {
    await drizzle(pool).transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(947264)`);
      const [existing] = await tx
        .select({ id: schema.user.id })
        .from(schema.user)
        .limit(1);
      replay = !!existing;
      for (const [table, records] of tables) {
        const name = getTableName(table);
        const columns = Object.values(getTableColumns(table)).map(
          (c) => c.name,
        );
        for (const row of records) {
          if (
            Object.keys(row).length !== columns.length ||
            columns.some((c) => !Object.hasOwn(row, c))
          )
            throw new Error('Unexpected columns in ' + name);
        }
        // Cast directly to PostgreSQL row types to preserve microseconds and numeric precision.
        const expected = sql`select * from jsonb_populate_recordset(null::${table},${JSON.stringify(records)}::jsonb)`;
        if (!existing && records.length) {
          if (table === schema.profiles) {
            // User insertion already created each profile via the new_profile trigger.
            for (const row of records as (typeof tables)[1][1]) {
              await tx
                .update(schema.profiles)
                .set({
                  tier: row.tier,
                  locale: row.locale,
                  proSince: sql`${row.pro_since}::timestamptz`,
                  createdAt: sql`${row.created_at}::timestamptz`,
                  updatedAt: sql`${row.updated_at}::timestamptz`,
                })
                .where(sql`id=${row.id}`);
            }
          } else await tx.execute(sql`insert into ${table} ${expected}`);
        }
        const result = await tx.execute(
          sql`select (select count(*) from ${table})::int as total, exists((${expected}) except all (select * from ${table})) as missing`,
        );
        if (result.rows[0].total !== records.length || result.rows[0].missing)
          throw new Error('Reconciliation failed for ' + name);
        counts[name] = records.length;
      }
      if (!apply) tx.rollback();
    });
  } catch (error) {
    if (apply || !(error instanceof TransactionRollbackError)) throw error;
  } finally {
    await pool.end();
  }
  return { counts, existing: replay };
}

if (import.meta.main) {
  try {
    const mode = process.argv[2] ?? '--dry-run';
    if (!['--dry-run', '--apply'].includes(mode) || process.argv.length > 3)
      throw new Error('Invalid mode');
    const url =
      process.env.NODE_ENV === 'test'
        ? process.env.TEST_DATABASE_URL
        : process.env.REHEARSAL_PASSWORD &&
            /^[a-f0-9]{64}$/.test(process.env.REHEARSAL_PASSWORD)
          ? 'postgresql://rehearsal:' +
            process.env.REHEARSAL_PASSWORD +
            '@127.0.0.1:55439/nascente_rehearsal'
          : undefined;
    if (!url) throw new Error('Unsafe rehearsal target');
    const input = z
      .object({ rows: z.tuple([z.object({ snapshot: z.unknown() })]) })
      .parse(JSON.parse(readFileSync(0, 'utf8')));
    const report = await importSnapshot(
      input.rows[0].snapshot,
      url,
      mode === '--apply',
    );
    console.log(JSON.stringify({ mode, ...report }));
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const safe =
      /^(Unsafe rehearsal target|Invalid mode|Invalid plan ownership|Incomplete accounts|(?:Unexpected columns in|Reconciliation failed for) [a-z_]+)$/;
    const reason =
      error instanceof z.ZodError
        ? 'Invalid field ' + error.issues[0]?.path.join('.')
        : safe.test(message)
          ? message
          : 'Invalid snapshot or database operation failed';
    console.error('Import refused. ' + reason);
    process.exitCode = 1;
  }
}
