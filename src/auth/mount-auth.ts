import { toNodeHandler } from 'better-auth/node';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DatabaseService } from '../database/database.service.js';
import { createAuth } from './auth.js';

export function mountAuth(app: NestExpressApplication) {
  const auth = createAuth(app.get(DatabaseService).db);
  app.getHttpAdapter().getInstance().all('/auth/*splat', toNodeHandler(auth));
  app.useBodyParser('json');
  app.useBodyParser('urlencoded', { extended: true });
}
