import { eq } from 'drizzle-orm';
import { profiles } from '../database/schema.js';
import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  createParamDecorator,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { DatabaseService } from '../database/database.service.js';
import type { createAuth } from './auth.js';

export interface Principal {
  id: string;
  tier: 'free' | 'pro';
  pro_since: Date | null;
  created: Date;
}

export const Me = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<{ principal: Principal }>().principal,
);

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private database: DatabaseService) {}
  async resolve(req: Request): Promise<Principal | null> {
    const auth: ReturnType<typeof createAuth> = req.app.locals.auth;
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session) return null;
    const rows = await this.database.db
      .select({
        id: profiles.id,
        tier: profiles.tier,
        pro_since: profiles.proSince,
      })
      .from(profiles)
      .where(eq(profiles.id, session.user.id));
    return rows[0] ? { ...rows[0], created: session.session.createdAt } : null;
  }
  async canActivate(context: ExecutionContext) {
    const req = context
      .switchToHttp()
      .getRequest<Request & { principal: Principal }>();
    const principal = await this.resolve(req);
    if (!principal) throw new UnauthorizedException();
    req.principal = principal;
    return true;
  }
}

export function requirePro(user: Principal) {
  if (user.tier !== 'pro') throw new ForbiddenException('PRO_REQUIRED');
}
