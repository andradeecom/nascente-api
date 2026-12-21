import { trustedProxyIps } from '../config.js';
import { ApiErrors } from '../errors.js';
import { rateLimit } from 'express-rate-limit';
import type { Request, Response, NextFunction } from 'express';
import { toNodeHandler } from 'better-auth/node';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DatabaseService } from '../database/database.service.js';
import { clientIpHeader, createAuth } from './auth.js';

export function mountAuth(app: NestExpressApplication) {
  app.useGlobalFilters(new ApiErrors());
  const auth = createAuth(app.get(DatabaseService).db);
  const server = app.getHttpAdapter().getInstance();
  server.locals.auth = auth;
  server.disable('x-powered-by');
  const proxies = trustedProxyIps(process.env);
  if (proxies) server.set('trust proxy', proxies);
  else if (process.env.TRUST_PROXY_HOPS)
    server.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));
  server.use((req: Request, res: Response, next: NextFunction) => {
    // Better Auth receives only the address resolved by Express, never the raw chain.
    req.headers[clientIpHeader] = req.ip;
    const requestId = crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);
    const start = Date.now();
    res.on('finish', () => {
      if (process.env.NODE_ENV !== 'test')
        console.info(
          JSON.stringify({
            requestId,
            method: req.method,
            route: req.route?.path,
            status: res.statusCode,
            durationMs: Date.now() - start,
          }),
        );
    });
    next();
  });
  server.use(
    '/v1',
    rateLimit({
      limit: 180,
      windowMs: 60000,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );
  app
    .getHttpAdapter()
    .getInstance()
    .all('/v1/auth/*splat', toNodeHandler(auth));
  app.useBodyParser('json', { limit: '4mb' });
  app.useBodyParser('urlencoded', { extended: true });
}
