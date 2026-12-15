import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function documentApi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Nascente API')
    .setDescription(
      'Use the Better Auth Expo client at /v1/auth. Send its session cookie with authenticated requests.',
    )
    .setVersion('1.0.0')
    .addCookieAuth('better-auth.session_token')
    .build();
  return SwaggerModule.createDocument(app, config);
}
export function setupSwagger(
  app: INestApplication,
  environment = process.env.NODE_ENV,
) {
  if (environment === 'development')
    SwaggerModule.setup('docs', app, () => documentApi(app));
}
