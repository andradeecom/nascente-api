import { apiFixture } from './api.fixture.js';
describe('Subscription lifecycle', () => {
  const { signup, event, deliver } = apiFixture();
  it('keeps Pro through a scheduled pause until the paid period expires', async () => {
    const member = await signup('pro');
    const now = Date.now();
    await deliver(event(member.id, 'SUBSCRIPTION_PAUSED', now)).expect(200);
    expect((await member.subscription()).body.tier).toBe('pro');
    await deliver(event(member.id, 'EXPIRATION', now + 1)).expect(200);
    expect((await member.subscription()).body).toEqual({
      tier: 'free',
      pro_since: null,
    });
  });
  it('preserves the billing anchor on renewals and cancellation, and creates a new one on repurchase', async () => {
    const member = await signup();
    const start = Date.UTC(2025, 0, 1);
    await deliver(event(member.id, 'INITIAL_PURCHASE', start)).expect(200);
    for (const [index, type] of [
      'RENEWAL',
      'CANCELLATION',
      'BILLING_ISSUE',
    ].entries()) {
      await deliver(event(member.id, type, start + index + 1)).expect(200);
      expect((await member.subscription()).body).toEqual({
        tier: 'pro',
        pro_since: new Date(start).toISOString(),
      });
    }
    await deliver(event(member.id, 'EXPIRATION', start + 4)).expect(200);
    await deliver(event(member.id, 'INITIAL_PURCHASE', start + 5)).expect(200);
    expect((await member.subscription()).body.pro_since).toBe(
      new Date(start + 5).toISOString(),
    );
  });
  it('does not acknowledge an unverified grant and accepts the same event on retry', async () => {
    const member = await signup();
    const purchase = {
      ...event(member.id, 'INITIAL_PURCHASE'),
      entitlement_ids: null,
    };
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(
          Response.json({
            subscriber: { entitlements: { pro: { expires_date: null } } },
          }),
        ),
    );
    await deliver(purchase).expect(503);
    expect((await member.subscription()).body.tier).toBe('free');
    await deliver(purchase).expect(200);
    expect((await member.subscription()).body.tier).toBe('pro');
  });
});

describe('TestFlight against the production webhook', () => {
  const { signup, event, deliver } = apiFixture();

  it('applies the Pro lifecycle once for a listed tester and ignores other users', async () => {
    const tester = await signup();
    const other = await signup();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', undefined);
    const start = Date.now();
    const purchase = {
      ...event(tester.id, 'INITIAL_PURCHASE', start),
      environment: 'SANDBOX',
    };
    await deliver(purchase).expect(200, { ignored: true });
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', other.id);
    await deliver(purchase).expect(200, { ignored: true });
    vi.stubEnv(
      'REVENUECAT_SANDBOX_USER_IDS',
      crypto.randomUUID() + ', ' + tester.id,
    );
    await deliver({ ...purchase, app_user_id: other.id }).expect(200, {
      ignored: true,
    });
    const retries = await Promise.all([
      deliver(purchase).expect(200),
      deliver(purchase).expect(200),
    ]);
    expect(retries.map((response) => response.body)).toEqual(
      expect.arrayContaining([{ ok: true }, { duplicate: true }]),
    );
    expect((await other.subscription()).body.tier).toBe('free');
    const next = (type: string, offset: number) => ({
      ...event(tester.id, type, start + offset),
      environment: 'SANDBOX',
    });
    await deliver(next('RENEWAL', 2)).expect(200, { ok: true });
    await deliver(next('CANCELLATION', 3)).expect(200, { ignored: true });
    await deliver(next('EXPIRATION', 1)).expect(200);
    expect((await tester.subscription()).body).toEqual({
      tier: 'pro',
      pro_since: new Date(start).toISOString(),
    });
    await deliver(next('EXPIRATION', 4)).expect(200, { ok: true });
    expect((await tester.subscription()).body).toEqual({
      tier: 'free',
      pro_since: null,
    });
  });

  it('blocks ambiguous events and sandbox transfers without a subscriber lookup', async () => {
    const tester = await signup();
    const paid = await signup('pro');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', tester.id);
    const lookup = vi
      .fn()
      .mockRejectedValue(new Error('Unexpected subscriber lookup'));
    vi.stubGlobal('fetch', lookup);
    const purchase = {
      ...event(tester.id, 'INITIAL_PURCHASE'),
      environment: 'SANDBOX',
    };
    for (const payload of [
      { ...purchase, entitlement_ids: null },
      { ...purchase, entitlement_ids: ['other'] },
      {
        ...purchase,
        type: 'TRANSFER',
        transferred_from: [paid.id],
        transferred_to: [tester.id],
      },
      {
        ...purchase,
        app_user_id: '$RCAnonymousID:tester',
        aliases: [tester.id],
      },
      { ...purchase, app_user_id: paid.id, type: 'EXPIRATION' },
      { ...purchase, environment: undefined },
      { ...purchase, environment: 'sandbox' },
    ]) {
      await deliver(payload).expect(200, { ignored: true });
    }
    expect(lookup).not.toHaveBeenCalled();
    expect((await tester.subscription()).body.tier).toBe('free');
    expect((await paid.subscription()).body.tier).toBe('pro');
    await deliver({
      ...purchase,
      environment: 'PRODUCTION',
      app_user_id: paid.id,
      type: 'EXPIRATION',
    }).expect(200, { ok: true });
    expect((await paid.subscription()).body.tier).toBe('free');
  });

  it('never queues a sandbox grant for a missing profile or accepts a retry after opt-out', async () => {
    const tester = await signup();
    const missing = crypto.randomUUID();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', missing);
    const purchase = {
      ...event(missing, 'INITIAL_PURCHASE'),
      environment: 'SANDBOX',
    };
    await deliver(purchase).expect(200, { ignored: true });
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', tester.id);
    await deliver({ ...purchase, app_user_id: tester.id }).expect(200, {
      ok: true,
    });
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', '');
    await deliver({
      ...event(tester.id, 'EXPIRATION'),
      environment: 'SANDBOX',
    }).expect(200, { ignored: true });
    expect((await tester.subscription()).body.tier).toBe('pro');
  });
});
