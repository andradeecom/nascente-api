import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { and, eq, gt } from 'drizzle-orm';
import { user, profiles, cleanup } from '../database/schema.js';
import { DatabaseService } from '../database/database.service.js';
import { Storage } from './storage.js';

@Injectable()
export class AccountsService {
  constructor(
    private database: DatabaseService,
    private storage: Storage,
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

  async upload(id: string, buffer: Buffer) {
    const key = await this.storage.upload(id, buffer);
    await this.replace(id, key);
    return { avatar_url: await this.storage.url(key) };
  }

  async replace(id: string, key: string | null, remove = false) {
    await this.database.db.transaction(async (tx) => {
      if (remove)
        await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.id, id))
          .for('update');
      const [profile] = await tx
        .select({ avatar: profiles.avatar })
        .from(profiles)
        .where(eq(profiles.id, id))
        .for('update');
      if (!profile) throw new UnauthorizedException();
      if (key) {
        const [claim] = await tx
          .delete(cleanup)
          .where(and(eq(cleanup.key, key), gt(cleanup.createdAt, new Date())))
          .returning();
        if (!claim) throw new BadRequestException('Upload expired');
      }
      if (profile.avatar)
        await tx
          .insert(cleanup)
          .values({ key: profile.avatar })
          .onConflictDoNothing();
      if (remove) await tx.delete(user).where(eq(user.id, id));
      else
        await tx
          .update(profiles)
          .set({ avatar: key, updatedAt: new Date() })
          .where(eq(profiles.id, id));
    });
    void this.storage.flush().catch(() => console.warn('Cleanup deferred'));
    return { ok: true };
  }
}
