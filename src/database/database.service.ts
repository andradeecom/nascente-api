import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  private readonly pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
  });
  readonly db = drizzle(this.pool, { schema });

  async onApplicationShutdown() {
    await this.pool.end();
  }
}
