# Nascente API

## Description

Nascente's NestJS API. The app is the local-first client; this server will
progressively take over server-side logic while Supabase Auth and Postgres
remain in use initially.

## Architecture

Organize features as Nest modules under `src/`, importing them in `AppModule`.
Keep HTTP handling in controllers, behavior in services, and persistence in
repositories when needed. Add interfaces or layers when they solve a concrete
problem rather than scaffolding them for every feature.

`GET /health` reports process liveness only; it does not check external
dependencies or database readiness. Authentication, ORM choice, and migration
off Supabase are separate future decisions. No production service is configured
by the starter.

## Project setup

```bash
$ pnpm install
```

Use the Node version in `.nvmrc`. For local development only, start the
disposable PostgreSQL container with `docker compose up -d --wait`; stop it
with `docker compose down`. The named volume persists between starts. To
delete local database data, explicitly use `docker compose down -v`.

The local connection is
`postgresql://nascente:local-development-only@127.0.0.1:5432/nascente_dev`.
These credentials are for local development only. Production uses a separate
database server; never use this Compose file or its credentials in production.

CI checks lint, types, unit and end-to-end tests, the build, local PostgreSQL,
and the production Docker image. Husky runs lint-staged, typechecking, and unit
tests before commits.

## Compile and run the project

```bash
# development
$ pnpm run start

# watch mode
$ pnpm run start:dev

# production mode
$ pnpm run start:prod
```

## Run tests

```bash
# unit tests
$ pnpm run test

# e2e tests
$ pnpm run test:e2e

# test coverage
$ pnpm run test:cov
```
