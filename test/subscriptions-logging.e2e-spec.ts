import { apiFixture } from './api.fixture.js';

describe('RevenueCat webhook diagnostics', () => {
  const { signup, event, deliver, http } = apiFixture();

  function captureLogs() {
    const output = vi.spyOn(console, 'info').mockImplementation(() => {});
    return () =>
      output.mock.calls
        .map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
        .filter((entry) => entry.event === 'revenuecat.webhook');
  }

  it('explains an empty sandbox allowlist without exposing customer data', async () => {
    const tester = await signup();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', '');
    const logs = captureLogs();
    const purchase = {
      ...event(tester.id, 'INITIAL_PURCHASE'),
      environment: 'SANDBOX',
      aliases: ['private-alias'],
      subscriber_attributes: { email: 'private@example.test' },
    };
    const response = await deliver(purchase).expect(200, { ignored: true });
    expect(logs()).toEqual([
      {
        event: 'revenuecat.webhook',
        requestId: response.headers['x-request-id'],
        eventId: purchase.id,
        type: 'INITIAL_PURCHASE',
        environment: 'SANDBOX',
        result: 'ignored',
        reason: 'SANDBOX_ALLOWLIST_EMPTY',
      },
    ]);
  });

  it('distinguishes applied renewals, retries, stale deliveries and queued grants', async () => {
    const { id } = await signup();
    const logs = captureLogs();
    const now = Date.now();
    const renewal = { ...event(id, 'RENEWAL', now), environment: 'SANDBOX' };
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', crypto.randomUUID());
    await deliver(renewal).expect(200, { ignored: true });
    vi.stubEnv('REVENUECAT_SANDBOX_USER_IDS', id);
    await deliver(renewal).expect(200, { ok: true });
    await deliver(renewal).expect(200, { duplicate: true });
    await deliver({ ...renewal, ...event(id, 'EXPIRATION', now - 1) }).expect(
      200,
      { ok: true },
    );
    await deliver({ ...renewal, ...event(id, 'CANCELLATION', now + 1) }).expect(
      200,
      { ignored: true },
    );
    await deliver({ ...renewal, ...event(id, 'EXPIRATION', now + 2) }).expect(
      200,
      { ok: true },
    );
    await deliver({
      ...event(crypto.randomUUID(), 'INITIAL_PURCHASE'),
      environment: 'PRODUCTION',
    }).expect(200, { ok: true });
    expect(logs()).toMatchObject([
      { result: 'ignored', reason: 'SANDBOX_USER_NOT_ALLOWLISTED' },
      { result: 'applied', type: 'RENEWAL' },
      { result: 'duplicate' },
      { result: 'stale' },
      { result: 'ignored', reason: 'NO_TIER_CHANGE' },
      { result: 'applied', type: 'EXPIRATION' },
      { result: 'pending' },
    ]);
  });

  it('keeps secrets, payloads and exception details out of failure logs', async () => {
    const logs = captureLogs();
    await http()
      .post('/v1/webhooks/revenuecat')
      .set('Authorization', 'private-value')
      .send({ event: { id: 'private-value' } })
      .expect(401);
    await deliver({ type: 'private-value' }).expect(400);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('private-value')),
    );
    await deliver({
      ...event(crypto.randomUUID(), 'INITIAL_PURCHASE'),
      entitlement_ids: null,
      environment: 'PRODUCTION',
    }).expect(500);
    expect(logs()).toMatchObject([
      { result: 'rejected', reason: 'UNAUTHORIZED' },
      { result: 'rejected', reason: 'INVALID_PAYLOAD' },
      { result: 'failed', reason: 'PROCESSING_ERROR' },
    ]);
    expect(JSON.stringify(logs())).not.toContain('private-value');
  });
});
