import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { betterAuth } from 'better-auth';
import type { DatabaseService } from '../database/database.service.js';
import * as schema from '../database/schema.js';

export function createAuth(database: DatabaseService['db']): {
  handler: (request: Request) => Promise<Response>;
} {
  const { DATABASE_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL } = process.env;
  if (
    !DATABASE_URL ||
    !BETTER_AUTH_SECRET ||
    BETTER_AUTH_SECRET.length < 32 ||
    !BETTER_AUTH_URL
  ) {
    throw new Error(
      'DATABASE_URL, BETTER_AUTH_URL and a BETTER_AUTH_SECRET of at least 32 characters are required',
    );
  }
  return betterAuth({
    baseURL: BETTER_AUTH_URL,
    basePath: '/auth',
    secret: BETTER_AUTH_SECRET,
    database: drizzleAdapter(database, {
      provider: 'pg',
      schema,
      transaction: true,
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: process.env.AUTH_ALLOW_SIGN_UP !== 'true',
    },
    advanced: { database: { generateId: () => crypto.randomUUID() } },
  });
}
