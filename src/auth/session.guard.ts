import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service.js';
import type { Principal } from './principal.js';

type AuthenticatedRequest = Request & { principal: Principal | null };

/** Rejects the request with 401 unless it carries a valid session. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    req.principal = await this.auth.resolve(req);
    if (!req.principal) throw new UnauthorizedException();
    return true;
  }
}

/** For public routes that show more to a signed-in user. Never rejects. */
@Injectable()
export class OptionalSessionGuard implements CanActivate {
  constructor(private auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    req.principal = await this.auth.resolve(req);
    return true;
  }
}
