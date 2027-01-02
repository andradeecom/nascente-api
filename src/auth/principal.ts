import { ForbiddenException, createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';

export interface Principal {
  id: string;
  tier: 'free' | 'pro';
  pro_since: Date | null;
  /** When the current session was created, not the account. */
  created: Date;
}

/** Injects the user set by SessionGuard or OptionalSessionGuard. */
export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<{ principal: Principal }>().principal,
);

export function requirePro(user: Principal) {
  if (user.tier !== 'pro') throw new ForbiddenException('PRO_REQUIRED');
}
