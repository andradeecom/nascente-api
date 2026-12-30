import { apiFixture } from './api.fixture.js';
describe('Offline synchronization', () => {
  const { http, signup, event, deliver, syncService } = apiFixture();
  const verse = { book_id: 43, chapter: 3, verse: 16, translation: 'WEB' };
  it.each(['free', 'pro'] as const)(
    'syncs annotations for %s accounts while isolating other accounts',
    async (tier) => {
      const member = await signup(tier);
      const other = await signup();
      for (const [collection, item] of [
        ['highlights', { ...verse, color: 'blue' }],
        ['notes', { ...verse, body: 'A reflection' }],
        ['bookmarks', verse],
      ] as const) {
        const saved = await member.sync(collection, [item]).expect(201);
        expect(saved.body.rows).toEqual([expect.objectContaining(item)]);
        expect((await other.sync(collection).expect(201)).body.rows).toEqual(
          [],
        );
        expect((await member.sync(collection).expect(201)).body.rows).toEqual([
          expect.objectContaining(item),
        ]);
      }
    },
  );
  it('requires authentication and keeps plan sync Pro-only at both boundaries', async () => {
    const member = await signup();
    await http().post('/v1/sync/notes').send({ changes: [] }).expect(401);
    for (const collection of [
      'plan-enrollments',
      'plan-completions',
    ] as const) {
      await member.sync(collection).expect(403);
      await expect(
        syncService().sync(member.id, collection, [], undefined),
      ).rejects.toMatchObject({ status: 403 });
    }
    const result = await syncService().sync(
      member.id,
      'bookmarks',
      [verse],
      undefined,
    );
    expect(result.rows).toEqual([expect.objectContaining(verse)]);
  });
  it('rejects an entire batch with an impossible chapter before saving valid highlights', async () => {
    const member = await signup('pro');
    const highlight = { ...verse, color: 'blue' };
    await member
      .sync('highlights', [highlight, { ...highlight, chapter: 22 }])
      .expect(400);
    expect((await member.sync('highlights').expect(201)).body.rows).toEqual([]);
  });
  it.each(['highlights', 'bookmarks'])(
    'retries %s without duplicate rows and syncs removal and restoration',
    async (collection) => {
      const member = await signup('pro');
      const item =
        collection === 'highlights' ? { ...verse, color: 'pink' } : verse;
      const first = await member.sync(collection, [item]).expect(201);
      const original = first.body.saved[0];
      const retry = await member.sync(collection, [item]).expect(201);
      expect(retry.body.rows).toEqual([
        expect.objectContaining({ id: original.id, ...item }),
      ]);
      const deleted_at = new Date().toISOString();
      await member.sync(collection, [{ ...item, deleted_at }]).expect(201);
      const deleted = await member
        .sync(collection, [], retry.body.cursor)
        .expect(201);
      expect(deleted.body.rows).toEqual([
        expect.objectContaining({ id: original.id, deleted_at }),
      ]);
      const restored = await member
        .sync(collection, [item], deleted.body.cursor)
        .expect(201);
      expect(restored.body.rows).toEqual([
        expect.objectContaining({ id: original.id, deleted_at: null }),
      ]);
    },
  );
  it('preserves and syncs study data through a downgrade', async () => {
    const member = await signup('pro');
    const other = await signup();
    const note = { ...verse, body: 'My reflection' };
    await member.sync('notes', [note]).expect(201);
    const now = Date.now();
    await deliver(event(member.id, 'EXPIRATION', now)).expect(200);
    const updated = { ...note, body: 'Updated after downgrade' };
    await member.sync('notes', [updated]).expect(201);
    expect((await other.sync('notes').expect(201)).body.rows).toEqual([]);
    const chapter = { kind: 'chapter', value: '43:3' };
    const day = { kind: 'day', value: '2025-01-01' };
    await member.sync('reading-progress', [chapter]).expect(201);
    const merged = await member
      .sync('reading-progress', [chapter, day])
      .expect(201);
    expect(merged.body.rows).toHaveLength(2);
    expect(merged.body.rows).toEqual(expect.arrayContaining([chapter, day]));
    expect(
      (await other.sync('reading-progress').expect(201)).body.rows,
    ).toEqual([]);
    await deliver(event(member.id, 'RENEWAL', now + 1)).expect(200);
    expect((await member.sync('notes').expect(201)).body.rows).toEqual([
      expect.objectContaining(updated),
    ]);
  });
  it('merges offline enrollments under one ID and accepts each completed day only once', async () => {
    const member = await signup('pro');
    const plan = await http()
      .post('/v1/plans')
      .set('Cookie', member.cookie)
      .send({
        locale: 'en',
        title: 'Private reading',
        description: 'Hope',
        days: [
          {
            day: 1,
            book_id: 43,
            chapter_start: 3,
            chapter_end: 3,
            ref_label: 'John 3',
          },
        ],
      })
      .expect(201);
    const planId = plan.body.id;
    expect((await http().get('/v1/plans').expect(200)).body).not.toContainEqual(
      expect.objectContaining({ id: planId }),
    );
    expect(
      (await http().get('/v1/plans').set('Cookie', member.cookie).expect(200))
        .body,
    ).toContainEqual(expect.objectContaining({ id: planId }));
    const first = {
      id: crypto.randomUUID(),
      plan_id: planId,
      current_day: 1,
      status: 'active',
      started_at: '2025-01-03T00:00:00.000Z',
    };
    await member.sync('plan-enrollments', [first]).expect(201);
    const second = await member
      .sync('plan-enrollments', [
        {
          ...first,
          id: crypto.randomUUID(),
          started_at: '2025-01-01T00:00:00.000Z',
        },
      ])
      .expect(201);
    expect(second.body.saved).toEqual([
      expect.objectContaining({
        id: first.id,
        started_at: '2025-01-01T00:00:00.000Z',
      }),
    ]);
    const day = { user_plan_id: first.id, day: 1 };
    await member
      .sync('plan-completions', [day, { ...day, day: 2 }])
      .expect(400);
    expect(
      (await member.sync('plan-completions').expect(201)).body.rows,
    ).toEqual([]);
    await member.sync('plan-completions', [day]).expect(201);
    expect(
      (await member.sync('plan-completions', [day]).expect(201)).body.rows,
    ).toEqual([expect.objectContaining(day)]);
  });
});
