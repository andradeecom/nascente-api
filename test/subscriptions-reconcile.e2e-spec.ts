import { apiFixture } from './api.fixture.js';

describe('POST /v1/me/subscription/reconcile', () => {
  const { signup, http, deliver, event } = apiFixture();
  const path = '/v1/me/subscription/reconcile';
  const reconcile = (cookie: string) => http().post(path).set('Cookie', cookie);
  const purchased = '2026-01-02T00:00:00Z';

  function snapshot(sandbox = false, expires = '2099-01-01T00:00:00Z') {
    return {
      request_date_ms: Date.now(),
      subscriber: {
        entitlements: {
          pro: {
            product_identifier: 'monthly',
            purchase_date: purchased,
            expires_date: expires,
          },
        },
        subscriptions: {
          monthly: {
            is_sandbox: sandbox,
            purchase_date: purchased,
            expires_date: expires,
            refunded_at: null,
          },
        },
      },
    };
  }

  it('recovers a missed purchase only for the authenticated customer', async () => {
    const member = await signup();
    const other = await signup();
    const lookup = vi.fn(async () => Response.json(snapshot()));
    vi.stubGlobal('fetch', lookup);
    await http().post(path).expect(401);
    expect(lookup).not.toHaveBeenCalled();
    await reconcile(member.cookie)
      .send({ id: other.id, tier: 'pro' })
      .expect(200, {
        tier: 'pro',
        pro_since: new Date(purchased).toISOString(),
      });
    expect(lookup).toHaveBeenCalledWith(
      'https://api.revenuecat.com/v1/subscribers/' + member.id,
      expect.objectContaining({ headers: { Authorization: 'Bearer fixture' } }),
    );
    expect((await member.subscription()).body.tier).toBe('pro');
    expect((await other.subscription()).body.tier).toBe('free');
  });

  it('only accepts matching sandbox subscriptions for the listed tester', async () => {
    const member = await signup();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', crypto.randomUUID());
    const data = snapshot(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(data)),
    );
    await reconcile(member.cookie).expect(200, {
      tier: 'free',
      pro_since: null,
    });
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', member.id);
    data.subscriber.subscriptions.monthly.purchase_date =
      '2024-01-02T00:00:00Z';
    await reconcile(member.cookie).expect(503);
    expect((await member.subscription()).body.tier).toBe('free');
    data.subscriber.subscriptions.monthly.purchase_date = purchased;
    await reconcile(member.cookie).expect(200);
    expect((await member.subscription()).body.tier).toBe('pro');
  });

  it('leaves an existing grant intact on provider failure or incomplete evidence', async () => {
    const member = await signup('pro');
    const before = (await member.subscription()).body;
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(Response.json({}))
        .mockResolvedValueOnce(
          Response.json({
            ...snapshot(),
            subscriber: { entitlements: {}, subscriptions: {} },
          }),
        ),
    );
    await reconcile(member.cookie).expect(503);
    await reconcile(member.cookie).expect(503);
    await reconcile(member.cookie).expect(200, before);
    expect((await member.subscription()).body).toEqual(before);
  });

  it('honors grace, preserves the billing anchor and expires a verified subscription', async () => {
    const member = await signup('pro');
    const before = (await member.subscription()).body;
    const expired = snapshot(false, new Date(Date.now() - 1000).toISOString());
    const grace = structuredClone(expired);
    Object.assign(grace.subscriber.entitlements.pro, {
      grace_period_expires_date: '2099-01-01T00:00:00Z',
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(grace))
        .mockResolvedValueOnce(
          Response.json({
            ...expired,
            request_date_ms: expired.request_date_ms + 1,
          }),
        ),
    );
    await reconcile(member.cookie).expect(200, before);
    await reconcile(member.cookie).expect(200, {
      tier: 'free',
      pro_since: null,
    });
  });

  it('does not undo a webhook that arrives during the provider lookup', async () => {
    const member = await signup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await deliver(event(member.id, 'EXPIRATION', Date.now() - 50)).expect(
          200,
        );
        return Response.json(snapshot());
      }),
    );
    await reconcile(member.cookie).expect(200, {
      tier: 'free',
      pro_since: null,
    });
  });

  it('does not suppress a delayed purchase webhook after an older expired snapshot', async () => {
    const member = await signup();
    const purchase = event(member.id, 'INITIAL_PURCHASE', Date.now() - 2000);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(snapshot(false, '2026-01-03T00:00:00Z'))),
    );
    await reconcile(member.cookie).expect(200, {
      tier: 'free',
      pro_since: null,
    });
    await deliver(purchase).expect(200);
    expect((await member.subscription()).body.tier).toBe('pro');
  });

  it('recovers a returned subscription in the same period without masking a subsequent webhook', async () => {
    const member = await signup('pro');
    const transferTime = Date.now() - 5000;
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ subscriber: { entitlements: {} } }),
        )
        .mockImplementation(async () => Response.json(snapshot())),
    );
    await deliver({
      id: crypto.randomUUID(),
      type: 'TRANSFER',
      transferred_from: [member.id],
      transferred_to: [],
      environment: 'PRODUCTION',
      event_timestamp_ms: transferTime,
    }).expect(200);
    expect((await member.subscription()).body.tier).toBe('free');
    await reconcile(member.cookie).expect(200);
    expect((await member.subscription()).body.tier).toBe('pro');
    await deliver(event(member.id, 'EXPIRATION', transferTime + 1000)).expect(
      200,
    );
    expect((await member.subscription()).body.tier).toBe('free');
    await reconcile(member.cookie).expect(200, {
      tier: 'free',
      pro_since: null,
    });
  });
});
