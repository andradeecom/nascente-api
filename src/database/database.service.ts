import { Injectable, OnApplicationShutdown } from '@nestjs/common';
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

  async onApplicationShutdown() {
    await this.pool.end();
  }
}

export type Database = DatabaseService['db'];
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
