import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

export default async function setup() {
  const provided = process.env.TEST_DATABASE_URL;
  const project = 'nascente-api-test-' + crypto.randomUUID();
  const compose = (...args: string[]) =>
    execFileSync(
      'docker',
      ['compose', '-p', project, '-f', 'compose.test.yaml', ...args],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    );
  let dispose: (() => Promise<void>) | undefined;
  const teardown = async () => {
    try {
      await dispose?.();
    } finally {
      if (provided) process.env.TEST_DATABASE_URL = provided;
      else {
        delete process.env.TEST_DATABASE_URL;
        compose('down', '--volumes');
      }
    }
  };
  try {
    let connection = provided;
    if (!connection) {
      compose('up', '-d', '--wait', '--wait-timeout', '60');
      const address = compose('port', 'postgres', '5432').trim();
      if (!/^127\.0\.0\.1:\d+$/.test(address))
        throw new Error('Expected a loopback port for test PostgreSQL');
      connection =
        'postgresql://nascente_test:local-test-only@' +
        address +
        '/nascente_test';
    }
    dispose = await prepare(new URL(connection));
    return teardown;
  } catch (error) {
    await teardown();
    throw error;
  }
}

async function prepare(url: URL) {
  if (
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.search
  )
    throw new Error(
      'Tests require a local PostgreSQL URL without query parameters',
    );
  const admin = new pg.Client({ connectionString: url.href });
  const name = 'nascente_test_' + crypto.randomUUID().replaceAll('-', '');
  try {
    await admin.connect();
  } catch (cause) {
    throw new Error(
      'Local PostgreSQL unavailable. Check Docker or set TEST_DATABASE_URL to a local database with CREATEDB.',
      { cause },
    );
  }
  try {
    await admin.query('create database ' + name);
  } catch (error) {
    await admin.end();
    throw error;
  }
  const dispose = async () => {
    try {
      await admin.query('drop database ' + name + ' with (force)');
    } finally {
      await admin.end();
    }
  };
  url.pathname = '/' + name;
  const pool = new pg.Pool({ connectionString: url.href });
  try {
    await migrate(drizzle(pool), { migrationsFolder: './drizzle' });
    process.env.TEST_DATABASE_URL = url.href;
  } catch (error) {
    await dispose();
    throw error;
  } finally {
    await pool.end();
  }
  return dispose;
}
