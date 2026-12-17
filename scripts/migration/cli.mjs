import { captureAvatars, transferAvatars } from './avatars.mjs';
import {
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSource, reconcile, Refusal, requireSafe } from './database.mjs';
async function capture() {
  const source = await readSource();
  source.avatars = await captureAvatars(
    source.avatars,
    process.env.MIGRATION_SUPABASE_ORIGIN,
  );
  const paths = new Map(source.avatars.map((a) => [a.owner, a.key]));
  for (const row of source.data.profiles)
    row.avatar = paths.get(row.id) ?? null;
  return source;
}
const env = process.env;
const digest = (data) => createHash('sha256').update(data).digest('hex');

async function main(mode) {
  requireSafe(
    ['preflight', 'export', 'dry-run', 'apply', 'avatars', 'verify'].includes(
      mode,
    ),
    'Unsupported command',
  );
  requireSafe(
    /^[a-f0-9]{64}$/.test(env.MIGRATION_KEY),
    'Use a unique 32-byte hex migration key',
  );
  const key = Buffer.from(env.MIGRATION_KEY, 'hex');
  const context = Buffer.from(
    JSON.stringify([
      env.MIGRATION_MODE,
      env.MIGRATION_SUPABASE_ORIGIN,
      env.MIGRATION_TARGET_HOST,
      env.MIGRATION_TARGET_DB,
      env.R2_BUCKET,
      env.R2_ENDPOINT,
    ]),
  );
  if (env.MIGRATION_MODE === 'production' && mode === 'export')
    requireSafe(
      env.MIGRATION_FROZEN === 'yes',
      'Confirm legacy writes are frozen',
    );
  const file = join(env.MIGRATION_DIR || '/data', 'snapshot.enc');
  const receipt = file + '.validated';
  let snapshot, bytes;
  if (mode === 'preflight' || mode === 'export') {
    snapshot = await capture();
    if (mode === 'export') {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(context);
      const encrypted = Buffer.concat([
        cipher.update(JSON.stringify(snapshot)),
        cipher.final(),
      ]);
      bytes = Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
      writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
    }
  } else {
    bytes = readFileSync(file);
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(12, 28));
    cipher.setAAD(context);
    snapshot = JSON.parse(
      Buffer.concat([
        cipher.update(bytes.subarray(28)),
        cipher.final(),
      ]).toString(),
    );
  }
  const id = bytes ? digest(bytes) : undefined;
  const writing = ['avatars', 'apply'].includes(mode);
  if (env.MIGRATION_MODE === 'production' && writing)
    requireSafe(
      env.MIGRATION_FROZEN === 'yes',
      'Confirm legacy writes are frozen',
    );
  if (writing) {
    requireSafe(
      env.MIGRATION_CONFIRM === id && readFileSync(receipt, 'utf8') === id,
      'Confirm the exact dry-run snapshot',
    );
  }
  if (writing || mode === 'verify') {
    requireSafe(
      digest(JSON.stringify(await capture())) ===
        digest(JSON.stringify(snapshot)),
      'Source changed since export',
    );
  }
  const { data, avatars } = snapshot;
  const report = {
    mode,
    snapshot: id,
    avatars: avatars.length,
    counts: Object.fromEntries(
      Object.entries(data).map(([k, v]) => [k, v.length]),
    ),
    unverified: data.user.filter((u) => !u.email_verified).length,
    missingProStart: data.profiles.filter(
      (p) => p.tier === 'pro' && !p.pro_since,
    ).length,
  };
  if (avatars.length) {
    requireSafe(
      env.MIGRATION_MODE === 'production'
        ? env.R2_BUCKET === 'nascente-user-files'
        : env.R2_BUCKET && env.R2_BUCKET !== 'nascente-user-files',
      'Wrong R2 bucket for environment',
    );
    if (['avatars', 'apply', 'verify'].includes(mode))
      await transferAvatars(avatars, mode);
  }
  if (!['export', 'avatars'].includes(mode))
    report.existing = await reconcile(data, mode);
  if (mode === 'dry-run') writeFileSync(receipt, id, { mode: 0o600 });
  console.log(JSON.stringify(report));
}
main(process.argv[2]).catch((error) => {
  const code = error.cause?.code || error.code;
  const safeCode =
    typeof code === 'string' && /^[A-Z0-9_]{3,48}$/.test(code)
      ? code
      : 'UNCLASSIFIED';
  console.error(
    error instanceof Refusal
      ? error.message
      : 'Migration failed (' +
          safeCode +
          '). Check configuration, snapshot integrity, schema and database access.',
  );
  process.exitCode = 1;
});
