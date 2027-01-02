import type { NestExpressApplication } from '@nestjs/platform-express';
import { toNodeHandler } from 'better-auth/node';
import type { Express, NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AuthService } from './auth/auth.service.js';
import { clientIpHeader } from './auth/better-auth.js';
import { ApiErrors } from './common/api-errors.filter.js';
import { trustedProxyIps } from './config.js';

/**
 * Express-level setup for the app. The app must be created with
 * `bodyParser: false`, and the order of the steps below matters.
 */
export function configureApp(app: NestExpressApplication) {
  app.useGlobalFilters(new ApiErrors());
  const auth = app.get(AuthService).betterAuth;
  const server: Express = app.getHttpAdapter().getInstance();
  server.disable('x-powered-by');
  trustProxies(server);
  server.use(identifyAndLogRequest);
  server.use(
    '/v1',
    rateLimit({
      limit: 180,
      windowMs: 60000,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );
  // Before the body parsers: Better Auth reads the raw request body itself.
  server.all('/v1/auth/*splat', toNodeHandler(auth));
  app.useBodyParser('json', { limit: '4mb' });
  app.useBodyParser('urlencoded', { extended: true });
}

function trustProxies(server: Express) {
  const proxies = trustedProxyIps(process.env);
  if (proxies) server.set('trust proxy', proxies);
  else if (process.env.TRUST_PROXY_HOPS)
    server.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));
}

function identifyAndLogRequest(
  req: Request,
  res: Response,
  next: NextFunction,
) {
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
}
