import { Module } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { OptionalSessionGuard, SessionGuard } from './session.guard.js';

// No controller: Better Auth serves /v1/auth/* itself (see configure-app.ts).
@Module({
  providers: [AuthService, SessionGuard, OptionalSessionGuard],
  exports: [AuthService, SessionGuard, OptionalSessionGuard],
})
export class AuthModule {}
