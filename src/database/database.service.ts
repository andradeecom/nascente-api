import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  readonly pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  readonly db = drizzle(this.pool, { schema });

  /** Runs `work` only if no other instance currently holds the same lock. */
  async withAdvisoryLock(key: number, work: () => Promise<void>) {
    const client = await this.pool.connect();
    try {
      const lock = await drizzle(client).execute<{ ok: boolean }>(
        sql`select pg_try_advisory_lock(${key}) as ok`,
      );
      if (lock.rows[0].ok) await work();
    } finally {
      client.release(true);
    }
  }

  async onApplicationShutdown() {
    await this.pool.end();
  }
}

export type Database = DatabaseService['db'];
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
