import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { setupSwagger } from '../src/swagger.js';

describe('Swagger exposure', () => {
  let app: INestApplication;

  afterEach(async () => {
    await app?.close();
  });

  async function start(environment: string) {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    setupSwagger(app, environment);
    await app.init();
    return app.getHttpServer();
  }

  it('serves UI and the Nest OpenAPI definitions in development', async () => {
    const server = await start('development');
    await request(server).get('/docs').expect(200);
    const response = await request(server).get('/docs-json').expect(200);
    expect(response.body.paths['/health']).toBeDefined();
    await request(server).get('/docs-yaml').expect(200);
  });

  it.each(['production', 'test', 'staging'])(
    'does not register Swagger in %s',
    async (environment) => {
      const server = await start(environment);
      for (const path of ['/docs', '/docs-json', '/docs-yaml']) {
        await request(server).get(path).expect(404);
      }
    },
  );
});
