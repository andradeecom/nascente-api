import { eq } from 'drizzle-orm';
import type { Transaction } from '../database/database.service.js';
import { progress } from '../database/schema.js';
import type { Item } from './sync.schemas.js';

/** Progress is append-only, so devices merge by union. No paging. */
export async function syncReadingProgress(
  tx: Transaction,
  userId: string,
  items: Item<'reading-progress'>[],
) {
  if (items.length)
    await tx
      .insert(progress)
      .values(items.map((v) => ({ ...v, userId })))
      .onConflictDoNothing();
  return {
    rows: await tx
      .select({ kind: progress.kind, value: progress.value })
      .from(progress)
      .where(eq(progress.userId, userId)),
  };
}
