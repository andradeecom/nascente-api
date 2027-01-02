import { ForbiddenException, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { parse } from '../common/parse.js';
import { DatabaseService } from '../database/database.service.js';
import { profiles } from '../database/schema.js';
import {
  syncBookmarks,
  syncHighlights,
  syncNotes,
} from './annotations.sync.js';
import { syncCompletions, syncEnrollments } from './plan-progress.sync.js';
import { syncReadingProgress } from './reading-progress.sync.js';
import {
  collections,
  requiresPro,
  type CollectionName,
  type Cursor,
} from './sync.schemas.js';

@Injectable()
export class SyncService {
  constructor(private database: DatabaseService) {}

  /** Saves the device's changes to a collection and returns the server's rows. */
  async sync(
    userId: string,
    key: CollectionName,
    changes: unknown[],
    cursor: Cursor,
  ) {
    return this.database.db.transaction(async (tx) => {
      // The row lock serializes one user's syncs.
      const [profile] = await tx
        .select({ tier: profiles.tier })
        .from(profiles)
        .where(eq(profiles.id, userId))
        .for('update');
      if (!profile || (requiresPro(key) && profile.tier !== 'pro'))
        throw new ForbiddenException();
      switch (key) {
        case 'reading-progress': {
          const items = parse(collections[key].schema.array(), changes);
          return syncReadingProgress(tx, userId, items);
        }
        case 'notes': {
          const items = parse(collections[key].schema.array(), changes);
          return syncNotes(tx, userId, items, cursor);
        }
        case 'highlights': {
          const items = parse(collections[key].schema.array(), changes);
          return syncHighlights(tx, userId, items, cursor);
        }
        case 'bookmarks': {
          const items = parse(collections[key].schema.array(), changes);
          return syncBookmarks(tx, userId, items, cursor);
        }
        case 'plan-enrollments': {
          const items = parse(collections[key].schema.array(), changes);
          return syncEnrollments(tx, userId, items, cursor);
        }
        case 'plan-completions': {
          const items = parse(collections[key].schema.array(), changes);
          return syncCompletions(tx, userId, items);
        }
      }
    });
  }
}
