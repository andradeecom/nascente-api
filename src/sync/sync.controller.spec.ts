import { SyncController } from './sync.controller.js';
import type { SyncService } from './sync.service.js';

describe('SyncController', () => {
  it('allows a free account to sync highlights', async () => {
    const sync = vi.fn().mockResolvedValue({ rows: [] });
    const controller = new SyncController({ sync } as unknown as SyncService);
    const user = {
      id: 'user',
      tier: 'free' as const,
      pro_since: null,
      created: new Date(),
    };

    await controller.sync(user, 'highlights', { changes: [] });

    expect(sync).toHaveBeenCalledWith(user.id, 'highlights', [], undefined);
  });

  it.each(['plan-enrollments', 'plan-completions'])(
    'rejects %s sync for a free account',
    async (collection) => {
      const sync = vi.fn();
      const controller = new SyncController({ sync } as unknown as SyncService);
      const user = {
        id: 'user',
        tier: 'free' as const,
        pro_since: null,
        created: new Date(),
      };

      await expect(
        controller.sync(user, collection, { changes: [] }),
      ).rejects.toMatchObject({ status: 403 });
      expect(sync).not.toHaveBeenCalled();
    },
  );
});
