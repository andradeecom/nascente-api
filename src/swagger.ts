import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function setupSwagger(
  app: INestApplication,
  environment = process.env.NODE_ENV,
) {
  if (environment !== 'development') return;

  const config = new DocumentBuilder()
    .setTitle('Nascente API')
    .setDescription('Nascente NestJS API')
    .setVersion('0.0.1')
    .build();
  SwaggerModule.setup('docs', app, () =>
    SwaggerModule.createDocument(app, config),
  );
}
