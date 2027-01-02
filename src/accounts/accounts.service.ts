import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { and, eq, gt } from 'drizzle-orm';
import type { Principal } from '../auth/principal.js';
import {
  DatabaseService,
  type Transaction,
} from '../database/database.service.js';
import { cleanup, profiles, user } from '../database/schema.js';
import { StorageService } from '../storage/storage.service.js';

const RECENT_LOGIN_MS = 15 * 60000;

@Injectable()
export class AccountsService {
  constructor(
    private database: DatabaseService,
    private storage: StorageService,
  ) {}

  async profile(id: string) {
    const [row] = await this.database.db
      .select({
        id: profiles.id,
        name: user.name,
        email: user.email,
        locale: profiles.locale,
        avatar: profiles.avatar,
        tier: profiles.tier,
        pro_since: profiles.proSince,
      })
      .from(profiles)
      .innerJoin(user, eq(profiles.id, user.id))
      .where(eq(profiles.id, id));
    if (!row) throw new UnauthorizedException();
    const { avatar, ...rest } = row;
    return { ...rest, avatar_url: await this.storage.url(avatar) };
  }

  async update(
    id: string,
    { name, locale }: { name?: string; locale?: string },
  ) {
    await this.database.db.transaction(async (tx) => {
      if (name)
        await tx
          .update(user)
          .set({ name, updatedAt: new Date() })
          .where(eq(user.id, id));
      if (locale)
        await tx
          .update(profiles)
          .set({ locale, updatedAt: new Date() })
          .where(eq(profiles.id, id));
    });
    return this.profile(id);
  }

  async uploadAvatar(id: string, buffer: Buffer) {
    const key = await this.storage.upload(id, buffer);
    await this.database.db.transaction(async (tx) => {
      const previous = await this.lockAvatar(tx, id);
      // Claim the pending cleanup task, so the new file is not deleted.
      const [claim] = await tx
        .delete(cleanup)
        .where(and(eq(cleanup.key, key), gt(cleanup.createdAt, new Date())))
        .returning();
      if (!claim) throw new BadRequestException('Upload expired');
      await this.queueDeletion(tx, previous);
      await this.setAvatar(tx, id, key);
    });
    this.flushStorage();
    return { avatar_url: await this.storage.url(key) };
  }

  async removeAvatar(id: string) {
    await this.database.db.transaction(async (tx) => {
      await this.queueDeletion(tx, await this.lockAvatar(tx, id));
      await this.setAvatar(tx, id, null);
    });
    this.flushStorage();
    return { ok: true };
  }

  async deleteAccount({ id, created }: Principal) {
    if (Date.now() - created.getTime() > RECENT_LOGIN_MS)
      throw new ForbiddenException('RECENT_LOGIN_REQUIRED');
    await this.database.db.transaction(async (tx) => {
      await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, id))
        .for('update');
      await this.queueDeletion(tx, await this.lockAvatar(tx, id));
      await tx.delete(user).where(eq(user.id, id));
    });
    this.flushStorage();
    return { ok: true };
  }

  /** Locks the profile row and returns the storage key of its avatar. */
  private async lockAvatar(tx: Transaction, id: string) {
    const [profile] = await tx
      .select({ avatar: profiles.avatar })
      .from(profiles)
      .where(eq(profiles.id, id))
      .for('update');
    if (!profile) throw new UnauthorizedException();
    return profile.avatar;
  }

  private async queueDeletion(tx: Transaction, key: string | null) {
    if (key) await tx.insert(cleanup).values({ key }).onConflictDoNothing();
  }

  private async setAvatar(tx: Transaction, id: string, key: string | null) {
    await tx
      .update(profiles)
      .set({ avatar: key, updatedAt: new Date() })
      .where(eq(profiles.id, id));
  }

  private flushStorage() {
    void this.storage.flush().catch(() => console.warn('Cleanup deferred'));
  }
}
