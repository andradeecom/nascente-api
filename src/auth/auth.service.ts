import { Injectable } from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { DatabaseService } from '../database/database.service.js';
import { profiles } from '../database/schema.js';
import { createAuth } from './better-auth.js';
import type { Principal } from './principal.js';

@Injectable()
export class AuthService {
  private instance?: ReturnType<typeof createAuth>;

  constructor(private database: DatabaseService) {}

  // Created on first use, so the module can load without auth configuration
  // (OpenAPI type generation does that).
  get betterAuth() {
    return (this.instance ??= createAuth(this.database.db));
  }

  /** The signed-in user behind the request's session cookie, if any. */
  async resolve(req: Request): Promise<Principal | null> {
    const session = await this.betterAuth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session) return null;
    const [profile] = await this.database.db
      .select({
        id: profiles.id,
        tier: profiles.tier,
        pro_since: profiles.proSince,
      })
      .from(profiles)
      .where(eq(profiles.id, session.user.id));
    return profile ? { ...profile, created: session.session.createdAt } : null;
  }
}
