import { checkStorage, captureAvatars, transferAvatars } from './avatars.mjs';
import {
  targetName,
  resetPreview,
  readSource,
  reconcile,
  Refusal,
  requireSafe,
} from './database.mjs';
async function capture() {
  const source = await readSource();
  source.avatars = await captureAvatars(
    source.avatars,
    process.env.SUPABASE_URL,
  );
  const paths = new Map(source.avatars.map((a) => [a.owner, a.key]));
  for (const row of source.data.profiles)
    row.avatar = paths.get(row.id) ?? null;
  return source;
}
const env = process.env;

async function main(mode, ...args) {
  const destination = targetName();
  if (mode === 'reset' && args.length === 1) {
    await resetPreview(args[0]);
    console.log(JSON.stringify({ reset: true, destination }));
    return;
  }
  const final = mode === 'run' && args.length === 1 && args[0] === '--final';
  requireSafe(
    final || (['check', 'run'].includes(mode) && !args.length),
    'Unsupported command',
  );
  const { data, avatars } = await capture();
  if (env.MIGRATION_MODE !== 'test') {
    requireSafe(
      env.R2_BUCKET === 'nascente-user-files',
      'Unexpected R2 bucket',
    );
    await checkStorage();
  }
  await reconcile(data, 'check');
  if (mode === 'run') {
    if (avatars.length) await transferAvatars(avatars, 'avatars');
    await reconcile(data, final ? 'final' : 'preview');
  }
  console.log(
    JSON.stringify({
      mode,
      destination,
      final,
      avatars: avatars.length,
      counts: Object.fromEntries(
        Object.entries(data).map(([k, v]) => [k, v.length]),
      ),
      unverified: data.user.filter((u) => !u.email_verified).length,
      missingProStart: data.profiles.filter(
        (p) => p.tier === 'pro' && !p.pro_since,
      ).length,
    }),
  );
}
main(...process.argv.slice(2)).catch((error) => {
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
          '). Check configuration, schema and database access.',
  );
  process.exitCode = 1;
});
