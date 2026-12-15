import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { expo } from '@better-auth/expo';
import { authMail } from '../email/mail.js';
import { betterAuth } from 'better-auth';
import type { DatabaseService } from '../database/database.service.js';
import * as schema from '../database/schema.js';

export function createAuth(database: DatabaseService['db']): {
  handler: (req: Request) => Promise<Response>;
  api: {
    getSession: (input: { headers: Headers }) => Promise<{
      user: { id: string };
      session: { createdAt: Date };
    } | null>;
  };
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
    basePath: '/v1/auth',
    plugins: [expo()],
    trustedOrigins: ['nascenteapp://', 'https://appleid.apple.com'],
    socialProviders: {
      ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: process.env.GOOGLE_CLIENT_ID.split(','),
              clientSecret: process.env.GOOGLE_CLIENT_SECRET,
              disableSignUp: process.env.AUTH_ALLOW_SIGN_UP !== 'true',
            },
          }
        : {}),
      ...(process.env.APPLE_CLIENT_ID && process.env.APPLE_CLIENT_SECRET
        ? {
            apple: {
              clientId: process.env.APPLE_CLIENT_ID,
              clientSecret: process.env.APPLE_CLIENT_SECRET,
              appBundleIdentifier: process.env.APPLE_BUNDLE_ID,
              disableSignUp: process.env.AUTH_ALLOW_SIGN_UP !== 'true',
            },
          }
        : {}),
    },
    account: { accountLinking: { enabled: true, allowDifferentEmails: false } },
    emailVerification: {
      sendOnSignUp:
        process.env.NODE_ENV === 'production' || !!process.env.RESEND_API_KEY,
      sendVerificationEmail: authMail('signup'),
    },
    secret: BETTER_AUTH_SECRET,
    database: drizzleAdapter(database, {
      provider: 'pg',
      schema,
      transaction: true,
    }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification:
        process.env.NODE_ENV === 'production' || !!process.env.RESEND_API_KEY,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: authMail('recovery'),
      disableSignUp: process.env.AUTH_ALLOW_SIGN_UP !== 'true',
    },
    advanced: { database: { generateId: () => crypto.randomUUID() } },
  });
}
