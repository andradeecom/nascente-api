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
