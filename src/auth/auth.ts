import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { expo } from '@better-auth/expo';
import { authMail } from '../email/mail.js';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import type { DatabaseService } from '../database/database.service.js';
import * as schema from '../database/schema.js';

export const clientIpHeader = 'x-nascente-client-ip';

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
  const verifyEmail =
    process.env.NODE_ENV === 'production' || !!process.env.RESEND_API_KEY;
  // The mobile clients submit native ID tokens. Better Auth verifies the
  // issuer, audience and signature using each provider's public keys.
  const googleIds = process.env.GOOGLE_CLIENT_ID?.split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const appleBundle = process.env.APPLE_BUNDLE_ID?.trim();
  return betterAuth({
    baseURL: BETTER_AUTH_URL,
    basePath: '/v1/auth',
    plugins: [expo()],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/social' && !ctx.body?.idToken?.token) {
          throw new APIError('BAD_REQUEST', {
            message: 'Native ID token required',
          });
        }
      }),
    },
    trustedOrigins: ['nascenteapp://', 'https://appleid.apple.com'],
    socialProviders: {
      ...(googleIds?.length
        ? {
            google: {
              clientId: googleIds,
              disableSignUp: process.env.AUTH_ALLOW_SIGN_UP !== 'true',
            },
          }
        : {}),
      ...(appleBundle
        ? {
            apple: {
              clientId: appleBundle,
              disableSignUp: process.env.AUTH_ALLOW_SIGN_UP !== 'true',
            },
          }
        : {}),
    },
    account: { accountLinking: { enabled: true, allowDifferentEmails: false } },
    emailVerification: {
      sendOnSignUp: verifyEmail,
      sendOnSignIn: verifyEmail,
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
      requireEmailVerification: verifyEmail,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: authMail('recovery'),
      disableSignUp: process.env.AUTH_ALLOW_SIGN_UP !== 'true',
    },
    advanced: {
      ipAddress: { ipAddressHeaders: [clientIpHeader] },
      database: { generateId: () => crypto.randomUUID() },
    },
  });
}
